<script lang="ts">
  // Master-detail modal for managing an island's tabs, order, page links, and status (`Off`, `Auto`, or `{{binding}}`).
  import { prefersReducedMotion as reducedMotion } from 'svelte/motion';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { toast } from 'svelte-sonner';
  import { Button } from '$lib/components/ui/button';
  import * as Dialog from '$lib/components/ui/dialog';
  import { Input } from '$lib/components/ui/input';
  import { Switch } from '$lib/components/ui/switch';
  import { sortable } from '$lib/sortable/sortable';
  import { springDuration, springProgress } from '$lib/spring';
  import { runtimeView } from '../../../app/runtime/state';
  import { parseAppVariable } from '../../apps/keys';
  import { clonePlain } from '../../automation/plain-data';
  import IconPicker from '../../controls/editor/IconPicker.svelte';
  import Choice from '../../plugins/ui/Choice.svelte';
  import SuggestionInput from '../../plugins/ui/SuggestionInput.svelte';
  import { settings } from '../../settings/state.svelte';
  import { createMiniPage } from '../commands';
  import { tabDisplayLabel, type IslandTab } from '../model';

  type StatusKind = 'off' | 'auto' | 'custom';

  const STATUS_OPTIONS = [
    { value: 'off', label: 'Off' },
    { value: 'auto', label: 'Auto' },
    { value: 'custom', label: 'Custom' },
  ];

  let {
    open = $bindable(false),
    title = 'Tabs',
    tabs,
    excludePageIds = [],
    defaultGrid = { rows: 2, cols: 3 },
    onsave,
    oneditpage,
  }: {
    open?: boolean;
    title?: string;
    tabs: readonly IslandTab[];
    excludePageIds?: readonly string[];
    defaultGrid?: { rows: number; cols: number };
    onsave: (tabs: IslandTab[]) => void;
    oneditpage?: (pageId: string) => void;
  } = $props();

  let draft = $state<IslandTab[]>([]);
  let selectedId = $state<string>();
  let list = $state<HTMLElement>();
  let skipFlip = false;
  let initialized = false;

  $effect(() => {
    if (!open) {
      initialized = false;
      return;
    }
    if (initialized) {
      return;
    }
    initialized = true;
    draft = clonePlain([...tabs]);
    selectedId = draft[0]?.id;
  });

  const pages = $derived(
    settings.deck.pages.filter((page) => !page.applet && !excludePageIds.includes(page.id)),
  );
  const selected = $derived(draft.find((entry) => entry.id === selectedId) ?? draft[0]);
  const targetPage = $derived(pages.find((page) => page.id === selected?.pageId));
  const variableOptions = $derived(
    Object.values($runtimeView.variables.records)
      .filter((record) => !parseAppVariable(record.definition.id))
      .map((record) => ({
        value: record.definition.id,
        label: record.definition.name,
        detail: record.definition.id,
        unavailable: record.definition.available === false,
      })),
  );
  const statusKind = $derived<StatusKind>(
    !selected || selected.statusMode === 'off'
      ? 'off'
      : selected.statusTemplate !== undefined || selected.statusVariable !== undefined
        ? 'custom'
        : 'auto',
  );
  const templateValue = $derived(
    selected?.statusTemplate ?? (selected?.statusVariable ? `{{${selected.statusVariable}}}` : ''),
  );
  const pageOptions = $derived([
    ...pages.map((page) => ({ value: page.id, label: page.name })),
    ...(selected?.pageId && !pages.some((page) => page.id === selected.pageId)
      ? [{ value: selected.pageId, label: selected.pageId, unavailable: true }]
      : []),
  ]);

  function updateSelected(patch: Partial<IslandTab>) {
    if (!selected) {
      return;
    }
    draft = draft.map((entry) => (entry.id === selected.id ? { ...entry, ...patch } : entry));
  }

  function setStatusKind(value: string) {
    if (value === 'off') {
      updateSelected({ statusMode: 'off', statusTemplate: undefined, statusVariable: undefined });
    } else if (value === 'auto') {
      updateSelected({ statusMode: 'auto', statusTemplate: undefined, statusVariable: undefined });
    } else if (value === 'custom') {
      updateSelected({
        statusMode: 'value',
        statusTemplate: templateValue,
        statusVariable: undefined,
      });
    }
  }

  function insertBinding(variableId: string) {
    if (!variableId || !selected) {
      return;
    }
    const token = `{{${variableId}}}`;
    const current = templateValue;
    const next = current ? `${current} ${token}` : token;
    updateSelected({ statusMode: 'value', statusTemplate: next, statusVariable: undefined });
  }

  function appendTab(pageId: string) {
    let index = 1;
    while (draft.some((entry) => entry.id === `tab-${index}`)) {
      index++;
    }
    const created: IslandTab = { id: `tab-${index}`, pageId };
    draft = [...draft, created];
    selectedId = created.id;
  }

  function addTab() {
    const next = pages.find((page) => !draft.some((entry) => entry.pageId === page.id)) ?? pages[0];
    if (next) {
      appendTab(next.id);
    }
  }

  function addMiniPage() {
    const pageId = createMiniPage(`Mini ${settings.deck.pages.length + 1}`, defaultGrid);
    if (!pageId) {
      toast.error('Maximum pages reached');
      return;
    }
    appendTab(pageId);
  }

  function removeSelected() {
    if (!selected) {
      return;
    }
    const index = draft.findIndex((entry) => entry.id === selected.id);
    draft = draft.filter((entry) => entry.id !== selected.id);
    selectedId = draft[Math.min(index, draft.length - 1)]?.id;
  }

  function reorder(from: number, to: number) {
    if (from === to || to < 0 || to >= draft.length) {
      return;
    }
    const next = [...draft];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    draft = next;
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
    if (to < 0 || to >= draft.length) {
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

  function sanitizeTabs(entries: readonly IslandTab[]): IslandTab[] {
    return entries.map((entry) => {
      const label = entry.label?.trim();
      const statusTemplate = entry.statusTemplate?.trim();
      const statusVariable = statusTemplate ? undefined : entry.statusVariable?.trim();
      const statusMode =
        entry.statusMode === 'off'
          ? 'off'
          : entry.statusMode === 'dot'
            ? 'dot'
            : entry.statusMode === 'value'
              ? 'value'
              : undefined;
      return {
        id: entry.id,
        pageId: entry.pageId,
        ...(label ? { label } : {}),
        ...(entry.icon ? { icon: entry.icon } : {}),
        ...(statusTemplate ? { statusTemplate } : {}),
        ...(statusVariable ? { statusVariable } : {}),
        ...(statusMode ? { statusMode } : {}),
      };
    });
  }

  function save() {
    onsave(sanitizeTabs(draft));
    open = false;
  }

  function jumpToPage() {
    if (!targetPage || !oneditpage) {
      return;
    }
    onsave(sanitizeTabs(draft));
    open = false;
    oneditpage(targetPage.id);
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
    class="flex max-h-[min(620px,calc(100dvh-48px))] w-[min(640px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0 data-closed:scale-100 transition-opacity motion-reduce:transition-none"
  >
    <Dialog.Header class="flex h-12 shrink-0 flex-row items-center gap-3 border-b px-5">
      <Dialog.Title class="shrink-0 text-left">{title}</Dialog.Title>
    </Dialog.Header>

    <div class="grid min-h-[300px] flex-1 grid-cols-[196px_minmax(0,1fr)] overflow-hidden">
      <div class="flex min-h-0 flex-col border-r bg-sidebar/60 p-3">
        <div
          bind:this={list}
          use:sortable={{
            axis: 'y',
            items: () => [...(list?.querySelectorAll<HTMLElement>('[data-tab-row]') ?? [])],
            handle: '[data-sort-handle]',
            onmove: dragged,
          }}
          class="grid min-h-0 flex-1 content-start gap-1 overflow-y-auto"
        >
          {#each draft as entry, index (entry.id)}
            {@const active = selected?.id === entry.id}
            <div
              data-tab-row
              animate:flip
              class="flex min-w-0 items-center gap-1 rounded-lg px-1.5 py-1 transition-colors {active
                ? 'bg-card text-foreground'
                : 'text-muted-foreground hover:bg-card/50 hover:text-foreground'}"
            >
              {#if draft.length > 1}
                <button
                  type="button"
                  data-sort-handle
                  aria-label="Reorder tab"
                  class="grid h-7 w-4 shrink-0 cursor-grab touch-none place-items-center rounded opacity-60 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/40 active:cursor-grabbing"
                  onkeydown={(event) => handleKeydown(event, index)}
                >
                  <GripVertical class="size-3.5" />
                </button>
              {/if}
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                class="min-w-0 flex-1 truncate px-1.5 py-1 text-left text-sm font-medium outline-none"
                onclick={() => (selectedId = entry.id)}
              >
                {tabDisplayLabel(entry, settings.deck.pages)}
              </button>
            </div>
          {/each}
        </div>
        <div class="mt-3 grid grid-cols-2 gap-1.5 pt-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!pages.length}
            onclick={addTab}
          >
            <Plus />Tab
          </Button>
          <Button
            variant="outline"
            size="sm"
            onclick={addMiniPage}
          >
            <Plus />Page
          </Button>
        </div>
      </div>

      <div class="grid min-h-0 content-start gap-4 overflow-y-auto p-5">
        {#if selected}
          <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
            <span class="text-sm font-medium text-muted-foreground">Page</span>
            <div class="flex min-w-0 items-center gap-2">
              <div class="min-w-0 flex-1">
                <Choice
                  aria-label="Tab page"
                  value={selected.pageId}
                  options={pageOptions}
                  onchange={(pageId) => updateSelected({ pageId })}
                />
              </div>
              {#if targetPage && oneditpage}
                <Button
                  size="icon"
                  variant="outline"
                  aria-label="Edit page"
                  onclick={jumpToPage}
                >
                  <ExternalLink />
                </Button>
              {/if}
            </div>
          </div>

          <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
            <span class="text-sm font-medium text-muted-foreground">Label</span>
            <div class="flex min-w-0 items-center gap-2">
              <IconPicker
                value={selected.icon ?? undefined}
                onchange={(icon) => updateSelected({ icon })}
              />
              <Input
                aria-label="Tab label"
                class="min-w-0 flex-1"
                value={selected.label ?? ''}
                placeholder={targetPage?.name ?? 'Missing page'}
                oninput={(event) => updateSelected({ label: event.currentTarget.value })}
              />
            </div>
          </div>

          <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
            <span class="text-sm font-medium text-muted-foreground">Status</span>
            <Choice
              aria-label="Tab status"
              value={statusKind}
              options={STATUS_OPTIONS}
              onchange={setStatusKind}
            />
          </div>

          {#if statusKind === 'auto'}
            <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
              <span class="text-sm font-medium text-muted-foreground">Show value</span>
              <div class="flex justify-end">
                <Switch
                  aria-label="Show status value"
                  checked={selected.statusMode !== 'dot'}
                  onCheckedChange={(checked) =>
                    updateSelected({ statusMode: checked ? 'auto' : 'dot' })}
                />
              </div>
            </div>
          {:else if statusKind === 'custom'}
            <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
              <span class="text-sm font-medium text-muted-foreground">Template</span>
              <Input
                aria-label="Status template"
                value={templateValue}
                placeholder={'{{variable}}'}
                oninput={(event) =>
                  updateSelected({
                    statusMode: 'value',
                    statusTemplate: event.currentTarget.value,
                    statusVariable: undefined,
                  })}
              />
            </div>
            <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
              <span class="text-sm font-medium text-muted-foreground">Binding</span>
              <SuggestionInput
                strict
                value=""
                suggestions={variableOptions}
                placeholder="Insert binding"
                aria-label="Insert status binding"
                onchange={insertBinding}
              />
            </div>
          {/if}

          <div class="flex justify-end pt-2">
            <Button
              variant="ghost"
              size="sm"
              class="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onclick={removeSelected}
            >
              <Trash2 />Remove tab
            </Button>
          </div>
        {:else}
          <div class="grid h-full place-items-center text-sm text-muted-foreground">No tabs</div>
        {/if}
      </div>
    </div>

    <Dialog.Footer
      class="mx-0 mb-0 flex min-h-14 shrink-0 items-center justify-end gap-2 border-t px-5 py-3"
    >
      <Dialog.Close>
        <Button
          variant="ghost"
          size="sm"
        >
          Cancel
        </Button>
      </Dialog.Close>
      <Button
        size="sm"
        onclick={save}
      >
        Save
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
