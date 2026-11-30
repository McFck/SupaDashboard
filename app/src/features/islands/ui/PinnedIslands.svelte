<script lang="ts">
  // Renders one docked pinned island along an edge of the dashboard workspace.
  import { pinnedDockPercent, type PinnedIsland } from '../model';
  import IslandSurface from './IslandSurface.svelte';

  let {
    island,
    activePageId,
    editorPreview = false,
  }: {
    island: PinnedIsland;
    activePageId?: string;
    editorPreview?: boolean;
  } = $props();

  const horizontal = $derived(island.edge === 'left' || island.edge === 'right');
  const percent = $derived(pinnedDockPercent(island.edge, island.size));
</script>

<aside
  aria-label={island.title || `Pinned island (${island.edge})`}
  data-pinned-island-slot={island.edge}
  class="pinned-slot shrink-0 min-h-0 min-w-0 p-2"
  style:width={horizontal ? `${percent}%` : '100%'}
  style:height={horizontal ? '100%' : `${percent}%`}
>
  <IslandSurface
    islandId={island.id}
    title={island.title}
    header={island.header}
    transition={island.transition ?? 'slide'}
    tabs={island.tabs}
    parentVisible={true}
    pageRenderVisible={!editorPreview}
    {editorPreview}
    pinned={true}
    visibleCols={horizontal ? island.size : undefined}
    visibleRows={horizontal ? undefined : island.size}
    hostPageId={activePageId}
  />
</aside>

<style>
  .pinned-slot {
    box-sizing: border-box;
    --tile-radius: 18px;
  }
</style>
