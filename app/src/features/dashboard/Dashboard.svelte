<script lang="ts">
  // The dashboard window: transparent and frameless; a colour backdrop, or the native wallpaper window below it,
  // sits behind the applet.
  import { onMount, tick, untrack } from 'svelte';
  import { isTauri } from '@tauri-apps/api/core';
  import AppletHost from '../applets/AppletHost.svelte';
  import { appletFor } from '../applets/deck';
  import { settings } from '../settings/state.svelte';
  import { pageById, swipeablePages } from '../layout/pages';
  import { runtimeView } from '../../app/runtime/state';
  import { setMediaContentPages } from '../media/content-visibility';
  import { runtimeCommands } from '../../app/runtime/commands';
  import { DashboardWindow } from './dashboard-window.svelte';
  import { DashboardCursor } from './dashboard-cursor.svelte';
  import { DragGaps } from './drag-gaps.svelte';
  import { DECK_PINNED_LAYER, deckPinnedOffset, pageOffset } from './page-motion';
  import { Pager } from './pager.svelte';
  import PageDots from './PageDots.svelte';
  import ResizeGrips from './ResizeGrips.svelte';
  import IslandDocks from '../islands/ui/IslandDocks.svelte';
  import { splitReflowHidden } from '../display/split-controller';
  import { pinnedDockPercent } from '../islands/layout';
  import { readIslandOptions, resolveActiveTab } from '../islands/model';

  const { requestPageChange } = runtimeCommands;

  const deckPages = $derived(settings.deck.pages.filter((candidate) => !candidate.island));
  const page = $derived(pageById(deckPages, $runtimeView.activePage || settings.deck.activePage)!);
  const bg = $derived(settings.display.background);
  const carouselPages = $derived(swipeablePages(settings.deck.pages));
  const pagerPages = $derived(
    carouselPages.some((candidate) => candidate.id === page.id) ? carouselPages : [page],
  );
  const showDots = $derived(carouselPages.length > 1);
  const enabledPinned = $derived(
    (settings.deck.pinnedIslands ?? []).filter(
      (island) => island.enabled && island.tabs.length > 0,
    ),
  );
  // Pins shown on applets stay docked outside the pager.
  const persistentPinned = $derived(enabledPinned.filter((island) => island.showOnApplets));
  const deckPinned = $derived(enabledPinned.filter((island) => !island.showOnApplets));
  const deckInsets = $derived.by(() => {
    const inset = { top: 0, right: 0, bottom: 0, left: 0 };
    for (const island of deckPinned) {
      inset[island.edge] = pinnedDockPercent(island.edge, island.size);
    }
    return inset;
  });
  const activePinned = $derived(page.applet ? persistentPinned : enabledPinned);

  let shell: HTMLDivElement;
  let pageHost: HTMLDivElement;
  let pageHostWidth = $state(0);
  let gaps = $state<DragGaps>();
  let cursor = $state<DashboardCursor>();
  let shownPage = '';
  let suppressClick = false;

  const isAppletPage = (id: string) =>
    Boolean(settings.deck.pages.find((candidate) => candidate.id === id)?.applet);

  const dashboard = new DashboardWindow(
    () => settings.display,
    () => ({ page: $state.snapshot(page), bottomInset: showDots ? 34 : 0 }),
  );
  const pager = new Pager({
    shell: () => shell,
    viewport: () => pageHost,
    deckWidth: () => pageHostWidth * (1 - (deckInsets.left + deckInsets.right) / 100),
    pages: () => pagerPages,
    pageId: () => page.id,
    fullscreen: () => dashboard.appliedFullscreen,
    canDragWindow: () => isTauri() && !dashboard.appliedFullscreen,
    startWindowDrag: (pointerType) => dashboard.startDrag(pointerType),
    requestPage: (pageId) => requestPageChange({ page: pageId }, 'swipe'),
    onSettled: () => {
      gaps?.observeNodes();
      gaps?.schedule();
    },
    onChanged: () => gaps?.schedule(),
  });
  const deckOverlayOffset = $derived(
    deckPinned.length ? deckPinnedOffset(pager.frames, pageHostWidth, isAppletPage) : null,
  );

  $effect(() => {
    const visiblePages = new Set(
      pager.frames.filter((frame) => frame.mediaVisible).map((frame) => frame.id),
    );
    const tabs = $runtimeView.islandTabs ?? {};
    for (const pinned of activePinned) {
      const active = resolveActiveTab(pinned.tabs, tabs[pinned.id]);
      if (active) {
        visiblePages.add(active.pageId);
      }
    }
    for (const item of page.items) {
      const control = settings.controls.find((entry) => entry.id === item.control);
      if (control?.type === 'island') {
        const active = resolveActiveTab(readIslandOptions(control.options).tabs, tabs[control.id]);
        if (active) {
          visiblePages.add(active.pageId);
        }
      }
    }
    setMediaContentPages([...visiblePages]);
  });

  onMount(() => {
    const dashboardCursor = new DashboardCursor(document.documentElement);
    cursor = dashboardCursor;
    pager.start();
    const dragGaps = new DragGaps(shell, pageHost, () => pager.busy);
    gaps = dragGaps;
    dashboard.start();

    return () => {
      dashboardCursor.destroy();
      dashboard.destroy();
      pager.destroy();
      setMediaContentPages([]);
      dragGaps.destroy();
    };
  });

  // The page changed from outside a swipe (dots, actions, another window) or the page order, applet or
  // fullscreen state changed.
  $effect(() => {
    const id = page.id;
    if (shownPage && shownPage !== id) {
      suppressClick = true;
    }
    shownPage = id;
    pager.reconcile(id);
  });

  // The visible page's geometry or placements changed: the drag areas move with them.
  $effect(() => {
    const active = page;
    void dashboard.appliedFullscreen;
    void [active.id, active.cols, active.rows, active.size, active.gap, active.sizing];
    for (const item of active.items) {
      void [item.x, item.y, item.w, item.h];
    }
    for (const pinned of enabledPinned) {
      void [pinned.id, pinned.edge, pinned.size, pinned.header, pinned.tabs.length];
    }
    if (gaps) {
      void tick().then(() => {
        gaps?.observeNodes();
        gaps?.schedule();
      });
    }
  });

  // Width or horizontal deck insets can change when a dock or the window resizes.
  $effect(() => {
    void [deckInsets.left, deckInsets.right];
    if (pageHostWidth > 0) {
      untrack(() => pager.resize());
    }
  });

  // Display policy changes are serialized; backdrop edits stay outside native window effects.
  $effect(() => {
    void [settings.display.monitor, settings.display.fullscreen, settings.display.alwaysOnTop];
    dashboard.requestChanged();
  });

  $effect(() => {
    void [bg.mode, bg.radius];
    dashboard.backdropChanged();
  });

  $effect(() => {
    void [page.id, page.cols, page.rows, page.gap, showDots];
    dashboard.gridChanged();
  });

  function goToPage(pageId: string) {
    void requestPageChange({ page: pageId }, 'dot').catch((error) =>
      console.warn('page navigation', error),
    );
  }

  function pointerDownCapture(event: PointerEvent) {
    if (event.isPrimary && event.button === 0) {
      suppressClick = false;
    }
    pager.pointerDown(event);
  }

  // Drop the trailing browser click from a pointerup gesture (e.g. Go to Page button) that just switched pages.
  function clickCapture(event: MouseEvent) {
    if (suppressClick && event.detail > 0) {
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
</script>

<div
  role="region"
  aria-label="Dashboard"
  class="dashboard-shell relative h-full w-full overflow-hidden"
  data-fullscreen={dashboard.appliedFullscreen}
  data-hovered={dashboard.showChrome}
  data-cursor={cursor?.visible ? 'mouse' : 'hidden'}
  style:border-radius="{dashboard.appliedFullscreen ? 0 : bg.radius}px"
  bind:this={shell}
  onpointerdowncapture={pointerDownCapture}
  onclickcapture={clickCapture}
  onpointerenter={dashboard.pointerEnter}
  onpointerleave={dashboard.pointerLeave}
>
  {#if bg.mode === 'color'}
    <div
      aria-hidden="true"
      class="dashboard-backdrop"
      style:background={bg.color}
      style:opacity={Number.isFinite(bg.opacity) ? Math.max(0, Math.min(1, bg.opacity)) : 0}
    ></div>
  {/if}
  <div
    class="dashboard-workspace flex h-full w-full min-h-0 min-w-0 flex-col"
    class:dashboard-reflow-hidden={$splitReflowHidden}
  >
    <IslandDocks
      islands={persistentPinned}
      activePageId={page.id}
    >
      <div
        class="dashboard-applet relative min-h-0 min-w-0 flex-1"
        bind:this={pageHost}
        bind:clientWidth={pageHostWidth}
      >
        <div
          class="dashboard-pages"
          style:clip-path={deckOverlayOffset === 0
            ? `inset(${deckInsets.top}% ${deckInsets.right}% ${deckInsets.bottom}% ${deckInsets.left}%)`
            : undefined}
        >
          {#each pager.frames as frame (frame.id)}
            {@const framePage = settings.deck.pages.find((candidate) => candidate.id === frame.id)}
            {#if framePage}
              <div
                class="dashboard-page-frame"
                class:dashboard-page-inactive={!frame.active}
                data-visible-page={frame.active ? 'true' : undefined}
                aria-hidden={!frame.active}
                inert={!frame.active}
                style:transform={pageOffset(frame.offset)}
                use:pager.motion.register={frame.id}
              >
                <div
                  class="dashboard-deck-region"
                  class:dashboard-page-inset={showDots && !framePage.applet}
                  style:top="{!framePage.applet ? deckInsets.top : 0}%"
                  style:right="{!framePage.applet ? deckInsets.right : 0}%"
                  style:bottom="{!framePage.applet ? deckInsets.bottom : 0}%"
                  style:left="{!framePage.applet ? deckInsets.left : 0}%"
                >
                  <AppletHost
                    applet={appletFor(framePage)}
                    page={framePage}
                    visible={frame.active && (!framePage.applet || !pager.busy)}
                    pageRenderVisible={frame.mediaVisible}
                  />
                </div>
              </div>
            {/if}
          {/each}
        </div>
        {#if deckPinned.length}
          <div
            class="deck-pinned-overlay flex flex-col"
            class:invisible={deckOverlayOffset === null}
            aria-hidden={deckOverlayOffset === null}
            inert={deckOverlayOffset === null}
            style:transform={pageOffset(deckOverlayOffset ?? 0)}
            use:pager.motion.register={DECK_PINNED_LAYER}
          >
            <IslandDocks
              islands={deckPinned}
              activePageId={page.id}
              visible={deckOverlayOffset !== null}
            />
          </div>
        {/if}
        {#if showDots}
          <PageDots
            pages={carouselPages}
            currentId={page.id}
            onselect={goToPage}
          />
        {/if}
      </div>
    </IslandDocks>
  </div>
  {#if !pager.busy && gaps}
    {#each gaps.rects as gap, index (index)}
      <div
        aria-hidden="true"
        class="dashboard-drag-gap"
        style:left="{gap.x}px"
        style:top="{gap.y}px"
        style:width="{gap.width}px"
        style:height="{gap.height}px"
      ></div>
    {/each}
  {/if}
  {#if !dashboard.appliedFullscreen}
    <div
      aria-hidden="true"
      class="resize-cues"
    ></div>
  {/if}
</div>
<!-- Outside the shell so its rounded clip cannot cut the corner grips away. -->
{#if !dashboard.appliedFullscreen}
  <ResizeGrips {dashboard} />
{/if}

<style>
  :global(body:has(.dashboard-shell[data-cursor='hidden'])),
  :global(body:has(.dashboard-shell[data-cursor='hidden']) *) {
    cursor: none !important;
  }

  :global(.dashboard-shell),
  :global(.dashboard-shell *) {
    -webkit-app-region: no-drag;
  }

  .dashboard-shell {
    isolation: isolate;
    --resize-ink: rgba(255, 255, 255, 0.15);
  }

  /* Dragged through startDragging: WebView2's app-region never moved this no-activate window and swallowed the press. */
  .dashboard-drag-gap {
    position: absolute;
    z-index: 20;
    touch-action: none;
  }

  .dashboard-backdrop {
    position: absolute;
    z-index: 0;
    inset: 0;
    pointer-events: none;
    border-radius: inherit;
  }

  .dashboard-workspace {
    position: absolute;
    z-index: 10;
    inset: 0;
    opacity: 1;
    transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .dashboard-reflow-hidden {
    opacity: 0;
    pointer-events: none;
    transition: opacity 70ms ease-out;
  }

  .dashboard-applet {
    overflow: hidden;
  }

  .dashboard-pages,
  .dashboard-page-frame {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .dashboard-pages {
    overflow: hidden;
    contain: layout paint;
  }

  .dashboard-page-frame {
    will-change: transform;
  }

  .dashboard-deck-region {
    position: absolute;
  }

  .deck-pinned-overlay {
    position: absolute;
    inset: 0;
    z-index: 5;
    pointer-events: none;
    will-change: transform;
  }

  /* Deck pages leave room for the page dots; applet pages run to the bottom edge and the dots float over them. */
  .dashboard-page-inset {
    box-sizing: border-box;
    padding-bottom: 34px;
  }

  .dashboard-page-inactive {
    pointer-events: none;
  }

  /* Shared by the DOM grips and the native border. */
  .resize-cues {
    position: absolute;
    z-index: 40;
    inset: 0;
    pointer-events: none;
    border-radius: inherit;
    box-shadow: inset 0 0 0 1.5px var(--resize-ink);
    opacity: 0;
    transition: opacity 160ms ease-out;
  }

  .dashboard-shell[data-hovered='true'] .resize-cues {
    --resize-ink: rgba(255, 255, 255, 0.32);
    opacity: 1;
    transition-duration: 120ms;
  }

  @media (prefers-reduced-motion: reduce) {
    .dashboard-workspace,
    .dashboard-reflow-hidden,
    .resize-cues,
    .dashboard-shell[data-hovered='true'] .resize-cues {
      transition-duration: 0ms;
    }
  }

  @media (pointer: coarse) {
    .resize-cues {
      --resize-ink: rgba(255, 255, 255, 0.08);
    }
  }
</style>
