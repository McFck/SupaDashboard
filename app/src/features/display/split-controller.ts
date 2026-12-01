// Runtime split-screen coordinator for the owner session: tracks the active split, syncs the `display.split`
// variable, switches/restores an optional compact page, and drives the native DisplayController.
import type { EventAncestry } from '../plugins/contracts';
import type { VariableStore } from '../automation/variables';
import type { PageController } from '../layout/page-controller';
import type { Page } from '../settings/schema';
import { settings } from '../settings/state.svelte';
import { currentRuntime, type RuntimeSession } from '../../app/runtime/session.svelte';
import { activeDisplaySplit, applyDisplaySplit } from './display';
import { nextSplitState, parseSplitAction, type ActiveSplit, type SplitSpec } from './split';

export type SplitHost = {
  isOwner(): boolean;
  pages: Pick<PageController, 'activePage' | 'change'>;
  getPages(): readonly Page[];
  variables: VariableStore;
  applyDisplay(spec: SplitSpec | null): Promise<ActiveSplit | null | undefined>;
  readDisplaySplit(): ActiveSplit | null | undefined;
};

export class SplitController {
  private spec: SplitSpec | null = null;
  private monitor: string | null = null;
  private returnPage: string | undefined;

  constructor(private readonly host: SplitHost) {}

  active(): ActiveSplit | null {
    if (!this.spec) {
      return null;
    }
    const live = this.host.readDisplaySplit();
    if (live) {
      return live;
    }
    return { ...this.spec, monitor: this.monitor };
  }

  async run(args: Record<string, unknown>, ancestry?: EventAncestry) {
    if (!this.host.isOwner()) {
      throw new Error('Display split runtime is unavailable');
    }
    const action = parseSplitAction(args);
    const next =
      action.mode === 'exit' ? null : nextSplitState(this.spec, action.mode, action.spec);
    const wasSplit = this.spec !== null;
    const requestedPage = action.mode === 'exit' ? undefined : action.page;
    const pages = this.host.getPages();
    const validPage =
      requestedPage && pages.some((page) => page.id === requestedPage) ? requestedPage : undefined;

    if (next) {
      if (validPage) {
        if (!wasSplit) {
          this.returnPage = this.host.pages.activePage;
        }
        this.host.pages.change(validPage, 'action', ancestry, { pushHistory: false });
      }
      this.spec = next;
      const applied = await this.host.applyDisplay(next);
      this.monitor = applied ? applied.monitor : null;
      this.syncVariable(true);
      return;
    }

    const restorePage = this.returnPage;
    this.spec = null;
    this.monitor = null;
    this.returnPage = undefined;
    await this.host.applyDisplay(null);
    if (restorePage && pages.some((page) => page.id === restorePage)) {
      this.host.pages.change(restorePage, 'action', ancestry, { pushHistory: false });
    }
    this.syncVariable(false);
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
    });
    controllers.set(runtime, controller);
  }
  return controller;
}

/** The live split state of the current owner session, if split screen is active. */
export function activeSplit(): ActiveSplit | null {
  const runtime = currentRuntime();
  if (!runtime?.isOwner) {
    return null;
  }
  return controllers.get(runtime)?.active() ?? null;
}
