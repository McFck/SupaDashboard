<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import Choice from '../../plugins/ui/Choice.svelte';
  import { parseVariableText, type VariableType, type VariableValue } from '../variables';

  const typeOptions = [
    { value: 'boolean', label: 'Boolean' },
    { value: 'integer', label: 'Integer' },
    { value: 'float', label: 'Float' },
    { value: 'string', label: 'Text' },
  ];

  let {
    hasConflict,
    busy,
    error,
    oncreate,
    oncancel,
  }: {
    hasConflict: (name: string) => boolean;
    busy: boolean;
    error?: string;
    oncreate: (payload: {
      name: string;
      type: VariableType;
      initialValue: VariableValue;
    }) => Promise<boolean>;
    oncancel: () => void;
  } = $props();

  let name = $state('');
  let type = $state<VariableType>('string');
  let value = $state('');
  let localError = $state<string>();

  const duplicate = $derived(hasConflict(name));

  function initialFor(nextType: VariableType) {
    return nextType === 'boolean' ? 'false' : nextType === 'string' ? '' : '0';
  }

  async function submit() {
    if (duplicate) {
      localError = 'Variable name already exists';
      return;
    }
    localError = undefined;
    try {
      const initialValue = parseVariableText(type, value);
      await oncreate({ name, type, initialValue });
    } catch (err) {
      localError = err instanceof Error ? err.message : 'Invalid value';
    }
  }
</script>

<div class="grid gap-3 rounded-xl border border-border/60 bg-card/70 p-3 sm:grid-cols-2">
  <div class="grid gap-1.5">
    <Label for="new-variable-name">Name</Label><Input
      id="new-variable-name"
      aria-invalid={duplicate}
      bind:value={name}
      onkeydown={(event) => {
        if (event.key === 'Enter' && name.trim() && !duplicate) {
          event.preventDefault();
          void submit();
        }
      }}
    />
  </div>
  <div class="grid gap-1.5">
    <Label>Type</Label><Choice
      value={type}
      options={typeOptions}
      onchange={(next) => {
        const nextType = next as VariableType;
        type = nextType;
        value = initialFor(nextType);
      }}
    />
  </div>
  <div class="grid gap-1.5">
    <Label for="new-variable-value">Initial value</Label>
    {#if type === 'boolean'}<Choice
        value={value || 'false'}
        options={[
          { value: 'false', label: 'False' },
          { value: 'true', label: 'True' },
        ]}
        aria-label="Initial value"
        onchange={(next) => {
          value = next;
        }}
      />
    {:else}<Input
        id="new-variable-value"
        type={type === 'string' ? 'text' : 'number'}
        step={type === 'integer' ? '1' : 'any'}
        {value}
        oninput={(event) => {
          value = event.currentTarget.value;
        }}
      />{/if}
  </div>
  <div class="flex items-end justify-end gap-2">
    <Button
      size="sm"
      variant="ghost"
      onclick={oncancel}>Cancel</Button
    >
    <Button
      size="sm"
      onclick={submit}
      disabled={!name.trim() || duplicate || busy}>Create</Button
    >
  </div>
  {#if duplicate || localError || error}
    <span
      class="text-xs text-destructive sm:col-span-2"
      aria-live="polite">{duplicate ? 'Variable name already exists' : (localError ?? error)}</span
    >
  {/if}
</div>
