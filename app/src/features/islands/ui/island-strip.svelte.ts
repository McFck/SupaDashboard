// Horizontal X-axis tab-strip panning, wheel scrolling, and active-pill tracking for IslandSurface.

const DRAG_THRESHOLD = 8;

type StripPan = {
  pointerId: number;
  startX: number;
  startScroll: number;
  moved: boolean;
  tabId: string | null;
};

export type IslandStripHost = {
  list(): HTMLElement | undefined;
  activeId(): string | undefined;
  selectTab(tabId: string): void;
};

export class IslandTabStrip {
  indicator = $state<{ x: number; w: number; ready: boolean }>({ x: 0, w: 0, ready: false });
  private pan: StripPan | null = null;
  private suppressClickUntil = 0;

  constructor(private readonly host: IslandStripHost) {}

  measure() {
    const list = this.host.list();
    const id = this.host.activeId();
    if (!list || !id) {
      this.indicator = { x: 0, w: 0, ready: false };
      return;
    }
    const button = list.querySelector<HTMLElement>(`[data-island-tab="${CSS.escape(id)}"]`);
    if (!button) {
      this.indicator = { x: 0, w: 0, ready: false };
      return;
    }
    this.indicator = { x: button.offsetLeft, w: button.offsetWidth, ready: true };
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

  pointerDown(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }
    const list = this.host.list();
    if (!list) {
      return;
    }
    event.stopPropagation();
    const tab =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-island-tab]')
        : null;
    this.pan = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScroll: list.scrollLeft,
      moved: false,
      tabId: tab?.dataset.islandTab ?? null,
    };
  }

  pointerMove(event: PointerEvent) {
    const current = this.pan;
    const list = this.host.list();
    if (!current || current.pointerId !== event.pointerId || !list) {
      return;
    }
    const dx = event.clientX - current.startX;
    if (!current.moved && Math.abs(dx) >= DRAG_THRESHOLD && list.scrollWidth > list.clientWidth) {
      current.moved = true;
      try {
        list.setPointerCapture(event.pointerId);
      } catch {
        /* ignore synthetic pointer events without active capture */
      }
    }
    if (current.moved) {
      event.stopPropagation();
      list.scrollLeft = current.startScroll - dx;
    }
  }

  pointerUp(event: PointerEvent) {
    const current = this.pan;
    const list = this.host.list();
    if (!current || current.pointerId !== event.pointerId) {
      return;
    }
    this.pan = null;
    if (list?.hasPointerCapture(current.pointerId)) {
      list.releasePointerCapture(current.pointerId);
    }
    event.stopPropagation();
    if (current.moved) {
      this.suppressClickUntil = performance.now() + 250;
      return;
    }
    if (current.tabId) {
      this.suppressClickUntil = performance.now() + 250;
      this.host.selectTab(current.tabId);
    }
  }

  pointerCancel() {
    const current = this.pan;
    const list = this.host.list();
    this.pan = null;
    if (current && list?.hasPointerCapture(current.pointerId)) {
      list.releasePointerCapture(current.pointerId);
    }
  }

  tabClick(event: MouseEvent, tabId: string) {
    if (performance.now() < this.suppressClickUntil) {
      return;
    }
    if (event.detail === 0 || this.pan === null) {
      this.host.selectTab(tabId);
    }
  }

  wheel(event: WheelEvent) {
    const list = this.host.list();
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
    this.pointerCancel();
  }
}

/** Computes a uniform scale factor (>= 1) so miniature editor previews render at readable tile sizes without overlap. */
export function previewScaleFor(
  bodyWidth: number,
  bodyHeight: number,
  cols: number,
  rows: number,
  gap: number,
  minCell = 104,
): number {
  if (bodyWidth <= 0 || bodyHeight <= 0 || cols <= 0 || rows <= 0) {
    return 1;
  }
  const zoomW = (cols * minCell + (cols + 1) * gap) / bodyWidth;
  const zoomH = (rows * minCell + (rows + 1) * gap) / bodyHeight;
  return Math.max(1, zoomW, zoomH);
}
