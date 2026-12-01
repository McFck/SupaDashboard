<script lang="ts">
  // Tabbed header bar for an island with X-axis-only horizontal scroll/panning and animated active pill.
  import { onDestroy, tick } from 'svelte';
  import { Badge } from '$lib/components/ui/badge';
  import { runtimeView } from '../../../app/runtime/state';
  import { settings } from '../../settings/state.svelte';
  import Icon from '../../controls/ui/Icon.svelte';
  import { stepIslandTab, type IslandTab } from '../model';
  import { resolveTabStatus } from '../status';
  import { IslandTabStrip } from './island-strip.svelte';

  let {
    tabs,
    activeId,
    titleText,
    ariaLabel,
    bottom = false,
    bodyWidth = 0,
    onselect,
  }: {
    tabs: readonly IslandTab[];
    activeId: string | undefined;
    titleText: string;
    ariaLabel: string;
    bottom?: boolean;
    bodyWidth?: number;
    onselect: (tabId: string) => void;
  } = $props();

  const showTabs = $derived(tabs.length > 1);
  const pagesById = $derived(new Map(settings.deck.pages.map((entry) => [entry.id, entry])));
  const strip = new IslandTabStrip({
    selectTab: (tabId) => onselect(tabId),
    canStep: () => tabs.length > 1,
    stepTab: (direction) => {
      const next = stepIslandTab(tabs, activeId, direction);
      if (next) {
        onselect(next.id);
      }
    },
  });

  let previousActiveId: string | undefined;
  $effect(() => {
    const currentActive = activeId;
    void [tabs.length, bodyWidth, $runtimeView.variables.revision];
    const tabChanged = previousActiveId !== undefined && previousActiveId !== currentActive;
    previousActiveId = currentActive;
    let cancelled = false;
    void tick().then(() => {
      if (!cancelled) {
        strip.measure(tabChanged);
      }
    });
    return () => {
      cancelled = true;
    };
  });

  onDestroy(() => strip.destroy());

  function tabLabel(tab: IslandTab) {
    return tab.label?.trim() || pagesById.get(tab.pageId)?.name || 'Missing page';
  }
</script>

<div
  role="presentation"
  data-island-header={showTabs ? 'tabs' : 'title'}
  data-swipe-x={showTabs ? 'true' : undefined}
  class="island-header flex shrink-0 items-center gap-2.5 px-3 py-2 {bottom
    ? 'border-t'
    : 'border-b'}"
  class:touch-none={!showTabs}
  onpointerdown={(event) => strip.headerPointerDown(event)}
  onpointerup={(event) => strip.headerPointerUp(event)}
  onpointercancel={() => strip.headerPointerCancel()}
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
      use:strip.attachList
      role="tablist"
      tabindex="-1"
      aria-label={ariaLabel}
      class="island-tabs relative flex min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden outline-none {titleText
        ? 'ml-auto'
        : 'w-full'}"
      onpointerdown={(event) => strip.pointerDown(event)}
      onpointermove={(event) => strip.pointerMove(event)}
      onpointerup={(event) => strip.pointerUp(event)}
      onpointercancel={() => strip.pointerCancel()}
      onwheel={(event) => strip.wheel(event)}
    >
      {#if strip.indicator}
        <span
          aria-hidden="true"
          class="island-pill-indicator"
          class:island-pill-animated={strip.animate}
          style:width="{strip.indicator.w}px"
          style:transform="translate3d({strip.indicator.x}px, 0, 0)"
        ></span>
      {/if}
      {#each tabs as tab (tab.id)}
        {@const selected = activeId === tab.id}
        {@const badge = resolveTabStatus(
          tab,
          pagesById.get(tab.pageId),
          settings.controls,
          $runtimeView.variables,
        )}
        {@const label = tabLabel(tab)}
        <button
          type="button"
          role="tab"
          data-island-tab={tab.id}
          aria-selected={selected}
          class="island-tab relative z-10 flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors"
          class:flex-1={!titleText && tabs.length <= 4}
          class:island-tab-active={selected}
          onclick={(event) => strip.tabClick(event, tab.id)}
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
            {#if badge.kind === 'text'}
              <Badge
                data-island-badge
                variant="outline"
                class="h-[18px] max-w-20 shrink-0 truncate px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground"
              >
                {badge.text}
              </Badge>
            {:else}
              <span
                data-island-badge
                aria-hidden="true"
                class="size-1.5 shrink-0 rounded-full bg-foreground/65"
              ></span>
            {/if}
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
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

    .island-tab {
      padding-inline: 10px;
      font-size: 12px;
      gap: 4px;
    }
  }

  .island-title {
    color: var(--muted-foreground, #a39a91);
  }

  .island-tabs {
    padding: 2px;
    border-radius: 999px;
    background: rgb(255 236 220 / 0.045);
    touch-action: pan-x;
    overscroll-behavior-x: contain;
    overscroll-behavior-y: none;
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
  }

  .island-pill-animated {
    transition:
      transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
      width 220ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .island-pill-animated {
      transition: none;
    }
  }

  .island-tab {
    border: 0;
    background: transparent;
    color: var(--muted-foreground, #a39a91);
    cursor: pointer;
    line-height: 1.15;
    touch-action: pan-x;
    user-select: none;
  }

  .island-tab:hover {
    color: var(--foreground, #f2ece6);
  }

  .island-tab-active {
    color: var(--foreground, #f2ece6);
  }
</style>
