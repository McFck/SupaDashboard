// The transparent dashboard is dragged by its empty areas. This measures them: the shell minus every widget,
// control and chrome element, recomputed whenever any of those moves or resizes.
import { complementRectangles } from './gap-geometry';
import type { Geometry } from '../display/geometry';
import { INTERACTIVE } from './pager-pointer';

const EXCLUDED = `[data-applet-input], .tile, ${INTERACTIVE}`;
const CHROME =
  '.dashboard-page-dots, .dashboard-page-dots button, [data-resize-handle], [data-pinned-island]';
const OBSERVED_ATTRIBUTES = [
  'data-visible-page',
  'data-applet-input',
  'aria-hidden',
  'inert',
  'style',
];

function inputSurfaces(root: HTMLElement) {
  // The tile owns its input footprint. A clipped scroller's buttons can have boxes far outside it.
  return [...root.querySelectorAll(EXCLUDED)].filter(
    (node) => !node.parentElement?.closest('[data-dashboard-tile]'),
  );
}

export class DragGaps {
  rects = $state<Geometry[]>([]);
  private frame = 0;
  private readonly resizeObserver: ResizeObserver;
  private readonly mutationObserver: MutationObserver;
  private observed = new Set<Element>();
  private destroyed = false;

  constructor(
    private readonly shell: HTMLElement,
    private readonly pageHost: HTMLElement,
    /** While pages slide, the gaps would be stale; none are offered. */
    private readonly busy: () => boolean,
  ) {
    this.resizeObserver = new ResizeObserver(() => this.schedule());
    this.resizeObserver.observe(shell);
    this.mutationObserver = new MutationObserver((mutations) => {
      // Style written inside a tile (a scroller's transform, a progress bar) never moves the tile's own box, and
      // re-measuring on it cost a forced layout of the whole page on every animation frame.
      if (this.busy() || mutations.every(insideTileStyle)) {
        return;
      }
      this.observeNodes();
      this.schedule();
    });
    this.mutationObserver.observe(pageHost, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: OBSERVED_ATTRIBUTES,
    });
    this.observeNodes();
    this.schedule();
  }

  /** Measures on the next animation frame; repeated calls in one frame measure once. */
  schedule() {
    if (this.frame || this.destroyed || this.busy()) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.measure();
    });
  }

  /** Watches the visible page's interactive elements, which can resize without a DOM mutation. */
  observeNodes() {
    if (this.destroyed || this.busy()) {
      return;
    }
    const appletRoot = this.visibleAppletRoot();
    const next = new Set<Element>([
      ...(appletRoot ? [appletRoot] : []),
      ...this.shell.ownerDocument.querySelectorAll(CHROME),
    ]);
    if (appletRoot) {
      inputSurfaces(appletRoot).forEach((node) => next.add(node));
    }
    for (const node of this.observed) {
      if (!next.has(node)) {
        this.resizeObserver.unobserve(node);
      }
    }
    for (const node of next) {
      if (!this.observed.has(node)) {
        this.resizeObserver.observe(node);
      }
    }
    this.observed = next;
  }

  destroy() {
    this.destroyed = true;
    if (this.frame) {
      cancelAnimationFrame(this.frame);
    }
    this.resizeObserver.disconnect();
    this.mutationObserver.disconnect();
    this.observed.clear();
  }

  private visibleAppletRoot() {
    return this.pageHost.querySelector<HTMLElement>('[data-visible-page="true"]');
  }

  private measure() {
    const appletRoot = this.visibleAppletRoot();
    if (!appletRoot || this.busy()) {
      this.rects = [];
      return;
    }
    const surface = this.shell.getBoundingClientRect();
    const excluded: Geometry[] = [];
    const exclude = (node: Element) => {
      const rect = visibleRect(node, appletRoot, surface);
      if (rect && !excluded.some((outer) => contains(outer, rect))) {
        excluded.push(rect);
      }
    };
    inputSurfaces(appletRoot).forEach(exclude);
    // The resize grips sit outside the shell (its rounded clip would cut the corners), so look document-wide.
    this.shell.ownerDocument.querySelectorAll(CHROME).forEach(exclude);
    this.rects = complementRectangles(
      surface.width,
      surface.height,
      excluded,
      window.devicePixelRatio || 1,
    );
  }
}

/** The node's box relative to the shell, or null when it is hidden and takes no input. */
function visibleRect(node: Element, appletRoot: HTMLElement, surface: DOMRect): Geometry | null {
  if (node.closest('[data-applet-input="ui"][aria-hidden="true"]')) {
    return null;
  }
  // Opening overlays start their opacity transition at zero; their logical state already owns pointer input.
  const appletSurface = node.matches(
    '[data-applet-input="scene"], [data-applet-input="slot"], [data-applet-input="ui"][aria-hidden="false"]',
  );
  for (
    let current: Element | null = node;
    current && current !== appletRoot.parentElement;
    current = current.parentElement
  ) {
    const style = getComputedStyle(current);
    const transparent = !appletSurface && Number(style.opacity) === 0;
    if (style.display === 'none' || style.visibility === 'hidden' || transparent) {
      return null;
    }
  }
  const bounds = node.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) {
    return null;
  }
  return {
    x: bounds.left - surface.left,
    y: bounds.top - surface.top,
    width: bounds.width,
    height: bounds.height,
  };
}

function insideTileStyle(mutation: MutationRecord) {
  return (
    mutation.attributeName === 'style' &&
    mutation.target instanceof Element &&
    !!mutation.target.parentElement?.closest('[data-dashboard-tile]')
  );
}

function contains(outer: Geometry, inner: Geometry) {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
