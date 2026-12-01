import { tick, untrack } from 'svelte';
import { get } from 'svelte/store';
import { runtimeView } from '../../../app/runtime/state';
import { saveIslandTabs } from '../../islands/commands';
import { resolveActiveTab, type IslandPageSource, type IslandTab } from '../../islands/model';
import { createIslandTab, islandEditorTarget } from '../../islands/tab-editor';
import type { Page } from '../../settings/schema';
import { settings } from '../../settings/state.svelte';
import type { LayoutTarget } from '../applet-layouts';
import type { Selection } from '../grid';
import type { LayoutEditorState } from './editor-state.svelte';

type IslandLocation = {
  source: IslandPageSource;
  pageId: string;
  returnTabId?: string;
  selection: Selection;
  target: LayoutTarget;
};

type TabsDialogState = {
  source: IslandPageSource;
  initialTabId?: string;
};

function sameSource(a: IslandPageSource, b: IslandPageSource) {
  return a.kind === b.kind && a.id === b.id;
}

export class IslandLayoutNavigation {
  tabsDialog = $state<TabsDialogState | null>(null);
  private stack = $state<IslandLocation[]>([]);

  readonly current = $derived(this.stack.at(-1) ?? null);
  readonly source = $derived(this.current?.source);
  readonly target = $derived(this.source && islandEditorTarget(settings, this.source));
  readonly tabsTarget = $derived(
    this.tabsDialog && islandEditorTarget(settings, this.tabsDialog.source),
  );

  constructor(
    private readonly editor: LayoutEditorState,
    private readonly host: { active(): boolean; focusPin(id: string): void },
  ) {
    $effect(() => {
      const current = this.current;
      const target = this.target;
      const pages = settings.deck.pages;
      const pageId = this.editor.pageId;
      const pageIsIsland = Boolean(this.editor.page.island);
      untrack(() => this.reconcile(current, target, pages, pageId, pageIsIsland));
    });
  }

  openTabs = (source: IslandPageSource, initialTabId?: string) => {
    this.tabsDialog = { source, initialTabId };
  };

  closeTabs = () => {
    this.tabsDialog = null;
  };

  saveTabs = (tabs: IslandTab[], draftPages: Page[]) => {
    const source = this.tabsDialog?.source;
    return source ? saveIslandTabs(source, tabs, draftPages) : false;
  };

  openDialogPage = (pageId: string, tabId: string) => {
    const source = this.tabsDialog?.source;
    this.tabsDialog = null;
    if (source) {
      this.openPage(pageId, source, tabId);
    }
  };

  editLayout = (source: IslandPageSource) => {
    const target = islandEditorTarget(settings, source);
    if (!target) {
      return;
    }
    const available = target.tabs.filter((tab) =>
      settings.deck.pages.some(
        (page) => page.id === tab.pageId && !page.applet && page.id !== this.editor.pageId,
      ),
    );
    const selected = resolveActiveTab(available, get(runtimeView).islandTabs?.[source.id]);
    if (selected) {
      this.openPage(selected.pageId, source);
    } else if (target.tabs.length) {
      this.openTabs(source);
    } else {
      const { tab, page } = createIslandTab([], target.defaultGrid);
      if (saveIslandTabs(source, [tab], [page])) {
        this.openPage(page.id, source);
      }
    }
  };

  openPage = (pageId: string, source: IslandPageSource, returnTabId?: string) => {
    const top = this.current;
    if (top && sameSource(top.source, source)) {
      this.stack = [...this.stack.slice(0, -1), { ...top, returnTabId }];
    } else {
      this.stack = [
        ...this.stack,
        {
          source,
          returnTabId,
          pageId: this.editor.page.id,
          selection: this.editor.selection,
          target: this.editor.target,
        },
      ];
    }
    this.editor.showPage(pageId);
  };

  back = async () => {
    const location = this.current;
    if (!location) {
      this.exitToRegular();
      return;
    }
    const nextStack = this.stack.slice(0, -1);
    const destination =
      nextStack.length > 0
        ? settings.deck.pages.find((page) => page.id === location.pageId)?.id
        : this.regularFallback(location.pageId);
    this.stack = destination ? nextStack : [];
    this.editor.showPage(destination ?? this.regularFallback(undefined));
    // Let LayoutEditorState.reconcilePage finish resetting selection and inspector chrome before restoring focus.
    await tick();
    if (
      !this.host.active() ||
      this.stack.length !== nextStack.length ||
      !islandEditorTarget(settings, location.source)
    ) {
      return;
    }
    if (location.source.kind === 'pinned' && nextStack.length === 0) {
      this.host.focusPin(location.source.id);
    } else if (this.editor.page.id === location.pageId) {
      this.editor.select(location.selection, location.target);
    }
    if (location.returnTabId) {
      this.openTabs(location.source, location.returnTabId);
    }
  };

  addTab = () => {
    if (!this.source || !this.target) {
      return;
    }
    const { tabs, defaultGrid } = this.target;
    const { tab, page } = createIslandTab(tabs, defaultGrid);
    if (saveIslandTabs(this.source, [...tabs, tab], [page])) {
      this.editor.showPage(page.id);
    }
  };

  private regularFallback(preferredId: string | undefined) {
    const regular = settings.deck.pages.filter((page) => !page.island);
    return regular.find((page) => page.id === preferredId)?.id ?? regular[0]?.id;
  }

  private exitToRegular() {
    const rootPageId = this.stack[0]?.pageId;
    this.stack = [];
    this.editor.showPage(this.regularFallback(rootPageId));
  }

  private reconcile(
    current: IslandLocation | null,
    target: ReturnType<typeof islandEditorTarget>,
    pages: typeof settings.deck.pages,
    pageId: string,
    pageIsIsland: boolean,
  ) {
    if (current) {
      const available = target?.tabs.filter((tab) => pages.some((page) => page.id === tab.pageId));
      if (!available?.length) {
        this.exitToRegular();
      } else if (!available.some((tab) => tab.pageId === pageId)) {
        this.editor.showPage(available[0].pageId);
      }
    } else if (pageIsIsland) {
      this.exitToRegular();
    }
  }
}
