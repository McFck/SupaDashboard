// Pure geometry and grid-limit rules for pinned island docks and mini-pages.
import { inside, type DeckSizing, type Item } from '../layout/grid';
import type { Page, Settings } from '../settings/schema';
import { PINNED_SIZE, readIslandOptions, type IslandEdge, type IslandPageSource } from './model';

const HORIZONTAL_DOCK_PERCENT: Readonly<Record<number, number>> = { 1: 18, 2: 30, 3: 42 };
const VERTICAL_DOCK_PERCENT: Readonly<Record<number, number>> = { 1: 22, 2: 36, 3: 48 };
const DEFAULT_MINI_LIMITS = { maxRows: 4, maxCols: 6 } as const;
const MAX_SIDE_DOCK_ROWS = 6;
const MAX_TOP_BOTTOM_DOCK_COLS = 10;

export type IslandPageLimits = {
  maxRows: number;
  maxCols: number;
  /** Locked row count when referenced by a top/bottom pinned island. */
  fixedRows?: number;
  /** Locked column count when referenced by a left/right pinned island. */
  fixedCols?: number;
};

export function pinnedDockPercent(edge: IslandEdge, size: number): number {
  const bands = Math.min(PINNED_SIZE.max, Math.max(PINNED_SIZE.min, Math.round(size)));
  return edge === 'left' || edge === 'right'
    ? HORIZONTAL_DOCK_PERCENT[bands]
    : VERTICAL_DOCK_PERCENT[bands];
}

export function boundedIslandGrid(page: Pick<Page, 'rows' | 'cols'>, limits: IslandPageLimits) {
  return {
    rows: Math.max(1, limits.fixedRows ?? Math.min(page.rows, limits.maxRows)),
    cols: Math.max(1, limits.fixedCols ?? Math.min(page.cols, limits.maxCols)),
  };
}

/** Computes the strict row/column limits for a mini-page from its owning island(s). */
export function islandPageLimits(
  pageId: string,
  state: Pick<Settings, 'deck' | 'controls'>,
  source?: IslandPageSource,
): IslandPageLimits {
  let maxRows: number = DEFAULT_MINI_LIMITS.maxRows;
  let maxCols: number = DEFAULT_MINI_LIMITS.maxCols;
  let fixedRows: number | undefined;
  let fixedCols: number | undefined;
  let matched = false;

  if (!source || source.kind === 'pinned') {
    for (const island of state.deck.pinnedIslands ?? []) {
      if (source && island.id !== source.id) {
        continue;
      }
      if (!island.tabs.some((tab) => tab.pageId === pageId)) {
        continue;
      }
      if (!matched) {
        maxRows = Number.POSITIVE_INFINITY;
        maxCols = Number.POSITIVE_INFINITY;
        matched = true;
      }
      if (island.edge === 'left' || island.edge === 'right') {
        fixedCols = fixedCols === undefined ? island.size : Math.min(fixedCols, island.size);
        maxCols = Math.min(maxCols, island.size);
        maxRows = Math.min(maxRows, MAX_SIDE_DOCK_ROWS);
      } else {
        fixedRows = fixedRows === undefined ? island.size : Math.min(fixedRows, island.size);
        maxRows = Math.min(maxRows, island.size);
        maxCols = Math.min(maxCols, MAX_TOP_BOTTOM_DOCK_COLS);
      }
    }
  }

  if (!source || source.kind === 'control') {
    for (const control of state.controls) {
      if (control.type !== 'island' || (source && control.id !== source.id)) {
        continue;
      }
      const options = readIslandOptions(control.options);
      if (!options.tabs.some((tab) => tab.pageId === pageId)) {
        continue;
      }
      for (const hostPage of state.deck.pages) {
        for (const item of hostPage.items) {
          if (item.control !== control.id) {
            continue;
          }
          if (!matched) {
            maxRows = Number.POSITIVE_INFINITY;
            maxCols = Number.POSITIVE_INFINITY;
            matched = true;
          }
          maxCols = Math.min(maxCols, Math.max(1, item.w));
          maxRows = Math.min(maxRows, Math.max(1, item.h));
        }
      }
    }
  }

  if (!matched) {
    return { maxRows: DEFAULT_MINI_LIMITS.maxRows, maxCols: DEFAULT_MINI_LIMITS.maxCols };
  }
  return {
    maxRows: Math.max(1, maxRows),
    maxCols: Math.max(1, maxCols),
    ...(fixedRows !== undefined ? { fixedRows: Math.max(1, Math.min(fixedRows, maxRows)) } : {}),
    ...(fixedCols !== undefined ? { fixedCols: Math.max(1, Math.min(fixedCols, maxCols)) } : {}),
  };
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

/** Crops empty outer rows/columns of a page so widgets inside an island fill the available space cleanly. */
export function cropPageLayout(page: Page): {
  rows: number;
  cols: number;
  size: number;
  sizing: DeckSizing;
  gap: number;
  items: Item[];
} {
  const valid = page.items.filter((item) => inside(item, page));
  const gap = Math.min(page.gap, 8);
  if (!valid.length) {
    return { rows: page.rows, cols: page.cols, size: page.size, sizing: 'auto', gap, items: [] };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of valid) {
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + item.w);
    maxY = Math.max(maxY, item.y + item.h);
  }
  return {
    rows: Math.max(1, maxY - minY),
    cols: Math.max(1, maxX - minX),
    size: page.size,
    sizing: 'auto',
    gap,
    items: valid.map((item) => ({ ...item, x: item.x - minX, y: item.y - minY })),
  };
}
