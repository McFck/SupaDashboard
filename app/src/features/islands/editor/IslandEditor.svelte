<script lang="ts">
  import { Input } from '$lib/components/ui/input';
  import * as ToggleGroup from '$lib/components/ui/toggle-group';
  import type { ControlConfig } from '../../controls/model';
  import Row from '../../../panel/ui/Row.svelte';
  import Section from '../../../panel/ui/Section.svelte';
  import { updateIslandControlOptions } from '../commands';
  import { readIslandOptions } from '../model';
  import IslandTabsEditor from './IslandTabsEditor.svelte';

  let {
    control,
    currentPageId,
    oneditpage,
  }: {
    control: ControlConfig;
    currentPageId?: string;
    oneditpage?: (pageId: string) => void;
  } = $props();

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
    <ToggleGroup.Root
      type="single"
      variant="outline"
      aria-label="Island transition"
      value={options.transition ?? 'slide'}
      onValueChange={setTransition}
    >
      <ToggleGroup.Item value="slide">Slide</ToggleGroup.Item>
      <ToggleGroup.Item value="fade">Fade</ToggleGroup.Item>
      <ToggleGroup.Item value="scale">Scale</ToggleGroup.Item>
      <ToggleGroup.Item value="none">None</ToggleGroup.Item>
    </ToggleGroup.Root>
  </Row>
</Section>
<Section title="Tabs">
  <IslandTabsEditor
    tabs={options.tabs}
    excludePageIds={currentPageId ? [currentPageId] : []}
    defaultGrid={{ rows: 2, cols: 3 }}
    onchange={(tabs) =>
      updateIslandControlOptions(control.id, (current) => ({ ...current, tabs }), 'Island tabs')}
    {oneditpage}
  />
</Section>
