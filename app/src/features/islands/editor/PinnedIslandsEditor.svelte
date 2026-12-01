<script lang="ts">
  import { prefersReducedMotion as reducedMotion } from 'svelte/motion';
  import { slide } from 'svelte/transition';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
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
    resizePinnedIsland,
    updatePinnedIsland,
  } from '../commands';
  import {
    ISLAND_TRANSITION_OPTIONS,
    isIslandEdge,
    isIslandHeader,
    isIslandTransition,
    type IslandEdge,
    type IslandPageSource,
  } from '../model';

  const EDGES: { value: IslandEdge; label: string }[] = [
    { value: 'right', label: 'Right' },
    { value: 'left', label: 'Left' },
    { value: 'bottom', label: 'Bottom' },
    { value: 'top', label: 'Top' },
  ];

  let {
    onopenTabs,
    focusedPinned = null,
    oneditLayout,
    onback,
  }: {
    onopenTabs?: (source: IslandPageSource) => void;
    focusedPinned?: { id: string; seq: number } | null;
    oneditLayout: (source: IslandPageSource) => void;
    onback: () => void;
  } = $props();

  let container = $state<HTMLElement>();

  const pinned = $derived(settings.deck.pinnedIslands ?? []);
  const availableEdges = $derived(freePinnedEdges(pinned));

  $effect(() => {
    const focus = focusedPinned;
    if (!focus || !container) {
      return;
    }
    const card = container.querySelector<HTMLElement>(
      `[data-pinned-card="${CSS.escape(focus.id)}"]`,
    );
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      card.focus({ preventScroll: true });
    }
  });

  function openTabs(islandId: string) {
    onopenTabs?.({ kind: 'pinned', id: islandId });
  }

  function setEdge(id: string, value: string) {
    if (isIslandEdge(value)) {
      updatePinnedIsland(id, (current) => ({ ...current, edge: value }), 'Pinned island edge');
    }
  }

  function setHeader(id: string, value: string) {
    if (isIslandHeader(value)) {
      updatePinnedIsland(id, (current) => ({ ...current, header: value }), 'Pinned island header');
    }
  }

  function setTransition(id: string, value: string) {
    if (isIslandTransition(value)) {
      updatePinnedIsland(
        id,
        (current) => ({ ...current, transition: value === 'slide' ? undefined : value }),
        'Pinned island transition',
      );
    }
  }
</script>

<header class="flex h-12 shrink-0 items-center gap-2 px-4">
  <Button
    variant="ghost"
    size="icon-sm"
    aria-label="Back to page settings"
    onclick={onback}
  >
    <ArrowLeft />
  </Button>
  <p class="font-semibold">Pinned islands</p>
</header>
<div
  bind:this={container}
  class="grid min-h-0 min-w-0 flex-1 content-start gap-3 overflow-x-hidden overflow-y-auto p-4 [scrollbar-gutter:stable]"
>
  {#each pinned as island, index (island.id)}
    {@const focused = focusedPinned?.id === island.id}
    <div
      transition:slide={{ duration: reducedMotion.current ? 0 : 200 }}
      data-pinned-card={island.id}
      tabindex="-1"
      class="grid gap-1 rounded-xl border bg-card/50 p-3 outline-none transition-[border-color,opacity] duration-200 {focused
        ? 'border-ring/70 ring-1 ring-ring/40'
        : 'border-border/60'} {!island.enabled ? 'opacity-65' : ''}"
    >
      <div class="flex min-w-0 items-center justify-between gap-2 pb-1">
        <span class="min-w-0 flex-1 truncate text-sm font-semibold">
          {island.title?.trim() || `Pin ${index + 1}`}
        </span>
        <div class="flex shrink-0 items-center gap-2">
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
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Remove pinned island"
            onclick={() => removePinnedIsland(island.id)}><Trash2 /></Button
          >
        </div>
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
              resizePinnedIsland(island.id, parsed);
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
          options={[...ISLAND_TRANSITION_OPTIONS]}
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
      <div class="grid grid-cols-2 gap-2 pt-1">
        <Button
          variant="secondary"
          onclick={() => oneditLayout({ kind: 'pinned', id: island.id })}
        >
          Edit layout
        </Button>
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
