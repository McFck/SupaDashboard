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
  import { runtimeView } from '../../../app/runtime/state';
  import Choice from '../../plugins/ui/Choice.svelte';
  import { parseAppVariable } from '../../apps/keys';
  import { clonePlain } from '../plain-data';
  import { newId, type Predicate } from '../scenario';
  import { conditionIssue } from '../validate';
  import {
    evaluateVariableFormula,
    type VariableFormula,
    type VariableRule,
  } from '../variable-formula';
  import {
    parseVariableText,
    type VariableRecord,
    type VariableType,
    type VariableValue,
  } from '../variables';
  import ConditionEditor from './ConditionEditor.svelte';

  type Mode = 'static' | 'conditional';

  let {
    open = $bindable(false),
    record,
  }: {
    open?: boolean;
    record: VariableRecord | undefined;
  } = $props();

  let mode = $state<Mode>('static');
  let staticDraft = $state('');
  let rules = $state<VariableRule[]>([]);
  let fallbackDraft = $state('');
  let saving = $state(false);
  let error = $state('');
  let initializedId = '';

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

  function defaultValueFor(type: VariableType): VariableValue {
    return type === 'boolean' ? false : type === 'string' ? '' : 0;
  }

  $effect(() => {
    if (!open || !record) {
      initializedId = '';
      return;
    }
    if (initializedId === record.definition.id) {
      return;
    }
    initializedId = record.definition.id;
    error = '';
    const formula = record.definition.formula;
    if (formula) {
      mode = 'conditional';
      rules = clonePlain(formula.rules);
      fallbackDraft = String(formula.fallback);
    } else {
      mode = 'static';
      rules = [];
      fallbackDraft = String(record.value);
    }
    staticDraft = String(record.value);
  });

  function switchMode(next: string) {
    if (next !== 'static' && next !== 'conditional') {
      return;
    }
    mode = next;
    error = '';
    if (next === 'conditional' && rules.length === 0 && record) {
      rules = [
        {
          id: newId(),
          when: defaultCondition(),
          value: defaultValueFor(record.definition.type),
        },
      ];
    }
  }

  function addRule() {
    if (!record) {
      return;
    }
    rules = [
      ...rules,
      {
        id: newId(),
        when: defaultCondition(),
        value: defaultValueFor(record.definition.type),
      },
    ];
  }

  function updateRule(id: string, patch: Partial<VariableRule>) {
    rules = rules.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
  }

  function removeRule(id: string) {
    rules = rules.filter((entry) => entry.id !== id);
  }

  function parseRuleText(type: VariableType, text: string): VariableValue {
    return parseVariableText(type, text);
  }

  const livePreview = $derived.by(() => {
    if (!record || mode !== 'conditional') {
      return null;
    }
    try {
      const fallback = parseRuleText(record.definition.type, fallbackDraft);
      const formula: VariableFormula = { rules, fallback };
      const records = $runtimeView.variables.records;
      const selfId = record.definition.id;
      const lookup = (key: string) => {
        const direct = records[key];
        if (direct && direct.definition.id !== selfId) {
          return direct;
        }
        const lowered = key.trim().toLocaleLowerCase();
        return Object.values(records).find(
          (entry) =>
            entry.definition.id !== selfId &&
            entry.definition.name.trim().toLocaleLowerCase() === lowered,
        );
      };
      const value = evaluateVariableFormula(
        selfId,
        record.definition.type,
        formula,
        {
          getVariable: (id) => (id === selfId ? undefined : records[id]?.value),
          findVariable: (name) => lookup(name)?.value,
          getState: () => undefined,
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
      if (mode === 'static') {
        const value = parseRuleText(type, staticDraft);
        saving = true;
        if (record.definition.formula) {
          await runtimeCommands.requestRuntime({
            type: 'setVariableFormula',
            payload: { id, formula: null },
          });
        }
        await runtimeCommands.requestRuntime({
          type: 'setVariable',
          payload: { id, value },
        });
      } else {
        for (const rule of rules) {
          const issue = conditionIssue(rule.when);
          if (issue) {
            error = issue;
            return;
          }
        }
        const fallback = parseRuleText(type, fallbackDraft);
        const formula: VariableFormula = { rules: clonePlain(rules), fallback };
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
</script>

<Dialog.Root bind:open>
  <Dialog.Content
    aria-describedby={undefined}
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
      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
          <span class="text-sm font-medium text-muted-foreground">Mode</span>
          <ToggleGroup.Root
            type="single"
            variant="outline"
            class="w-56"
            aria-label="Variable mode"
            value={mode}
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

        {#if mode === 'static'}
          <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
            <span class="text-sm font-medium text-muted-foreground">Value</span>
            {#if type === 'boolean'}
              <Choice
                aria-label="Variable value"
                value={staticDraft === 'true' ? 'true' : 'false'}
                options={BOOLEAN_OPTIONS}
                onchange={(value) => (staticDraft = value)}
              />
            {:else}
              <Input
                aria-label="Variable value"
                type={type === 'string' ? 'text' : 'number'}
                step={type === 'integer' ? '1' : 'any'}
                value={staticDraft}
                oninput={(event) => (staticDraft = event.currentTarget.value)}
              />
            {/if}
          </div>
        {:else}
          <div class="grid gap-3">
            {#each rules as rule, index (rule.id)}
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
                      value={String(rule.value)}
                      options={BOOLEAN_OPTIONS}
                      onchange={(value) => updateRule(rule.id, { value: value === 'true' })}
                    />
                  {:else}
                    <Input
                      aria-label={`Rule ${index + 1} result`}
                      type={type === 'string' ? 'text' : 'number'}
                      step={type === 'integer' ? '1' : 'any'}
                      placeholder={type === 'string' ? 'Text or {{variable}}' : '0'}
                      value={String(rule.value)}
                      oninput={(event) => {
                        const raw = event.currentTarget.value;
                        if (type === 'string') {
                          updateRule(rule.id, { value: raw });
                        } else {
                          try {
                            updateRule(rule.id, { value: parseRuleText(type, raw) });
                          } catch {
                            /* keep previous numeric value while typing */
                          }
                        }
                      }}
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
                  value={fallbackDraft === 'true' ? 'true' : 'false'}
                  options={BOOLEAN_OPTIONS}
                  onchange={(value) => (fallbackDraft = value)}
                />
              {:else}
                <Input
                  aria-label="Fallback value"
                  type={type === 'string' ? 'text' : 'number'}
                  step={type === 'integer' ? '1' : 'any'}
                  placeholder={type === 'string' ? 'Text or {{variable}}' : '0'}
                  value={fallbackDraft}
                  oninput={(event) => (fallbackDraft = event.currentTarget.value)}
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
