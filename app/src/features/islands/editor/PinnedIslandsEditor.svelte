<script lang="ts">
  import PanelsTopLeft from '@lucide/svelte/icons/panels-top-left';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Switch } from '$lib/components/ui/switch';
  import * as ToggleGroup from '$lib/components/ui/toggle-group';
  import Row from '../../../panel/ui/Row.svelte';
  import Choice from '../../plugins/ui/Choice.svelte';
  import { settings } from '../../settings/state.svelte';
  import {
    addPinnedIsland,
    freePinnedEdges,
    removePinnedIsland,
    updatePinnedIsland,
  } from '../commands';
  import { type IslandEdge } from '../model';
  import IslandTabsDialog from './IslandTabsDialog.svelte';

  const EDGES: { value: IslandEdge; label: string }[] = [
    { value: 'right', label: 'Right' },
    { value: 'left', label: 'Left' },
    { value: 'bottom', label: 'Bottom' },
    { value: 'top', label: 'Top' },
  ];

  const TRANSITION_OPTIONS = [
    { value: 'slide', label: 'Slide' },
    { value: 'fade', label: 'Fade' },
    { value: 'scale', label: 'Scale' },
    { value: 'none', label: 'None' },
  ];

  let {
    oneditpage,
  }: {
    oneditpage?: (pageId: string) => void;
  } = $props();

  let dialogOpen = $state(false);
  let editingIslandId = $state<string>();

  const pinned = $derived(settings.deck.pinnedIslands ?? []);
  const availableEdges = $derived(freePinnedEdges(pinned));
  const editingIsland = $derived(pinned.find((entry) => entry.id === editingIslandId));

  function openTabs(islandId: string) {
    editingIslandId = islandId;
    dialogOpen = true;
  }

  function setEdge(id: string, value: string) {
    if (value === 'right' || value === 'left' || value === 'bottom' || value === 'top') {
      updatePinnedIsland(id, (current) => ({ ...current, edge: value }), 'Pinned island edge');
    }
  }

  function setHeader(id: string, value: string) {
    if (value === 'auto' || value === 'top' || value === 'bottom') {
      updatePinnedIsland(id, (current) => ({ ...current, header: value }), 'Pinned island header');
    }
  }

  function setTransition(id: string, value: string) {
    if (value === 'slide' || value === 'fade' || value === 'scale' || value === 'none') {
      updatePinnedIsland(
        id,
        (current) => ({ ...current, transition: value === 'slide' ? undefined : value }),
        'Pinned island transition',
      );
    }
  }
</script>

<div class="grid gap-3">
  {#each pinned as island (island.id)}
    <div class="grid gap-1 rounded-xl border border-border/60 bg-card/50 p-3">
      <div class="flex min-w-0 items-center gap-2 pb-1">
        <Switch
          aria-label="Enabled"
          checked={island.enabled}
          onCheckedChange={(enabled) =>
            updatePinnedIsland(
              island.id,
              (current) => ({ ...current, enabled }),
              'Pinned island enabled',
            )}
        />
        <span class="min-w-0 flex-1 truncate text-sm font-semibold">
          {EDGES.find((edge) => edge.value === island.edge)?.label}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Remove pinned island"
          onclick={() => removePinnedIsland(island.id)}><Trash2 /></Button
        >
      </div>
      <Row label="Edge">
        <Choice
          class="w-44"
          aria-label="Edge"
          value={island.edge}
          options={EDGES.filter(
            (edge) => edge.value === island.edge || availableEdges.includes(edge.value),
          )}
          onchange={(edge) => setEdge(island.id, edge)}
        />
      </Row>
      <Row label={island.edge === 'left' || island.edge === 'right' ? 'Columns' : 'Rows'}>
        <ToggleGroup.Root
          type="single"
          variant="outline"
          class="w-44"
          aria-label={island.edge === 'left' || island.edge === 'right' ? 'Columns' : 'Rows'}
          value={String(island.size)}
          onValueChange={(value) => {
            const parsed = Number(value);
            if (parsed >= 1 && parsed <= 3) {
              updatePinnedIsland(
                island.id,
                (current) => ({ ...current, size: parsed }),
                'Pinned island size',
              );
            }
          }}
        >
          <ToggleGroup.Item
            value="1"
            class="flex-1">1</ToggleGroup.Item
          >
          <ToggleGroup.Item
            value="2"
            class="flex-1">2</ToggleGroup.Item
          >
          <ToggleGroup.Item
            value="3"
            class="flex-1">3</ToggleGroup.Item
          >
        </ToggleGroup.Root>
      </Row>
      <Row label="Header">
        <ToggleGroup.Root
          type="single"
          variant="outline"
          class="w-44"
          aria-label="Pinned island header"
          value={island.header}
          onValueChange={(value) => setHeader(island.id, value)}
        >
          <ToggleGroup.Item
            value="auto"
            class="flex-1">Auto</ToggleGroup.Item
          >
          <ToggleGroup.Item
            value="top"
            class="flex-1">Top</ToggleGroup.Item
          >
          <ToggleGroup.Item
            value="bottom"
            class="flex-1">Bottom</ToggleGroup.Item
          >
        </ToggleGroup.Root>
      </Row>
      <Row label="Transition">
        <Choice
          class="w-44"
          aria-label="Pinned island transition"
          value={island.transition ?? 'slide'}
          options={TRANSITION_OPTIONS}
          onchange={(value) => setTransition(island.id, value)}
        />
      </Row>
      <Row label="Title">
        <Input
          class="w-44"
          aria-label="Pinned island title"
          value={island.title ?? ''}
          oninput={(event) =>
            updatePinnedIsland(
              island.id,
              (current) => ({ ...current, title: event.currentTarget.value || undefined }),
              'Pinned island title',
              true,
            )}
        />
      </Row>
      <Row label="Show on applets">
        <Switch
          aria-label="Show on applets"
          checked={island.showOnApplets}
          onCheckedChange={(showOnApplets) =>
            updatePinnedIsland(
              island.id,
              (current) => ({ ...current, showOnApplets }),
              'Pinned island applets',
            )}
        />
      </Row>
      <div class="pt-1">
        <Button
          variant="secondary"
          class="w-full justify-between"
          onclick={() => openTabs(island.id)}
        >
          <span class="flex items-center gap-2"><PanelsTopLeft />Tabs</span>
          <Badge
            variant="outline"
            class="tabular-nums">{island.tabs.length}</Badge
          >
        </Button>
      </div>
    </div>
  {/each}
  <Button
    variant="secondary"
    class="w-full"
    disabled={availableEdges.length === 0}
    onclick={() => addPinnedIsland()}><Plus />Pin island</Button
  >
</div>

{#if editingIsland}
  <IslandTabsDialog
    bind:open={dialogOpen}
    title={editingIsland.title ||
      `Pinned (${EDGES.find((edge) => edge.value === editingIsland.edge)?.label})`}
    tabs={editingIsland.tabs}
    defaultGrid={editingIsland.edge === 'left' || editingIsland.edge === 'right'
      ? { rows: 4, cols: 2 }
      : { rows: 1, cols: 5 }}
    onsave={(tabs) =>
      updatePinnedIsland(
        editingIsland.id,
        (current) => ({ ...current, tabs }),
        'Pinned island tabs',
      )}
    {oneditpage}
  />
{/if}
