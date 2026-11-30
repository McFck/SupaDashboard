<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { toast } from 'svelte-sonner';
  import { runtimeView } from '../../../app/runtime/state';
  import { parseAppVariable } from '../../apps/keys';
  import Choice from '../../plugins/ui/Choice.svelte';
  import SuggestionInput from '../../plugins/ui/SuggestionInput.svelte';
  import { settings } from '../../settings/state.svelte';
  import Row from '../../../panel/ui/Row.svelte';
  import { createMiniPage } from '../commands';
  import type { IslandTab } from '../model';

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

  const pages = $derived(
    settings.deck.pages.filter((page) => !page.applet && !excludePageIds.includes(page.id)),
  );
  const pageOptions = $derived(pages.map((page) => ({ value: page.id, label: page.name })));
  const variableOptions = $derived([
    { value: '', label: 'Auto' },
    ...Object.values($runtimeView.variables.records)
      .filter((record) => !parseAppVariable(record.definition.id))
      .map((record) => ({
        value: record.definition.id,
        label: record.definition.name,
        unavailable: record.definition.available === false,
      })),
  ]);
  const statusOptions = [
    { value: 'auto', label: 'Auto' },
    { value: 'dot', label: 'Dot' },
    { value: 'value', label: 'Value' },
    { value: 'off', label: 'Off' },
  ];

  function update(index: number, patch: Partial<IslandTab>) {
    onchange(tabs.map((tab, i) => (i === index ? { ...tab, ...patch } : tab)));
  }

  function move(index: number, direction: -1 | 1) {
    const next = [...tabs];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    onchange(next);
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

  function setStatus(index: number, value: string) {
    if (value === 'auto' || value === 'dot' || value === 'value' || value === 'off') {
      update(index, { statusMode: value });
    }
  }
</script>

<div class="grid gap-3">
  {#each tabs as tab, index (tab.id)}
    {@const page = settings.deck.pages.find((candidate) => candidate.id === tab.pageId)}
    {@const pageName = page?.name ?? tab.pageId}
    <div class="grid gap-2.5 rounded-xl bg-card p-3">
      <div class="flex min-w-0 items-center gap-1">
        <span class="min-w-0 flex-1 truncate text-sm font-semibold">{index + 1}. {pageName}</span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Move tab up"
          disabled={index === 0}
          onclick={() => move(index, -1)}><ArrowUp /></Button
        >
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Move tab down"
          disabled={index === tabs.length - 1}
          onclick={() => move(index, 1)}><ArrowDown /></Button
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
          onclick={() => onchange(tabs.filter((_, i) => i !== index))}><Trash2 /></Button
        >
      </div>
      <Row label="Page">
        <Choice
          aria-label="Page"
          value={tab.pageId}
          options={[
            ...pageOptions,
            ...(!pageOptions.some((option) => option.value === tab.pageId)
              ? [{ value: tab.pageId, label: pageName, unavailable: true }]
              : []),
          ]}
          onchange={(pageId) => update(index, { pageId })}
        />
      </Row>
      <Row label="Label">
        <Input
          aria-label="Tab label"
          value={tab.label ?? ''}
          placeholder={pageName}
          oninput={(event) => update(index, { label: event.currentTarget.value || undefined })}
        />
      </Row>
      <Row label="Status">
        <Choice
          aria-label="Status"
          value={tab.statusMode ?? 'auto'}
          options={statusOptions}
          onchange={(value) => setStatus(index, value)}
        />
      </Row>
      {#if tab.statusMode !== 'off'}
        <Row label="Variable">
          <SuggestionInput
            aria-label="Status variable"
            value={tab.statusVariable ?? ''}
            placeholder="Auto"
            suggestions={[
              ...variableOptions,
              ...(tab.statusVariable &&
              !variableOptions.some((option) => option.value === tab.statusVariable)
                ? [{ value: tab.statusVariable, label: tab.statusVariable, unavailable: true }]
                : []),
            ]}
            onchange={(statusVariable) =>
              update(index, { statusVariable: statusVariable || undefined })}
          />
        </Row>
      {/if}
    </div>
  {/each}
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
