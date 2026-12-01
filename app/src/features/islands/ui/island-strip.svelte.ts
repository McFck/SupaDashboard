// Horizontal X-axis tab-strip panning, wheel scrolling, header swipe, and active-pill tracking for IslandHeader.

const DRAG_THRESHOLD = 8;
const HEADER_SWIPE_THRESHOLD = 44;

type StripGesture =
  | { kind: 'idle' }
  | {
      kind: 'press';
      pointerId: number;
      startX: number;
      startY: number;
      startScroll: number;
      tabId: string | null;
    }
  | { kind: 'pan'; pointerId: number; startX: number; startScroll: number };

type HeaderSwipe = { pointerId: number; x: number; y: number };

export type IslandStripHost = {
  selectTab(tabId: string): void;
  stepTab(direction: 'next' | 'prev'): void;
  canStep(): boolean;
};

function tabIdFromTarget(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) {
    return null;
  }
  return target.closest<HTMLElement>('[data-island-tab]')?.dataset.islandTab ?? null;
}

export class IslandTabStrip {
  indicator = $state<{ x: number; w: number } | null>(null);
  animate = $state(false);
  private listEl: HTMLElement | undefined;
  private resizeObserver: ResizeObserver | undefined;
  private gesture: StripGesture = { kind: 'idle' };
  private headerSwipe: HeaderSwipe | null = null;
  private suppressNextClick = false;

  constructor(private readonly host: IslandStripHost) {}

  /** Svelte action attaching the tablist element and its ResizeObserver. */
  attachList = (node: HTMLElement) => {
    this.detachList();
    this.listEl = node;
    const observer = new ResizeObserver(() => this.measure(false));
    observer.observe(node);
    this.resizeObserver = observer;
    this.measure(false);
    return {
      destroy: () => {
        if (this.listEl === node) {
          this.detachList();
        }
      },
    };
  };

  measure(animate = false) {
    const list = this.listEl;
    // ResizeObserver can still run while a dock is animating out and its reactive state is paused.
    const button = list?.querySelector<HTMLElement>('[data-island-tab][aria-selected="true"]');
    if (!list || !button) {
      this.animate = false;
      this.indicator = null;
      return;
    }
    this.animate = animate;
    this.indicator = { x: button.offsetLeft, w: button.offsetWidth };
    this.scrollIntoView(list, button);
  }

  private scrollIntoView(list: HTMLElement, button: HTMLElement) {
    if (list.scrollWidth <= list.clientWidth) {
      return;
    }
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    if (left < list.scrollLeft) {
      list.scrollLeft = Math.max(0, left - 4);
    } else if (right > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = Math.min(list.scrollWidth - list.clientWidth, right - list.clientWidth + 4);
    }
  }

  headerPointerDown(event: PointerEvent) {
    if (event.button !== 0 || !this.host.canStep()) {
      return;
    }
    if (event.target instanceof Element && event.target.closest('[role="tablist"]')) {
      return;
    }
    this.headerSwipe = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }

  headerPointerUp(event: PointerEvent) {
    const swipe = this.headerSwipe;
    if (!swipe || swipe.pointerId !== event.pointerId) {
      return;
    }
    this.headerSwipe = null;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    if (
      Math.abs(dx) >= HEADER_SWIPE_THRESHOLD &&
      Math.abs(dy) < 28 &&
      Math.abs(dx) > Math.abs(dy) * 2
    ) {
      this.host.stepTab(dx < 0 ? 'next' : 'prev');
    }
  }

  headerPointerCancel() {
    this.headerSwipe = null;
  }

  pointerDown(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }
    const list = this.listEl;
    if (!list) {
      return;
    }
    event.stopPropagation();
    this.suppressNextClick = false;
    this.gesture = {
      kind: 'press',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScroll: list.scrollLeft,
      tabId: tabIdFromTarget(event.target),
    };
  }

  pointerMove(event: PointerEvent) {
    const current = this.gesture;
    const list = this.listEl;
    if (current.kind === 'idle' || current.pointerId !== event.pointerId || !list) {
      return;
    }
    const dx = event.clientX - current.startX;
    if (
      current.kind === 'press' &&
      Math.abs(dx) >= DRAG_THRESHOLD &&
      list.scrollWidth > list.clientWidth
    ) {
      this.gesture = {
        kind: 'pan',
        pointerId: current.pointerId,
        startX: current.startX,
        startScroll: current.startScroll,
      };
      try {
        list.setPointerCapture(event.pointerId);
      } catch {
        /* ignore synthetic pointer events without active capture */
      }
    }
    if (this.gesture.kind === 'pan') {
      event.stopPropagation();
      list.scrollLeft = this.gesture.startScroll - dx;
    }
  }

  pointerUp(event: PointerEvent) {
    const current = this.gesture;
    const list = this.listEl;
    if (current.kind === 'idle' || current.pointerId !== event.pointerId) {
      return;
    }
    this.gesture = { kind: 'idle' };
    if (list?.hasPointerCapture(current.pointerId)) {
      list.releasePointerCapture(current.pointerId);
    }
    event.stopPropagation();
    if (current.kind === 'pan') {
      this.suppressNextClick = true;
      return;
    }
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    const releasedTab = tabIdFromTarget(event.target);
    if (
      current.tabId &&
      releasedTab === current.tabId &&
      Math.abs(dx) < DRAG_THRESHOLD &&
      Math.abs(dy) < DRAG_THRESHOLD
    ) {
      this.suppressNextClick = true;
      this.host.selectTab(current.tabId);
    } else if (Math.abs(dx) >= DRAG_THRESHOLD || Math.abs(dy) >= DRAG_THRESHOLD) {
      this.suppressNextClick = true;
    }
  }

  pointerCancel() {
    const current = this.gesture;
    const list = this.listEl;
    this.gesture = { kind: 'idle' };
    if (current.kind !== 'idle' && list?.hasPointerCapture(current.pointerId)) {
      list.releasePointerCapture(current.pointerId);
    }
  }

  tabClick(event: MouseEvent, tabId: string) {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      return;
    }
    if (event.detail === 0 || this.gesture.kind === 'idle') {
      this.host.selectTab(tabId);
    }
  }

  wheel(event: WheelEvent) {
    const list = this.listEl;
    if (!list || list.scrollWidth <= list.clientWidth) {
      return;
    }
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (delta === 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    list.scrollLeft += delta;
  }

  destroy() {
    this.headerSwipe = null;
    this.pointerCancel();
    this.detachList();
  }

  private detachList() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.listEl = undefined;
  }
}
