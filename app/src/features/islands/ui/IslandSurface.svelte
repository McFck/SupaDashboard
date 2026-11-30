<script lang="ts">
  // Renders a tabbed mini-page island with persistent mounted tab panels (no remount or state reset on switch).
  import { onDestroy, untrack } from 'svelte';
  import { runtimeCommands } from '../../../app/runtime/commands';
  import { runtimeView } from '../../../app/runtime/state';
  import { settings } from '../../settings/state.svelte';
  import DeckGrid from '../../layout/ui/DeckGrid.svelte';
  import { getIslandAncestry, setIslandAncestry } from '../context';
  import {
    cropPageLayout,
    resolveActiveTab,
    tabDisplayLabel,
    tabTargetPage,
    type IslandHeaderMode,
    type IslandTab,
    type IslandTransition,
  } from '../model';
  import IslandHeader from './IslandHeader.svelte';
  import { IslandMotion } from './island-motion.svelte';
  import { previewScaleFor } from './island-strip.svelte';

  let {
    islandId,
    title,
    header = 'auto',
    transition = 'slide',
    tabs,
    parentVisible = true,
    pageRenderVisible = false,
    editorPreview = false,
    pinned = false,
    visibleCols,
    visibleRows,
    hostPageId,
  }: {
    islandId: string;
    title?: string;
    header?: IslandHeaderMode;
    transition?: IslandTransition;
    tabs: readonly IslandTab[];
    parentVisible?: boolean;
    pageRenderVisible?: boolean;
    editorPreview?: boolean;
    pinned?: boolean;
    /** Optional visible column cap (left/right pinned islands); overflow scrolls along X. */
    visibleCols?: number;
    /** Optional visible row cap (top/bottom pinned islands); overflow scrolls along Y. */
    visibleRows?: number;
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

  const panelNodes = new Map<string, HTMLElement>();

  function registerPanel(node: HTMLElement, tabId: string) {
    panelNodes.set(tabId, node);
    return {
      destroy() {
        if (panelNodes.get(tabId) === node) {
          panelNodes.delete(tabId);
        }
      },
    };
  }

  const runtimeTabId = $derived($runtimeView.islandTabs?.[islandId]);
  const activeTab = $derived(
    resolveActiveTab(tabs, editorPreview ? (localTabId ?? runtimeTabId) : runtimeTabId),
  );
  const activeId = $derived(activeTab?.id);
  const activeIndex = $derived(
    activeId
      ? Math.max(
          0,
          tabs.findIndex((entry) => entry.id === activeId),
        )
      : 0,
  );
  const childAncestry = $derived.by(() => {
    const set = new Set(hostAncestry);
    for (const tab of tabs) {
      const page = tabTargetPage(tab, settings.deck.pages, hostAncestry);
      if (page) {
        set.add(page.id);
      }
    }
    return set;
  });
  setIslandAncestry(() => childAncestry);

  let shownTab: { id: string; index: number } | undefined;
  const motion = new IslandMotion({
    panel: (id) => panelNodes.get(id),
    transition: () => transition,
    width: () => bodyWidth,
  });

  // Start WAAPI before paint so the incoming tab never flashes at rest before animating.
  $effect.pre(() => {
    const id = activeId;
    const index = activeIndex;
    untrack(() => {
      if (id && shownTab && shownTab.id !== id) {
        const direction: 1 | -1 = index < shownTab.index ? -1 : 1;
        motion.start(shownTab.id, id, direction);
      }
      shownTab = id ? { id, index } : undefined;
    });
  });

  onDestroy(() => motion.destroy());

  const trimmedTitle = $derived(title?.trim() ?? '');
  const showTabs = $derived(tabs.length > 1);
  // Avoid repeating the active tab's name in the title when the tab switcher already shows it.
  const titleText = $derived(
    trimmedTitle || (!showTabs && activeTab ? tabDisplayLabel(activeTab, settings.deck.pages) : ''),
  );
  const showHeader = $derived(header !== 'auto' || showTabs || Boolean(trimmedTitle));
  const headerBottom = $derived(header === 'bottom');
  const ariaLabel = $derived(
    trimmedTitle || (activeTab ? tabDisplayLabel(activeTab, settings.deck.pages) : 'Island'),
  );

  function selectTab(tabId: string) {
    if (activeId === tabId) {
      return;
    }
    if (editorPreview) {
      localTabId = tabId;
      return;
    }
    void runtimeCommands.requestIslandTab(islandId, tabId).catch((error) => {
      console.warn('island tab change', error);
    });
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
    <IslandHeader
      {tabs}
      {activeId}
      {titleText}
      {ariaLabel}
      bottom={headerBottom}
      {bodyWidth}
      onselect={selectTab}
    />
  {/if}

  <div
    bind:clientWidth={bodyWidth}
    bind:clientHeight={bodyHeight}
    class="relative min-h-0 min-w-0 flex-1 overflow-hidden"
  >
    {#if tabs.length === 0}
      <div class="grid h-full w-full place-items-center text-xs text-muted-foreground">No tabs</div>
    {:else}
      {#each tabs as tab (tab.id)}
        {@const isActive = activeId === tab.id}
        {@const isLeaving = motion.leavingId === tab.id}
        {@const isShown = isActive || isLeaving}
        {@const page = tabTargetPage(tab, settings.deck.pages, hostAncestry)}
        {@const layout = page ? cropPageLayout(page) : undefined}
        {@const fitCols = layout
          ? visibleCols
            ? Math.min(layout.cols, visibleCols)
            : layout.cols
          : 1}
        {@const fitRows = layout
          ? visibleRows
            ? Math.min(layout.rows, visibleRows)
            : layout.rows
          : 1}
        {@const zoom =
          editorPreview && layout
            ? previewScaleFor(bodyWidth, bodyHeight, fitCols, fitRows, layout.gap)
            : 1}
        {@const scrollX =
          !editorPreview && Boolean(layout && visibleCols && layout.cols > visibleCols)}
        {@const scrollY =
          !editorPreview && Boolean(layout && visibleRows && layout.rows > visibleRows)}
        <div
          use:registerPanel={tab.id}
          data-island-panel={tab.id}
          data-island-layer={isActive ? 'incoming' : isLeaving ? 'outgoing' : 'hidden'}
          aria-hidden={!isActive}
          inert={!isActive}
          class="island-panel absolute inset-0 {scrollX
            ? 'island-scroll-x overflow-x-auto overflow-y-hidden'
            : scrollY
              ? 'island-scroll-y overflow-x-hidden overflow-y-auto'
              : 'grid place-items-center overflow-hidden'}"
          class:island-panel-hidden={!isShown}
          class:pointer-events-none={!isActive}
          class:island-panel-animating={isShown && motion.leavingId !== null}
        >
          {#if page && layout}
            {#if bodyWidth > 0 && bodyHeight > 0}
              {#if zoom > 1}
                <div
                  data-island-preview-frame
                  class="relative overflow-hidden"
                  style:width="{bodyWidth}px"
                  style:height="{bodyHeight}px"
                >
                  <div
                    class="origin-top-left"
                    style:width="{bodyWidth * zoom}px"
                    style:height="{bodyHeight * zoom}px"
                    style:transform="scale({1 / zoom})"
                  >
                    <DeckGrid
                      {page}
                      {layout}
                      availableWidth={bodyWidth * zoom}
                      availableHeight={bodyHeight * zoom}
                      fill={true}
                      {visibleCols}
                      {visibleRows}
                      visible={false}
                      pageRenderVisible={false}
                      editorPreview={true}
                      editing={false}
                      onitemschange={() => false}
                    />
                  </div>
                </div>
              {:else}
                <DeckGrid
                  {page}
                  {layout}
                  availableWidth={bodyWidth}
                  availableHeight={bodyHeight}
                  fill={true}
                  {visibleCols}
                  {visibleRows}
                  visible={isActive && parentVisible}
                  pageRenderVisible={isShown && pageRenderVisible && parentVisible}
                  {editorPreview}
                  editing={false}
                  onitemschange={() => false}
                />
              {/if}
            {/if}
          {:else}
            <div class="grid place-items-center text-xs text-muted-foreground">Unavailable</div>
          {/if}
        </div>
      {/each}
    {/if}
  </div>
</div>

<style>
  /* Opaque Akira surface without backdrop-filter prevents Chromium layer-sampling flashes on nested islands. */
  .island-surface {
    container-type: inline-size;
    border-radius: var(--tile-radius, 20px);
    background: var(--background, #171412);
    border: 1px solid var(--tile-edge, rgb(255 236 220 / 9%));
  }

  .island-panel {
    contain: layout style;
  }

  .island-scroll-x {
    touch-action: pan-x;
    scrollbar-width: none;
  }

  .island-scroll-y {
    touch-action: pan-y;
    scrollbar-width: none;
  }

  .island-scroll-x::-webkit-scrollbar,
  .island-scroll-y::-webkit-scrollbar {
    display: none;
  }

  .island-panel-animating {
    will-change: transform, opacity;
  }

  .island-panel-hidden {
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
  }
</style>
