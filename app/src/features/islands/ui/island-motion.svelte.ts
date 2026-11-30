// Compositor-only WAAPI transitions operating directly on persistent mounted tab panels (no remount, no state reset).
import { tick } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';
import { SPRING_SAMPLES } from '$lib/spring';
import type { IslandTransition } from '../model';

export type IslandMotionHost = {
  panel(tabId: string): HTMLElement | undefined;
  transition(): IslandTransition;
  width(): number;
};

const SLIDE_DURATION = 280;
const FADE_DURATION = 160;
const SCALE_DURATION = 200;

export class IslandMotion {
  leavingId = $state<string | null>(null);
  private animations: Animation[] = [];
  private generation = 0;

  constructor(private readonly host: IslandMotionHost) {}

  async transition(fromId: string | undefined, toId: string | undefined, direction: 1 | -1) {
    if (!fromId || !toId || fromId === toId) {
      return;
    }
    this.generation++;
    this.stop();
    const mode = this.host.transition();
    if (mode === 'none' || prefersReducedMotion.current) {
      this.leavingId = null;
      return;
    }
    this.leavingId = fromId;
    const run = this.generation;
    await tick();
    if (run !== this.generation) {
      return;
    }
    const outEl = this.host.panel(fromId);
    const inEl = this.host.panel(toId);
    if (!outEl || !inEl) {
      this.leavingId = null;
      return;
    }
    const distance = Math.max(40, Math.min(this.host.width() * 0.24, 140));
    this.animations = this.build(mode, outEl, inEl, direction, distance);
    await Promise.all(this.animations.map((animation) => animation.finished.catch(() => {})));
    if (run !== this.generation) {
      return;
    }
    this.stop();
    this.leavingId = null;
  }

  destroy() {
    this.generation++;
    this.stop();
    this.leavingId = null;
  }

  private stop() {
    for (const animation of this.animations) {
      animation.cancel();
    }
    this.animations = [];
  }

  private build(
    mode: Exclude<IslandTransition, 'none'>,
    outEl: HTMLElement,
    inEl: HTMLElement,
    direction: 1 | -1,
    distance: number,
  ): Animation[] {
    if (mode === 'fade') {
      const opts: KeyframeAnimationOptions = {
        duration: FADE_DURATION,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'none',
      };
      return [
        outEl.animate([{ opacity: 1 }, { opacity: 0 }], opts),
        inEl.animate([{ opacity: 0 }, { opacity: 1 }], opts),
      ];
    }
    if (mode === 'scale') {
      const opts: KeyframeAnimationOptions = {
        duration: SCALE_DURATION,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'none',
      };
      return [
        outEl.animate(
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0.97)' },
          ],
          opts,
        ),
        inEl.animate(
          [
            { opacity: 0, transform: 'scale(1.02)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          opts,
        ),
      ];
    }
    const inFrames = SPRING_SAMPLES.map(({ offset, progress }) => ({
      offset,
      opacity: Math.min(1, offset * 2.8),
      transform: `translate3d(${direction * distance * (1 - progress)}px, 0, 0)`,
    }));
    const outFrames: Keyframe[] = [
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      { opacity: 0, transform: `translate3d(${-direction * distance * 0.45}px, 0, 0)` },
    ];
    return [
      outEl.animate(outFrames, {
        duration: Math.round(SLIDE_DURATION * 0.65),
        easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
        fill: 'none',
      }),
      inEl.animate(inFrames, {
        duration: SLIDE_DURATION,
        fill: 'none',
      }),
    ];
  }
}
