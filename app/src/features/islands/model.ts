// Island model: shared types, validation, normalization, and lookup for both on-page island tiles and pinned islands.
import { isRecord } from '../automation/plain-data';
import type { ControlConfig } from '../controls/model';
import { inside, type DeckSizing, type Item } from '../layout/grid';
import type { Page, Settings } from '../settings/schema';

export const ISLAND_EDGES = ['right', 'left', 'bottom', 'top'] as const;
export const ISLAND_HEADERS = ['auto', 'top', 'bottom'] as const;
export const ISLAND_TRANSITIONS = ['slide', 'fade', 'scale', 'none'] as const;
export const ISLAND_STATUS_MODES = ['auto', 'dot', 'value', 'off'] as const;
export const MAX_PINNED_ISLANDS = 4;
/** Pinned island dock thickness in visible rows (top/bottom) or columns (left/right). */
export const PINNED_SIZE = { min: 1, max: 3, default: 2 } as const;

const HORIZONTAL_DOCK_PERCENT: Readonly<Record<number, number>> = { 1: 18, 2: 30, 3: 42 };
const VERTICAL_DOCK_PERCENT: Readonly<Record<number, number>> = { 1: 22, 2: 36, 3: 48 };

export function pinnedDockPercent(edge: IslandEdge, size: number): number {
  const bands = Math.min(PINNED_SIZE.max, Math.max(PINNED_SIZE.min, Math.round(size)));
  return edge === 'left' || edge === 'right'
    ? HORIZONTAL_DOCK_PERCENT[bands]
    : VERTICAL_DOCK_PERCENT[bands];
}

export type IslandEdge = (typeof ISLAND_EDGES)[number];
export type IslandHeaderMode = (typeof ISLAND_HEADERS)[number];
export type IslandTransition = (typeof ISLAND_TRANSITIONS)[number];
export type IslandStatusMode = (typeof ISLAND_STATUS_MODES)[number];

export type IslandTab = {
  id: string;
  pageId: string;
  label?: string;
  icon?: string | null;
  /** Optional variable id for the tab's live badge; when absent in 'auto' mode, inferred from the page's bindings. */
  statusVariable?: string;
  /** Optional custom status template supporting `{{variable}}` bindings. */
  statusTemplate?: string;
  statusMode?: IslandStatusMode;
};

export type IslandOptions = {
  title?: string;
  header: IslandHeaderMode;
  transition?: IslandTransition;
  tabs: IslandTab[];
};

export type PinnedIsland = {
  id: string;
  enabled: boolean;
  title?: string;
  edge: IslandEdge;
  /** Viewport percentage along its docked axis (width for left/right, height for top/bottom). */
  size: number;
  header: IslandHeaderMode;
  transition?: IslandTransition;
  /** Keep visible on non-Deck applets such as Subway. */
  showOnApplets: boolean;
  tabs: IslandTab[];
};

export type IslandSummary = {
  id: string;
  name: string;
  pinned: boolean;
  tabs: readonly IslandTab[];
};

function uniqueId(value: unknown, used: Set<string>, base: string) {
  if (typeof value === 'string' && value.trim() && !used.has(value.trim())) {
    const clean = value.trim();
    used.add(clean);
    return clean;
  }
  let index = 1;
  let id = `${base}-${index}`;
  while (used.has(id)) {
    id = `${base}-${++index}`;
  }
  used.add(id);
  return id;
}

function normalizeTab(raw: unknown, usedIds: Set<string>): IslandTab {
  if (!isRecord(raw) || typeof raw.pageId !== 'string' || !raw.pageId.trim()) {
    throw new Error('Island tab must reference a page');
  }
  if (raw.label !== undefined && typeof raw.label !== 'string') {
    throw new Error('Island tab label must be text');
  }
  if (raw.icon !== undefined && raw.icon !== null && typeof raw.icon !== 'string') {
    throw new Error('Island tab icon must be text');
  }
  if (raw.statusVariable !== undefined && typeof raw.statusVariable !== 'string') {
    throw new Error('Island tab status variable must be text');
  }
  if (raw.statusTemplate !== undefined && typeof raw.statusTemplate !== 'string') {
    throw new Error('Island tab status template must be text');
  }
  if (
    raw.statusMode !== undefined &&
    !(ISLAND_STATUS_MODES as readonly unknown[]).includes(raw.statusMode)
  ) {
    throw new Error('Island tab status mode is unknown');
  }
  const label = raw.label?.trim();
  const statusVariable = raw.statusVariable?.trim();
  const statusTemplate = raw.statusTemplate?.trim();
  const statusMode = raw.statusMode as IslandStatusMode | undefined;
  return {
    id: uniqueId(raw.id, usedIds, 'tab'),
    pageId: raw.pageId.trim(),
    ...(label ? { label } : {}),
    ...(raw.icon ? { icon: raw.icon } : {}),
    ...(statusVariable ? { statusVariable } : {}),
    ...(statusTemplate ? { statusTemplate } : {}),
    ...(statusMode && statusMode !== 'auto' ? { statusMode } : {}),
  };
}

function normalizeTabs(raw: unknown): IslandTab[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error('Island tabs must be an array');
  }
  const used = new Set<string>();
  return raw.map((entry) => normalizeTab(entry, used));
}

export function normalizeIslandOptions(raw: unknown): IslandOptions {
  if (raw === undefined || raw === null) {
    return { header: 'auto', tabs: [] };
  }
  if (!isRecord(raw)) {
    throw new Error('Island options must be an object');
  }
  if (raw.title !== undefined && typeof raw.title !== 'string') {
    throw new Error('Island title must be text');
  }
  if (raw.header !== undefined && !(ISLAND_HEADERS as readonly unknown[]).includes(raw.header)) {
    throw new Error('Island header mode is unknown');
  }
  if (
    raw.transition !== undefined &&
    !(ISLAND_TRANSITIONS as readonly unknown[]).includes(raw.transition)
  ) {
    throw new Error('Island transition is unknown');
  }
  const title = raw.title?.trim();
  const transition = raw.transition as IslandTransition | undefined;
  return {
    ...(title ? { title } : {}),
    header: (raw.header as IslandHeaderMode | undefined) ?? 'auto',
    ...(transition && transition !== 'slide' ? { transition } : {}),
    tabs: normalizeTabs(raw.tabs),
  };
}

export function normalizePinnedIslands(raw: unknown): PinnedIsland[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error('Pinned islands must be an array');
  }
  if (raw.length > MAX_PINNED_ISLANDS) {
    throw new Error(`At most ${MAX_PINNED_ISLANDS} pinned islands are supported`);
  }
  const usedIds = new Set<string>();
  const usedEdges = new Set<IslandEdge>();
  const result: PinnedIsland[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      throw new Error('Pinned island must be an object');
    }
    if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') {
      throw new Error('Pinned island enabled flag must be a boolean');
    }
    if (entry.title !== undefined && typeof entry.title !== 'string') {
      throw new Error('Pinned island title must be text');
    }
    if (entry.edge !== undefined && !(ISLAND_EDGES as readonly unknown[]).includes(entry.edge)) {
      throw new Error('Pinned island edge is unknown');
    }
    if (
      entry.header !== undefined &&
      !(ISLAND_HEADERS as readonly unknown[]).includes(entry.header)
    ) {
      throw new Error('Pinned island header mode is unknown');
    }
    if (
      entry.transition !== undefined &&
      !(ISLAND_TRANSITIONS as readonly unknown[]).includes(entry.transition)
    ) {
      throw new Error('Pinned island transition is unknown');
    }
    if (entry.showOnApplets !== undefined && typeof entry.showOnApplets !== 'boolean') {
      throw new Error('Pinned island applet visibility must be a boolean');
    }
    if (
      entry.size !== undefined &&
      (typeof entry.size !== 'number' || !Number.isFinite(entry.size))
    ) {
      throw new Error('Pinned island size must be a number');
    }
    const edge = (entry.edge as IslandEdge | undefined) ?? 'right';
    if (usedEdges.has(edge)) {
      throw new Error(`Duplicate pinned island edge: ${edge}`);
    }
    usedEdges.add(edge);
    const title = entry.title?.trim();
    const transition = entry.transition as IslandTransition | undefined;
    const rawSize = entry.size ?? PINNED_SIZE.default;
    // Map legacy v25 percentage sizes (14..50) into 1..3 visible bands cleanly.
    const mapped =
      rawSize > PINNED_SIZE.max ? (rawSize <= 21 ? 1 : rawSize <= 35 ? 2 : 3) : Math.round(rawSize);
    const size = Math.min(PINNED_SIZE.max, Math.max(PINNED_SIZE.min, mapped));
    result.push({
      id: uniqueId(entry.id, usedIds, 'pinned'),
      enabled: entry.enabled !== false,
      ...(title ? { title } : {}),
      edge,
      size,
      header: (entry.header as IslandHeaderMode | undefined) ?? 'auto',
      ...(transition && transition !== 'slide' ? { transition } : {}),
      showOnApplets: entry.showOnApplets === true,
      tabs: normalizeTabs(entry.tabs),
    });
  }
  return result;
}

export function readIslandOptions(options: Record<string, unknown> | undefined): IslandOptions {
  try {
    return normalizeIslandOptions(options);
  } catch {
    return { header: 'auto', tabs: [] };
  }
}

export function listIslands(settings: Pick<Settings, 'deck' | 'controls'>): IslandSummary[] {
  const pinned = (settings.deck.pinnedIslands ?? []).map((island) => ({
    id: island.id,
    name: island.title || `Pinned (${island.edge})`,
    pinned: true,
    tabs: island.tabs,
  }));
  const controls = settings.controls
    .filter((control) => control.type === 'island')
    .map((control) => {
      const options = readIslandOptions(control.options);
      return {
        id: control.id,
        name: options.title || control.name || 'Island',
        pinned: false,
        tabs: options.tabs,
      };
    });
  return [...pinned, ...controls];
}

export function islandTabsFor(
  settings: Pick<Settings, 'deck' | 'controls'>,
  islandId: string,
): readonly IslandTab[] | undefined {
  return listIslands(settings).find((island) => island.id === islandId)?.tabs;
}

export function resolveActiveTab(
  tabs: readonly IslandTab[],
  activeTabId: string | undefined,
): IslandTab | undefined {
  if (!tabs.length) {
    return undefined;
  }
  return tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
}

export function stepIslandTab(
  tabs: readonly IslandTab[],
  activeTabId: string | undefined,
  direction: 'next' | 'prev',
): IslandTab | undefined {
  if (!tabs.length) {
    return undefined;
  }
  const current = tabs.findIndex((tab) => tab.id === activeTabId);
  const index = current < 0 ? 0 : current;
  const delta = direction === 'next' ? 1 : -1;
  return tabs[(index + delta + tabs.length) % tabs.length];
}

/** Tabs on a pinned island or on-page island that may legally show inside the current ancestry. */
export function tabTargetPage(
  tab: IslandTab,
  pages: readonly Page[],
  ancestry: ReadonlySet<string>,
): Page | undefined {
  if (ancestry.has(tab.pageId)) {
    return undefined;
  }
  const page = pages.find((candidate) => candidate.id === tab.pageId);
  if (!page || page.applet) {
    return undefined;
  }
  return page;
}

export function tabDisplayLabel(tab: IslandTab, pages: readonly Page[]): string {
  if (tab.label?.trim()) {
    return tab.label.trim();
  }
  return pages.find((page) => page.id === tab.pageId)?.name ?? 'Missing page';
}

export function islandTabOptions(control: ControlConfig): IslandOptions {
  return readIslandOptions(control.options);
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
