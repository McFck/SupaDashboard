// Page coordination for the dashboard: which pages are framed where, a released swipe turned into a page request
// and a settle, and reconciliation when the page changes for any other reason (dots, actions, another window).
import { tick } from 'svelte';
import type { Page } from '../settings/schema';
import {
  DECK_PINNED_LAYER,
  PageMotion,
  deckPinnedOffset,
  withDeckPinnedSpring,
} from './page-motion';
import {
  pageDistance,
  pageSwipe,
  restingFrames,
  swipeFrames,
  swipeStepWidth,
  type PagerFrame,
  type PageStride,
} from './page-swipe';
import { PagerPointer } from './pager-pointer';

type OverlayMode = 'hidden' | 'docked' | 'moving';

const overlayModeOf = (offset: number | null): OverlayMode =>
  offset === null ? 'hidden' : offset === 0 ? 'docked' : 'moving';

/** The pages one swipe works on, from the press until its settle ends; `generation` invalidates it. */
type Swipe = {
  sourceId: string;
  sourceIndex: number;
  order: string[];
  key: string;
  width: number;
  stride: PageStride;
  isApplet: (id: string) => boolean;
  liveFrames: PagerFrame[];
  overlayMode: OverlayMode;
  offset: number;
  side: number;
  generation: number;
};

export type PagerHost = {
  shell(): HTMLElement;
  /** Viewport whose width defines page slide distance; defaults to `shell()`. */
  viewport?: () => HTMLElement | undefined;
  /** Unobstructed width between deck-only pinned docks; Deck-to-Deck swipes step by this width. */
  deckWidth?: () => number;
  pages(): Page[];
  pageId(): string;
  fullscreen(): boolean;
  /** The window can be moved by dragging (native and not fullscreen). */
  canDragWindow(): boolean;
  startWindowDrag(pointerType: string): void;
  requestPage(pageId: string): Promise<boolean>;
  /** Pages finished moving: the drag areas must be observed and measured again. */
  onSettled(): void;
  /** Pages moved or a session ended: the drag areas must be measured again. */
  onChanged(): void;
};

// Each page's applet belongs to the order, so changing one re-frames the pages. Keying on the shown page's
// applet instead made a swipe onto a page with another applet look like an outside change and snap.
const pageOrderKey = (pages: readonly Page[]) =>
  pages.map((page) => `${page.id}\u0001${page.applet ?? ''}`).join('\u0000');

export class Pager {
  frames = $state<PagerFrame[]>([]);
  /** A swipe or its settle animation is running. */
  busy = $state(false);
  readonly motion = new PageMotion();
  private readonly pointer: PagerPointer;
  private swipe: Swipe | null = null;
  private generation = 0;
  private expected: string | null = null;
  private tracked = '';

  constructor(private readonly host: PagerHost) {
    this.pointer = new PagerPointer({
      shell: () => this.host.shell(),
      isBusy: () => this.busy,
      hasSwipe: () => this.swipe !== null,
      pressMode: () => this.pressMode(),
      canDragWindow: () => this.host.canDragWindow(),
      startWindowDrag: (pointerType) => this.host.startWindowDrag(pointerType),
      beginSwipe: () => this.begin(),
      paint: (dx) => this.paint(dx),
      cancel: () => this.cancelToCurrent(),
      release: (dx) => {
        void this.release(dx);
      },
      yielded: () => this.yielded(),
    });
  }

  get pointerDown() {
    return this.pointer.pointerDown;
  }

  start() {
    this.frames = this.activeFrames(this.host.pageId());
    this.tracked = this.currentState(this.host.pageId());
  }

  destroy() {
    this.cancelToCurrent();
  }

  /** Called whenever the shown page, page order, applet or fullscreen may have changed. */
  reconcile(pageId: string) {
    const current = this.currentState(pageId);
    const expected = this.expected;
    if (expected && expected === current) {
      this.tracked = current;
      this.expected = null;
      return;
    }
    if (this.tracked !== current) {
      this.tracked = current;
      this.cancelToCurrent(pageId);
    }
  }

  resize() {
    if (this.busy) {
      this.cancelToCurrent();
    } else {
      this.frames = this.activeFrames();
    }
    this.host.onChanged();
  }

  private cancelToCurrent(pageId = this.host.pageId()) {
    this.pointer.cancelSession();
    this.generation++;
    this.motion.cancel();
    this.swipe = null;
    this.expected = null;
    this.frames = this.activeFrames(pageId);
    this.busy = false;
    this.host.onChanged();
  }

  private pressMode(): 'none' | 'window' | 'swipe' {
    const pages = this.host.pages();
    const pageId = this.host.pageId();
    if (!pages.some((candidate) => candidate.id === pageId)) {
      return 'none';
    }
    if (pages.length <= 1) {
      return 'window';
    }
    return 'swipe';
  }

  private viewportWidth() {
    return (this.host.viewport?.() ?? this.host.shell()).getBoundingClientRect().width;
  }

  private pageGeometry(pages: readonly Page[]) {
    const width = this.viewportWidth();
    const rawDeck = this.host.deckWidth?.() ?? width;
    const deckWidth = Number.isFinite(rawDeck) && rawDeck > 0 && rawDeck < width ? rawDeck : width;
    const applets = new Set(pages.filter((page) => Boolean(page.applet)).map((page) => page.id));
    const isApplet = (id: string) => applets.has(id);
    const stride: PageStride = (fromId, toId) =>
      !isApplet(fromId) && !isApplet(toId) ? deckWidth : width;
    return { width, isApplet, stride };
  }

  private begin() {
    const pages = this.host.pages();
    const order = pages.map((candidate) => candidate.id);
    const sourceId = this.host.pageId();
    const offset = this.busy ? this.motion.offsetOf(sourceId) : 0;
    const { width, isApplet, stride } = this.pageGeometry(pages);
    this.motion.cancel();
    const overlayMode = overlayModeOf(deckPinnedOffset(this.frames, width, isApplet));
    this.swipe = {
      sourceId,
      sourceIndex: order.indexOf(sourceId),
      order,
      key: this.currentState(sourceId),
      width,
      stride,
      isApplet,
      liveFrames: this.frames,
      overlayMode,
      offset,
      side: 0,
      generation: ++this.generation,
    };
    this.busy = true;
    this.paint(0);
  }

  private currentState(pageId: string) {
    return JSON.stringify([pageId, pageOrderKey(this.host.pages()), this.host.fullscreen()]);
  }

  private activeFrames(pageId = this.host.pageId()) {
    const pages = this.host.pages();
    const order = pages.map((candidate) => candidate.id);
    return restingFrames(order, pageId, this.pageGeometry(pages).stride);
  }

  private paint(dx: number) {
    const swipe = this.swipe;
    if (!swipe) {
      return;
    }
    const { frames, side } = swipeFrames(
      swipe.order,
      swipe.sourceIndex,
      swipe.stride,
      swipe.offset + dx,
    );
    swipe.side = side;
    swipe.liveFrames = frames;
    const overlayOffset = deckPinnedOffset(frames, swipe.width, swipe.isApplet);
    const nextOverlayMode = overlayModeOf(overlayOffset);
    for (const frame of frames) {
      this.motion.setTransform(frame.id, frame.offset);
    }
    if (overlayOffset !== null) {
      this.motion.setTransform(DECK_PINNED_LAYER, overlayOffset);
    }
    const structureChanged =
      frames.length !== this.frames.length ||
      frames.some(
        (frame, index) =>
          frame.id !== this.frames[index]?.id ||
          frame.mediaVisible !== this.frames[index]?.mediaVisible ||
          frame.active !== this.frames[index]?.active,
      );
    if (structureChanged || nextOverlayMode !== swipe.overlayMode) {
      swipe.overlayMode = nextOverlayMode;
      this.frames = frames;
    }
  }

  /** Asks the runtime for the page a released swipe points at, then springs to whatever page is shown. */
  private async release(dx: number | null) {
    const swipe = this.swipe;
    if (!swipe) {
      return;
    }
    const now = this.currentState(this.host.pageId());
    const valid = dx !== null && now === swipe.key && this.generation === swipe.generation;
    if (!valid) {
      if (this.generation === swipe.generation) {
        void this.settle(swipe, swipe.sourceId);
      }
      return;
    }

    const total = swipe.offset + dx;
    const stepWidth = swipeStepWidth(swipe.order, swipe.sourceIndex, swipe.stride, total);
    const { targetIndex } = pageSwipe(total, stepWidth, swipe.sourceIndex, swipe.order.length);
    const targetId = swipe.order[targetIndex] ?? swipe.sourceId;
    let accepted = targetId === swipe.sourceId;
    if (!accepted) {
      this.expected = this.currentState(targetId);
      try {
        accepted = await this.host.requestPage(targetId);
      } catch {
        accepted = false;
      }
    }
    await tick();
    if (this.generation !== swipe.generation) {
      return;
    }
    const shown = this.host.pageId();
    if (accepted && shown === targetId) {
      void this.settle(swipe, targetId);
      return;
    }
    this.expected = null;
    if (shown !== swipe.sourceId) {
      this.cancelToCurrent();
    } else {
      void this.settle(swipe, swipe.sourceId);
    }
  }

  /** Springs the visible frames so `targetId` ends centred, then parks its neighbours again. */
  private async settle(swipe: Swipe, targetId: string) {
    const pages = this.host.pages();
    const targetIndex = pages.findIndex((candidate) => candidate.id === targetId);
    const sourceIndex = pages.findIndex((candidate) => candidate.id === swipe.sourceId);
    if (targetIndex < 0 || sourceIndex < 0 || Math.abs(targetIndex - sourceIndex) > 1) {
      this.cancelToCurrent();
      return;
    }
    const side = Math.sign(targetIndex - sourceIndex) || swipe.side;
    const frames = swipe.liveFrames.map((frame) => ({
      ...frame,
      active: frame.id === targetId,
      mediaVisible: frame.id === targetId || frame.id === swipe.sourceId,
    }));
    if (!frames.some((frame) => frame.id === targetId)) {
      const distance = pageDistance(swipe.order, swipe.sourceIndex, targetIndex, swipe.stride);
      frames.push({
        id: targetId,
        offset: distance || side * swipe.width,
        active: true,
        mediaVisible: true,
      });
    }
    this.frames = frames;
    await tick();
    if (this.generation !== swipe.generation) {
      return;
    }

    // Every frame ends at its cumulative stride distance from the target so all pages move as one rigid strip.
    const order = pages.map((candidate) => candidate.id);
    const synced = withDeckPinnedSpring(frames, swipe.width, swipe.isApplet, (frame) => {
      const index = order.indexOf(frame.id);
      return index < 0 ? side * swipe.width : pageDistance(order, targetIndex, index, swipe.stride);
    });
    await this.motion.spring(synced.frames, synced.destination);
    if (this.generation !== swipe.generation) {
      return;
    }

    this.frames = this.activeFrames(targetId);
    await tick();
    if (this.generation !== swipe.generation) {
      return;
    }
    this.motion.cancel();
    this.swipe = null;
    this.busy = false;
    this.expected = null;
    this.host.onSettled();
  }

  private yielded() {
    const sourceId = this.swipe?.sourceId;
    this.swipe = null;
    this.busy = false;
    this.frames = this.activeFrames(sourceId);
    this.host.onChanged();
  }
}
