// Synchronous-start WAAPI transitions on persistent mounted tab panels: zero pre-frame flash, zero end-frame snap.
import { tick } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';
import { SPRING_SAMPLES } from '$lib/spring';
import type { IslandTransition } from '../model';

export type IslandMotionHost = {
  panel(tabId: string): HTMLElement | undefined;
  transition(): IslandTransition;
  width(): number;
};

const SLIDE_DURATION = 260;
const FADE_DURATION = 160;
const SCALE_DURATION = 190;

export class IslandMotion {
  leavingId = $state<string | null>(null);
  private animations: Animation[] = [];
  private generation = 0;

  constructor(private readonly host: IslandMotionHost) {}

  /** Starts WAAPI synchronously before paint (call from $effect.pre) so neither layer flashes a raw frame. */
  start(fromId: string | undefined, toId: string | undefined, direction: 1 | -1) {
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
    const outEl = this.host.panel(fromId);
    const inEl = this.host.panel(toId);
    if (!outEl || !inEl) {
      this.leavingId = null;
      return;
    }
    this.leavingId = fromId;
    const run = this.generation;
    const distance = Math.max(36, Math.min(this.host.width() * 0.22, 128));
    this.animations = this.build(mode, outEl, inEl, direction, distance);
    void Promise.all(this.animations.map((animation) => animation.finished.catch(() => {}))).then(
      async () => {
        if (run !== this.generation) {
          return;
        }
        // Hide the leaving layer in the DOM first, then cancel fill:'both' animations so it never flashes back.
        this.leavingId = null;
        await tick();
        if (run !== this.generation) {
          return;
        }
        this.stop();
      },
    );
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
      opacity: Math.min(1, offset * 3),
      transform: `translate3d(${direction * distance * (1 - progress)}px, 0, 0)`,
    }));
    const outFrames: Keyframe[] = [
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      { opacity: 0, transform: `translate3d(${-direction * distance * 0.4}px, 0, 0)` },
    ];
    return [
      outEl.animate(outFrames, {
        duration: SLIDE_DURATION,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      }),
      inEl.animate(inFrames, {
        duration: SLIDE_DURATION,
        fill: 'both',
      }),
    ];
  }
}
