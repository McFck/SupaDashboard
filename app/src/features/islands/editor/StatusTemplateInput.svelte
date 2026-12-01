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

  type TokenRange = { start: number; end: number; query: string };
  type MenuState =
    | { kind: 'closed' }
    | { kind: 'autocomplete'; token: TokenRange; activeIndex: number }
    | { kind: 'manual'; activeIndex: number }
    | { kind: 'creating'; token: TokenRange | null; name: string; pending: boolean };

  let inputEl = $state<HTMLInputElement | null>(null);
  let newNameEl = $state<HTMLInputElement | null>(null);
  let rootEl = $state<HTMLElement | null>(null);
  let menu = $state<MenuState>({ kind: 'closed' });
  let editingVariableId = $state<string | null>(null);

  const open = $derived(menu.kind !== 'closed');
  const activeIndex = $derived(
    menu.kind === 'autocomplete' || menu.kind === 'manual' ? menu.activeIndex : 0,
  );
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
    const query =
      menu.kind === 'autocomplete'
        ? menu.token.query
        : menu.kind === 'creating'
          ? (menu.token?.query ?? '')
          : '';
    const q = query.trim().toLowerCase();
    if (!q) {
      return allVariables;
    }
    return allVariables.filter(
      (entry) => entry.name.toLowerCase().includes(q) || entry.id.toLowerCase().includes(q),
    );
  });

  function detectToken(text: string, caret: number): TokenRange | null {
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
    if (found) {
      menu = { kind: 'autocomplete', token: found, activeIndex: 0 };
    } else if (menu.kind === 'autocomplete') {
      menu = { kind: 'closed' };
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
    const range = menu.kind === 'autocomplete' || menu.kind === 'creating' ? menu.token : null;
    let next: string;
    let nextCaret: number;
    if (range) {
      const suffix = value.slice(range.end);
      const trimClose = suffix.startsWith('}}') ? 2 : 0;
      next = `${value.slice(0, range.start)}${inserted}${suffix.slice(trimClose)}`;
      nextCaret = range.start + inserted.length;
    } else {
      const start = el?.selectionStart ?? value.length;
      const end = el?.selectionEnd ?? value.length;
      next = `${value.slice(0, start)}${inserted}${value.slice(end)}`;
      nextCaret = start + inserted.length;
    }
    onchange(next);
    menu = { kind: 'closed' };
    void tick().then(() => {
      inputEl?.focus();
      inputEl?.setSelectionRange(nextCaret, nextCaret);
    });
  }

  function toggleMenu() {
    menu = menu.kind === 'closed' ? { kind: 'manual', activeIndex: 0 } : { kind: 'closed' };
  }

  function handleKeydown(event: KeyboardEvent) {
    if (menu.kind !== 'autocomplete' && menu.kind !== 'manual') {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (matches.length) {
        menu = { ...menu, activeIndex: (menu.activeIndex + 1) % matches.length };
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (matches.length) {
        menu = { ...menu, activeIndex: (menu.activeIndex - 1 + matches.length) % matches.length };
      }
    } else if (event.key === 'Enter' && matches[menu.activeIndex]) {
      event.preventDefault();
      insertToken(matches[menu.activeIndex].token);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      menu = { kind: 'closed' };
    }
  }

  const duplicateNewName = $derived.by(() => {
    if (menu.kind !== 'creating') {
      return false;
    }
    const candidate = menu.name.trim().toLocaleLowerCase();
    if (!candidate) {
      return false;
    }
    return Object.values($runtimeView.variables.records).some((record) =>
      [record.definition.name, ...(record.definition.aliases ?? [])].some(
        (alias) => alias.trim().toLocaleLowerCase() === candidate,
      ),
    );
  });

  async function createCustomVariable() {
    if (menu.kind !== 'creating') {
      return;
    }
    const name = menu.name.trim();
    if (!name || menu.pending || duplicateNewName) {
      return;
    }
    menu = { ...menu, pending: true };
    try {
      await runtimeCommands.requestRuntime({
        type: 'createVariable',
        payload: { name, type: 'string', initialValue: '' },
      });
      insertToken(name);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create variable');
      if (menu.kind === 'creating') {
        menu = { ...menu, pending: false };
      }
    }
  }

  function editVariableRules(id: string) {
    menu = { kind: 'closed' };
    editingVariableId = id;
  }

  function startCreate() {
    const token = menu.kind === 'autocomplete' ? menu.token : null;
    menu = {
      kind: 'creating',
      token,
      name: token?.query.trim() ?? '',
      pending: false,
    };
    void tick().then(() => newNameEl?.focus());
  }

  function cancelCreate() {
    if (menu.kind !== 'creating') {
      return;
    }
    menu = menu.token
      ? { kind: 'autocomplete', token: menu.token, activeIndex: 0 }
      : { kind: 'manual', activeIndex: 0 };
  }

  function handlePopoverOpenChange(next: boolean) {
    if (!next) {
      menu = { kind: 'closed' };
    } else if (menu.kind === 'closed') {
      menu = { kind: 'manual', activeIndex: 0 };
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
          {#if menu.kind === 'creating'}
            <div class="grid gap-1">
              <div class="flex items-center gap-1.5">
                <Input
                  bind:ref={newNameEl}
                  aria-label="New variable name"
                  aria-invalid={duplicateNewName}
                  class="h-7 min-w-0 flex-1 text-xs"
                  placeholder="Variable name"
                  value={menu.name}
                  oninput={(event) => {
                    if (menu.kind === 'creating') {
                      menu = { ...menu, name: event.currentTarget.value };
                    }
                  }}
                  onkeydown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void createCustomVariable();
                    } else if (event.key === 'Escape') {
                      event.stopPropagation();
                      cancelCreate();
                    }
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  class="h-7 px-2.5 text-xs"
                  disabled={!menu.name.trim() || duplicateNewName || menu.pending}
                  onclick={() => void createCustomVariable()}
                >
                  Create
                </Button>
              </div>
              {#if duplicateNewName}
                <span class="px-1 text-[11px] text-destructive">Name already exists</span>
              {/if}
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
    bind:open={
      () => editingVariableId !== null,
      (next) => {
        if (!next) {
          editingVariableId = null;
        }
      }
    }
    record={editingRecord}
  />
</div>
