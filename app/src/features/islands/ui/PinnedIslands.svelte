<script lang="ts">
  // Renders one docked pinned island along an edge of the dashboard workspace.
  import type { PinnedIsland } from '../model';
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
</script>

<aside
  aria-label={island.title || `Pinned island (${island.edge})`}
  data-pinned-island-slot={island.edge}
  class="pinned-slot shrink-0 min-h-0 min-w-0 p-2"
  style:width={horizontal ? `${island.size}%` : '100%'}
  style:height={horizontal ? '100%' : `${island.size}%`}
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
    hostPageId={activePageId}
  />
</aside>

<style>
  .pinned-slot {
    box-sizing: border-box;
    --tile-radius: 18px;
  }
</style>
