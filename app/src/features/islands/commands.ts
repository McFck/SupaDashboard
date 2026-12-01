// Undoable settings mutations for pinned islands, island control options, and quick mini-page creation.
import { clonePlain } from '../automation/plain-data';
import { inside, type Grid, type Item } from '../layout/grid';
import { commit, labelEdit } from '../layout/history.svelte';
import { deletePage as buildDeletePage } from '../layout/pages';
import { removePlacement, storedPlacements } from '../layout/placements';
import { newId, settings } from '../settings/state.svelte';
import type { Page, Settings } from '../settings/schema';
import { boundedIslandGrid, islandPageLimits } from './layout';
import {
  ISLAND_EDGES,
  MAX_PINNED_ISLANDS,
  PINNED_SIZE,
  islandPagesOwnedBy,
  readIslandOptions,
  type IslandEdge,
  type IslandOptions,
  type IslandPageSource,
  type IslandTab,
  type PinnedIsland,
} from './model';
import { createIslandTab } from './tab-editor';

type IslandPageResize = { pageId: string; grid: Grid; outside: Item[] };

export function planIslandPageResize(
  pageIds: Iterable<string>,
  state: Pick<Settings, 'deck' | 'controls'>,
): IslandPageResize[] {
  return planTabResizes(pageIds, state.deck.pages, (page) =>
    boundedIslandGrid(page, islandPageLimits(page.id, state)),
  );
}

function planTabResizes(
  pageIds: Iterable<string>,
  pages: readonly Page[],
  gridFor: (page: Page) => Grid,
) {
  const ids = new Set(pageIds);
  return pages.flatMap((page) => {
    if (!page.island || page.applet || !ids.has(page.id)) {
      return [];
    }
    const grid = gridFor(page);
    if (page.rows === grid.rows && page.cols === grid.cols) {
      return [];
    }
    return [{ pageId: page.id, grid, outside: page.items.filter((item) => !inside(item, grid)) }];
  });
}

function planPinnedResize(
  island: PinnedIsland,
  previous: PinnedIsland,
  pinnedIslands: PinnedIsland[],
) {
  const pageIds = island.tabs.map((tab) => tab.pageId);
  const next = { deck: { ...settings.deck, pinnedIslands }, controls: settings.controls };
  if (island.edge !== previous.edge) {
    return planIslandPageResize(pageIds, next);
  }
  const axis = island.edge === 'left' || island.edge === 'right' ? 'cols' : 'rows';
  return planTabResizes(pageIds, settings.deck.pages, (page) => {
    const before = boundedIslandGrid(page, islandPageLimits(page.id, settings));
    const after = boundedIslandGrid(page, islandPageLimits(page.id, next));
    // Older tabs can extend past their dock's band count. Keep that offset through a resize round trip.
    const extension = Math.max(0, page[axis] - before[axis]);
    return { rows: page.rows, cols: page.cols, [axis]: after[axis] + extension };
  });
}

export function islandResizeNotice(count: number) {
  if (count > 0) {
    return count === 1 ? '1 widget removed from island' : `${count} widgets removed from island`;
  }
}

/** Applies a resize in the same undo step as the edit that changed the island's bounds. */
export function applyIslandPageResize(plan: IslandPageResize[]) {
  const removed: string[] = [];
  for (const { pageId, grid, outside } of plan) {
    const page = settings.deck.pages.find((entry) => entry.id === pageId);
    if (!page) {
      continue;
    }
    Object.assign(page, grid);
    for (const item of outside) {
      const result = removePlacement(settings.deck.pages, pageId, item.id, settings.appletLayouts);
      if (result.item) {
        removed.push(
          ...islandPagesOwnedBy(settings.controls.filter((entry) => entry.id === item.control)),
        );
        settings.deck.pages = result.pages;
        settings.appletLayouts = result.appletLayouts;
        if (result.orphanControl) {
          settings.controls = settings.controls.filter(
            (entry) => entry.id !== result.orphanControl,
          );
          delete settings.variants[result.orphanControl];
        }
      }
    }
  }
  cleanupOrphanMiniPages(removed);
}

export function cleanupOrphanMiniPages(candidateIds: string[]) {
  if (!candidateIds.length) {
    return;
  }
  const miniPages = new Set(
    settings.deck.pages.filter((page) => page.island).map((page) => page.id),
  );
  const owned = new Map(
    settings.controls.map((control) => [control.id, islandPagesOwnedBy([control])]),
  );
  const children = new Map<string, string[]>();
  for (const { pageId, item } of storedPlacements(settings)) {
    const tabs = owned.get(item.control);
    if (tabs?.length) {
      children.set(pageId, [...(children.get(pageId) ?? []), ...tabs]);
    }
  }
  const reachable = (roots: string[]) => {
    const visited = new Set<string>();
    const queue = [...roots];
    for (const id of queue) {
      if (!visited.has(id)) {
        visited.add(id);
        queue.push(...(children.get(id) ?? []).filter((child) => miniPages.has(child)));
      }
    }
    return visited;
  };
  const candidates = reachable(candidateIds.filter((id) => miniPages.has(id)));
  const pinned = (settings.deck.pinnedIslands ?? []).flatMap((island) =>
    island.tabs.map((tab) => tab.pageId),
  );
  const referenced = reachable([
    ...pinned,
    ...settings.deck.pages.filter((page) => !candidates.has(page.id)).map((page) => page.id),
  ]);
  for (const pageId of candidates) {
    if (referenced.has(pageId)) {
      continue;
    }
    const deleted = buildDeletePage(
      settings.deck.pages,
      pageId,
      settings.controls,
      settings.variants,
      settings.appletLayouts,
    );
    if (deleted) {
      settings.deck.pages = deleted.pages;
      settings.controls = deleted.controls;
      settings.variants = deleted.variants;
      settings.appletLayouts = deleted.appletLayouts;
    }
  }
}

export function updateIslandControlOptions(
  controlId: string,
  updater: (current: IslandOptions) => IslandOptions,
  label: string,
  coalesce = false,
) {
  const control = settings.controls.find((entry) => entry.id === controlId);
  if (!control || control.type !== 'island') {
    return false;
  }
  const current = readIslandOptions(control.options);
  const next = updater(clonePlain(current));
  if (coalesce) {
    labelEdit(label);
  } else {
    commit(label);
  }
  control.options = next;
  return true;
}

export function saveIslandTabs(source: IslandPageSource, tabs: IslandTab[], draftPages: Page[]) {
  const island =
    source.kind === 'pinned'
      ? settings.deck.pinnedIslands?.find((entry) => entry.id === source.id)
      : undefined;
  const control =
    source.kind === 'control'
      ? settings.controls.find((entry) => entry.id === source.id && entry.type === 'island')
      : undefined;
  const previous = island ?? (control && readIslandOptions(control.options));
  if (!previous) {
    return false;
  }
  const used = new Set(tabs.map((tab) => tab.pageId));
  const created = draftPages.filter((page) => used.has(page.id));
  const removed = previous.tabs.filter((tab) => !used.has(tab.pageId)).map((tab) => tab.pageId);
  commit('Edit island tabs');
  if (created.length) {
    settings.deck.pages = [...settings.deck.pages, ...created];
  }
  if (island) {
    island.tabs = tabs;
  } else if (control) {
    control.options = { ...previous, tabs };
  }
  applyIslandPageResize(
    planIslandPageResize(
      created.map((page) => page.id),
      settings,
    ),
  );
  cleanupOrphanMiniPages(removed);
  return true;
}

export function freePinnedEdges(
  pinned: readonly PinnedIsland[] = settings.deck.pinnedIslands ?? [],
): IslandEdge[] {
  const used = new Set(pinned.map((entry) => entry.edge));
  return ISLAND_EDGES.filter((edge) => !used.has(edge));
}

export function addPinnedIsland(edge?: IslandEdge): PinnedIsland | undefined {
  const current = settings.deck.pinnedIslands ?? [];
  if (current.length >= MAX_PINNED_ISLANDS) {
    return undefined;
  }
  const available = freePinnedEdges(current);
  const chosenEdge = edge && available.includes(edge) ? edge : available[0];
  if (!chosenEdge) {
    return undefined;
  }
  const id = newId(
    'pinned',
    current.map((entry) => entry.id),
  );
  const horizontal = chosenEdge === 'left' || chosenEdge === 'right';
  const { tab, page } = createIslandTab([], {
    rows: horizontal ? 4 : PINNED_SIZE.default,
    cols: horizontal ? PINNED_SIZE.default : 5,
  });
  const created: PinnedIsland = {
    id,
    enabled: true,
    edge: chosenEdge,
    size: PINNED_SIZE.default,
    header: 'auto',
    showOnApplets: false,
    tabs: [tab],
  };
  commit('Add pinned island');
  settings.deck.pages = [...settings.deck.pages, page];
  settings.deck.pinnedIslands = [...current, created];
  return created;
}

export function updatePinnedIsland(
  islandId: string,
  updater: (current: PinnedIsland) => PinnedIsland,
  label: string,
  coalesce = false,
) {
  const current = settings.deck.pinnedIslands ?? [];
  const index = current.findIndex((entry) => entry.id === islandId);
  if (index < 0) {
    return false;
  }
  const previous = current[index];
  const nextEntry = updater({ ...previous });
  if (current.some((entry) => entry.id !== islandId && entry.edge === nextEntry.edge)) {
    return false;
  }
  const pinnedIslands = current.map((entry, i) => (i === index ? nextEntry : entry));
  const geometryChanged = nextEntry.edge !== previous.edge || nextEntry.size !== previous.size;
  const plan = geometryChanged ? planPinnedResize(nextEntry, previous, pinnedIslands) : [];
  if (coalesce && !geometryChanged) {
    labelEdit(label);
  } else {
    commit(label, islandResizeNotice(plan.reduce((sum, resize) => sum + resize.outside.length, 0)));
  }
  settings.deck.pinnedIslands = pinnedIslands;
  applyIslandPageResize(plan);
  return true;
}

/**
 * Resizes a pinned island's column/row count and trims every referenced mini-page to match,
 * deleting any widgets that no longer fit in one atomic undo step.
 */
export function resizePinnedIsland(islandId: string, size: number) {
  const bands = Math.min(PINNED_SIZE.max, Math.max(PINNED_SIZE.min, Math.round(size)));
  return updatePinnedIsland(
    islandId,
    (island) => ({ ...island, size: bands }),
    'Resize pinned island',
  );
}

export function removePinnedIsland(islandId: string) {
  const current = settings.deck.pinnedIslands ?? [];
  const removed =
    current.find((entry) => entry.id === islandId)?.tabs.map((tab) => tab.pageId) ?? [];
  const next = current.filter((entry) => entry.id !== islandId);
  if (next.length === current.length) {
    return false;
  }
  commit('Remove pinned island');
  settings.deck.pinnedIslands = next.length ? next : undefined;
  cleanupOrphanMiniPages(removed);
  return true;
}
