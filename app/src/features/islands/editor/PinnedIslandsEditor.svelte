<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Slider } from '$lib/components/ui/slider';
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
  import { PINNED_SIZE, type IslandEdge } from '../model';
  import IslandTabsEditor from './IslandTabsEditor.svelte';

  let {
    oneditpage,
  }: {
    oneditpage?: (pageId: string) => void;
  } = $props();

  const pinned = $derived(settings.deck.pinnedIslands ?? []);
  const availableEdges = $derived(freePinnedEdges(pinned));
  const edges: { value: IslandEdge; label: string }[] = [
    { value: 'right', label: 'Right' },
    { value: 'left', label: 'Left' },
    { value: 'bottom', label: 'Bottom' },
    { value: 'top', label: 'Top' },
  ];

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
    <div class="grid gap-3 rounded-xl border border-border/60 bg-card/50 p-3">
      <div class="flex min-w-0 items-center gap-2">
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
          {edges.find((edge) => edge.value === island.edge)?.label}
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
          aria-label="Edge"
          value={island.edge}
          options={edges.filter(
            (edge) => edge.value === island.edge || availableEdges.includes(edge.value),
          )}
          onchange={(edge) => setEdge(island.id, edge)}
        />
      </Row>
      <Row label="Size">
        <div class="flex w-40 items-center gap-3">
          <Slider
            type="single"
            class="min-w-0 flex-1"
            aria-label="Size"
            value={island.size}
            min={PINNED_SIZE.min}
            max={PINNED_SIZE.max}
            step={1}
            onValueChange={(size) =>
              updatePinnedIsland(
                island.id,
                (current) => ({ ...current, size }),
                'Pinned island size',
                true,
              )}
          />
          <span class="w-10 text-right text-sm tabular-nums text-muted-foreground"
            >{island.size}%</span
          >
        </div>
      </Row>
      <Row label="Header">
        <ToggleGroup.Root
          type="single"
          variant="outline"
          class="w-48"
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
        <ToggleGroup.Root
          type="single"
          variant="outline"
          aria-label="Pinned island transition"
          value={island.transition ?? 'slide'}
          onValueChange={(value) => setTransition(island.id, value)}
        >
          <ToggleGroup.Item value="slide">Slide</ToggleGroup.Item>
          <ToggleGroup.Item value="fade">Fade</ToggleGroup.Item>
          <ToggleGroup.Item value="scale">Scale</ToggleGroup.Item>
          <ToggleGroup.Item value="none">None</ToggleGroup.Item>
        </ToggleGroup.Root>
      </Row>
      <Row label="Title">
        <Input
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
      <IslandTabsEditor
        tabs={island.tabs}
        defaultGrid={island.edge === 'left' || island.edge === 'right'
          ? { rows: 4, cols: 2 }
          : { rows: 1, cols: 5 }}
        onchange={(tabs) =>
          updatePinnedIsland(island.id, (current) => ({ ...current, tabs }), 'Pinned island tabs')}
        {oneditpage}
      />
    </div>
  {/each}
  <Button
    variant="secondary"
    class="w-full"
    disabled={availableEdges.length === 0}
    onclick={() => addPinnedIsland()}><Plus />Pin island</Button
  >
</div>
