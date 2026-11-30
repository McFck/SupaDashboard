// Runtime active-tab state for pinned islands and on-page island controls.
import type { Settings } from '../settings/schema';
import { islandTabsFor, listIslands, resolveActiveTab, stepIslandTab } from './model';

export class IslandController {
  private readonly active = new Map<string, string>();

  constructor(
    private readonly getSettings: () => Pick<Settings, 'deck' | 'controls'>,
    private readonly isOwner: () => boolean,
    private readonly onChange: () => void,
  ) {}

  select(islandId: string, tabId: string): boolean {
    if (!this.isOwner()) {
      return false;
    }
    const tabs = islandTabsFor(this.getSettings(), islandId);
    if (!tabs?.some((tab) => tab.id === tabId)) {
      return false;
    }
    if (this.active.get(islandId) === tabId) {
      return true;
    }
    this.active.set(islandId, tabId);
    this.onChange();
    return true;
  }

  step(islandId: string, direction: 'next' | 'prev'): boolean {
    if (!this.isOwner()) {
      return false;
    }
    const tabs = islandTabsFor(this.getSettings(), islandId);
    if (!tabs?.length) {
      return false;
    }
    const next = stepIslandTab(tabs, this.active.get(islandId), direction);
    if (!next) {
      return false;
    }
    return this.select(islandId, next.id);
  }

  reconcile() {
    const islands = listIslands(this.getSettings());
    const validIds = new Set(islands.map((island) => island.id));
    for (const id of [...this.active.keys()]) {
      if (!validIds.has(id)) {
        this.active.delete(id);
      }
    }
    for (const island of islands) {
      const stored = this.active.get(island.id);
      if (stored && !island.tabs.some((tab) => tab.id === stored)) {
        const fallback = resolveActiveTab(island.tabs, undefined);
        if (fallback) {
          this.active.set(island.id, fallback.id);
        } else {
          this.active.delete(island.id);
        }
      }
    }
  }

  snapshot(): Readonly<Record<string, string>> {
    return Object.fromEntries(this.active);
  }
}
