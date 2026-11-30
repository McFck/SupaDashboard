<script lang="ts">
  // Renders a tabbed mini-page island (shared by on-page island tiles and docked pinned islands).
  import { onDestroy, tick, untrack } from 'svelte';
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

  type TabFrame = {
    key: string;
    index: number;
    tab: IslandTab | undefined;
    page: Page | undefined;
  };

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
  let incomingLayer = $state<HTMLElement>();
  let outgoingLayer = $state<HTMLElement>();
  let tabListEl = $state<HTMLElement>();
  let indicator = $state<{ x: number; w: number; ready: boolean }>({ x: 0, w: 0, ready: false });
  let headerSwipeStart: { pointerId: number; x: number; y: number } | null = null;
  let tapStart: { pointerId: number; tabId: string; x: number; y: number } | null = null;

  const runtimeTabId = $derived($runtimeView.islandTabs?.[islandId]);
  const activeTab = $derived(
    resolveActiveTab(tabs, editorPreview ? (localTabId ?? runtimeTabId) : runtimeTabId),
  );
  const activeIndex = $derived(
    activeTab
      ? Math.max(
          0,
          tabs.findIndex((entry) => entry.id === activeTab.id),
        )
      : 0,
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

  const currentFrame = $derived<TabFrame>({
    key: activeTab ? `${activeTab.id}:${targetPage?.id ?? ''}` : 'empty',
    index: activeIndex,
    tab: activeTab,
    page: targetPage,
  });

  let shownFrame: TabFrame | undefined;
  const motion = new IslandMotion<TabFrame>({
    incoming: () => incomingLayer,
    outgoing: () => outgoingLayer,
    transition: () => transition,
    width: () => bodyWidth,
  });

  $effect(() => {
    const next = currentFrame;
    untrack(() => {
      const direction: 1 | -1 = shownFrame && next.index < shownFrame.index ? -1 : 1;
      void motion.show(shownFrame, next, direction);
      shownFrame = next;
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
    const id = activeTab?.id;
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
    void [activeTab?.id, tabs.length, bodyWidth, $runtimeView.variables.revision];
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
    if (activeTab?.id === tabId) {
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
    // Pointer taps already switched on pointerup; keep click for keyboard and programmatic clicks.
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
      const next = stepIslandTab(tabs, activeTab?.id, dx < 0 ? 'next' : 'prev');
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

{#snippet tabBody(frame: TabFrame, interactive: boolean)}
  {@const layout = compactLayoutOf(frame.page)}
  {#if frame.page && layout}
    {#if bodyWidth > 0 && bodyHeight > 0}
      <DeckGrid
        page={frame.page}
        {layout}
        availableWidth={bodyWidth}
        availableHeight={bodyHeight}
        visible={interactive && parentVisible}
        pageRenderVisible={interactive && pageRenderVisible && parentVisible}
        editorPreview={editorPreview || !interactive}
        editing={false}
        onitemschange={() => false}
      />
    {/if}
  {:else if frame.tab}
    <div class="grid place-items-center text-xs text-muted-foreground">Unavailable</div>
  {:else}
    <div class="grid place-items-center text-xs text-muted-foreground">No tabs</div>
  {/if}
{/snippet}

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
          class="island-title min-w-0 shrink truncate text-xs font-semibold uppercase tracking-wider"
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
            {@const selected = activeTab?.id === tab.id}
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
    class="relative min-h-0 min-w-0 flex-1 overflow-hidden"
  >
    {#if motion.outgoing}
      <div
        bind:this={outgoingLayer}
        data-island-layer="outgoing"
        aria-hidden="true"
        inert
        class="pointer-events-none absolute inset-0 grid place-items-center"
      >
        {@render tabBody(motion.outgoing, false)}
      </div>
    {/if}
    <div
      bind:this={incomingLayer}
      data-island-layer="incoming"
      class="absolute inset-0 grid place-items-center"
    >
      {@render tabBody(currentFrame, true)}
    </div>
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
    color: rgb(255 255 255 / 0.6);
  }

  .island-tabs {
    padding: 2px;
    border-radius: 999px;
    background: rgb(255 255 255 / 0.045);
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
    background: rgb(255 255 255 / 0.14);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.14),
      0 1px 3px rgb(0 0 0 / 0.25);
    pointer-events: none;
    transition:
      transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
      width 240ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .island-pill-indicator {
      transition: none;
    }
  }

  .island-tab {
    border: 0;
    background: transparent;
    color: rgb(255 255 255 / 0.64);
    cursor: pointer;
    line-height: 1.15;
    touch-action: manipulation;
    user-select: none;
  }

  .island-tab:hover {
    color: rgb(255 255 255 / 0.9);
  }

  .island-tab-active {
    color: rgb(255 255 255 / 0.98);
  }

  .island-badge {
    font-size: 11px;
    font-weight: 600;
    color: rgb(134 239 172 / 0.95);
  }

  .island-badge-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: #4ade80;
    box-shadow: 0 0 6px rgb(74 222 128 / 0.7);
  }
</style>
