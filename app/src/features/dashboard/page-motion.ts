// Page frame nodes and their settle springs. Animations only move nodes; the pager decides which frames exist.
import { prefersReducedMotion } from 'svelte/motion';
import { springTranslate, springDuration } from '$lib/spring';

const SETTLED_DISTANCE = 0.5;
export const DECK_PINNED_LAYER = '__deck-pinned__';

type Frame = { id: string; offset: number };

export function pageOffset(offset: number) {
  return `translate3d(${Number.isFinite(offset) ? offset : 0}px,0,0)`;
}

type OverlayPose = { offset: number; frameId?: string };

function deckPinnedPose(
  frames: readonly Frame[],
  width: number,
  isApplet: (id: string) => boolean,
): OverlayPose | null {
  const span = Number.isFinite(width) && width > 0 ? width : 1;
  const visible = frames.filter((frame) => Math.abs(frame.offset) < span);
  const visibleDecks = visible.filter((frame) => !isApplet(frame.id));
  if (!visibleDecks.length) {
    return null;
  }
  if (visible.every((frame) => !isApplet(frame.id))) {
    return { offset: 0 };
  }
  let closest = visibleDecks[0];
  for (const frame of visibleDecks) {
    if (Math.abs(frame.offset) < Math.abs(closest.offset)) {
      closest = frame;
    }
  }
  return { offset: closest.offset, frameId: closest.id };
}

/**
 * Offset for deck-only pinned islands: stays stationary at `0` while moving between deck pages,
 * locks pixel-for-pixel to the visible deck page during deck/applet transitions, and hides when no deck is in view.
 */
export function deckPinnedOffset(
  frames: readonly Frame[],
  width: number,
  isApplet: (id: string) => boolean,
): number | null {
  return deckPinnedPose(frames, width, isApplet)?.offset ?? null;
}

/** Appends a synchronized spring entry for the deck-only pinned island overlay when visible. */
export function withDeckPinnedSpring<T extends Frame>(
  frames: readonly T[],
  width: number,
  isApplet: (id: string) => boolean,
  destFor: (frame: T) => number,
): { frames: Frame[]; destination: (frame: Frame) => number } {
  const destinations = new Map(frames.map((frame) => [frame.id, destFor(frame)]));
  const from = deckPinnedPose(frames, width, isApplet);
  if (!from) {
    return { frames: [...frames], destination: (frame) => destinations.get(frame.id) ?? 0 };
  }
  const toFrames = frames.map((frame) => ({
    id: frame.id,
    offset: destinations.get(frame.id) ?? 0,
  }));
  const targetPose = deckPinnedPose(toFrames, width, isApplet);
  let to: number;
  if (targetPose && targetPose.offset === 0) {
    to = 0;
  } else if (from.frameId) {
    // Follow the exact same deck frame back off-screen; never tie-break to a deck on the opposite side.
    to = destinations.get(from.frameId) ?? targetPose?.offset ?? from.offset;
  } else {
    const span = Number.isFinite(width) && width > 0 ? width : 1;
    const sourceDeck = frames.find((frame) => !isApplet(frame.id) && Math.abs(frame.offset) < span);
    to = sourceDeck ? (destinations.get(sourceDeck.id) ?? 0) : (targetPose?.offset ?? 0);
  }
  destinations.set(DECK_PINNED_LAYER, to);
  return {
    frames: [...frames, { id: DECK_PINNED_LAYER, offset: from.offset }],
    destination: (frame) => destinations.get(frame.id) ?? 0,
  };
}

export class PageMotion {
  private readonly nodes = new Map<string, HTMLElement>();
  private animations: Animation[] = [];

  /** Svelte action for a page frame, so settle animations can reach it. */
  register = (node: HTMLElement, id: string) => {
    this.nodes.set(id, node);
    return {
      destroy: () => {
        if (this.nodes.get(id) === node) {
          this.nodes.delete(id);
        }
      },
    };
  };

  /** Direct DOM transform write during a finger drag so pointermove frames skip reactive diffs. */
  setTransform(id: string, offset: number) {
    const node = this.nodes.get(id);
    if (node) {
      node.style.transform = pageOffset(offset);
    }
  }

  /** The rendered pose, including a spring that a new swipe is about to interrupt. */
  offsetOf(id: string) {
    const node = this.nodes.get(id);
    const transform = node ? getComputedStyle(node).transform : 'none';
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
  }

  /** Springs every frame from its offset to `destination(frame)`; resolves when all have finished or were cancelled. */
  async spring<T extends Frame>(frames: readonly T[], destination: (frame: T) => number) {
    if (prefersReducedMotion.current) {
      return;
    }
    this.animations = frames.flatMap((frame) => {
      const node = this.nodes.get(frame.id);
      const to = destination(frame);
      const distance = Math.abs(to - frame.offset);
      if (!node || distance < SETTLED_DISTANCE) {
        return [];
      }
      return [
        springTranslate(
          node,
          { x: frame.offset, y: 0 },
          { x: to, y: 0 },
          {
            duration: springDuration(distance),
            fill: 'both',
          },
        ),
      ];
    });
    await Promise.all(
      this.animations.map((animation) => animation.finished.catch(() => undefined)),
    );
  }

  cancel() {
    for (const animation of this.animations) {
      animation.cancel();
    }
    this.animations = [];
  }
}
