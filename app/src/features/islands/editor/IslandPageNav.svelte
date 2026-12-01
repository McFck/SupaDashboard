<script lang="ts">
  // Top navigation bar shown in the layout editor while editing an island's mini-pages.
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import PanelsTopLeft from '@lucide/svelte/icons/panels-top-left';
  import Plus from '@lucide/svelte/icons/plus';
  import { Button } from '$lib/components/ui/button';
  import { settings } from '../../settings/state.svelte';
  import { tabDisplayLabel, type IslandTab } from '../model';

  let {
    islandName,
    tabs,
    selectedPageId,
    onback,
    onselect,
    onaddtab,
  }: {
    islandName: string;
    tabs: readonly IslandTab[];
    selectedPageId: string;
    onback: () => void;
    onselect: (pageId: string) => void;
    onaddtab?: () => void;
  } = $props();
</script>

<div class="flex min-w-0 flex-1 items-center gap-2.5">
  <Button
    variant="ghost"
    size="sm"
    class="shrink-0 gap-1.5 px-2.5"
    onclick={onback}
  >
    <ArrowLeft class="size-4" />
    <span>Back</span>
  </Button>

  <div
    class="flex max-w-44 shrink-0 items-center gap-1.5 rounded-md border border-border/80 bg-secondary/70 px-2.5 py-1 text-sm font-semibold text-foreground"
  >
    <PanelsTopLeft class="size-3.5 shrink-0 text-muted-foreground" />
    <span class="min-w-0 truncate">{islandName}</span>
  </div>

  <span
    aria-hidden="true"
    class="h-4 w-px shrink-0 bg-border"
  ></span>

  <div
    role="tablist"
    aria-label={`${islandName} tabs`}
    class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden py-1 [scrollbar-width:none]"
  >
    {#each tabs as tab (tab.id)}
      {@const active = tab.pageId === selectedPageId}
      <button
        type="button"
        role="tab"
        aria-selected={active}
        class="h-8 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors {active
          ? 'bg-card text-foreground'
          : 'text-muted-foreground hover:bg-card/50 hover:text-foreground'}"
        onclick={() => onselect(tab.pageId)}
      >
        {tabDisplayLabel(tab, settings.deck.pages)}
      </button>
    {/each}
    {#if onaddtab}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Add tab"
        class="shrink-0"
        onclick={onaddtab}
      >
        <Plus />
      </Button>
    {/if}
  </div>
</div>
