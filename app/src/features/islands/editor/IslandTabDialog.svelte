<script lang="ts">
  import { toast } from 'svelte-sonner';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import * as Dialog from '$lib/components/ui/dialog';
  import { Input } from '$lib/components/ui/input';
  import * as ToggleGroup from '$lib/components/ui/toggle-group';
  import { runtimeView } from '../../../app/runtime/state';
  import Row from '../../../panel/ui/Row.svelte';
  import { parseAppVariable } from '../../apps/keys';
  import IconPicker from '../../controls/editor/IconPicker.svelte';
  import Icon from '../../controls/ui/Icon.svelte';
  import Choice from '../../plugins/ui/Choice.svelte';
  import SuggestionInput from '../../plugins/ui/SuggestionInput.svelte';
  import { settings } from '../../settings/state.svelte';
  import { createMiniPage } from '../commands';
  import { tabDisplayLabel, type IslandTab } from '../model';
  import { inferTabStatusVariable, resolveTabStatus } from '../status';

  let {
    open = $bindable(false),
    tab,
    allTabs,
    excludePageIds = [],
    defaultGrid = { rows: 2, cols: 3 },
    onsave,
  }: {
    open?: boolean;
    tab: IslandTab | null;
    allTabs: readonly IslandTab[];
    excludePageIds?: readonly string[];
    defaultGrid?: { rows: number; cols: number };
    onsave: (next: IslandTab) => void;
  } = $props();

  let draft = $state<IslandTab | null>(null);
  let statusSource = $state<'auto' | 'variable'>('auto');
  let loadedId = '';
  $effect(() => {
    if (!open || !tab) {
      loadedId = '';
      return;
    }
    if (loadedId === tab.id) {
      return;
    }
    loadedId = tab.id;
    draft = { ...tab };
    statusSource = tab.statusVariable ? 'variable' : 'auto';
  });

  const pages = $derived(
    settings.deck.pages.filter((page) => !page.applet && !excludePageIds.includes(page.id)),
  );
  const targetPage = $derived(pages.find((page) => page.id === draft?.pageId));
  const badge = $derived(
    draft ? resolveTabStatus(draft, targetPage, settings.controls, $runtimeView.variables) : null,
  );
  const variableId = $derived(
    draft?.statusVariable || inferTabStatusVariable(targetPage, settings.controls),
  );
  const variableRecord = $derived($runtimeView.variables.records[variableId ?? '']);
  const variableOptions = $derived(
    Object.values($runtimeView.variables.records)
      .filter((record) => !parseAppVariable(record.definition.id))
      .map((record) => ({
        value: record.definition.id,
        label: record.definition.name,
        unavailable: record.definition.available === false,
      })),
  );
  function update(patch: Partial<IslandTab>) {
    if (draft) {
      draft = { ...draft, ...patch };
    }
  }

  function setMode(value: string) {
    if (value === 'auto' || value === 'dot' || value === 'value' || value === 'off') {
      update({ statusMode: value });
    }
  }

  function setSource(value: string) {
    if (value !== 'auto' && value !== 'variable') {
      return;
    }
    statusSource = value;
    if (value === 'auto') {
      update({ statusVariable: undefined });
    } else if (!draft?.statusVariable && variableOptions[0]) {
      update({ statusVariable: variableOptions[0].value });
    }
  }

  function addPage() {
    const pageId = createMiniPage(`Mini ${settings.deck.pages.length + 1}`, defaultGrid);
    if (!pageId) {
      toast.error('Maximum pages reached');
      return;
    }
    update({ pageId });
  }

  function save() {
    if (!draft || !targetPage) {
      return;
    }
    onsave({ ...draft, label: draft.label?.trim() || undefined });
    open = false;
  }

  function keydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.stopPropagation();
    }
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content
    aria-describedby={undefined}
    onkeydown={keydown}
    class="flex max-h-[min(680px,calc(100dvh-48px))] w-[min(640px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0 data-closed:scale-100 transition-opacity motion-reduce:transition-none"
  >
    <Dialog.Header class="flex h-12 shrink-0 flex-row items-center gap-3 px-5">
      <Dialog.Title class="shrink-0 text-left">Tab</Dialog.Title>
      {#if targetPage}
        <span class="min-w-0 truncate text-sm text-muted-foreground">{targetPage.name}</span>
      {/if}
    </Dialog.Header>
    {#if draft}
      <div class="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4">
        <div class="rounded-xl border border-white/10 bg-[#101216] p-3.5">
          <div class="flex min-w-0 gap-1 overflow-x-auto rounded-full bg-white/[.045] p-0.5">
            {#each allTabs as entry (entry.id)}
              {@const shown = entry.id === draft.id ? draft : entry}
              <span
                class="flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium {entry.id ===
                draft.id
                  ? 'bg-white/15 text-white'
                  : 'text-white/50'}"
              >
                {#if shown.icon}<Icon
                    name={shown.icon}
                    size={14}
                  />{/if}
                <span class="max-w-32 truncate">{tabDisplayLabel(shown, settings.deck.pages)}</span>
                {#if entry.id === draft.id && draft.statusMode !== 'off'}
                  <span class="inline-flex items-center gap-1 text-xs text-green-300">
                    <span class="size-1.5 rounded-full {badge ? 'bg-green-400' : 'bg-white/30'}"
                    ></span>{badge?.text}
                  </span>
                {/if}
              </span>
            {/each}
          </div>
          <div class="mt-2 flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
            {#if draft.statusMode === 'off'}
              <Badge variant="outline">Off</Badge>
            {:else}
              {#if variableId}
                <span class="truncate"
                  >{variableRecord?.definition.name ?? variableId}: {variableRecord
                    ? String(variableRecord.value)
                    : 'None'}</span
                >
              {:else}
                <Badge variant="outline">None</Badge>
              {/if}
            {/if}
          </div>
        </div>
        <Row label="Page">
          <div class="flex min-w-0 items-center gap-2">
            <Choice
              aria-label="Page"
              value={draft.pageId}
              options={pages.map((page) => ({ value: page.id, label: page.name }))}
              onchange={(pageId) => update({ pageId })}
            />
            <Button
              variant="outline"
              size="sm"
              onclick={addPage}>+ New</Button
            >
          </div>
        </Row>
        <Row label="Label">
          <div class="flex min-w-0 items-center gap-2">
            <IconPicker
              value={draft.icon ?? undefined}
              onchange={(icon) => update({ icon })}
            />
            <Input
              aria-label="Tab label"
              bind:value={draft.label}
              placeholder={targetPage?.name ?? 'Missing page'}
            />
          </div>
        </Row>
        <Row label="Badge">
          <ToggleGroup.Root
            type="single"
            variant="outline"
            aria-label="Badge"
            value={draft.statusMode ?? 'auto'}
            onValueChange={setMode}
          >
            <ToggleGroup.Item value="auto">Auto</ToggleGroup.Item>
            <ToggleGroup.Item value="dot">Dot</ToggleGroup.Item>
            <ToggleGroup.Item value="value">Value</ToggleGroup.Item>
            <ToggleGroup.Item value="off">Off</ToggleGroup.Item>
          </ToggleGroup.Root>
        </Row>
        {#if draft.statusMode !== 'off'}
          <Row label="Source">
            <ToggleGroup.Root
              type="single"
              variant="outline"
              aria-label="Source"
              value={statusSource}
              onValueChange={setSource}
            >
              <ToggleGroup.Item value="auto">Automatic</ToggleGroup.Item>
              <ToggleGroup.Item value="variable">Variable</ToggleGroup.Item>
            </ToggleGroup.Root>
          </Row>
          {#if statusSource === 'variable'}
            <Row label="Variable">
              <div class="flex min-w-0 items-center gap-1">
                <SuggestionInput
                  strict
                  aria-label="Status variable"
                  value={draft.statusVariable ?? ''}
                  suggestions={variableOptions}
                  onchange={(statusVariable) =>
                    update({ statusVariable: statusVariable || undefined })}
                />
                <Button
                  variant="ghost"
                  onclick={() => update({ statusVariable: undefined })}>Clear</Button
                >
              </div>
            </Row>
          {/if}
        {/if}
      </div>
    {/if}
    <Dialog.Footer class="flex shrink-0 justify-end gap-2 px-5 py-3">
      <Dialog.Close><Button variant="ghost">Cancel</Button></Dialog.Close>
      <Button
        disabled={!targetPage}
        onclick={save}>Save</Button
      >
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
