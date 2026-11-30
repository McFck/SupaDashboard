<script lang="ts">
  // Template text input with live `{{` variable autocomplete, inline creation, and rule editing.
  import Braces from '@lucide/svelte/icons/braces';
  import Plus from '@lucide/svelte/icons/plus';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import { Popover } from 'bits-ui';
  import { tick } from 'svelte';
  import { toast } from 'svelte-sonner';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { runtimeCommands } from '../../../app/runtime/commands';
  import { runtimeView } from '../../../app/runtime/state';
  import { parseAppVariable } from '../../apps/keys';
  import VariableRulesDialog from '../../automation/editor/VariableRulesDialog.svelte';

  let {
    value,
    onchange,
  }: {
    value: string;
    onchange: (next: string) => void;
  } = $props();

  let inputEl = $state<HTMLInputElement | null>(null);
  let newNameEl = $state<HTMLInputElement | null>(null);
  let rootEl = $state<HTMLElement | null>(null);
  let open = $state(false);
  let manualOpen = $state(false);
  let activeIndex = $state(0);
  let creating = $state(false);
  let newName = $state('');
  let pendingCreate = $state(false);
  let editingVariableId = $state('');
  let rulesOpen = $state(false);
  let tokenRange = $state<{ start: number; end: number; query: string } | null>(null);
  const editingRecord = $derived(
    editingVariableId ? $runtimeView.variables.records[editingVariableId] : undefined,
  );

  const allVariables = $derived(
    Object.values($runtimeView.variables.records)
      .filter(
        (record) =>
          !parseAppVariable(record.definition.id) && record.definition.available !== false,
      )
      .map((record) => ({
        id: record.definition.id,
        name: record.definition.name,
        token: record.definition.owner === 'user' ? record.definition.name : record.definition.id,
        type: record.definition.type,
        user: record.definition.owner === 'user',
      })),
  );

  const matches = $derived.by(() => {
    const q = (tokenRange?.query ?? '').trim().toLowerCase();
    if (!q) {
      return allVariables;
    }
    return allVariables.filter(
      (entry) => entry.name.toLowerCase().includes(q) || entry.id.toLowerCase().includes(q),
    );
  });

  function detectToken(text: string, caret: number) {
    const before = text.slice(0, caret);
    const openAt = before.lastIndexOf('{{');
    if (openAt < 0) {
      return null;
    }
    const between = before.slice(openAt + 2);
    if (between.includes('}}') || between.includes('{')) {
      return null;
    }
    return { start: openAt, end: caret, query: between };
  }

  function syncFromInput() {
    const el = inputEl;
    const text = el?.value ?? value;
    const caret = el?.selectionStart ?? text.length;
    const found = detectToken(text, caret);
    tokenRange = found;
    if (found) {
      open = true;
      manualOpen = false;
      activeIndex = 0;
    } else if (!manualOpen) {
      open = false;
    }
  }

  function handleInput(event: Event) {
    const el = event.currentTarget as HTMLInputElement;
    onchange(el.value);
    syncFromInput();
  }

  function insertToken(token: string) {
    const el = inputEl;
    const inserted = `{{${token}}}`;
    let next: string;
    let nextCaret: number;
    if (tokenRange) {
      const suffix = value.slice(tokenRange.end);
      const trimClose = suffix.startsWith('}}') ? 2 : 0;
      next = `${value.slice(0, tokenRange.start)}${inserted}${suffix.slice(trimClose)}`;
      nextCaret = tokenRange.start + inserted.length;
    } else {
      const start = el?.selectionStart ?? value.length;
      const end = el?.selectionEnd ?? value.length;
      next = `${value.slice(0, start)}${inserted}${value.slice(end)}`;
      nextCaret = start + inserted.length;
    }
    onchange(next);
    open = false;
    manualOpen = false;
    creating = false;
    tokenRange = null;
    void tick().then(() => {
      inputEl?.focus();
      inputEl?.setSelectionRange(nextCaret, nextCaret);
    });
  }

  function toggleMenu() {
    if (open) {
      open = false;
      manualOpen = false;
      creating = false;
      return;
    }
    manualOpen = true;
    open = true;
    activeIndex = 0;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (!open || creating) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (matches.length) {
        activeIndex = (activeIndex + 1) % matches.length;
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (matches.length) {
        activeIndex = (activeIndex - 1 + matches.length) % matches.length;
      }
    } else if (event.key === 'Enter' && matches[activeIndex]) {
      event.preventDefault();
      insertToken(matches[activeIndex].token);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      open = false;
      manualOpen = false;
    }
  }

  async function createCustomVariable() {
    const name = newName.trim();
    if (!name || pendingCreate) {
      return;
    }
    pendingCreate = true;
    try {
      await runtimeCommands.requestRuntime({
        type: 'createVariable',
        payload: { name, type: 'string', initialValue: '' },
      });
      const created = Object.values($runtimeView.variables.records).find(
        (entry) =>
          entry.definition.owner === 'user' &&
          entry.definition.name.trim().toLowerCase() === name.toLowerCase(),
      );
      newName = '';
      creating = false;
      insertToken(name);
      if (created) {
        editingVariableId = created.definition.id;
        rulesOpen = true;
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create variable');
    } finally {
      pendingCreate = false;
    }
  }

  function editVariableRules(id: string) {
    open = false;
    manualOpen = false;
    creating = false;
    editingVariableId = id;
    rulesOpen = true;
  }

  function startCreate() {
    creating = true;
    newName = tokenRange?.query.trim() ?? '';
    void tick().then(() => newNameEl?.focus());
  }

  function handlePopoverOpenChange(next: boolean) {
    open = next;
    if (!next) {
      manualOpen = false;
      creating = false;
    }
  }
</script>

<div
  bind:this={rootEl}
  class="relative min-w-0 flex-1"
>
  <div class="flex min-w-0 items-center gap-1.5">
    <Input
      bind:ref={inputEl}
      aria-label="Status template"
      class="min-w-0 flex-1"
      {value}
      placeholder={'Text or {{variable}}'}
      oninput={handleInput}
      onclick={syncFromInput}
      onkeyup={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          syncFromInput();
        }
      }}
      onkeydown={handleKeydown}
    />
    <Button
      type="button"
      size="icon"
      variant="outline"
      aria-label="Insert variable"
      aria-expanded={open}
      onclick={toggleMenu}
    >
      <Braces />
    </Button>
  </div>

  <Popover.Root
    {open}
    onOpenChange={handlePopoverOpenChange}
  >
    <Popover.Portal>
      <Popover.Content
        customAnchor={rootEl}
        side="bottom"
        align="start"
        sideOffset={6}
        trapFocus={false}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (rootEl && event.target instanceof Node && rootEl.contains(event.target)) {
            event.preventDefault();
          }
        }}
        class="z-50 w-(--bits-popover-anchor-width) overflow-hidden rounded-lg border bg-popover p-0 text-popover-foreground shadow-lg outline-none"
      >
        <div
          role="listbox"
          aria-label="Variables"
          class="max-h-44 overflow-y-auto p-1"
        >
          {#if matches.length}
            {#each matches as entry, index (entry.id)}
              <div
                class="flex w-full items-center gap-1 rounded-md transition-colors {index ===
                activeIndex
                  ? 'bg-accent text-accent-foreground'
                  : 'text-popover-foreground hover:bg-accent/60'}"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  class="flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs"
                  onpointerdown={(event) => event.preventDefault()}
                  onclick={() => insertToken(entry.token)}
                >
                  <span class="min-w-0 truncate font-medium">{entry.name}</span>
                  {#if entry.user}
                    <span class="shrink-0 font-mono text-[11px] text-muted-foreground">custom</span>
                  {:else if entry.id !== entry.name}
                    <span class="shrink-0 font-mono text-[11px] text-muted-foreground"
                      >{entry.id}</span
                    >
                  {/if}
                </button>
                {#if entry.user}
                  <button
                    type="button"
                    aria-label={`Edit ${entry.name} rules`}
                    class="mr-1 grid size-6 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground"
                    onpointerdown={(event) => event.preventDefault()}
                    onclick={() => editVariableRules(entry.id)}
                  >
                    <SlidersHorizontal class="size-3.5" />
                  </button>
                {/if}
              </div>
            {/each}
          {:else}
            <div class="px-2.5 py-2 text-xs text-muted-foreground">No matching variables</div>
          {/if}
        </div>

        <div class="border-t p-1.5">
          {#if creating}
            <div class="flex items-center gap-1.5">
              <Input
                bind:ref={newNameEl}
                aria-label="New variable name"
                class="h-7 min-w-0 flex-1 text-xs"
                placeholder="Variable name"
                bind:value={newName}
                onkeydown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void createCustomVariable();
                  } else if (event.key === 'Escape') {
                    event.stopPropagation();
                    creating = false;
                  }
                }}
              />
              <Button
                type="button"
                size="sm"
                class="h-7 px-2.5 text-xs"
                disabled={!newName.trim() || pendingCreate}
                onclick={() => void createCustomVariable()}
              >
                Create
              </Button>
            </div>
          {:else}
            <button
              type="button"
              class="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              onclick={startCreate}
            >
              <Plus class="size-3.5" />
              <span>New variable</span>
            </button>
          {/if}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>

  <VariableRulesDialog
    bind:open={rulesOpen}
    record={editingRecord}
  />
</div>
