// Automatic and template-based (`{{binding}}`) status badges for island tabs.
import type { VariableRecord, VariableSnapshot, VariableValue } from '../automation/variables';
import type { ControlConfig } from '../controls/model';
import type { Page } from '../settings/schema';
import type { IslandTab } from './model';

export type TabStatusBadge = {
  /** Short text shown inside the tab's native badge (absent for a boolean-active dot). */
  text?: string;
};

const INACTIVE_STRINGS = new Set([
  '',
  '0',
  'false',
  'off',
  'none',
  'idle',
  'disconnected',
  'stopped',
  'paused',
]);
const MAX_TEXT_LENGTH = 18;
const TEMPLATE_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Infers a status variable automatically from the first state-bound control on the tab's page. */
export function inferTabStatusVariable(
  page: Page | undefined,
  controls: readonly ControlConfig[],
): string | undefined {
  if (!page) {
    return undefined;
  }
  const byId = new Map(controls.map((control) => [control.id, control]));
  for (const item of page.items) {
    const control = byId.get(item.control);
    const variableId = control?.stateBindings?.find((binding) =>
      binding.variableId.trim(),
    )?.variableId;
    if (variableId) {
      return variableId.trim();
    }
  }
  return undefined;
}

function formatNumeric(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return Number(value.toFixed(1)).toString();
}

function truncateText(value: string): string {
  return value.length <= MAX_TEXT_LENGTH ? value : `${value.slice(0, MAX_TEXT_LENGTH - 1)}…`;
}

function findVariableRecord(variables: VariableSnapshot, key: string): VariableRecord | undefined {
  const direct = variables.records[key];
  if (direct) {
    return direct;
  }
  const lowered = key.toLowerCase();
  return Object.values(variables.records).find(
    (record) => record.definition.name.toLowerCase() === lowered,
  );
}

/** Renders a `{{variable}}` status template against runtime variables (matching by id or display name). */
export function renderStatusTemplate(template: string, variables: VariableSnapshot): string {
  const rendered = template.replace(TEMPLATE_TOKEN, (_match, rawKey: string) => {
    const record = findVariableRecord(variables, rawKey.trim());
    if (!record || record.definition.available === false) {
      return '';
    }
    if (typeof record.value === 'number') {
      return Number.isFinite(record.value) ? formatNumeric(record.value) : '';
    }
    if (typeof record.value === 'boolean') {
      return record.value ? 'On' : 'Off';
    }
    return record.value;
  });
  return rendered.replace(/\s+/g, ' ').trim();
}

export function formatStatusValue(value: VariableValue, dotOnly: boolean): TabStatusBadge | null {
  if (typeof value === 'boolean') {
    return value ? {} : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      return null;
    }
    return dotOnly ? {} : { text: formatNumeric(value) };
  }
  const trimmed = value.trim();
  if (INACTIVE_STRINGS.has(trimmed.toLowerCase())) {
    return null;
  }
  return dotOnly ? {} : { text: truncateText(trimmed) };
}

export function resolveTabStatus(
  tab: IslandTab,
  page: Page | undefined,
  controls: readonly ControlConfig[],
  variables: VariableSnapshot,
): TabStatusBadge | null {
  if (tab.statusMode === 'off') {
    return null;
  }
  const template = tab.statusTemplate?.trim();
  if (template) {
    const rendered = renderStatusTemplate(template, variables);
    if (!rendered || INACTIVE_STRINGS.has(rendered.toLowerCase())) {
      return null;
    }
    return tab.statusMode === 'dot' ? {} : { text: truncateText(rendered) };
  }
  const variableId = tab.statusVariable?.trim() || inferTabStatusVariable(page, controls);
  if (!variableId) {
    return null;
  }
  const record = findVariableRecord(variables, variableId);
  if (!record || record.definition.available === false) {
    return null;
  }
  return formatStatusValue(record.value, tab.statusMode === 'dot');
}
