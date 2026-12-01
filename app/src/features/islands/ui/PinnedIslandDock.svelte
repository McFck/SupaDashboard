<script lang="ts">
  // Renders one docked pinned island along an edge of the dashboard workspace with smooth reveal transitions.
  import { pinnedDockPercent } from '../layout';
  import type { PinnedIsland } from '../model';
  import { dockSlide } from './dock-motion';
  import IslandSurface from './IslandSurface.svelte';

  let {
    island,
    activePageId,
    editorPreview = false,
    visible = true,
    selected = false,
    onselect,
  }: {
    island: PinnedIsland;
    activePageId?: string;
    editorPreview?: boolean;
    visible?: boolean;
    selected?: boolean;
    onselect?: () => void;
  } = $props();

  const horizontal = $derived(island.edge === 'left' || island.edge === 'right');
  const percent = $derived(pinnedDockPercent(island.edge, island.size));

  function handleClick(event: MouseEvent) {
    if (!editorPreview || !onselect) {
      return;
    }
    event.stopPropagation();
    onselect();
  }

  function revealDock(node: Element) {
    return editorPreview ? { duration: 0 } : dockSlide(node, { edge: island.edge });
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<aside
  in:revealDock
  aria-label={island.title || `Pinned island (${island.edge})`}
  data-pinned-island-slot={island.edge}
  class="pinned-slot relative pointer-events-auto shrink-0 min-h-0 min-w-0 p-2 {editorPreview &&
  onselect
    ? 'cursor-pointer'
    : ''}"
  style:width={horizontal ? `${percent}%` : '100%'}
  style:height={horizontal ? '100%' : `${percent}%`}
  onclick={handleClick}
>
  {#if editorPreview && onselect}
    <button
      type="button"
      class="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded-md focus:bg-card focus:px-2 focus:py-1"
      onclick={handleClick}>Select {island.title || `${island.edge} pinned island`}</button
    >
  {/if}
  <div
    class="h-full w-full rounded-[18px] transition-shadow {selected ? 'ring-2 ring-ring/70' : ''}"
  >
    <IslandSurface
      islandId={island.id}
      title={island.title}
      header={island.header}
      transition={island.transition ?? 'slide'}
      tabs={island.tabs}
      parentVisible={visible}
      pageRenderVisible={visible && !editorPreview}
      {editorPreview}
      pinned={true}
      hostPageId={activePageId}
    />
  </div>
</aside>

<style>
  .pinned-slot {
    box-sizing: border-box;
    --tile-radius: 18px;
  }
</style>
