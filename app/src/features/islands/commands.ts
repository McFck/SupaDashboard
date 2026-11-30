// Undoable settings mutations for pinned islands, island control options, and quick mini-page creation.
import { clonePlain } from '../automation/plain-data';
import { commit, labelEdit } from '../layout/history.svelte';
import { MAX_PAGES } from '../layout/pages';
import { newId, settings } from '../settings/state.svelte';
import type { Page } from '../settings/schema';
import {
  ISLAND_EDGES,
  MAX_PINNED_ISLANDS,
  PINNED_SIZE,
  readIslandOptions,
  type IslandEdge,
  type IslandOptions,
  type PinnedIsland,
} from './model';

/** Creates a compact hidden sub-page ready to host inside an island; returns its page id or undefined at limit. */
export function createMiniPage(
  name: string,
  grid: { rows: number; cols: number },
): string | undefined {
  if (settings.deck.pages.length >= MAX_PAGES) {
    return undefined;
  }
  const id = newId(
    'page',
    settings.deck.pages.map((page) => page.id),
  );
  const page: Page = {
    id,
    name: name.trim() || `Mini ${settings.deck.pages.length + 1}`,
    rows: grid.rows,
    cols: grid.cols,
    size: 96,
    sizing: 'auto',
    gap: 10,
    items: [],
    hidden: true,
  };
  commit('Add mini-page');
  settings.deck.pages = [...settings.deck.pages, page];
  return id;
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
  const created: PinnedIsland = {
    id,
    enabled: true,
    edge: chosenEdge,
    size: PINNED_SIZE.default,
    header: 'auto',
    showOnApplets: false,
    tabs: [],
  };
  commit('Add pinned island');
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
  const nextEntry = updater(clonePlain(current[index]));
  if (current.some((entry) => entry.id !== islandId && entry.edge === nextEntry.edge)) {
    return false;
  }
  if (coalesce) {
    labelEdit(label);
  } else {
    commit(label);
  }
  settings.deck.pinnedIslands = current.map((entry, i) => (i === index ? nextEntry : entry));
  return true;
}

export function removePinnedIsland(islandId: string) {
  const current = settings.deck.pinnedIslands ?? [];
  const next = current.filter((entry) => entry.id !== islandId);
  if (next.length === current.length) {
    return false;
  }
  commit('Remove pinned island');
  settings.deck.pinnedIslands = next.length ? next : undefined;
  return true;
}
