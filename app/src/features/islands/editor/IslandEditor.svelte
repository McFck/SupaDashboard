<script lang="ts">
  import PanelsTopLeft from '@lucide/svelte/icons/panels-top-left';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import * as ToggleGroup from '$lib/components/ui/toggle-group';
  import type { ControlConfig } from '../../controls/model';
  import Choice from '../../plugins/ui/Choice.svelte';
  import Row from '../../../panel/ui/Row.svelte';
  import Section from '../../../panel/ui/Section.svelte';
  import { updateIslandControlOptions } from '../commands';
  import { readIslandOptions } from '../model';
  import IslandTabsDialog from './IslandTabsDialog.svelte';

  const TRANSITION_OPTIONS = [
    { value: 'slide', label: 'Slide' },
    { value: 'fade', label: 'Fade' },
    { value: 'scale', label: 'Scale' },
    { value: 'none', label: 'None' },
  ];

  let {
    control,
    currentPageId,
    oneditpage,
  }: {
    control: ControlConfig;
    currentPageId?: string;
    oneditpage?: (pageId: string) => void;
  } = $props();

  let tabsOpen = $state(false);
  const options = $derived(readIslandOptions(control.options));

  function setHeader(value: string) {
    if (value === 'auto' || value === 'top' || value === 'bottom') {
      updateIslandControlOptions(
        control.id,
        (current) => ({ ...current, header: value }),
        'Island header',
      );
    }
  }

  function setTransition(value: string) {
    if (value === 'slide' || value === 'fade' || value === 'scale' || value === 'none') {
      updateIslandControlOptions(
        control.id,
        (current) => ({ ...current, transition: value === 'slide' ? undefined : value }),
        'Island transition',
      );
    }
  }
</script>

<Section title="Island">
  <Row label="Title">
    <Input
      aria-label="Island title"
      class="w-48"
      value={options.title ?? ''}
      oninput={(event) =>
        updateIslandControlOptions(
          control.id,
          (current) => ({ ...current, title: event.currentTarget.value || undefined }),
          'Island title',
          true,
        )}
    />
  </Row>
  <Row label="Header">
    <ToggleGroup.Root
      type="single"
      variant="outline"
      class="w-48"
      aria-label="Island header"
      value={options.header}
      onValueChange={setHeader}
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
      class="w-48"
      aria-label="Island transition"
      value={options.transition ?? 'slide'}
      options={TRANSITION_OPTIONS}
      onchange={setTransition}
    />
  </Row>
  <div class="pt-1">
    <Button
      variant="secondary"
      class="w-full justify-between"
      onclick={() => (tabsOpen = true)}
    >
      <span class="flex items-center gap-2"><PanelsTopLeft />Tabs</span>
      <Badge
        variant="outline"
        class="tabular-nums">{options.tabs.length}</Badge
      >
    </Button>
  </div>
</Section>

<IslandTabsDialog
  bind:open={tabsOpen}
  title={options.title || control.name || 'Tabs'}
  tabs={options.tabs}
  excludePageIds={currentPageId ? [currentPageId] : []}
  defaultGrid={{ rows: 2, cols: 3 }}
  onsave={(tabs) =>
    updateIslandControlOptions(control.id, (current) => ({ ...current, tabs }), 'Island tabs')}
  {oneditpage}
/>
