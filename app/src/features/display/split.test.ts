import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Window } from '@tauri-apps/api/window';
import type { WindowStateStore } from '../../platform/window';
import { VariableStore } from '../automation/variables';
import { PageController } from '../layout/page-controller';
import type { Page } from '../settings/schema';
import type { Geometry, MonitorGeometry } from './geometry';
import { DisplayController } from './display';
import {
  companionRegion,
  oppositeSide,
  parseSplitAction,
  splitRect,
  type ActiveSplit,
  type SplitSide,
} from './split';
import { SplitController } from './split-controller';

const native = vi.hoisted(() => ({
  screens: [] as MonitorGeometry[],
  bounds: { x: 10, y: 10, width: 400, height: 300 } as Geometry,
}));

vi.mock('../../platform/window', () => ({
  connectedMonitors: async () => ({ screens: native.screens, current: null, primary: null }),
  readWindowBounds: async () => native.bounds,
  setDashboardBounds: async (bounds: Geometry) => (native.bounds = bounds),
  setDashboardInteractionMode: async () => {},
  setDashboardMonitor: async () => false,
  dashboardMonitorBlocked: async () => false,
  setDashboardShown: async () => {},
}));

const page = (id: string): Page => ({
  id,
  name: id,
  rows: 3,
  cols: 4,
  size: 100,
  sizing: 'auto',
  gap: 10,
  items: [],
});

describe('split geometry and request validation', () => {
  it('partitions full monitor rects (including taskbar) with zero gap and zero overlap across odd sizes and negative origins', () => {
    const monitors: MonitorGeometry[] = [
      {
        name: 'xeneon',
        position: { x: 0, y: 0 },
        size: { width: 2560, height: 720 },
        workArea: { position: { x: 0, y: 0 }, size: { width: 2560, height: 680 } },
        scaleFactor: 1,
      },
      {
        name: 'odd-left',
        position: { x: -1921, y: -1081 },
        size: { width: 1921, height: 1081 },
        workArea: { position: { x: -1921, y: -1081 }, size: { width: 1921, height: 1041 } },
        scaleFactor: 1.5,
      },
    ];
    for (const monitor of monitors) {
      for (const side of ['left', 'right', 'top', 'bottom'] as SplitSide[]) {
        for (const size of [25, 33, 40, 50, 67, 75]) {
          const dashboard = splitRect(monitor, { side, size });
          const companion = splitRect(monitor, { side: oppositeSide(side), size: 100 - size });
          if (side === 'left' || side === 'right') {
            const left = side === 'left' ? dashboard : companion;
            const right = side === 'right' ? dashboard : companion;
            expect(left.x).toBe(monitor.position.x);
            expect(left.x + left.width).toBe(right.x);
            expect(left.width + right.width).toBe(monitor.size.width);
            expect(left.height).toBe(monitor.size.height);
            expect(right.height).toBe(monitor.size.height);
          } else {
            const top = side === 'top' ? dashboard : companion;
            const bottom = side === 'bottom' ? dashboard : companion;
            expect(top.y).toBe(monitor.position.y);
            expect(top.y + top.height).toBe(bottom.y);
            expect(top.height + bottom.height).toBe(monitor.size.height);
            expect(top.width).toBe(monitor.size.width);
            expect(bottom.width).toBe(monitor.size.width);
          }
        }
      }
    }
  });

  it('rejects malformed split modes, sides and out-of-range sizes', () => {
    for (const bad of [
      { mode: 'float' },
      { mode: 'enter', side: 'center' },
      { mode: 'enter', side: 'right', size: 10 },
      { mode: 'enter', side: 'right', size: 90 },
      { mode: 'enter', side: 'right', size: '50.5' },
      { mode: 'enter', side: 'right', size: 'wide' },
    ]) {
      expect(() => parseSplitAction(bad)).toThrow();
    }
    expect(parseSplitAction({})).toEqual({
      mode: 'toggle',
      spec: { side: 'right', size: 50 },
      page: undefined,
    });
    expect(parseSplitAction({ mode: 'exit', side: 'invalid', size: 999 })).toEqual({
      mode: 'exit',
    });
    expect(companionRegion({ side: 'right', size: 35, monitor: 'M2' })).toEqual({
      display: 'M2',
      position: 'left',
      splitSize: 65,
    });
  });
});

describe('SplitController', () => {
  function fixture() {
    const position = { x: 0, y: 0 };
    const size = { width: 1920, height: 1080 };
    native.screens = [
      {
        name: '\\\\?\\display#edge',
        position,
        size,
        scaleFactor: 1,
        workArea: { position, size },
      },
    ];
    const deck = { pages: [page('home'), page('compact')], activePage: 'home' };
    const variables = new VariableStore();
    variables.define(
      {
        id: 'display.split',
        name: 'Split screen',
        type: 'boolean',
        initialValue: false,
        persistent: false,
        readOnly: true,
        owner: 'core',
      },
      'core',
    );
    const pages = new PageController({
      getDeck: () => deck,
      isOwner: () => true,
      onChange: () => {},
      emitEvent: async () => {},
      onEventFailure: () => {},
    });
    let live: ActiveSplit | null = null;
    const applyDisplay = vi.fn(async (spec) => {
      live = spec ? { ...spec, monitor: '\\\\?\\display#edge' } : null;
      return live;
    });
    const runApp = vi.fn(async () => {});
    const releaseSplitTopmost = vi.fn(async () => {});
    const controller = new SplitController({
      isOwner: () => true,
      pages,
      getPages: () => deck.pages,
      variables,
      applyDisplay,
      readDisplaySplit: () => live,
      runApp,
      releaseSplitTopmost,
    });
    return { deck, variables, pages, applyDisplay, runApp, releaseSplitTopmost, controller };
  }

  it('toggles split on and off, switches sides cleanly, syncs display.split and restores the prior page', async () => {
    const { variables, pages, controller } = fixture();
    await controller.run({ mode: 'toggle', side: 'right', size: '35', page: 'compact' });
    expect(variables.getValue('display.split')).toBe(true);
    expect(pages.activePage).toBe('compact');
    expect(controller.active()).toEqual({
      side: 'right',
      size: 35,
      monitor: '\\\\?\\display#edge',
    });

    // Toggling a different side/size switches directly without losing the original return page.
    await controller.run({ mode: 'toggle', side: 'left', size: '50' });
    expect(variables.getValue('display.split')).toBe(true);
    expect(controller.active()).toEqual({ side: 'left', size: 50, monitor: '\\\\?\\display#edge' });

    // Pressing the matching toggle again exits split and returns to the original page.
    await controller.run({ mode: 'toggle', side: 'left', size: '50' });
    expect(variables.getValue('display.split')).toBe(false);
    expect(controller.active()).toBeNull();
    expect(pages.activePage).toBe('home');
  });

  it('clears companion topmost even when a split snap is still retrying', async () => {
    const { controller, runApp, releaseSplitTopmost } = fixture();
    let finishSnap = () => {};
    const pendingSnap = new Promise<void>((resolve) => {
      finishSnap = resolve;
    });
    let topmost = false;
    runApp.mockImplementationOnce(async () => {
      await pendingSnap;
      topmost = true;
    });
    releaseSplitTopmost.mockImplementationOnce(async () => {
      topmost = false;
    });

    await controller.run({ mode: 'enter', side: 'right', size: '40' });
    const snap = controller.runAppBeside('open', { app: 'aumid:Browser', position: 'beside' });
    const exit = controller.run({ mode: 'exit' });
    // Let exit finish if it can run while the native snap is still pending.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    finishSnap();
    await Promise.all([snap, exit]);

    expect(topmost).toBe(false);
  });

  it('lets the dashboard leave split mode when its browser companion is offline', async () => {
    const { controller, pages, variables } = fixture();
    let detached = false;
    const target = {
      id: 'tab',
      prepare: vi.fn(async () => {}),
      place: async () => {
        detached = true;
      },
      restore: vi.fn(async () => {
        detached = false;
      }),
    };
    target.restore.mockRejectedValueOnce(new Error('Browser offline'));

    await controller.run({ page: 'compact' }, undefined, target);
    expect(detached).toBe(true);
    target.prepare.mockRejectedValue(new Error('Browser offline'));
    await expect(controller.run({}, undefined, target)).rejects.toThrow('Browser offline');
    expect(variables.getValue('display.split')).toBe(false);
    expect(detached).toBe(true);
    expect(pages.activePage).toBe('home');

    await expect(controller.run({}, undefined, target)).rejects.toThrow('Browser offline');
    expect(variables.getValue('display.split')).toBe(false);
    await expect(controller.run({ mode: 'enter' })).resolves.toBeUndefined();
  });

  it('reports the original placement failure when plugin cleanup also fails', async () => {
    const { controller, variables } = fixture();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(
        controller.run({}, undefined, {
          id: 'tab',
          prepare: async () => {},
          place: async () => {
            throw new Error('Could not place tab');
          },
          restore: vi.fn().mockRejectedValueOnce(new Error('Browser offline')),
        }),
      ).rejects.toThrow('Could not place tab');
      expect(variables.getValue('display.split')).toBe(false);
      await expect(controller.run({ mode: 'exit' })).resolves.toBeUndefined();
    } finally {
      warn.mockRestore();
    }
  });

  it('ignores a deleted return page on exit instead of throwing', async () => {
    const { deck, pages, controller } = fixture();
    await controller.run({ mode: 'enter', side: 'right', size: '40', page: 'compact' });
    deck.pages = [deck.pages[1]];
    await controller.run({ mode: 'exit' });
    expect(pages.activePage).toBe('compact');
    expect(controller.active()).toBeNull();
  });

  it('ignores island mini-pages and leaves state clean when native split placement fails', async () => {
    const { deck, pages, variables, applyDisplay, controller } = fixture();
    deck.pages.push({ ...page('island-tab'), island: true });
    await controller.run({ mode: 'enter', side: 'right', size: '40', page: 'island-tab' });
    expect(pages.activePage).toBe('home');
    await controller.run({ mode: 'exit' });

    applyDisplay.mockResolvedValueOnce(null);
    await expect(
      controller.run({ mode: 'enter', side: 'right', size: '40', page: 'compact' }),
    ).rejects.toThrow('Could not split dashboard');
    expect(controller.active()).toBeNull();
    expect(variables.getValue('display.split')).toBe(false);
    expect(pages.activePage).toBe('home');
  });

  it('snaps a chosen companion app beside the dashboard, switches apps without exiting split, and rolls back on failure', async () => {
    const { pages, variables, applyDisplay, runApp, releaseSplitTopmost, controller } = fixture();

    // Invalid companion app/window selection fails before moving the dashboard.
    await expect(
      controller.run({ mode: 'toggle', side: 'right', size: '35', app: 'not-an-app' }),
    ).rejects.toThrow('Choose an app');
    await expect(
      controller.run({
        mode: 'toggle',
        side: 'right',
        size: '35',
        app: 'exe:C:/Apps/Brave.exe',
        windows: 'window',
        window: '',
      }),
    ).rejects.toThrow('Choose a window');
    expect(applyDisplay).not.toHaveBeenCalled();

    // Entering split with an app snaps it into the opposite companion region.
    await controller.run({
      mode: 'toggle',
      side: 'right',
      size: '35',
      page: 'compact',
      app: 'exe:C:/Apps/Brave.exe',
      windows: 'title',
      title: 'Docs',
    });
    expect(runApp).toHaveBeenLastCalledWith({
      op: 'focus',
      app: 'exe:C:/Apps/Brave.exe',
      windows: 'title',
      title: 'Docs',
      display: '\\\\?\\display#edge',
      position: 'left',
      splitSize: 65,
    });
    expect(variables.getValue('display.split')).toBe(true);
    expect(pages.activePage).toBe('compact');

    // Toggling the same side/size with a different app replaces the companion instead of exiting split.
    await controller.run({
      mode: 'toggle',
      side: 'right',
      size: '35',
      app: 'aumid:Discord',
    });
    expect(runApp).toHaveBeenLastCalledWith({
      op: 'focus',
      app: 'aumid:Discord',
      windows: 'all',
      title: '',
      display: '\\\\?\\display#edge',
      position: 'left',
      splitSize: 65,
    });
    expect(variables.getValue('display.split')).toBe(true);

    // Toggling the same app again exits split and restores the dashboard and return page.
    await controller.run({
      mode: 'toggle',
      side: 'right',
      size: '35',
      app: 'aumid:Discord',
    });
    expect(controller.active()).toBeNull();
    expect(variables.getValue('display.split')).toBe(false);
    expect(pages.activePage).toBe('home');
    expect(releaseSplitTopmost).toHaveBeenCalledTimes(1);

    // Failing to snap the companion app on initial split rolls the dashboard back cleanly.
    runApp.mockRejectedValueOnce(new Error('No matching window for Brave'));
    await expect(
      controller.run({
        mode: 'toggle',
        side: 'right',
        size: '35',
        page: 'compact',
        app: 'exe:C:/Apps/Brave.exe',
      }),
    ).rejects.toThrow('No matching window for Brave');
    expect(controller.active()).toBeNull();
    expect(variables.getValue('display.split')).toBe(false);
    expect(pages.activePage).toBe('home');
    expect(releaseSplitTopmost).toHaveBeenCalledTimes(2);
  });
});

describe('DisplayController split transitions', () => {
  let controller: DisplayController;
  beforeEach(() => {
    native.screens = [
      {
        name: 'screen',
        position: { x: 0, y: 0 },
        size: { width: 1920, height: 1080 },
        workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } },
        scaleFactor: 1.5,
      },
    ];
    native.bounds = { x: 50, y: 50, width: 600, height: 400 };
  });
  afterEach(() => controller?.dispose());

  it('enters and exits split from windowed and fullscreen modes without overwriting saved windowed bounds', async () => {
    const setMinSize = vi.fn(async () => {});
    const setAlwaysOnTop = vi.fn(async () => {});
    const win = {
      isAlwaysOnTop: async () => false,
      setAlwaysOnTop,
      setMinSize,
      scaleFactor: async () => 1.5,
      onMoved: async () => () => {},
      onResized: async () => () => {},
      onScaleChanged: async () => () => {},
    } as unknown as Window;
    const stored: Record<string, unknown> = {};
    const store = {
      get: async (key: string) =>
        key === 'dashboard' ? { x: 50, y: 50, width: 600, height: 400 } : stored[key],
      set: async (key: string, value: unknown) => {
        stored[key] = value;
      },
    } as unknown as WindowStateStore;
    const lockedStates: boolean[] = [];
    controller = new DisplayController(
      win,
      store,
      () => false,
      (locked) => lockedStates.push(locked),
    );
    const deck = { cols: 6, rows: 3, size: 112, gap: 14 } as Page;
    const base = { monitor: null, fullscreen: false, alwaysOnTop: false };
    await controller.start(base, deck, 34);
    const remembered = { ...native.bounds };

    // Windowed -> Split: unlocks minSize, places in right 40% of full monitor (covering taskbar), keeps saved windowed bounds untouched.
    const entered = await controller.setSplit({ side: 'right', size: 40 });
    expect(entered).toEqual({ side: 'right', size: 40, monitor: 'screen' });
    expect(setMinSize).toHaveBeenLastCalledWith(null);
    expect(setAlwaysOnTop).toHaveBeenLastCalledWith(true);
    expect(native.bounds).toEqual({ x: 1152, y: 0, width: 768, height: 1080 });
    expect(stored.dashboard).toEqual(remembered);
    expect(lockedStates.at(-1)).toBe(true);

    // Split -> Windowed: restores exact remembered windowed bounds and grid minimum.
    expect(await controller.setSplit(null)).toBeNull();
    expect(native.bounds).toEqual(remembered);
    expect(setMinSize).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 579, height: 351 }),
    );
    expect(lockedStates.at(-1)).toBe(false);

    // Fullscreen -> Split -> Fullscreen -> Windowed keeps original windowed bounds intact.
    await controller.request({ ...base, fullscreen: true });
    expect(native.bounds).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    await controller.setSplit({ side: 'left', size: 30 });
    expect(native.bounds).toEqual({ x: 0, y: 0, width: 576, height: 1080 });
    // Settings updates while split preserve the active runtime split.
    await controller.request({ ...base, fullscreen: true, alwaysOnTop: true });
    expect(native.bounds).toEqual({ x: 0, y: 0, width: 576, height: 1080 });
    await controller.setSplit(null);
    expect(native.bounds).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    await controller.request(base);
    expect(native.bounds).toEqual(remembered);
  });
});
