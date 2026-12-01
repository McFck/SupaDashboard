<script lang="ts">
  import Search from '@lucide/svelte/icons/search';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { tick } from 'svelte';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import Choice from '../../plugins/ui/Choice.svelte';
  import { pluginInfo } from '../../plugins/lifecycle';
  import { runtimeView } from '../../../app/runtime/state';
  import {
    parseVariableText,
    type VariableType,
    type VariableRecord,
    type VariableValue,
  } from '../variables';
  import { confirm } from '$lib/components/ui/confirmation/confirm.svelte';
  import { runtimeCommands } from '../../../app/runtime/commands';
  import { formatAppVariableName, parseAppVariable } from '../../apps/keys';
  import { appKeyForSlug, appName } from '../../apps/picker.svelte';
  import VariableCreateForm from './VariableCreateForm.svelte';
  import VariableRulesDialog from './VariableRulesDialog.svelte';

  const { requestRuntime } = runtimeCommands;
  const typeTags: Record<VariableType, string> = {
    string: 'border-sky-400/30 bg-sky-400/10 text-sky-200',
    boolean: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200',
    integer: 'border-blue-400/30 bg-blue-400/10 text-blue-200',
    float: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-200',
  };
  const ownerTags = {
    user: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200',
    core: 'border-border bg-muted text-muted-foreground',
    package: 'border-violet-400/30 bg-violet-400/10 text-violet-200',
  };

  let query = $state('');
  let creating = $state(false);
  let rename = $state<{ id: string; draft: string } | null>(null);
  let renameInputEl = $state<HTMLInputElement | null>(null);
  let rulesId = $state<string | null>(null);
  let valueDrafts = $state<Record<string, string>>({});
  let pending = $state<Record<string, boolean>>({});
  let errors = $state<Record<string, string>>({});
  const rulesRecord = $derived(rulesId ? $runtimeView.variables.records[rulesId] : undefined);
  function displayName(record: VariableRecord) {
    const parsed = parseAppVariable(record.definition.id);
    if (!parsed) {
      return record.definition.name;
    }
    const key = appKeyForSlug(parsed.slug);
    return (
      formatAppVariableName(record.definition.id, key ? appName(key) : undefined) ??
      record.definition.name
    );
  }

  const records = $derived.by(() =>
    Object.values($runtimeView.variables.records)
      .map((record) => ({ record, label: displayName(record) }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })),
  );
  const filtered = $derived.by(() => {
    const term = query.trim().toLocaleLowerCase();
    return term
      ? records.filter(({ record, label }) =>
          `${label} ${record.definition.name} ${record.definition.type} ${record.definition.owner}`
            .toLocaleLowerCase()
            .includes(term),
        )
      : records;
  });

  function hasNameConflict(candidate: string, exceptId?: string) {
    const key = candidate.trim().toLocaleLowerCase();
    if (!key) {
      return false;
    }
    return records.some(
      ({ record }) =>
        record.definition.id !== exceptId &&
        [record.definition.name, ...(record.definition.aliases ?? [])].some(
          (alias) => alias.trim().toLocaleLowerCase() === key,
        ),
    );
  }

  function isEditable(record: VariableRecord) {
    return (
      record.definition.owner === 'user' &&
      !record.definition.readOnly &&
      record.definition.available !== false
    );
  }
  function textValue(record: VariableRecord) {
    return valueDrafts[record.definition.id] ?? String(record.value);
  }
  function markError(key: string, error: unknown) {
    errors = { ...errors, [key]: error instanceof Error ? error.message : 'Update failed' };
  }
  function clearError(key: string) {
    if (!Object.hasOwn(errors, key)) {
      return;
    }
    const next = { ...errors };
    delete next[key];
    errors = next;
  }
  async function mutate(
    key: string,
    type: 'setVariable' | 'createVariable' | 'renameVariable' | 'deleteVariable',
    payload: Record<string, unknown>,
  ) {
    if (pending[key]) return false;
    pending = { ...pending, [key]: true };
    clearError(key);
    try {
      await requestRuntime({ type, payload });
      return true;
    } catch (error) {
      markError(key, error);
      return false;
    } finally {
      const next = { ...pending };
      delete next[key];
      pending = next;
    }
  }
  function saveValue(record: VariableRecord, value: unknown) {
    return mutate(`value:${record.definition.id}`, 'setVariable', {
      id: record.definition.id,
      value,
    });
  }
  async function saveTextValue(record: VariableRecord) {
    const id = record.definition.id;
    const draft = valueDrafts[id];
    if (draft === undefined || draft === String(record.value)) {
      return;
    }
    let value: unknown;
    try {
      value = parseVariableText(record.definition.type, draft);
    } catch (error) {
      markError(`value:${id}`, error);
      return;
    }
    if (await saveValue(record, value)) {
      const next = { ...valueDrafts };
      delete next[id];
      valueDrafts = next;
    }
  }
  async function createVariable(payload: {
    name: string;
    type: VariableType;
    initialValue: VariableValue;
  }) {
    const created = await mutate('create', 'createVariable', payload);
    if (created) {
      creating = false;
    }
    return created;
  }
  function beginRename(record: VariableRecord) {
    const id = record.definition.id;
    rename = { id, draft: record.definition.name };
    clearError(`name:${id}`);
    void tick().then(() => {
      renameInputEl?.focus();
      renameInputEl?.select();
    });
  }
  function cancelRename(id: string) {
    if (rename?.id === id) {
      rename = null;
    }
    clearError(`name:${id}`);
  }
  async function commitRename(record: VariableRecord) {
    const id = record.definition.id;
    if (rename?.id !== id) {
      return;
    }
    const nextName = rename.draft.trim();
    if (!nextName || nextName === record.definition.name) {
      cancelRename(id);
      return;
    }
    if (hasNameConflict(nextName, id)) {
      markError(`name:${id}`, 'Variable name already exists');
      return;
    }
    if (await mutate(`name:${id}`, 'renameVariable', { id, name: nextName })) {
      if (rename?.id === id) {
        rename = null;
      }
    }
  }
  async function remove(record: VariableRecord) {
    const id = record.definition.id;
    if (
      !(await confirm({
        title: `Delete ${record.definition.name}?`,
        action: 'Delete',
        destructive: true,
      }))
    )
      return;
    await mutate(`delete:${id}`, 'deleteVariable', { id });
  }
</script>

<div class="flex min-h-0 min-w-0 flex-1 flex-col">
  <div class="grid shrink-0 gap-3 border-b border-border/50 p-4">
    <div class="flex flex-wrap items-center gap-2">
      <div class="relative min-w-48 flex-1">
        <Search
          class="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label="Search variables"
          class="pl-8"
          placeholder="Search variables"
          bind:value={query}
        />
      </div>
      <Button
        size="sm"
        variant="outline"
        onclick={() => {
          creating = !creating;
          errors = {};
        }}><Plus /> New</Button
      >
    </div>
    {#if creating}
      <VariableCreateForm
        hasConflict={(name) => hasNameConflict(name)}
        busy={Boolean(pending.create)}
        error={errors.create}
        oncreate={createVariable}
        oncancel={() => (creating = false)}
      />
    {/if}
  </div>
  <div class="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable]">
    {#if filtered.length}
      <div class="grid gap-2">
        {#each filtered as { record, label } (record.definition.id)}
          {@const id = record.definition.id}
          {@const editable = isEditable(record)}
          {@const error = errors[`value:${id}`] || errors[`name:${id}`] || errors[`delete:${id}`]}
          {@const owner = record.definition.owner}
          {@const provider = pluginInfo(owner)}
          {@const packageTitle = provider?.builtin ? undefined : provider?.title}
          <article
            class="grid min-w-0 gap-3 rounded-xl border border-border/50 bg-card/70 px-3.5 py-2.5 lg:grid-cols-[minmax(0,1fr)_minmax(140px,200px)_auto] lg:items-center"
          >
            <div class="grid min-w-0 gap-1">
              {#if rename?.id === id && editable}
                <Input
                  bind:ref={renameInputEl}
                  aria-label="Variable name"
                  class="h-7 px-2 text-sm"
                  value={rename.draft}
                  oninput={(event) => {
                    if (rename?.id === id) {
                      rename.draft = event.currentTarget.value;
                    }
                  }}
                  onblur={() => void commitRename(record)}
                  onkeydown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void commitRename(record);
                    } else if (event.key === 'Escape') {
                      event.stopPropagation();
                      cancelRename(id);
                    }
                  }}
                />
              {:else}
                <div class="flex h-7 min-w-0 items-center gap-1">
                  <span
                    class="min-w-0 truncate text-sm font-medium"
                    title={label}>{label}</span
                  >
                  {#if editable}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      class="size-6 shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label={`Rename ${record.definition.name}`}
                      onclick={() => beginRename(record)}><Pencil class="size-3.5" /></Button
                    >
                  {/if}
                </div>
              {/if}
              <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                <Badge
                  variant="outline"
                  class={typeTags[record.definition.type]}>{record.definition.type}</Badge
                >
                <Badge
                  variant="outline"
                  class="max-w-full {owner === 'user'
                    ? ownerTags.user
                    : ownerTags[provider?.builtin ? 'core' : 'package']}"
                  title={owner}
                  ><span class="truncate"
                    >{owner === 'user' ? 'User' : (packageTitle ?? owner)}</span
                  ></Badge
                >
                {#if record.definition.formula}
                  <Badge
                    variant="outline"
                    class="border-amber-400/30 bg-amber-400/10 text-amber-200">Conditional</Badge
                  >
                {/if}
                {#if record.definition.available === false}
                  <Badge variant="destructive">Unavailable</Badge>
                {/if}
              </div>
            </div>
            {#if editable && !record.definition.formula}
              <div class="min-w-0">
                {#if record.definition.type === 'boolean'}
                  <Choice
                    value={String(record.value)}
                    options={[
                      { value: 'false', label: 'False' },
                      { value: 'true', label: 'True' },
                    ]}
                    aria-label={`${record.definition.name} value`}
                    onchange={(value) => saveValue(record, value === 'true')}
                  />
                {:else}
                  <Input
                    aria-label={`${record.definition.name} value`}
                    type={record.definition.type === 'string' ? 'text' : 'number'}
                    step={record.definition.type === 'integer' ? '1' : 'any'}
                    value={textValue(record)}
                    oninput={(event) =>
                      (valueDrafts = { ...valueDrafts, [id]: event.currentTarget.value })}
                    onblur={() => void saveTextValue(record)}
                    onkeydown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void saveTextValue(record);
                      }
                    }}
                  />
                {/if}
              </div>
            {:else}
              <span
                class="min-w-0 truncate font-mono text-xs text-muted-foreground"
                title={String(record.value)}>{String(record.value) || '—'}</span
              >
            {/if}
            <div class="flex shrink-0 items-center gap-1 lg:justify-end">
              {#if editable}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Rules for ${record.definition.name}`}
                  onclick={() => {
                    rulesId = id;
                  }}><SlidersHorizontal /></Button
                >
                <Button
                  size="icon-sm"
                  variant="ghost"
                  class="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  aria-label={`Delete ${record.definition.name}`}
                  disabled={pending[`delete:${id}`]}
                  onclick={() => remove(record)}><Trash2 /></Button
                >
              {:else}<span class="whitespace-nowrap text-xs text-muted-foreground">Read only</span
                >{/if}
            </div>
            {#if error}
              <span
                class="text-xs text-destructive lg:col-span-3"
                aria-live="polite">{error}</span
              >
            {/if}
          </article>
        {/each}
      </div>
    {:else}<div
        class="watermark py-12 text-center text-sm text-muted-foreground"
        data-kana="ヘンスウ"
      >
        No variables
      </div>{/if}
  </div>
</div>

<VariableRulesDialog
  bind:open={
    () => rulesId !== null,
    (next) => {
      if (!next) {
        rulesId = null;
      }
    }
  }
  record={rulesRecord}
/>
