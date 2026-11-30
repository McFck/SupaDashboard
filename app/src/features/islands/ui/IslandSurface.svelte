<script lang="ts">
  // Renders a tabbed mini-page island (shared by on-page island tiles and docked pinned islands).
  import { runtimeCommands } from '../../../app/runtime/commands';
  import { runtimeView } from '../../../app/runtime/state';
  import { settings } from '../../settings/state.svelte';
  import DeckGrid from '../../layout/ui/DeckGrid.svelte';
  import Icon from '../../controls/ui/Icon.svelte';
  import { getIslandAncestry, setIslandAncestry } from '../context';
  import {
    resolveActiveTab,
    stepIslandTab,
    tabDisplayLabel,
    tabTargetPage,
    type IslandHeaderMode,
    type IslandTab,
  } from '../model';
  import { resolveTabStatus } from '../status';

  const SWIPE_THRESHOLD = 36;

  let {
    islandId,
    title,
    header = 'auto',
    tabs,
    parentVisible = true,
    pageRenderVisible = false,
    editorPreview = false,
    pinned = false,
    hostPageId,
  }: {
    islandId: string;
    title?: string;
    header?: IslandHeaderMode;
    tabs: readonly IslandTab[];
    parentVisible?: boolean;
    pageRenderVisible?: boolean;
    editorPreview?: boolean;
    pinned?: boolean;
    /** Page containing this island (for cycle prevention). */
    hostPageId?: string;
  } = $props();

  const readParentAncestry = getIslandAncestry();
  const hostAncestry = $derived.by(() => {
    const set = new Set(readParentAncestry());
    if (hostPageId) {
      set.add(hostPageId);
    }
    return set;
  });

  let localTabId = $state<string>();
  let bodyWidth = $state(0);
  let bodyHeight = $state(0);
  let headerSwipeStart: { pointerId: number; x: number; y: number } | null = null;

  const runtimeTabId = $derived($runtimeView.islandTabs?.[islandId]);
  const activeTab = $derived(
    resolveActiveTab(tabs, editorPreview ? (localTabId ?? runtimeTabId) : runtimeTabId),
  );
  const targetPage = $derived(
    activeTab ? tabTargetPage(activeTab, settings.deck.pages, hostAncestry) : undefined,
  );
  const childAncestry = $derived.by(() => {
    const set = new Set(hostAncestry);
    if (targetPage) {
      set.add(targetPage.id);
    }
    return set;
  });
  setIslandAncestry(() => childAncestry);

  const compactLayout = $derived.by(() => {
    if (!targetPage) {
      return undefined;
    }
    return {
      rows: targetPage.rows,
      cols: targetPage.cols,
      size: targetPage.size,
      sizing: 'auto' as const,
      gap: Math.min(targetPage.gap, 10),
      items: targetPage.items,
    };
  });

  const showHeader = $derived(header !== 'auto' || tabs.length > 1 || Boolean(title?.trim()));
  const headerBottom = $derived(header === 'bottom');
  const headingText = $derived(
    title?.trim() || (activeTab ? tabDisplayLabel(activeTab, settings.deck.pages) : 'Island'),
  );

  function selectTab(tabId: string) {
    if (editorPreview) {
      localTabId = tabId;
      return;
    }
    void runtimeCommands.requestIslandTab(islandId, tabId).catch((error) => {
      console.warn('island tab change', error);
    });
  }

  function headerPointerDown(event: PointerEvent) {
    if (event.button !== 0 || tabs.length <= 1) {
      return;
    }
    headerSwipeStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function headerPointerUp(event: PointerEvent) {
    if (!headerSwipeStart || headerSwipeStart.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - headerSwipeStart.x;
    const dy = event.clientY - headerSwipeStart.y;
    headerSwipeStart = null;
    if (Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const next = stepIslandTab(tabs, activeTab?.id, dx < 0 ? 'next' : 'prev');
      if (next) {
        selectTab(next.id);
      }
    }
  }

  function headerPointerCancel() {
    headerSwipeStart = null;
  }

  function tabBadge(tab: IslandTab) {
    const page = settings.deck.pages.find((entry) => entry.id === tab.pageId);
    return resolveTabStatus(tab, page, settings.controls, $runtimeView.variables);
  }
</script>

<div
  data-dashboard-tile
  data-island-id={islandId}
  data-pinned-island={pinned ? 'true' : undefined}
  class="island-surface relative flex h-full w-full min-h-0 min-w-0 overflow-hidden {headerBottom
    ? 'flex-col-reverse'
    : 'flex-col'}"
>
  {#if showHeader}
    <div
      role="presentation"
      data-island-header
      class="island-header flex shrink-0 items-center gap-2 px-3 py-1.5 {headerBottom
        ? 'border-t'
        : 'border-b'}"
      onpointerdown={headerPointerDown}
      onpointerup={headerPointerUp}
      onpointercancel={headerPointerCancel}
    >
      <span
        class="island-title min-w-0 shrink truncate text-[11px] font-semibold uppercase tracking-wider"
      >
        {headingText}
      </span>
      {#if tabs.length > 1}
        <div
          role="tablist"
          aria-label={headingText}
          class="island-tabs ml-auto flex min-w-0 items-center gap-1 overflow-x-auto"
        >
          {#each tabs as tab (tab.id)}
            {@const selected = activeTab?.id === tab.id}
            {@const badge = tabBadge(tab)}
            {@const label = tabDisplayLabel(tab, settings.deck.pages)}
            <button
              type="button"
              role="tab"
              data-island-tab={tab.id}
              aria-selected={selected}
              class="island-tab flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
              class:island-tab-active={selected}
              onpointerdown={(event) => event.preventDefault()}
              onclick={() => selectTab(tab.id)}
            >
              {#if tab.icon}
                <Icon
                  name={tab.icon}
                  size={12}
                  fallback=""
                />
              {/if}
              <span class="max-w-24 truncate">{label}</span>
              {#if badge}
                <span
                  data-island-badge
                  class="island-badge inline-flex items-center gap-1"
                >
                  <span class="island-badge-dot"></span>
                  {#if badge.text}
                    <span class="tabular-nums">{badge.text}</span>
                  {/if}
                </span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <div
    bind:clientWidth={bodyWidth}
    bind:clientHeight={bodyHeight}
    class="relative grid min-h-0 min-w-0 flex-1 place-items-center overflow-hidden"
  >
    {#if targetPage && compactLayout}
      {#if bodyWidth > 0 && bodyHeight > 0}
        <DeckGrid
          page={targetPage}
          layout={compactLayout}
          availableWidth={bodyWidth}
          availableHeight={bodyHeight}
          pageRenderVisible={pageRenderVisible && parentVisible}
          {editorPreview}
          editing={false}
          onitemschange={() => false}
        />
      {/if}
    {:else if activeTab}
      <div class="grid place-items-center text-xs text-muted-foreground">Unavailable</div>
    {:else}
      <div class="grid place-items-center text-xs text-muted-foreground">No tabs</div>
    {/if}
  </div>
</div>

<style>
  .island-surface {
    container-type: inline-size;
    border-radius: var(--tile-radius, 20px);
    background: rgb(16 18 22 / 0.88);
    border: 1px solid rgb(255 255 255 / 0.09);
    backdrop-filter: blur(18px);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.05);
  }

  .island-header {
    border-color: rgb(255 255 255 / 0.07);
    background: rgb(255 255 255 / 0.025);
    touch-action: pan-x;
  }

  @container (max-width: 320px) {
    .island-header {
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
    }

    .island-tabs {
      margin-left: 0;
    }
  }

  .island-title {
    color: rgb(255 255 255 / 0.58);
  }

  .island-tabs {
    scrollbar-width: none;
    -ms-overflow-style: none;
  }

  .island-tabs::-webkit-scrollbar {
    display: none;
  }

  .island-tab {
    border: 1px solid transparent;
    background: transparent;
    color: rgb(255 255 255 / 0.62);
    cursor: pointer;
    line-height: 1.1;
  }

  .island-tab:hover {
    color: rgb(255 255 255 / 0.88);
    background: rgb(255 255 255 / 0.06);
  }

  .island-tab-active {
    border-color: rgb(255 255 255 / 0.14);
    background: rgb(255 255 255 / 0.13);
    color: rgb(255 255 255 / 0.96);
  }

  .island-badge {
    font-size: 10px;
    font-weight: 600;
    color: rgb(134 239 172 / 0.95);
  }

  .island-badge-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #4ade80;
    box-shadow: 0 0 6px rgb(74 222 128 / 0.7);
  }
</style>
