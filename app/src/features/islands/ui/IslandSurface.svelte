<script lang="ts">
  // Renders a tabbed mini-page island with persistent mounted tab panels (no remount or state reset on switch).
  import { onDestroy, tick, untrack } from 'svelte';
  import { Badge } from '$lib/components/ui/badge';
  import { runtimeCommands } from '../../../app/runtime/commands';
  import { runtimeView } from '../../../app/runtime/state';
  import { settings } from '../../settings/state.svelte';
  import type { Page } from '../../settings/schema';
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
    type IslandTransition,
  } from '../model';
  import { resolveTabStatus } from '../status';
  import { IslandMotion } from './island-motion.svelte';

  const SWIPE_THRESHOLD = 44;
  const TAP_SLOP = 16;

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
  let tabListEl = $state<HTMLElement>();
  let indicator = $state<{ x: number; w: number; ready: boolean }>({ x: 0, w: 0, ready: false });
  let headerSwipeStart: { pointerId: number; x: number; y: number } | null = null;
  let tapStart: { pointerId: number; tabId: string; x: number; y: number } | null = null;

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

  function compactLayoutOf(page: Page | undefined) {
    if (!page) {
      return undefined;
    }
    return {
      rows: page.rows,
      cols: page.cols,
      size: page.size,
      sizing: 'auto' as const,
      gap: Math.min(page.gap, 10),
      items: page.items,
    };
  }

  let shownTab: { id: string; index: number } | undefined;
  const motion = new IslandMotion({
    panel: (id) => panelNodes.get(id),
    transition: () => transition,
    width: () => bodyWidth,
  });

  $effect(() => {
    const id = activeId;
    const index = activeIndex;
    untrack(() => {
      if (id && shownTab && shownTab.id !== id) {
        const direction: 1 | -1 = index < shownTab.index ? -1 : 1;
        void motion.transition(shownTab.id, id, direction);
      }
      shownTab = id ? { id, index } : undefined;
    });
  });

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

  function measureIndicator() {
    const list = tabListEl;
    const id = activeId;
    if (!list || !id) {
      indicator = { x: 0, w: 0, ready: false };
      return;
    }
    const button = list.querySelector<HTMLElement>(`[data-island-tab="${CSS.escape(id)}"]`);
    if (!button) {
      indicator = { x: 0, w: 0, ready: false };
      return;
    }
    indicator = { x: button.offsetLeft, w: button.offsetWidth, ready: true };
  }

  $effect(() => {
    void [activeId, tabs.length, bodyWidth, $runtimeView.variables.revision];
    void tick().then(measureIndicator);
  });

  $effect(() => {
    const list = tabListEl;
    if (!list) {
      return;
    }
    const observer = new ResizeObserver(measureIndicator);
    observer.observe(list);
    return () => observer.disconnect();
  });

  onDestroy(() => motion.destroy());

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

  function tabPointerDown(event: PointerEvent, tabId: string) {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    tapStart = { pointerId: event.pointerId, tabId, x: event.clientX, y: event.clientY };
  }

  function tabPointerUp(event: PointerEvent, tabId: string) {
    if (!tapStart || tapStart.pointerId !== event.pointerId || tapStart.tabId !== tabId) {
      return;
    }
    const dx = event.clientX - tapStart.x;
    const dy = event.clientY - tapStart.y;
    tapStart = null;
    event.stopPropagation();
    if (Math.hypot(dx, dy) <= TAP_SLOP) {
      selectTab(tabId);
    }
  }

  function tabClick(event: MouseEvent, tabId: string) {
    if (event.detail === 0 || tapStart === null) {
      selectTab(tabId);
    }
  }

  function headerPointerDown(event: PointerEvent) {
    if (event.button !== 0 || tabs.length <= 1) {
      return;
    }
    if (event.target instanceof Element && event.target.closest('button')) {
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
      const next = stepIslandTab(tabs, activeId, dx < 0 ? 'next' : 'prev');
      if (next) {
        selectTab(next.id);
      }
    }
  }

  function headerPointerCancel() {
    headerSwipeStart = null;
    tapStart = null;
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
      class="island-header flex shrink-0 items-center gap-2.5 px-3 py-2 {headerBottom
        ? 'border-t'
        : 'border-b'}"
      onpointerdown={headerPointerDown}
      onpointerup={headerPointerUp}
      onpointercancel={headerPointerCancel}
    >
      {#if titleText}
        <span
          data-island-title
          class="island-title min-w-0 shrink truncate font-display text-xs font-semibold uppercase tracking-wider"
        >
          {titleText}
        </span>
      {/if}
      {#if showTabs}
        <div
          bind:this={tabListEl}
          role="tablist"
          aria-label={ariaLabel}
          class="island-tabs relative flex min-w-0 items-center gap-1 overflow-x-auto {titleText
            ? 'ml-auto'
            : 'w-full'}"
        >
          {#if indicator.ready}
            <span
              aria-hidden="true"
              class="island-pill-indicator"
              style:width="{indicator.w}px"
              style:transform="translate3d({indicator.x}px, 0, 0)"
            ></span>
          {/if}
          {#each tabs as tab (tab.id)}
            {@const selected = activeId === tab.id}
            {@const badge = tabBadge(tab)}
            {@const label = tabDisplayLabel(tab, settings.deck.pages)}
            <button
              type="button"
              role="tab"
              data-island-tab={tab.id}
              aria-selected={selected}
              class="island-tab relative z-10 flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors"
              class:flex-1={!titleText && tabs.length <= 4}
              class:island-tab-active={selected}
              onpointerdown={(event) => tabPointerDown(event, tab.id)}
              onpointerup={(event) => tabPointerUp(event, tab.id)}
              onpointercancel={() => (tapStart = null)}
              onclick={(event) => tabClick(event, tab.id)}
            >
              {#if tab.icon}
                <Icon
                  name={tab.icon}
                  size={14}
                  fallback=""
                />
              {/if}
              <span class="max-w-32 truncate">{label}</span>
              {#if badge}
                {#if badge.text}
                  <Badge
                    data-island-badge
                    variant="secondary"
                    class="h-[18px] bg-white/[.08] px-1.5 text-[11px] font-medium tabular-nums text-foreground/85"
                  >
                    {badge.text}
                  </Badge>
                {:else}
                  <span
                    data-island-badge
                    aria-hidden="true"
                    class="size-1.5 shrink-0 rounded-full bg-primary"
                  ></span>
                {/if}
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
        {@const layout = compactLayoutOf(page)}
        <div
          use:registerPanel={tab.id}
          data-island-panel={tab.id}
          data-island-layer={isActive ? 'incoming' : isLeaving ? 'outgoing' : 'hidden'}
          aria-hidden={!isActive}
          inert={!isActive}
          class="island-panel absolute inset-0 grid place-items-center"
          class:island-panel-hidden={!isShown}
          class:pointer-events-none={!isActive}
          class:island-panel-animating={isShown && motion.leavingId !== null}
        >
          {#if page && layout}
            {#if bodyWidth > 0 && bodyHeight > 0}
              <DeckGrid
                {page}
                {layout}
                availableWidth={bodyWidth}
                availableHeight={bodyHeight}
                visible={isActive && parentVisible}
                pageRenderVisible={isShown && pageRenderVisible && parentVisible}
                {editorPreview}
                editing={false}
                onitemschange={() => false}
              />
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

  .island-header {
    border-color: var(--border, rgb(255 236 220 / 7%));
    background: var(--sidebar, #131110);
  }

  @container (max-width: 320px) {
    .island-header {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
      padding: 8px 10px;
    }

    .island-tabs {
      margin-left: 0;
      width: 100%;
    }
  }

  .island-title {
    color: var(--muted-foreground, #a39a91);
  }

  .island-tabs {
    padding: 2px;
    border-radius: 999px;
    background: rgb(255 236 220 / 0.045);
    scrollbar-width: none;
    -ms-overflow-style: none;
  }

  .island-tabs::-webkit-scrollbar {
    display: none;
  }

  .island-pill-indicator {
    position: absolute;
    top: 2px;
    bottom: 2px;
    left: 0;
    border-radius: 999px;
    background: var(--card, #24201c);
    border: 1px solid var(--input, rgb(255 236 220 / 11%));
    pointer-events: none;
    transition:
      transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
      width 220ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .island-pill-indicator {
      transition: none;
    }
  }

  .island-tab {
    border: 0;
    background: transparent;
    color: var(--muted-foreground, #a39a91);
    cursor: pointer;
    line-height: 1.15;
    touch-action: manipulation;
    user-select: none;
  }

  .island-tab:hover {
    color: var(--foreground, #f2ece6);
  }

  .island-tab-active {
    color: var(--foreground, #f2ece6);
  }

  .island-panel {
    contain: layout style;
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
