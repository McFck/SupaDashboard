// The dashboard window's display controller: one per window. Every native change runs through its one queue, and
// it alone decides which display request still needs applying and reports the fullscreen outcome.
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow, type Window } from '@tauri-apps/api/window';
import type { Page } from '../settings/schema';
import {
  connectedMonitors,
  setDashboardMonitor,
  dashboardMonitorBlocked,
  setDashboardShown,
  openWindowStateStore,
  type WindowStateStore,
} from '../../platform/window';
import { ControlledWindow } from './controlled-window';
import { Fullscreen } from './fullscreen';
import { matchMonitor } from './monitor-identity';
import {
  chosenMonitorMissing,
  resolveLiveMonitor,
  type DisplayRequest,
  type MonitorGeometry,
} from './geometry';
import { WindowedBounds } from './windowed-state';
import { sameSplit, type ActiveSplit, type SplitSpec } from './split';
import { toast } from 'svelte-sonner';

type ResolvedRequest = {
  monitor: string | null;
  fullscreen: boolean;
  alwaysOnTop: boolean;
  split: SplitSpec | null;
};

const requestOf = (
  display: DisplayRequest,
  fallbackSplit: SplitSpec | null = null,
): ResolvedRequest => ({
  monitor: display.monitor,
  fullscreen: display.fullscreen,
  alwaysOnTop: display.alwaysOnTop,
  split: display.split === undefined ? fallbackSplit : display.split,
});

const sameRequest = (a: ResolvedRequest | null, b: ResolvedRequest) =>
  !!a &&
  a.monitor === b.monitor &&
  a.fullscreen === b.fullscreen &&
  a.alwaysOnTop === b.alwaysOnTop &&
  sameSplit(a.split, b.split);

/** How often a chosen monitor's connection is checked; Tauri reports no monitor change event. */
const MONITOR_POLL_MS = 1500;

let activeController: DisplayController | undefined;

async function resolveTarget(monitor: string | null) {
  const snapshot = await connectedMonitors();
  const target = chosenMonitorMissing(snapshot.screens, monitor)
    ? undefined
    : resolveLiveMonitor(snapshot.screens, monitor, snapshot.current, snapshot.primary);
  return { ...snapshot, target };
}

export class DisplayController {
  private readonly window: ControlledWindow;
  private readonly windowed: WindowedBounds;
  private readonly fullscreen: Fullscreen;
  private chain: Promise<unknown> = Promise.resolve();
  private disposed = false;
  private reconcileQueued = false;
  private polling = false;
  private readonly listeners: (() => void)[] = [];
  private applied: ResolvedRequest | null = null;
  private latest: ResolvedRequest | null = null;
  private split: SplitSpec | null = null;
  private guardedMonitor: string | null = null;
  private deck: Page | null = null;
  /** Hidden because the chosen monitor is not connected; nothing is moved or saved until it returns. */
  unavailable = false;

  constructor(
    private readonly win: Window,
    store: WindowStateStore,
    private readonly cancelled: () => boolean,
    private readonly onFullscreen: (fullscreen: boolean) => void,
  ) {
    this.window = new ControlledWindow(win, () => this.live());
    this.windowed = new WindowedBounds(this.window, store);
    this.fullscreen = new Fullscreen(this.window, this.windowed);
  }

  /** Applies requests in order; only a successful placement suppresses a later retry. */
  request(display: DisplayRequest) {
    if (display.split !== undefined) {
      this.split = display.split;
    }
    const request = requestOf(display, this.split);
    this.latest = request;
    return this.serialize(async () => {
      if (sameRequest(this.applied, request)) {
        return;
      }
      try {
        const success = await this.apply(request);
        if (this.live()) {
          this.applied = success ? request : null;
          this.onFullscreen(this.fullscreen.active);
        }
      } catch (error) {
        this.applied = null;
        if (this.live()) {
          console.warn('display', error);
          toast.error('Could not configure dashboard window');
        }
      }
    });
  }

  /** Applies or clears a runtime split without touching persisted Display settings. */
  async setSplit(split: SplitSpec | null): Promise<ActiveSplit | null> {
    this.split = split;
    if (this.latest) {
      await this.request({ ...this.latest, split });
    }
    return this.activeSplit();
  }

  activeSplit(): ActiveSplit | null {
    if (this.unavailable || !this.applied?.split) {
      return null;
    }
    return { ...this.applied.split, monitor: this.fullscreen.monitor };
  }

  updateGrid(deck: Page, bottomInset: number) {
    this.deck = deck;
    return this.serialize(async () => {
      this.windowed.configureMinimum(deck, bottomInset);
      if (!this.fullscreen.active && !this.unavailable && !(await this.targetMissing())) {
        await this.windowed.enforceMinimum();
      }
    }).catch(() => toast.error('Could not apply minimum window size'));
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.windowed.cancelSave();
    for (const unlisten of this.listeners.splice(0)) {
      unlisten();
    }
    if (activeController === this) {
      activeController = undefined;
    }
  }

  live() {
    return !this.disposed && !this.cancelled();
  }

  /** Places the window for the stored settings at start-up; false when the caller went away meanwhile. */
  async start(initial: DisplayRequest, deck: Page, bottomInset = 0) {
    const initialRequest = requestOf(initial, this.split);
    this.windowed.configureMinimum(deck, bottomInset);
    this.deck = deck;
    this.latest = initialRequest;
    this.windowed.selected = initialRequest.monitor;
    const snapshot = await connectedMonitors();
    await this.guardMonitor(
      initialRequest.monitor,
      matchMonitor(snapshot.screens, initialRequest.monitor),
    );
    this.window.topmost = await this.win.isAlwaysOnTop();
    this.window.step();
    const startup = await this.windowed.startupPlacement(snapshot, initialRequest.monitor, deck);
    if (this.abandoned()) {
      return false;
    }
    await this.listen();
    if (startup.missing) {
      this.unavailable = true;
      this.onFullscreen(false);
      return true;
    }
    if (this.abandoned() || !(await this.windowed.restore(startup)) || this.abandoned()) {
      return false;
    }

    const locked = initialRequest.fullscreen || !!initialRequest.split;
    if (locked && startup.monitor) {
      await this.fullscreen.enter(
        startup.monitor,
        startup.screens,
        startup.current,
        initialRequest.split,
        initialRequest.fullscreen || initialRequest.alwaysOnTop,
      );
    } else {
      await this.window.setTopmost(initialRequest.alwaysOnTop);
    }
    if (this.abandoned()) {
      return false;
    }
    if (locked === this.fullscreen.active) {
      this.applied = initialRequest;
    }
    this.onFullscreen(this.fullscreen.active);
    return true;
  }

  /** Disposes the controller when the caller went away during an await. */
  private abandoned() {
    if (this.cancelled()) {
      this.dispose();
    }
    return this.cancelled();
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T | undefined> {
    const result = this.chain.then(() => (this.live() ? operation() : undefined));
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Applies one display request. */
  private async apply(request: ResolvedRequest) {
    const last = this.applied;
    const locked = request.fullscreen || !!request.split;
    const topmost = request.fullscreen || request.alwaysOnTop;
    this.windowed.selected = request.monitor;
    const snapshot = await resolveTarget(request.monitor);
    const { screens, current, target } = snapshot;
    this.window.step();
    const previousGuard = this.guardedMonitor;
    const blocked = await this.guardMonitor(request.monitor, target);
    if (blocked || (request.monitor === last?.monitor && this.guardedMonitor !== previousGuard)) {
      await this.hide();
    }
    if (
      last &&
      !this.unavailable &&
      (!request.monitor || target) &&
      request.monitor === last.monitor &&
      request.fullscreen === last.fullscreen &&
      sameSplit(request.split, last.split)
    ) {
      if (this.fullscreen.active) {
        await this.fullscreen.setTopmost(topmost);
      } else {
        await this.window.setTopmost(topmost);
      }
      return true;
    }
    if (!target) {
      if (request.monitor) {
        await this.hide();
      } else {
        await this.window.setTopmost(topmost);
      }
      return false;
    }

    if (this.unavailable) {
      // Restore from the same snapshot used to select the native guard.
      if (!this.deck) {
        throw new Error('Dashboard grid is not configured');
      }
      const placement = await this.windowed.startupPlacement(snapshot, request.monitor, this.deck);
      if (!(await this.windowed.restore(placement))) {
        return false;
      }
      this.fullscreen.active = false;
      this.window.step();
      if (locked) {
        await this.fullscreen.enter(target, screens, current, request.split, topmost);
      } else {
        await this.window.setTopmost(request.alwaysOnTop);
      }
    } else if (locked) {
      if (!this.fullscreen.active) {
        await this.fullscreen.enter(target, screens, current, request.split, topmost);
      } else if (
        this.fullscreen.monitor !== target.name ||
        request.monitor !== last?.monitor ||
        !sameSplit(request.split, last?.split)
      ) {
        if (!(await this.fullscreen.moveTo(target, request.split, topmost))) {
          return false;
        }
      } else {
        await this.fullscreen.refit(target, request.split, topmost);
      }
    } else if (this.fullscreen.active) {
      await this.fullscreen.exit(target, request.alwaysOnTop);
    } else if (request.monitor !== last?.monitor) {
      await this.windowed.moveTo(target, !!request.monitor, request.alwaysOnTop);
    }
    await this.show();
    return true;
  }

  private async guardMonitor(preferred: string | null, target: MonitorGeometry | undefined) {
    const monitor = preferred ? (target?.name ?? preferred) : null;
    const blocked = await setDashboardMonitor(monitor);
    this.guardedMonitor = monitor;
    return blocked;
  }

  private async hide() {
    this.windowed.cancelSave();
    if (!this.unavailable) {
      this.unavailable = true;
      await setDashboardShown(false);
    }
    this.applied = null;
  }

  private async show() {
    if (this.unavailable) {
      await setDashboardShown(true);
      this.unavailable = false;
    }
  }

  private watchMonitor() {
    const timer = setInterval(() => void this.checkMonitor(), MONITOR_POLL_MS);
    this.listeners.push(() => clearInterval(timer));
  }

  /** Hides the window once its chosen monitor is gone and brings it back when that monitor returns. Display queries
   *  can take seconds while the topology changes, so a tick is skipped while one is in flight and the query runs
   *  outside the queue; only the decision waits for queued display work. */
  private async checkMonitor() {
    const request = this.latest;
    if (this.polling || !request?.monitor) {
      return;
    }
    this.polling = true;
    try {
      const [{ screens }, blocked] = await Promise.all([
        connectedMonitors(),
        dashboardMonitorBlocked(),
      ]);
      await this.serialize(async () => {
        if (this.latest !== request) {
          return;
        }
        const target = matchMonitor(screens, request.monitor);
        if (blocked || !target || target.name !== this.guardedMonitor) {
          await this.hide();
        }
        if (target && this.unavailable) {
          void this.request(request);
        }
      });
    } catch (error) {
      console.warn('display monitor', error);
    } finally {
      this.polling = false;
    }
  }

  private async listen() {
    const onResize = () => {
      this.saveUserBoundsLater();
      if (this.fullscreen.active) {
        this.queueReconcile();
      }
    };
    this.watchMonitor();
    this.listeners.push(await this.win.onMoved(() => this.saveUserBoundsLater()));
    this.listeners.push(await this.win.onResized(onResize));
    this.listeners.push(
      await this.win.onScaleChanged(() => {
        this.saveUserBoundsLater();
        this.queueReconcile();
      }),
    );
  }

  /** Only user moves and resizes of the windowed dashboard are saved. */
  private canSaveUserBounds() {
    return this.live() && !this.unavailable && !this.fullscreen.active && !this.window.transition;
  }

  private saveUserBoundsLater() {
    if (!this.canSaveUserBounds()) {
      return;
    }
    this.windowed.saveLater(() => {
      if (!this.canSaveUserBounds()) {
        return;
      }
      void this.serialize(async () => {
        if (!this.canSaveUserBounds()) {
          return;
        }
        const bounds = await this.window.readBounds();
        if (this.canSaveUserBounds()) {
          await this.windowed.recordUserBounds(bounds);
        }
      }).catch((error) => console.warn('window state', error));
    });
  }

  private queueReconcile() {
    if (!this.live() || this.window.transition || this.reconcileQueued) {
      return;
    }
    this.reconcileQueued = true;
    queueMicrotask(() => {
      this.reconcileQueued = false;
      void this.serialize(() => this.reconcile()).catch((error) => {
        console.warn('display reconcile', error);
        toast.error('Could not configure dashboard window');
      });
    });
  }

  /** Reapplies fullscreen coverage or the windowed minimum after a resize or DPI change. */
  private async reconcile() {
    if (this.window.transition || this.unavailable || (await this.targetMissing())) {
      return;
    }
    if (!this.fullscreen.active) {
      await this.windowed.enforceMinimum();
      return;
    }
    const { target } = await resolveTarget(this.latest?.monitor ?? null);
    if (target) {
      await this.fullscreen.reconcile(target, this.latest?.split ?? null);
    }
  }

  private async targetMissing() {
    if (!this.latest?.monitor) {
      return false;
    }
    const { target } = await resolveTarget(this.latest.monitor);
    if (!target) {
      await this.hide();
      return true;
    }
    return false;
  }
}

/** Applies a runtime split on the active dashboard window, or undefined outside Tauri. */
export async function applyDisplaySplit(
  split: SplitSpec | null,
): Promise<ActiveSplit | null | undefined> {
  return activeController ? activeController.setSplit(split) : undefined;
}

export function activeDisplaySplit(): ActiveSplit | null | undefined {
  return activeController ? activeController.activeSplit() : undefined;
}

/** Places the dashboard window at start-up and starts tracking it; resolves to null outside Tauri or when the caller
 *  went away meanwhile. `onFullscreen` hears whether the window is fullscreen after start-up and every request. */
export async function startDisplay(
  initial: DisplayRequest,
  deck: Page,
  cancelled: () => boolean,
  onFullscreen: (fullscreen: boolean) => void,
  bottomInset = 0,
): Promise<DisplayController | null> {
  if (!isTauri()) {
    return null;
  }
  activeController?.dispose();
  const store = await openWindowStateStore();
  const controller = new DisplayController(getCurrentWindow(), store, cancelled, onFullscreen);
  activeController = controller;
  try {
    return (await controller.start(requestOf(initial), deck, bottomInset)) ? controller : null;
  } catch (error) {
    controller.dispose();
    if (cancelled()) {
      return null;
    }
    throw error;
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => activeController?.dispose());
}
