<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { IslandEdge, PinnedIsland } from '../model';
  import PinnedIslandDock from './PinnedIslandDock.svelte';

  let {
    islands,
    activePageId,
    visible = true,
    editor,
    children,
  }: {
    islands: readonly PinnedIsland[];
    activePageId: string;
    visible?: boolean;
    editor?: { selectedId?: string; select: (id: string) => void };
    children?: Snippet;
  } = $props();
</script>

{#snippet dock(edge: IslandEdge)}
  {#each islands.filter((entry) => entry.edge === edge) as island (island.id)}
    <PinnedIslandDock
      {island}
      {activePageId}
      {visible}
      editorPreview={!!editor}
      selected={editor?.selectedId === island.id}
      onselect={editor && (() => editor.select(island.id))}
    />
  {/each}
{/snippet}

{@render dock('top')}
<div class="flex min-h-0 min-w-0 flex-1">
  {@render dock('left')}
  {#if children}
    {@render children()}
  {:else}
    <div class="min-h-0 min-w-0 flex-1"></div>
  {/if}
  {@render dock('right')}
</div>
{@render dock('bottom')}
