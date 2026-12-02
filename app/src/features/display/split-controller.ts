// Runtime split-screen coordinator for the owner session: tracks the active split, syncs the `display.split`
// variable, switches/restores an optional compact page, and drives the native DisplayController.
import { writable } from 'svelte/store';
import { toast } from 'svelte-sonner';
import type { EventAncestry } from '../plugins/contracts';
import type { VariableStore } from '../automation/variables';
import { appRequest, type AppOp, type AppRequest } from '../apps/keys';
import type { PageController } from '../layout/page-controller';
import type { Page } from '../settings/schema';
import { settings } from '../settings/state.svelte';
import { currentRuntime, type RuntimeSession } from '../../app/runtime/session.svelte';
import { releaseSplitTopmost, runAppCommand } from '../../platform/apps';
import { connectedMonitors } from '../../platform/window';
import { activeDisplaySplit, applyDisplaySplit } from './display';
import type { Geometry, MonitorGeometry } from './geometry';
import {
  companionRegion,
  nextSplitState,
  parseSplitAction,
  sameSplit,
  splitRect,
  type ActiveSplit,
  type SplitSpec,
} from './split';

export type SplitHost = {
  isOwner(): boolean;
  pages: Pick<PageController, 'activePage' | 'change'>;
  getPages(): readonly Page[];
  variables: VariableStore;
  applyDisplay(spec: SplitSpec | null): Promise<ActiveSplit | null | undefined>;
  readDisplaySplit(): ActiveSplit | null | undefined;
  runApp(request: AppRequest): Promise<void>;
  releaseSplitTopmost(): Promise<void>;
};

export type SplitCompanion = {
  id: string;
  prepare(): Promise<void>;
  place(
    session: string,
    bounds: Geometry,
    monitor: MonitorGeometry,
    screens: readonly MonitorGeometry[],
  ): Promise<void>;
  restore(session: string): Promise<void>;
};

type AppCompanion = { kind: 'app'; request: AppRequest };
type PluginCompanion = { kind: 'plugin'; target: SplitCompanion };
type Companion = AppCompanion | PluginCompanion;

function parseCompanion(args: Record<string, unknown>): Companion | undefined {
  if (
    args.app === undefined ||
    args.app === '' ||
    (typeof args.app === 'string' && !args.app.trim())
  ) {
    return undefined;
  }
  return {
    kind: 'app',
    request: appRequest('focus', {
      app: args.app,
      windows: args.windows,
      window: args.window,
      title: args.title,
    }),
  };
}

function sameCompanion(a: Companion | undefined, b: Companion) {
  if (a?.kind === 'plugin' && b.kind === 'plugin') {
    return a.target.id === b.target.id;
  }
  return (
    a?.kind === 'app' &&
    b.kind === 'app' &&
    a.request.app === b.request.app &&
    a.request.windows === b.request.windows &&
    a.request.title === b.request.title
  );
}

/** True while the dashboard window is resizing/reflowing for a split transition so intermediate frames stay hidden. */
export const splitReflowHidden = writable(false);

const REFLOW_FADEOUT_MS = 70;

function reducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function waitFrame() {
  return new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      resolve();
    }
  });
}

async function withReflowVeil<T>(enabled: boolean, work: () => Promise<T>): Promise<T> {
  if (!enabled || typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') {
    return work();
  }
  splitReflowHidden.set(true);
  if (!reducedMotion()) {
    await new Promise<void>((resolve) => setTimeout(resolve, REFLOW_FADEOUT_MS));
  }
  try {
    return await work();
  } finally {
    // Let ResizeObservers (deck grid, islands, diagonal faces) settle in the new viewport before revealing.
    await waitFrame();
    await waitFrame();
    splitReflowHidden.set(false);
  }
}

export class SplitController {
  private spec: SplitSpec | null = null;
  private monitor: string | null = null;
  private companion: AppCompanion | (PluginCompanion & { session: string }) | undefined;
  private returnPage: string | undefined;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: SplitHost) {}

  active(): ActiveSplit | null {
    if (!this.spec) {
      return null;
    }
    const live = this.host.readDisplaySplit();
    if (live !== undefined) {
      return live;
    }
    return { ...this.spec, monitor: this.monitor };
  }

  run(
    args: Record<string, unknown>,
    ancestry?: EventAncestry,
    target?: SplitCompanion,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.enqueue(() => {
      signal?.throwIfAborted();
      return this.execute(args, ancestry, target, signal);
    });
  }

  runAppBeside(op: AppOp, args: Record<string, unknown>): Promise<void> {
    // Native app commands can retry their placement until they resolve.
    return this.enqueue(() => this.host.runApp(appRequest(op, args, this.active())));
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    const next = this.chain.then(() => {
      if (!this.host.isOwner()) {
        throw new Error('Display split runtime is unavailable');
      }
      return work();
    });
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async execute(
    args: Record<string, unknown>,
    ancestry: EventAncestry | undefined,
    target: SplitCompanion | undefined,
    signal: AbortSignal | undefined,
  ) {
    const action = parseSplitAction(args);
    if (action.mode === 'exit') {
      await this.exit(ancestry);
      return;
    }
    const companion: Companion | undefined = target
      ? { kind: 'plugin', target }
      : parseCompanion(args);
    if (target && this.companion?.kind === 'plugin' && this.companion.target.id === target.id) {
      // The action can come from a newer instance of the same plugin.
      this.companion = { ...this.companion, target };
    }
    const switchingCompanion =
      action.mode === 'toggle' &&
      !!companion &&
      sameSplit(this.spec, action.spec) &&
      !sameCompanion(this.companion, companion);
    const next = switchingCompanion
      ? action.spec
      : nextSplitState(this.spec, action.mode, action.spec);
    if (next) {
      await this.enter(next, this.validPage(action.page), companion, ancestry, signal);
      return;
    }
    await this.exit(ancestry);
  }

  private async enter(
    next: SplitSpec,
    page: string | undefined,
    companion: Companion | undefined,
    ancestry?: EventAncestry,
    signal?: AbortSignal,
  ) {
    if (companion?.kind === 'plugin') {
      await companion.target.prepare();
    }
    signal?.throwIfAborted();
    const wasSplit = this.spec !== null;
    const prevSpec = this.spec;
    if (
      this.companion?.kind === 'plugin' &&
      (companion ? !sameCompanion(this.companion, companion) : !sameSplit(prevSpec, next))
    ) {
      await this.restorePluginCompanion().catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : 'Could not restore split companion');
      });
    }
    const prevCompanion = this.companion;
    const beforePage = this.host.pages.activePage;
    const prevReturnPage = this.returnPage;
    const needsReflow = !sameSplit(prevSpec, next) || (!!page && page !== beforePage);

    const active = await withReflowVeil(needsReflow, () =>
      this.apply(next, page, ancestry, wasSplit, beforePage),
    );

    if (!companion) {
      this.companion = sameSplit(prevSpec, next) ? prevCompanion : undefined;
      return;
    }
    try {
      await this.place(companion, active);
    } catch (error) {
      if (!wasSplit) {
        await withReflowVeil(true, async () => {
          await this.host.releaseSplitTopmost().catch(() => undefined);
          await this.host.applyDisplay(null).catch(() => undefined);
          this.spec = null;
          this.monitor = null;
          this.returnPage = prevReturnPage;
          if (page && this.validPage(beforePage)) {
            this.host.pages.change(beforePage, 'action', ancestry, { pushHistory: false });
          }
          this.syncVariable(false);
        });
      } else if (this.companion?.kind !== 'plugin' && prevCompanion?.kind !== 'plugin') {
        this.companion = sameSplit(prevSpec, next) ? prevCompanion : undefined;
      }
      throw error;
    }
  }

  private async apply(
    spec: SplitSpec,
    page: string | undefined,
    ancestry: EventAncestry | undefined,
    wasSplit: boolean,
    beforePage: string,
  ) {
    const applied = await this.host.applyDisplay(spec);
    // Outside Tauri there is no display controller; null means native placement failed.
    if (applied === null) {
      throw new Error('Could not split dashboard');
    }
    const active: ActiveSplit = applied ?? { ...spec, monitor: null };
    this.spec = spec;
    this.monitor = active.monitor;
    if (page) {
      if (!wasSplit) {
        this.returnPage = beforePage;
      }
      this.host.pages.change(page, 'action', ancestry, { pushHistory: false });
    }
    this.syncVariable(true);
    return active;
  }

  private async place(companion: Companion, active: ActiveSplit) {
    const { display, position, splitSize } = companionRegion(active);
    if (companion.kind === 'app') {
      await this.host.runApp({ ...companion.request, display, position, splitSize });
      this.companion = companion;
      return;
    }
    const previous = this.companion?.kind === 'plugin' ? this.companion : undefined;
    if (!previous) {
      await this.host.releaseSplitTopmost();
    }
    const { screens } = await connectedMonitors();
    const monitor = screens.find((screen) => screen.name === display);
    if (!monitor) {
      throw new Error('Split display disconnected');
    }
    const session = previous?.session ?? crypto.randomUUID().replaceAll('-', '');
    this.companion = { ...companion, session };
    try {
      await companion.target.place(
        session,
        splitRect(monitor, { side: position, size: splitSize }),
        monitor,
        screens,
      );
    } catch (error) {
      try {
        await this.restorePluginCompanion();
      } catch (restoreError) {
        // The plugin can still recover its session when it reconnects.
        console.warn('Could not roll back split companion', restoreError);
      }
      throw error;
    }
  }

  private async restorePluginCompanion() {
    if (this.companion?.kind === 'plugin') {
      const { target, session } = this.companion;
      this.companion = undefined;
      await target.restore(session);
    }
  }

  private async exit(ancestry?: EventAncestry) {
    const companion = this.companion;
    const restorePage = this.validPage(this.returnPage);
    await withReflowVeil(this.spec !== null || !!restorePage, async () => {
      await this.host.releaseSplitTopmost();
      await this.host.applyDisplay(null);
      this.spec = null;
      this.monitor = null;
      this.companion = undefined;
      this.returnPage = undefined;
      if (restorePage) {
        this.host.pages.change(restorePage, 'action', ancestry, { pushHistory: false });
      }
      this.syncVariable(false);
    });
    if (companion?.kind === 'plugin') {
      await companion.target.restore(companion.session);
    }
  }

  private validPage(id: string | undefined) {
    return id && this.host.getPages().some((page) => !page.island && page.id === id)
      ? id
      : undefined;
  }

  private syncVariable(active: boolean) {
    if (
      this.host.variables.get('display.split') &&
      this.host.variables.getValue('display.split') !== active
    ) {
      this.host.variables.set('display.split', active, 'core');
    }
  }
}

const controllers = new WeakMap<RuntimeSession, SplitController>();

export function splitForSession(runtime: RuntimeSession): SplitController {
  let controller = controllers.get(runtime);
  if (!controller) {
    controller = new SplitController({
      isOwner: () => runtime.isOwner,
      pages: runtime.pages,
      getPages: () => settings.deck.pages,
      variables: runtime.variables,
      applyDisplay: applyDisplaySplit,
      readDisplaySplit: activeDisplaySplit,
      runApp: runAppCommand,
      releaseSplitTopmost,
    });
    controllers.set(runtime, controller);
  }
  return controller;
}

export function runAppAction(op: AppOp, args: Record<string, unknown>): Promise<void> {
  const runtime = currentRuntime();
  if (args.position === 'beside' && runtime?.isOwner) {
    return splitForSession(runtime).runAppBeside(op, args);
  }
  return runAppCommand(appRequest(op, args));
}
