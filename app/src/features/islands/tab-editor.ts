import type { Page, Settings } from '../settings/schema';
import { readIslandOptions, type IslandPageSource, type IslandTab } from './model';

export function createIslandTab(tabs: readonly IslandTab[], grid: Pick<Page, 'rows' | 'cols'>) {
  let number = tabs.length + 1;
  while (tabs.some((tab) => tab.id === `tab-${number}`)) {
    number++;
  }
  const page: Page = {
    id: `page-${crypto.randomUUID()}`,
    name: `Tab ${number}`,
    ...grid,
    size: 96,
    sizing: 'auto',
    gap: 10,
    items: [],
    hidden: true,
    island: true,
  };
  const tab: IslandTab = { id: `tab-${number}`, pageId: page.id };
  return { tab, page };
}

export function islandEditorTarget(
  state: Pick<Settings, 'deck' | 'controls'>,
  source: IslandPageSource,
) {
  if (source.kind === 'pinned') {
    const index = state.deck.pinnedIslands?.findIndex((island) => island.id === source.id) ?? -1;
    const island = state.deck.pinnedIslands?.[index];
    if (!island) {
      return;
    }
    return {
      name: island.title?.trim() || `Pin ${index + 1}`,
      tabs: island.tabs,
      defaultGrid:
        island.edge === 'left' || island.edge === 'right'
          ? { rows: 4, cols: island.size }
          : { rows: island.size, cols: 5 },
    };
  }
  const control = state.controls.find((entry) => entry.id === source.id && entry.type === 'island');
  if (control) {
    const options = readIslandOptions(control.options);
    return {
      name: options.title || control.name || 'Island',
      tabs: options.tabs,
      defaultGrid: { rows: 2, cols: 3 },
    };
  }
}
