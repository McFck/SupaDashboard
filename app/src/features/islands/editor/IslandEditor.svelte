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
  import {
    ISLAND_TRANSITION_OPTIONS,
    isIslandHeader,
    isIslandTransition,
    readIslandOptions,
    type IslandPageSource,
  } from '../model';

  let {
    control,
    onopenTabs,
    oneditLayout,
  }: {
    control: ControlConfig;
    onopenTabs?: (source: IslandPageSource) => void;
    oneditLayout: (source: IslandPageSource) => void;
  } = $props();

  const options = $derived(readIslandOptions(control.options));

  function setHeader(value: string) {
    if (isIslandHeader(value)) {
      updateIslandControlOptions(
        control.id,
        (current) => ({ ...current, header: value }),
        'Island header',
      );
    }
  }

  function setTransition(value: string) {
    if (isIslandTransition(value)) {
      updateIslandControlOptions(
        control.id,
        (current) => ({ ...current, transition: value === 'slide' ? undefined : value }),
        'Island transition',
      );
    }
  }
</script>

<Section title="Island">
  <Button onclick={() => oneditLayout({ kind: 'control', id: control.id })}>Edit layout</Button>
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
      options={[...ISLAND_TRANSITION_OPTIONS]}
      onchange={setTransition}
    />
  </Row>
  <div class="pt-1">
    <Button
      variant="secondary"
      class="w-full justify-between"
      onclick={() => onopenTabs?.({ kind: 'control', id: control.id })}
    >
      <span class="flex items-center gap-2"><PanelsTopLeft />Tabs</span>
      <Badge
        variant="outline"
        class="tabular-nums">{options.tabs.length}</Badge
      >
    </Button>
  </div>
</Section>
