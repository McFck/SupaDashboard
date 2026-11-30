// Compositor-only WAAPI tab transitions for island bodies, with spring slide, fade, scale, and interruption safety.
import { tick } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';
import { SPRING_SAMPLES } from '$lib/spring';
import type { IslandTransition } from '../model';

export type IslandMotionHost<T> = {
  incoming(): HTMLElement | undefined;
  outgoing(): HTMLElement | undefined;
  transition(): IslandTransition;
  width(): number;
  onCleanup?: () => void;
};

const SLIDE_DURATION = 300;
const FADE_DURATION = 180;
const SCALE_DURATION = 220;

export class IslandMotion<T extends { key: string }> {
  outgoing = $state<T | null>(null);
  private animations: Animation[] = [];
  private generation = 0;

  constructor(private readonly host: IslandMotionHost<T>) {}

  async show(previous: T | undefined, next: T, direction: 1 | -1) {
    if (!previous || previous.key === next.key) {
      return;
    }
    this.generation++;
    this.stop();
    const mode = this.host.transition();
    if (mode === 'none' || prefersReducedMotion.current) {
      this.outgoing = null;
      return;
    }
    this.outgoing = previous;
    const run = this.generation;
    await tick();
    if (run !== this.generation) {
      return;
    }
    const outEl = this.host.outgoing();
    const inEl = this.host.incoming();
    if (!outEl || !inEl) {
      this.outgoing = null;
      return;
    }
    const distance = Math.max(48, Math.min(this.host.width() * 0.28, 160));
    this.animations = this.build(mode, outEl, inEl, direction, distance);
    await Promise.all(this.animations.map((animation) => animation.finished.catch(() => {})));
    if (run !== this.generation) {
      return;
    }
    this.stop();
    this.outgoing = null;
    this.host.onCleanup?.();
  }

  destroy() {
    this.generation++;
    this.stop();
    this.outgoing = null;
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
        fill: 'both',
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
        fill: 'both',
      };
      return [
        outEl.animate(
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0.96)' },
          ],
          opts,
        ),
        inEl.animate(
          [
            { opacity: 0, transform: 'scale(1.025)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          opts,
        ),
      ];
    }
    const inFrames = SPRING_SAMPLES.map(({ offset, progress }) => ({
      offset,
      opacity: Math.min(1, offset * 2.4),
      transform: `translate3d(${direction * distance * (1 - progress)}px, 0, 0)`,
    }));
    const outFrames: Keyframe[] = [
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      { opacity: 0, transform: `translate3d(${-direction * distance * 0.55}px, 0, 0)` },
    ];
    return [
      outEl.animate(outFrames, {
        duration: Math.round(SLIDE_DURATION * 0.7),
        easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
        fill: 'both',
      }),
      inEl.animate(inFrames, {
        duration: SLIDE_DURATION,
        fill: 'both',
      }),
    ];
  }
}
