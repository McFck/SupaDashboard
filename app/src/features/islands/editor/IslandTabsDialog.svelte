<script lang="ts">
  // Master-detail modal for managing an island's tabs, order, private mini-pages, and status (`Off`, `Auto`, or `{{binding}}`).
  import { onDestroy } from 'svelte';
  import { prefersReducedMotion as reducedMotion } from 'svelte/motion';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { toast } from 'svelte-sonner';
  import { Button } from '$lib/components/ui/button';
  import * as Dialog from '$lib/components/ui/dialog';
  import { Input } from '$lib/components/ui/input';
  import { sortable } from '$lib/sortable/sortable';
  import { springDuration, springProgress } from '$lib/spring';
  import { clonePlain } from '../../automation/plain-data';
  import IconPicker from '../../controls/editor/IconPicker.svelte';
  import Choice from '../../plugins/ui/Choice.svelte';
  import { settings } from '../../settings/state.svelte';
  import type { Page } from '../../settings/schema';
  import { cleanIslandTab, tabDisplayLabel, type IslandTab } from '../model';
  import { createIslandTab } from '../tab-editor';
  import StatusTemplateInput from './StatusTemplateInput.svelte';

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
    initialTabId,
    defaultGrid = { rows: 2, cols: 3 },
    onsave,
    oneditpage,
  }: {
    open?: boolean;
    title?: string;
    tabs: readonly IslandTab[];
    initialTabId?: string;
    defaultGrid?: { rows: number; cols: number };
    onsave: (tabs: IslandTab[], draftPages: Page[]) => boolean;
    oneditpage?: (pageId: string, tabId: string) => void;
  } = $props();

  let draft = $state<IslandTab[]>([]);
  let draftPages = $state<Page[]>([]);
  let selectedId = $state<string>();
  let list = $state<HTMLElement>();
  let skipFlip = false;
  let skipFlipTimer: ReturnType<typeof setTimeout> | undefined;
  let initialized = false;

  onDestroy(() => {
    clearTimeout(skipFlipTimer);
  });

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
    draftPages = [];
    selectedId = initialTabId ?? draft[0]?.id;
  });

  const selected = $derived(draft.find((entry) => entry.id === selectedId) ?? draft[0]);
  const pages = $derived([...settings.deck.pages, ...draftPages]);
  const targetPage = $derived(pages.find((page) => !page.applet && page.id === selected?.pageId));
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

  $effect(() => {
    if (open && initialTabId && selected?.id === initialTabId) {
      list
        ?.querySelector('[data-tab-row][aria-current="true"]')
        ?.scrollIntoView({ block: 'nearest' });
    }
  });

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

  function addTab() {
    const { tab, page } = createIslandTab(draft, defaultGrid);
    draftPages = [...draftPages, page];
    draft = [...draft, tab];
    selectedId = tab.id;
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
    clearTimeout(skipFlipTimer);
    skipFlipTimer = setTimeout(() => {
      skipFlip = false;
      skipFlipTimer = undefined;
    }, 50);
  }

  function handleKeydown(event: KeyboardEvent, index: number) {
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : -1;
    if (to < 0 || to >= draft.length) {
      return;
    }
    if (event.altKey) {
      event.preventDefault();
      reorder(index, to);
    }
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

  function commitDraft() {
    if (!onsave(draft.map(cleanIslandTab), clonePlain(draftPages))) {
      toast.error('Island is unavailable');
      return false;
    }
    return true;
  }

  function save() {
    if (!commitDraft()) {
      return;
    }
    open = false;
  }

  function jumpToPage() {
    if (!targetPage || !selected || !oneditpage) {
      return;
    }
    const pageId = targetPage.id;
    const tabId = selected.id;
    if (commitDraft()) {
      oneditpage(pageId, tabId);
      open = false;
    }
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
            enabled: draft.length > 1,
            items: () => [...(list?.querySelectorAll<HTMLElement>('[data-tab-row]') ?? [])],
            onmove: dragged,
          }}
          class="grid min-h-0 flex-1 content-start gap-1 overflow-y-auto p-0.5"
        >
          {#each draft as entry, index (entry.id)}
            {@const active = selected?.id === entry.id}
            <button
              type="button"
              data-tab-row
              animate:flip
              aria-current={active ? 'true' : undefined}
              class="flex min-w-0 w-full touch-none items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 {draft.length >
              1
                ? 'cursor-grab active:cursor-grabbing'
                : 'cursor-pointer'} {active
                ? 'bg-card text-foreground'
                : 'text-muted-foreground hover:bg-card/50 hover:text-foreground'}"
              onclick={() => (selectedId = entry.id)}
              onkeydown={(event) => handleKeydown(event, index)}
            >
              {#if draft.length > 1}
                <GripVertical
                  aria-hidden="true"
                  class="size-3.5 shrink-0 opacity-50"
                />
              {/if}
              <span class="min-w-0 flex-1 truncate">
                {tabDisplayLabel(entry, pages)}
              </span>
            </button>
          {/each}
        </div>
        <div class="mt-3 pt-2">
          <Button
            variant="outline"
            size="sm"
            class="w-full"
            onclick={addTab}
          >
            <Plus />Tab
          </Button>
        </div>
      </div>

      <div class="flex min-h-0 flex-col gap-4 overflow-y-auto p-5">
        {#if selected}
          <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
            <span class="text-sm font-medium text-muted-foreground">Label</span>
            <div class="flex min-w-0 items-center gap-1.5">
              <IconPicker
                value={selected.icon ?? undefined}
                onchange={(icon) => updateSelected({ icon })}
              />
              <Input
                aria-label="Tab label"
                class="min-w-0 flex-1"
                value={selected.label ?? ''}
                placeholder={targetPage?.name ?? 'Tab name'}
                oninput={(event) => updateSelected({ label: event.currentTarget.value })}
              />
            </div>
          </div>

          {#if targetPage && oneditpage}
            <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
              <span class="text-sm font-medium text-muted-foreground">Widgets</span>
              <Button
                variant="secondary"
                class="w-full justify-between"
                aria-label="Edit page"
                onclick={jumpToPage}
              >
                <span>Edit layout</span>
                <ExternalLink class="size-4" />
              </Button>
            </div>
          {/if}

          <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
            <span class="text-sm font-medium text-muted-foreground">Status</span>
            <Choice
              aria-label="Tab status"
              value={statusKind}
              options={STATUS_OPTIONS}
              onchange={setStatusKind}
            />
          </div>

          {#if statusKind === 'custom'}
            <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
              <span class="text-sm font-medium text-muted-foreground">Template</span>
              <StatusTemplateInput
                value={templateValue}
                onchange={(statusTemplate) =>
                  updateSelected({
                    statusMode: 'value',
                    statusTemplate,
                    statusVariable: undefined,
                  })}
              />
            </div>
          {/if}

          <div class="mt-auto flex justify-end pt-2">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Remove tab"
              class="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onclick={removeSelected}
            >
              <Trash2 />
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
