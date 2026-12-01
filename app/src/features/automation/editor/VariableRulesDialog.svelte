<script lang="ts">
  // Modal for editing a custom variable's value or conditional rules (e.g. boolean/number -> custom text).
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { toast } from 'svelte-sonner';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import * as Dialog from '$lib/components/ui/dialog';
  import { Input } from '$lib/components/ui/input';
  import * as ToggleGroup from '$lib/components/ui/toggle-group';
  import { runtimeCommands } from '../../../app/runtime/commands';
  import { controlStateId } from '../../../app/runtime/control-helpers';
  import { runtimeView } from '../../../app/runtime/state';
  import Choice from '../../plugins/ui/Choice.svelte';
  import { parseAppVariable } from '../../apps/keys';
  import { controlById } from '../../settings/state.svelte';
  import { clonePlain } from '../plain-data';
  import { newId, type Predicate } from '../scenario';
  import { conditionIssue } from '../validate';
  import {
    evaluateVariableFormula,
    type VariableFormula,
    type VariableRule,
  } from '../variable-formula';
  import {
    findVariableRecord,
    parseVariableText,
    type VariableRecord,
    type VariableType,
    type VariableValue,
  } from '../variables';
  import ConditionEditor from './ConditionEditor.svelte';

  type DraftRule = { id: string; when: Predicate; valueText: string };
  type DraftState =
    | { mode: 'static'; value: string }
    | { mode: 'conditional'; rules: DraftRule[]; fallback: string };

  let {
    open = $bindable(false),
    record,
  }: {
    open?: boolean;
    record: VariableRecord | undefined;
  } = $props();

  let draft = $state<DraftState>({ mode: 'static', value: '' });
  let saving = $state(false);
  let error = $state('');
  let sessionId = '';

  const BOOLEAN_OPTIONS = [
    { value: 'false', label: 'False' },
    { value: 'true', label: 'True' },
  ];

  function defaultCondition(): Predicate {
    const first = Object.values($runtimeView.variables.records).find(
      (entry) =>
        entry.definition.id !== record?.definition.id &&
        !parseAppVariable(entry.definition.id) &&
        entry.definition.available !== false,
    );
    if (first) {
      const value =
        first.definition.type === 'boolean' ? true : first.definition.type === 'string' ? '' : 0;
      return {
        kind: 'compare',
        left: { kind: 'variable', id: first.definition.id },
        op: 'eq',
        right: { kind: 'literal', value },
      };
    }
    return {
      kind: 'compare',
      left: { kind: 'literal', value: '' },
      op: 'eq',
      right: { kind: 'literal', value: '' },
    };
  }

  function defaultTextFor(type: VariableType): string {
    return type === 'boolean' ? 'false' : type === 'string' ? '' : '0';
  }

  $effect(() => {
    if (!open || !record) {
      sessionId = '';
      return;
    }
    if (sessionId === record.definition.id) {
      return;
    }
    sessionId = record.definition.id;
    error = '';
    const formula = record.definition.formula;
    draft = formula
      ? {
          mode: 'conditional',
          rules: formula.rules.map((rule) => ({
            id: rule.id,
            when: clonePlain(rule.when),
            valueText: String(rule.value),
          })),
          fallback: String(formula.fallback),
        }
      : { mode: 'static', value: String(record.value) };
  });

  function switchMode(next: string) {
    if (!record || (next !== 'static' && next !== 'conditional') || next === draft.mode) {
      return;
    }
    error = '';
    if (next === 'static') {
      draft = { mode: 'static', value: String(record.value) };
      return;
    }
    const existing = record.definition.formula;
    const fallback = existing
      ? String(existing.fallback)
      : draft.mode === 'static'
        ? draft.value
        : String(record.value);
    draft = {
      mode: 'conditional',
      rules: existing?.rules.length
        ? existing.rules.map((rule) => ({
            id: rule.id,
            when: clonePlain(rule.when),
            valueText: String(rule.value),
          }))
        : [
            {
              id: newId(),
              when: defaultCondition(),
              valueText: defaultTextFor(record.definition.type),
            },
          ],
      fallback,
    };
  }

  function addRule() {
    if (!record || draft.mode !== 'conditional') {
      return;
    }
    draft.rules = [
      ...draft.rules,
      {
        id: newId(),
        when: defaultCondition(),
        valueText: defaultTextFor(record.definition.type),
      },
    ];
  }

  function updateRule(id: string, patch: Partial<DraftRule>) {
    if (draft.mode !== 'conditional') {
      return;
    }
    draft.rules = draft.rules.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
  }

  function removeRule(id: string) {
    if (draft.mode !== 'conditional') {
      return;
    }
    draft.rules = draft.rules.filter((entry) => entry.id !== id);
  }

  function buildFormula(type: VariableType, current: Extract<DraftState, { mode: 'conditional' }>) {
    const parsedRules: VariableRule[] = current.rules.map((rule) => ({
      id: rule.id,
      when: clonePlain(rule.when),
      value: parseVariableText(type, rule.valueText),
    }));
    const fallback: VariableValue = parseVariableText(type, current.fallback);
    return { rules: parsedRules, fallback } satisfies VariableFormula;
  }

  const livePreview = $derived.by(() => {
    if (!record || draft.mode !== 'conditional') {
      return null;
    }
    try {
      const formula = buildFormula(record.definition.type, draft);
      const snapshot = $runtimeView.variables;
      const selfId = record.definition.id;
      const lookup = (key: string) => findVariableRecord(snapshot.records, key, selfId);
      const value = evaluateVariableFormula(
        selfId,
        record.definition.type,
        formula,
        {
          getVariable: (id) => (id === selfId ? undefined : snapshot.records[id]?.value),
          findVariable: (name) => lookup(name)?.value,
          getState: (controlId) => {
            const control = controlById(controlId);
            return control ? controlStateId(control, snapshot) : undefined;
          },
        },
        lookup,
        record.definition.options,
      );
      return String(value);
    } catch {
      return null;
    }
  });

  async function save() {
    if (!record || saving) {
      return;
    }
    error = '';
    const { id, type } = record.definition;
    try {
      if (draft.mode === 'static') {
        const value = parseVariableText(type, draft.value);
        saving = true;
        if (record.definition.formula) {
          await runtimeCommands.requestRuntime({
            type: 'setVariableFormula',
            payload: { id, formula: null, value },
          });
        } else {
          await runtimeCommands.requestRuntime({
            type: 'setVariable',
            payload: { id, value },
          });
        }
      } else {
        for (const rule of draft.rules) {
          const issue = conditionIssue(rule.when);
          if (issue) {
            error = issue;
            return;
          }
        }
        const formula = buildFormula(type, draft);
        saving = true;
        await runtimeCommands.requestRuntime({
          type: 'setVariableFormula',
          payload: { id, formula },
        });
      }
      open = false;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save variable';
      error = message;
      toast.error(message);
    } finally {
      saving = false;
    }
  }
  function blurInputsOnBackdrop(event: PointerEvent) {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('input, textarea, select, button, label, [role="combobox"], [role="option"]')
    ) {
      return;
    }
    if (
      document.activeElement instanceof HTMLInputElement &&
      event.currentTarget instanceof HTMLElement
    ) {
      // Focus the dialog surface itself so FocusScope does not snap focus back into the input.
      event.currentTarget.focus({ preventScroll: true });
    }
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content
    aria-describedby={undefined}
    onpointerdown={blurInputsOnBackdrop}
    class="flex max-h-[min(680px,calc(100dvh-48px))] w-[min(680px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0 data-closed:scale-100 transition-opacity motion-reduce:transition-none"
  >
    <Dialog.Header class="flex h-12 shrink-0 flex-row items-center gap-2.5 border-b px-5">
      <Dialog.Title class="min-w-0 truncate text-left">
        {record?.definition.name ?? 'Variable'}
      </Dialog.Title>
      {#if livePreview}
        <Badge
          variant="outline"
          class="ml-auto mr-6 max-w-44 truncate font-mono text-xs tabular-nums"
        >
          {livePreview}
        </Badge>
      {/if}
    </Dialog.Header>

    {#if record}
      {@const type = record.definition.type}
      <div
        data-slot="dialog-body"
        class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5"
      >
        <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
          <span class="text-sm font-medium text-muted-foreground">Mode</span>
          <ToggleGroup.Root
            type="single"
            variant="outline"
            class="w-56"
            aria-label="Variable mode"
            value={draft.mode}
            onValueChange={switchMode}
          >
            <ToggleGroup.Item
              value="static"
              class="flex-1">Static</ToggleGroup.Item
            >
            <ToggleGroup.Item
              value="conditional"
              class="flex-1">Conditional</ToggleGroup.Item
            >
          </ToggleGroup.Root>
        </div>

        {#if draft.mode === 'static'}
          <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
            <span class="text-sm font-medium text-muted-foreground">Value</span>
            {#if type === 'boolean'}
              <Choice
                aria-label="Variable value"
                value={draft.value === 'true' ? 'true' : 'false'}
                options={BOOLEAN_OPTIONS}
                onchange={(value) => {
                  draft = { mode: 'static', value };
                }}
              />
            {:else}
              <Input
                aria-label="Variable value"
                type={type === 'string' ? 'text' : 'number'}
                step={type === 'integer' ? '1' : 'any'}
                value={draft.value}
                oninput={(event) => {
                  draft = { mode: 'static', value: event.currentTarget.value };
                }}
              />
            {/if}
          </div>
        {:else}
          <div class="grid gap-3">
            {#each draft.rules as rule, index (rule.id)}
              <div class="grid gap-3 rounded-xl border border-border/60 bg-card/60 p-3">
                <div class="flex items-center justify-between gap-2">
                  <span
                    class="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    When #{index + 1}
                  </span>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Remove rule"
                    class="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onclick={() => removeRule(rule.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>

                <ConditionEditor
                  condition={rule.when}
                  onchange={(when) => updateRule(rule.id, { when })}
                />

                <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
                  <span class="text-sm font-medium text-muted-foreground">Result</span>
                  {#if type === 'boolean'}
                    <Choice
                      aria-label={`Rule ${index + 1} result`}
                      value={rule.valueText === 'true' ? 'true' : 'false'}
                      options={BOOLEAN_OPTIONS}
                      onchange={(valueText) => updateRule(rule.id, { valueText })}
                    />
                  {:else}
                    <Input
                      aria-label={`Rule ${index + 1} result`}
                      type={type === 'string' ? 'text' : 'number'}
                      step={type === 'integer' ? '1' : 'any'}
                      placeholder={type === 'string' ? 'Text or {{variable}}' : '0'}
                      value={rule.valueText}
                      oninput={(event) =>
                        updateRule(rule.id, { valueText: event.currentTarget.value })}
                    />
                  {/if}
                </div>
              </div>
            {/each}

            <Button
              type="button"
              variant="outline"
              size="sm"
              class="justify-self-start"
              onclick={addRule}
            >
              <Plus /> Add rule
            </Button>

            <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 pt-1">
              <span class="text-sm font-medium text-muted-foreground">Otherwise</span>
              {#if type === 'boolean'}
                <Choice
                  aria-label="Fallback value"
                  value={draft.fallback === 'true' ? 'true' : 'false'}
                  options={BOOLEAN_OPTIONS}
                  onchange={(value) => {
                    if (draft.mode === 'conditional') {
                      draft.fallback = value;
                    }
                  }}
                />
              {:else}
                <Input
                  aria-label="Fallback value"
                  type={type === 'string' ? 'text' : 'number'}
                  step={type === 'integer' ? '1' : 'any'}
                  placeholder={type === 'string' ? 'Text or {{variable}}' : '0'}
                  value={draft.fallback}
                  oninput={(event) => {
                    if (draft.mode === 'conditional') {
                      draft.fallback = event.currentTarget.value;
                    }
                  }}
                />
              {/if}
            </div>
          </div>
        {/if}

        {#if error}
          <span
            class="text-sm text-destructive"
            aria-live="polite"
          >
            {error}
          </span>
        {/if}
      </div>
    {/if}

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
        disabled={saving}
        onclick={() => void save()}
      >
        Save
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
