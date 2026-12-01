// Pure rules and pixel geometry for runtime dashboard split screen.
import { monitorRect, type Geometry, type MonitorGeometry } from './geometry';

export const SPLIT_SIDES = ['left', 'right', 'top', 'bottom'] as const;
export type SplitSide = (typeof SPLIT_SIDES)[number];

export const SPLIT_MODES = ['toggle', 'enter', 'exit'] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];

export const SPLIT_MIN = 15;
export const SPLIT_MAX = 85;
export const DEFAULT_SPLIT_SIZE = 50;

export type SplitSpec = {
  side: SplitSide;
  /** Percentage of the monitor work area along the split axis (`SPLIT_MIN..=SPLIT_MAX`). */
  size: number;
};

export type ActiveSplit = SplitSpec & {
  /** Resolved monitor identifier (`MonitorGeometry.name`), or null outside native display control. */
  monitor: string | null;
};

export type SplitAction =
  { mode: 'exit' } | { mode: 'toggle' | 'enter'; spec: SplitSpec; page?: string };

export function isSplitSide(value: unknown): value is SplitSide {
  return typeof value === 'string' && (SPLIT_SIDES as readonly string[]).includes(value);
}

export function isSplitMode(value: unknown): value is SplitMode {
  return typeof value === 'string' && (SPLIT_MODES as readonly string[]).includes(value);
}

export function parseSplitSize(value: unknown): number | undefined {
  if (value === undefined || value === '') {
    return DEFAULT_SPLIT_SIZE;
  }
  const numeric =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(numeric) || numeric < SPLIT_MIN || numeric > SPLIT_MAX) {
    return undefined;
  }
  return numeric;
}

export function parseSplitAction(args: Record<string, unknown>): SplitAction {
  const mode = args.mode === undefined ? 'toggle' : args.mode;
  if (!isSplitMode(mode)) {
    throw new Error('Choose a split mode');
  }
  if (mode === 'exit') {
    return { mode };
  }
  const side = args.side === undefined ? 'right' : args.side;
  if (!isSplitSide(side)) {
    throw new Error('Choose a split side');
  }
  const size = parseSplitSize(args.size);
  if (size === undefined) {
    throw new Error(`Split size must be ${SPLIT_MIN}–${SPLIT_MAX}%`);
  }
  const page = typeof args.page === 'string' && args.page ? args.page : undefined;
  return { mode, spec: { side, size }, page };
}

export const sameSplit = (a: SplitSpec | null | undefined, b: SplitSpec | null | undefined) =>
  (a == null && b == null) || (!!a && !!b && a.side === b.side && a.size === b.size);

export function oppositeSide(side: SplitSide): SplitSide {
  switch (side) {
    case 'left':
      return 'right';
    case 'right':
      return 'left';
    case 'top':
      return 'bottom';
    case 'bottom':
      return 'top';
  }
}

export function nextSplitState(
  current: SplitSpec | null,
  mode: SplitMode,
  spec: SplitSpec,
): SplitSpec | null {
  if (mode === 'exit') {
    return null;
  }
  if (mode === 'enter') {
    return spec;
  }
  return sameSplit(current, spec) ? null : spec;
}

/** Integer split along one axis: `first(p)` and `second(100 - p)` always partition `total` with no gap or overlap. */
function splitPixels(total: number, firstPercent: number) {
  const span = Math.max(1, Math.floor(total));
  if (span <= 1) {
    return span;
  }
  return Math.max(1, Math.min(span - 1, Math.floor((span * firstPercent + 50) / 100)));
}

function splitWorkArea(monitor: Pick<MonitorGeometry, 'workArea' | 'position' | 'size'>): Geometry {
  const { position, size } = monitor.workArea;
  const width = Math.floor(size.width);
  const height = Math.floor(size.height);
  if (Number.isFinite(position.x) && Number.isFinite(position.y) && width > 0 && height > 0) {
    return { x: Math.ceil(position.x), y: Math.ceil(position.y), width, height };
  }
  return monitorRect(monitor);
}

/** Exact dashboard rectangle for `spec` inside the monitor's work area; matches Rust `region_rect`. */
export function splitRect(
  monitor: Pick<MonitorGeometry, 'workArea' | 'position' | 'size'>,
  spec: SplitSpec,
): Geometry {
  const area = splitWorkArea(monitor);
  const pct = Math.max(SPLIT_MIN, Math.min(SPLIT_MAX, Math.round(spec.size)));
  switch (spec.side) {
    case 'left':
      return { ...area, width: splitPixels(area.width, pct) };
    case 'right': {
      const leftWidth = splitPixels(area.width, 100 - pct);
      return { ...area, x: area.x + leftWidth, width: area.width - leftWidth };
    }
    case 'top':
      return { ...area, height: splitPixels(area.height, pct) };
    case 'bottom': {
      const topHeight = splitPixels(area.height, 100 - pct);
      return { ...area, y: area.y + topHeight, height: area.height - topHeight };
    }
  }
}

export function companionRegion(active: ActiveSplit): {
  display?: string;
  position: SplitSide;
  splitSize: number;
} {
  return {
    ...(active.monitor ? { display: active.monitor } : {}),
    position: oppositeSide(active.side),
    splitSize: 100 - active.size,
  };
}
