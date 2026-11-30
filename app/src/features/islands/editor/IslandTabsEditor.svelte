<script lang="ts">
  import { prefersReducedMotion as reducedMotion } from 'svelte/motion';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Layers from '@lucide/svelte/icons/layers';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import Plus from '@lucide/svelte/icons/plus';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { toast } from 'svelte-sonner';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { sortable } from '$lib/sortable/sortable';
  import { springDuration, springProgress } from '$lib/spring';
  import { runtimeView } from '../../../app/runtime/state';
  import Icon from '../../controls/ui/Icon.svelte';
  import { settings } from '../../settings/state.svelte';
  import { createMiniPage } from '../commands';
  import { tabDisplayLabel, type IslandTab } from '../model';
  import { resolveTabStatus } from '../status';
  import IslandTabDialog from './IslandTabDialog.svelte';

  let {
    tabs,
    excludePageIds = [],
    defaultGrid = { rows: 2, cols: 3 },
    onchange,
    oneditpage,
  }: {
    tabs: IslandTab[];
    excludePageIds?: readonly string[];
    defaultGrid?: { rows: number; cols: number };
    onchange: (tabs: IslandTab[]) => void;
    oneditpage?: (pageId: string) => void;
  } = $props();

  let list = $state<HTMLElement>();
  let dialogOpen = $state(false);
  let editingId = $state<string>();
  let skipFlip = false;

  const pages = $derived(
    settings.deck.pages.filter((page) => !page.applet && !excludePageIds.includes(page.id)),
  );
  const editedTab = $derived(tabs.find((tab) => tab.id === editingId) ?? null);

  function reorder(from: number, to: number) {
    if (to < 0 || to >= tabs.length) {
      return;
    }
    const next = [...tabs];
    [next[from], next[to]] = [next[to], next[from]];
    onchange(next);
  }

  function dragged(from: number, to: number) {
    skipFlip = true;
    reorder(from, to);
    setTimeout(() => {
      skipFlip = false;
    }, 50);
  }

  function handleKeydown(event: KeyboardEvent, index: number) {
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : -1;
    if (to < 0 || to >= tabs.length) {
      return;
    }
    event.preventDefault();
    reorder(index, to);
  }

  function flip(_node: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
    const offset = from.top - to.top;
    const instant = reducedMotion.current || skipFlip || !offset;
    return {
      duration: instant ? 0 : springDuration(Math.abs(offset)),
      css: (time: number) =>
        `transform: translateY(${offset * (1 - springProgress(0.52 * time))}px)`,
    };
  }

  function configure(tab: IslandTab) {
    editingId = tab.id;
    dialogOpen = true;
  }

  function saveTab(next: IslandTab) {
    onchange(tabs.map((tab) => (tab.id === next.id ? next : tab)));
  }

  function append(pageId: string) {
    let index = 1;
    while (tabs.some((tab) => tab.id === `tab-${index}`)) {
      index++;
    }
    onchange([...tabs, { id: `tab-${index}`, pageId }]);
  }

  function addTab() {
    const page = pages.find((page) => !tabs.some((tab) => tab.pageId === page.id)) ?? pages[0];
    if (page) {
      append(page.id);
    }
  }

  function addMiniPage() {
    const pageId = createMiniPage(`Mini ${settings.deck.pages.length + 1}`, defaultGrid);
    if (!pageId) {
      toast.error('Maximum pages reached');
      return;
    }
    append(pageId);
  }

  function status(tab: IslandTab) {
    const page = settings.deck.pages.find((candidate) => candidate.id === tab.pageId);
    return resolveTabStatus(tab, page, settings.controls, $runtimeView.variables);
  }
</script>

<div class="grid gap-3">
  <div
    bind:this={list}
    use:sortable={{
      axis: 'y',
      items: () => [...(list?.querySelectorAll<HTMLElement>('[data-tab-card]') ?? [])],
      handle: '[data-sort-handle]',
      onmove: dragged,
    }}
    class="relative grid gap-2"
  >
    {#each tabs as tab, index (tab.id)}
      {@const page = settings.deck.pages.find((candidate) => candidate.id === tab.pageId)}
      {@const badge = status(tab)}
      <div
        data-tab-card
        animate:flip
        class="flex min-w-0 items-center gap-2.5 rounded-xl bg-card px-3 py-2.5 transition-[transform,box-shadow] duration-200 ease-out"
      >
        {#if tabs.length > 1}
          <button
            type="button"
            data-sort-handle
            aria-label="Reorder tab"
            class="grid h-7 w-4 shrink-0 cursor-grab touch-none place-items-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 active:cursor-grabbing"
            onkeydown={(event) => handleKeydown(event, index)}
            ><GripVertical class="size-4" /></button
          >
        {/if}
        <span
          class="grid size-8 shrink-0 place-items-center rounded-lg bg-white/[.06] text-muted-foreground"
        >
          {#if tab.icon}<Icon
              name={tab.icon}
              size={17}
            />{:else}<Layers class="size-[17px]" />{/if}
        </span>
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          onclick={() => configure(tab)}
        >
          <span class="min-w-0 truncate text-sm font-semibold"
            >{tabDisplayLabel(tab, settings.deck.pages)}</span
          >
          {#if tab.label && page && tab.label.trim() !== page.name}
            <Badge
              variant="outline"
              class="max-w-24 shrink truncate text-muted-foreground">{page.name}</Badge
            >
          {/if}
          {#if badge}
            <span
              class="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-400/10 px-1.5 py-0.5 text-[11px] text-green-300"
            >
              <span class="size-1.5 rounded-full bg-green-400"></span>{badge.text}
            </span>
          {:else if tab.statusMode === 'off'}
            <span class="shrink-0 text-xs text-muted-foreground">Off</span>
          {/if}
        </button>
        <div class="flex shrink-0 items-center gap-0.5">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Configure tab"
            onclick={() => configure(tab)}><SlidersHorizontal /></Button
          >
          {#if page && oneditpage}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Edit page"
              onclick={() => oneditpage?.(tab.pageId)}><ExternalLink /></Button
            >
          {/if}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Remove tab"
            onclick={() => onchange(tabs.filter((entry) => entry.id !== tab.id))}><Trash2 /></Button
          >
        </div>
      </div>
    {/each}
  </div>
  <div class="flex gap-2">
    <Button
      variant="secondary"
      class="flex-1"
      disabled={!pages.length}
      onclick={addTab}><Plus />Add tab</Button
    >
    <Button
      variant="secondary"
      class="flex-1"
      onclick={addMiniPage}><LayoutGrid />New mini-page</Button
    >
  </div>
</div>

<IslandTabDialog
  bind:open={dialogOpen}
  tab={editedTab}
  allTabs={tabs}
  {excludePageIds}
  {defaultGrid}
  onsave={saveTab}
/>
