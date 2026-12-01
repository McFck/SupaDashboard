// Pointer gesture session for the dashboard pager: classifies presses on drag gaps vs pass-through tiles,
// handles window-drag hold on empty surfaces, resolves horizontal vs vertical intent, and coalesces move frames.
import { SWIPE_INTENT_SLOP, pageSwipeIntent } from './page-swipe';

/** Elements that take their own input; the drag gaps leave them out. */
export const INTERACTIVE =
  '[data-dashboard-tile], button, input, select, textarea, a, [contenteditable], [role="slider"]';

/** Elements that own horizontal input themselves or sit outside the swipeable page area. */
const SWIPE_BLOCKED =
  '[data-swipe-x], [data-pinned-island], [role="tablist"], [role="slider"], input, select, textarea, a, [contenteditable], .dashboard-page-dots';

/** A press on an empty area that does not move becomes a window drag after this delay. */
const WINDOW_DRAG_HOLD_MS = 250;

type Session = {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  latestX: number;
  latestY: number;
  source: 'gap' | 'passthrough';
  mode: 'pending' | 'horizontal' | 'vertical';
  hold?: ReturnType<typeof setTimeout>;
  frame: number | null;
  listeners: AbortController;
};

export type PagerPointerHost = {
  shell(): HTMLElement;
  isBusy(): boolean;
  hasSwipe(): boolean;
  pressMode(): 'none' | 'window' | 'swipe';
  canDragWindow(): boolean;
  startWindowDrag(pointerType: string): void;
  beginSwipe(): void;
  paint(dx: number): void;
  cancel(): void;
  release(dx: number | null): void;
  yielded(): void;
};

export class PagerPointer {
  private session: Session | null = null;

  constructor(private readonly host: PagerPointerHost) {}

  cancelSession() {
    if (this.session) {
      this.clear(this.session);
    }
  }

  pointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Element) || !event.isPrimary || event.button !== 0) {
      return;
    }
    // Gap overlays are absent while pages settle; the actual empty surface can still start a swipe.
    const gap =
      !!target.closest('.dashboard-drag-gap') ||
      (this.host.isBusy() &&
        !this.session &&
        !target.closest(`${INTERACTIVE}, [data-applet-input], .dashboard-page-dots`));
    const passthrough =
      !gap && !!target.closest('.dashboard-page-frame') && !target.closest(SWIPE_BLOCKED);
    if (!gap && !passthrough) {
      return;
    }
    const mode = this.host.pressMode();
    if (mode === 'window' && gap && this.host.canDragWindow()) {
      event.preventDefault();
      this.host.startWindowDrag(event.pointerType);
    }
    if (mode !== 'swipe') {
      return;
    }
    if (gap) {
      event.preventDefault();
    }
    if (this.session) {
      this.host.cancel();
    }
    // Defer beginSwipe() for idle pass-through touches so taps and vertical gestures do zero pager work.
    if (gap || this.host.isBusy()) {
      this.host.beginSwipe();
    }

    const listeners = new AbortController();
    const session: Session = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      latestX: event.clientX,
      latestY: event.clientY,
      source: gap ? 'gap' : 'passthrough',
      mode: 'pending',
      frame: null,
      listeners,
    };
    this.session = session;
    if (gap && this.host.canDragWindow()) {
      session.hold = setTimeout(() => this.dragWindow(session), WINDOW_DRAG_HOLD_MS);
    }
    const capture = { capture: true, signal: listeners.signal };
    window.addEventListener('pointermove', this.onMove, capture);
    window.addEventListener('pointerup', this.onUp, capture);
    window.addEventListener('pointercancel', this.onCancel, capture);
    window.addEventListener('pointerdown', this.onNewPointerDown, capture);
    window.addEventListener('blur', this.onBlur, { signal: listeners.signal });
    this.host.shell().addEventListener('lostpointercapture', this.onLostCapture, {
      signal: listeners.signal,
    });
    if (gap) {
      try {
        this.host.shell().setPointerCapture(event.pointerId);
      } catch {
        // The window capture listeners also complete the pointer session.
      }
    }
  };

  private clear(session: Session, release = true) {
    if (this.session !== session) {
      return false;
    }
    this.session = null;
    clearTimeout(session.hold);
    if (session.frame !== null) {
      cancelAnimationFrame(session.frame);
    }
    session.frame = null;
    session.listeners.abort();
    if (release) {
      try {
        if (this.host.shell().hasPointerCapture(session.pointerId)) {
          this.host.shell().releasePointerCapture(session.pointerId);
        }
      } catch {
        // The window listeners also cover engines without pointer capture.
      }
    }
    return true;
  }

  private dragWindow(session: Session) {
    if (this.session !== session || !this.host.canDragWindow()) {
      return;
    }
    this.clear(session);
    this.host.yielded();
    this.host.startWindowDrag(session.pointerType);
  }

  /** The first decisive movement picks the gesture: horizontal swipes pages, vertical drags or yields. */
  private lockIntent(session: Session, mode: 'horizontal' | 'vertical') {
    clearTimeout(session.hold);
    session.hold = undefined;
    session.mode = mode;
    if (mode === 'vertical') {
      if (session.source === 'passthrough') {
        if (this.clear(session, false) && this.host.hasSwipe()) {
          this.host.release(null);
        }
      } else if (this.host.canDragWindow()) {
        this.dragWindow(session);
      } else {
        this.host.cancel();
      }
      return;
    }
    if (session.source === 'passthrough') {
      if (!this.host.hasSwipe()) {
        const dx = session.latestX - session.startX;
        session.startX += Math.sign(dx) * SWIPE_INTENT_SLOP;
        this.host.beginSwipe();
      }
      try {
        this.host.shell().setPointerCapture(session.pointerId);
      } catch {
        // Window capture listeners still track the horizontal swipe.
      }
    }
    this.host.paint(session.latestX - session.startX);
  }

  private onMove = (event: PointerEvent) => {
    const session = this.session;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    session.latestX = event.clientX;
    session.latestY = event.clientY;
    const dx = session.latestX - session.startX;
    const dy = session.latestY - session.startY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= 1) {
      clearTimeout(session.hold);
      session.hold = undefined;
    }
    if (session.mode === 'pending') {
      const intent = pageSwipeIntent(dx, dy);
      if (intent !== 'pending') {
        this.lockIntent(session, intent);
      }
    }
    if (this.session === session && session.mode === 'horizontal') {
      if (event.cancelable) {
        event.preventDefault();
      }
      session.frame ??= requestAnimationFrame(() => {
        session.frame = null;
        if (this.session === session) {
          this.host.paint(session.latestX - session.startX);
        }
      });
    }
  };

  private onUp = (event: PointerEvent) => {
    const session = this.session;
    if (session?.pointerId === event.pointerId) {
      session.latestX = event.clientX;
      session.latestY = event.clientY;
      this.finish(session, false);
    }
  };

  private onCancel = (event: PointerEvent) => {
    const session = this.session;
    if (session?.pointerId === event.pointerId) {
      this.finish(session, true);
    }
  };

  private onLostCapture = (event: PointerEvent) => {
    const session = this.session;
    if (event.target === this.host.shell() && session?.pointerId === event.pointerId) {
      this.finish(session, true);
    }
  };

  private onBlur = () => {
    this.host.cancel();
  };

  private onNewPointerDown = (event: PointerEvent) => {
    if (this.session && this.session.pointerId !== event.pointerId) {
      this.host.cancel();
    }
  };

  private finish(session: Session, cancelled: boolean) {
    if (session.source === 'passthrough' && session.mode === 'pending') {
      if (this.clear(session, false) && this.host.hasSwipe()) {
        this.host.release(null);
      }
      return;
    }
    const swiped = !cancelled && session.mode === 'horizontal';
    const dx = session.latestX - session.startX;
    if (swiped) {
      this.host.paint(dx);
    }
    this.clear(session);
    this.host.release(swiped ? dx : null);
  }
}
