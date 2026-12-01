// Fullscreen and split-screen coverage of the dashboard window. A failed enter or exit puts the previous
// interaction mode, topmost state and rectangle back before the error propagates.
import { setDashboardInteractionMode } from '../../platform/window';
import {
  monitorRect,
  monitorWithLargestIntersection,
  sameGeometry,
  validGeometry,
} from './geometry';
import { splitRect, type SplitSpec } from './split';
import type { ControlledWindow } from './controlled-window';
import type { Geometry, MonitorGeometry } from './geometry';
import type { WindowedBounds } from './windowed-state';

const targetRect = (target: MonitorGeometry, split: SplitSpec | null) =>
  split ? splitRect(target, split) : monitorRect(target);

export class Fullscreen {
  active = false;
  /** The monitor the fullscreen or split window covers, and the rectangle it was given there. */
  monitor: string | null = null;
  private bounds: Geometry | null = null;
  private topmost = true;

  constructor(
    private readonly win: ControlledWindow,
    private readonly windowed: WindowedBounds,
  ) {}

  async enter(
    target: MonitorGeometry,
    screens: MonitorGeometry[],
    current: MonitorGeometry | null,
    split: SplitSpec | null = null,
    topmost = true,
  ) {
    const win = this.win;
    await win.moving(async () => {
      this.windowed.cancelSave();
      const previousTopmost = win.topmost;
      let modeChanged = false;
      try {
        win.step();
        const normal = await win.readBounds();
        win.step();
        const normalMonitor =
          monitorWithLargestIntersection(normal, screens)?.name ?? current?.name ?? target.name;
        await this.windowed.save(normal, normalMonitor);
        win.step();

        await setDashboardInteractionMode(true);
        modeChanged = true;
        await win.win.setMinSize(null);
        win.step();
        await win.setTopmost(topmost);
        const placed = await win.placeIfDifferent(targetRect(target, split));
        win.step();
        this.cover(target, placed, topmost);
        this.active = true;
      } catch (error) {
        if (modeChanged && win.live()) {
          try {
            await setDashboardInteractionMode(this.active);
            if (!this.active) {
              await this.windowed.enforceMinimum();
            }
          } catch (rollbackError) {
            console.warn('could not restore dashboard interaction mode', rollbackError);
          }
        }
        await win.rollbackTopmost(previousTopmost);
        throw error;
      }
    });
  }

  async setTopmost(topmost: boolean) {
    this.topmost = topmost;
    await this.win.setTopmost(topmost);
  }

  /** Moves the fullscreen or split window to another monitor or split rect; false when unusable. */
  async moveTo(target: MonitorGeometry, split: SplitSpec | null = null, topmost = this.topmost) {
    const desired = targetRect(target, split);
    if (!validGeometry(desired)) {
      return false;
    }
    await this.win.moving(async () => {
      this.win.step();
      if (this.monitor !== target.name) {
        await this.windowed.followMonitor(target);
        this.win.step();
      }
      await this.win.setTopmost(topmost);
      const placed = await this.win.placeIfDifferent(desired);
      this.win.step();
      this.cover(target, placed, topmost);
    });
    return true;
  }

  /** Covers the same monitor again, e.g. after its resolution or split region changed. */
  async refit(target: MonitorGeometry, split: SplitSpec | null = null, topmost = this.topmost) {
    await this.win.moving(async () => {
      await this.win.setTopmost(topmost);
      this.cover(target, await this.win.placeIfDifferent(targetRect(target, split)), topmost);
    });
  }

  async exit(target: MonitorGeometry, alwaysOnTop: boolean) {
    const retained = this.windowed.normal;
    if (!retained) {
      throw new Error('No normal dashboard rectangle was retained');
    }
    const targetChanged = target.name !== this.windowed.monitor;
    const desired = this.windowed.fit(retained, target, targetChanged);
    const win = this.win;
    await win.moving(async () => {
      try {
        win.step();
        await this.windowed.setNativeMinimum(target);
        const placed = await win.placeIfDifferent(desired);
        win.step();
        await win.setTopmost(alwaysOnTop);
        await setDashboardInteractionMode(false);
        win.step();
        this.active = false;
        this.bounds = null;
        await this.windowed.saveQuietly(placed, target.name);
      } catch (error) {
        if (win.live()) {
          await this.restore();
        }
        throw error;
      }
    });
  }

  /** Puts the window back over `target` after the OS or a monitor change resized it. */
  async reconcile(target: MonitorGeometry, split: SplitSpec | null = null) {
    const desired = targetRect(target, split);
    if (!validGeometry(desired)) {
      return;
    }
    const actual = await this.win.readBounds();
    if (sameGeometry(actual, desired)) {
      this.cover(target, desired, this.topmost);
      return;
    }
    await this.moveTo(target, split, this.topmost);
  }

  private cover(target: MonitorGeometry, bounds: Geometry, topmost: boolean) {
    this.monitor = target.name;
    this.bounds = bounds;
    this.topmost = topmost;
  }

  /** Rollback for a failed exit: back to locked interaction, topmost and the covered rectangle. */
  private async restore() {
    try {
      await this.win.win.setMinSize(null);
      await setDashboardInteractionMode(true);
    } catch (rollbackError) {
      console.warn('could not restore dashboard fullscreen mode', rollbackError);
    }
    await this.win.rollbackTopmost(this.topmost);
    try {
      if (this.bounds) {
        await this.win.placeIfDifferent(this.bounds);
      }
    } catch (rollbackError) {
      console.warn('could not restore dashboard fullscreen bounds', rollbackError);
    }
  }
}
