// Runtime split-screen coordinator for the owner session: tracks the active split, syncs the `display.split`
// variable, switches/restores an optional compact page, and drives the native DisplayController.
import { writable } from 'svelte/store';
import type { EventAncestry } from '../plugins/contracts';
import type { VariableStore } from '../automation/variables';
import { appRequest, type AppOp, type AppRequest } from '../apps/keys';
import type { PageController } from '../layout/page-controller';
import type { Page } from '../settings/schema';
import { settings } from '../settings/state.svelte';
import { currentRuntime, type RuntimeSession } from '../../app/runtime/session.svelte';
import { releaseSplitTopmost, runAppCommand } from '../../platform/apps';
import { activeDisplaySplit, applyDisplaySplit } from './display';
import {
  nextSplitState,
  parseSplitAction,
  sameSplit,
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

type SplitCompanion = {
  app: string;
  windows: NonNullable<AppRequest['windows']>;
  title: string;
};

function parseCompanion(args: Record<string, unknown>): SplitCompanion | undefined {
  if (
    args.app === undefined ||
    args.app === '' ||
    (typeof args.app === 'string' && !args.app.trim())
  ) {
    return undefined;
  }
  const request = appRequest('focus', {
    app: args.app,
    windows: args.windows,
    window: args.window,
    title: args.title,
  });
  return {
    app: request.app,
    windows: request.windows ?? 'all',
    title: request.title ?? '',
  };
}

const sameCompanion = (a: SplitCompanion | undefined, b: SplitCompanion | undefined) =>
  (!a && !b) || (!!a && !!b && a.app === b.app && a.windows === b.windows && a.title === b.title);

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
  private companion: SplitCompanion | undefined;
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

  run(args: Record<string, unknown>, ancestry?: EventAncestry): Promise<void> {
    return this.enqueue(() => this.execute(args, ancestry));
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

  private async execute(args: Record<string, unknown>, ancestry?: EventAncestry) {
    const action = parseSplitAction(args);
    const companion = action.mode === 'exit' ? undefined : parseCompanion(args);
    const switchingCompanion =
      action.mode === 'toggle' &&
      !!companion &&
      sameSplit(this.spec, action.spec) &&
      !sameCompanion(this.companion, companion);
    const next =
      action.mode === 'exit'
        ? null
        : switchingCompanion
          ? action.spec
          : nextSplitState(this.spec, action.mode, action.spec);
    if (next) {
      const page = action.mode === 'exit' ? undefined : this.validPage(action.page);
      await this.enter(next, page, companion, ancestry);
      return;
    }
    await this.exit(ancestry);
  }

  private async enter(
    next: SplitSpec,
    page: string | undefined,
    companion: SplitCompanion | undefined,
    ancestry?: EventAncestry,
  ) {
    const wasSplit = this.spec !== null;
    const prevSpec = this.spec;
    const prevCompanion = this.companion;
    const beforePage = this.host.pages.activePage;
    const prevReturnPage = this.returnPage;
    const needsReflow = !sameSplit(prevSpec, next) || (!!page && page !== beforePage);

    const active = await withReflowVeil(needsReflow, async () => {
      const applied = await this.host.applyDisplay(next);
      // Outside Tauri `applyDisplay` returns `undefined`; an explicit `null` means native placement failed.
      if (applied === null) {
        throw new Error('Could not split dashboard');
      }
      const resolved: ActiveSplit = applied ?? { ...next, monitor: null };
      this.spec = next;
      this.monitor = resolved.monitor;
      if (page) {
        if (!wasSplit) {
          this.returnPage = beforePage;
        }
        this.host.pages.change(page, 'action', ancestry, { pushHistory: false });
      }
      this.syncVariable(true);
      return resolved;
    });

    if (!companion) {
      this.companion = sameSplit(prevSpec, next) ? prevCompanion : undefined;
      return;
    }
    try {
      await this.host.runApp(
        appRequest(
          'focus',
          {
            app: companion.app,
            windows: companion.windows,
            window: companion.windows === 'window' ? companion.title : undefined,
            title: companion.windows === 'title' ? companion.title : undefined,
            position: 'beside',
          },
          active,
        ),
      );
      this.companion = companion;
    } catch (error) {
      if (!wasSplit) {
        await withReflowVeil(true, async () => {
          await this.host.releaseSplitTopmost().catch(() => undefined);
          await this.host.applyDisplay(null).catch(() => undefined);
          this.spec = null;
          this.monitor = null;
          this.companion = undefined;
          this.returnPage = prevReturnPage;
          if (page && this.validPage(beforePage)) {
            this.host.pages.change(beforePage, 'action', ancestry, { pushHistory: false });
          }
          this.syncVariable(false);
        });
      } else {
        this.companion = sameSplit(prevSpec, next) ? prevCompanion : undefined;
      }
      throw error;
    }
  }

  private async exit(ancestry?: EventAncestry) {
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
