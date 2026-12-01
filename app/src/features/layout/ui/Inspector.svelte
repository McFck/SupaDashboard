<script lang="ts">
  // Right-hand panel of the layout editor. Everything edits the live settings, so the dashboard updates as you type.
  import type { Trigger } from '../../automation/scenario';
  import type { IslandPageSource } from '../../islands/model';
  import PinnedIslandsEditor from '../../islands/editor/PinnedIslandsEditor.svelte';
  import { controlTypes } from '../../plugins/registry';
  import { controlById, settings } from '../../settings/state.svelte';
  import type { Page } from '../../settings/schema';
  import type { Selection } from '../grid';
  import { layoutFor, type LayoutTarget } from '../applet-layouts';
  import AddWidgetPicker from './AddWidgetPicker.svelte';
  import DeckSettings from './DeckSettings.svelte';
  import WidgetInspector from './WidgetInspector.svelte';

  let {
    selection,
    onselect,
    oneditScenario,
    onopenIslandTabs,
    oneditIslandLayout,
    onopenplugin,
    pinnedOpen,
    onclosePinned,
    focusedPinned = null,
    islandSource,
    page,
    layoutTarget,
  }: {
    selection: Selection;
    onselect: (s: Selection, target?: LayoutTarget) => void;
    oneditScenario: (controlId: string, itemId: string, trigger?: Trigger) => void;
    onopenIslandTabs?: (source: IslandPageSource) => void;
    oneditIslandLayout: (source: IslandPageSource) => void;
    onopenplugin: (id: string) => void;
    pinnedOpen: boolean;
    onclosePinned: () => void;
    focusedPinned?: { id: string; seq: number } | null;
    islandSource?: IslandPageSource;
    page: Page;
    layoutTarget: LayoutTarget;
  } = $props();

  const target = $derived(
    layoutFor(settings, layoutTarget.appletId, layoutTarget.pageId, layoutTarget.slotId),
  );
  const item = $derived(
    selection && 'item' in selection
      ? target?.items.find((entry) => entry.id === selection.item)
      : undefined,
  );
  const control = $derived(item ? controlById(item.control) : undefined);
  const cell = $derived(selection && 'cell' in selection ? selection.cell : undefined);
</script>

<aside class="flex h-full w-full min-w-0 flex-col bg-sidebar">
  {#if pinnedOpen && !selection}
    <PinnedIslandsEditor
      {focusedPinned}
      onopenTabs={onopenIslandTabs}
      oneditLayout={oneditIslandLayout}
      onback={onclosePinned}
    />
  {:else if control && item && controlTypes.has(control.type)}
    <WidgetInspector
      {control}
      {item}
      {layoutTarget}
      {onselect}
      {oneditScenario}
      {onopenIslandTabs}
      {oneditIslandLayout}
    />
  {:else if cell}
    <AddWidgetPicker
      {cell}
      {layoutTarget}
      {onselect}
    />
  {:else}
    <DeckSettings
      {page}
      {islandSource}
      {onopenplugin}
    />
  {/if}
</aside>
