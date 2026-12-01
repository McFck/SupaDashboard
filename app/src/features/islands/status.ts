// Automatic and template-based (`{{binding}}`) status badges for island tabs.
import {
  findVariableRecord,
  type VariableSnapshot,
  type VariableValue,
} from '../automation/variables';
import type { ControlConfig } from '../controls/model';
import type { Page } from '../settings/schema';
import type { IslandTab } from './model';

export type TabStatusBadge = { kind: 'dot' } | { kind: 'text'; text: string };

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

/** Renders a `{{variable}}` status template against runtime variables (matching by id, display name, or alias). */
export function renderStatusTemplate(template: string, variables: VariableSnapshot): string {
  const rendered = template.replace(TEMPLATE_TOKEN, (_match, rawKey: string) => {
    const record = findVariableRecord(variables.records, rawKey.trim());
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
    return value ? { kind: 'dot' } : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      return null;
    }
    return dotOnly ? { kind: 'dot' } : { kind: 'text', text: formatNumeric(value) };
  }
  const trimmed = value.trim();
  if (INACTIVE_STRINGS.has(trimmed.toLowerCase())) {
    return null;
  }
  return dotOnly ? { kind: 'dot' } : { kind: 'text', text: truncateText(trimmed) };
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
    return tab.statusMode === 'dot'
      ? { kind: 'dot' }
      : { kind: 'text', text: truncateText(rendered) };
  }
  const variableId = tab.statusVariable?.trim() || inferTabStatusVariable(page, controls);
  if (!variableId) {
    return null;
  }
  const record = findVariableRecord(variables.records, variableId);
  if (!record || record.definition.available === false) {
    return null;
  }
  return formatStatusValue(record.value, tab.statusMode === 'dot');
}
