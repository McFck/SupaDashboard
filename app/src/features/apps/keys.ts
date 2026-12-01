// App keys and the arguments of app actions. The native side validates again; this fails early with a short title.
import { walkSteps, type Predicate } from '../automation/scenario';
import type { ControlConfig } from '../controls/model';
import { companionRegion, type ActiveSplit } from '../display/split';
import { readWindowSelection, type WindowSelection } from './window-selection';

const MAX_KEY = 1024;
export const APP_ACTIONS = ['open', 'focus', 'toggle', 'minimize', 'close', 'quit'] as const;
export type AppOp = (typeof APP_ACTIONS)[number];
const APP_POSITIONS = ['left', 'right', 'top', 'bottom', 'full'] as const;
export type AppPosition = (typeof APP_POSITIONS)[number];

export const APP_STATES = [
  { value: 'running', label: 'Running' },
  { value: 'focused', label: 'In front' },
  { value: 'minimized', label: 'Minimized' },
  { value: 'visible', label: 'Visible' },
  { value: 'display', label: 'Display' },
] as const;
export type AppField = (typeof APP_STATES)[number]['value'];

export type AppRequest = {
  op: AppOp;
  app: string;
  display?: string;
  position?: AppPosition;
  splitSize?: number;
  hide?: 'minimize' | 'close';
  force?: boolean;
  windows?: 'main' | 'all' | 'title' | 'window';
  title?: string;
};

/** `aumid:<Start menu id>` or `exe:<absolute path>`. */
export function isAppKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_KEY &&
    /^(aumid|exe):\S/.test(value) &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

/** `app.<slug>.<state>`, the variable the watcher publishes for an app, taken apart. */
export function parseAppVariable(
  id: string,
): { slug: string; field: AppField; selection?: WindowSelection } | undefined {
  const match = /^app\.([a-z0-9_-]+)\.([a-z]+)(?:@(.+))?$/.exec(id);
  const field = APP_STATES.find((state) => state.value === match?.[2]);
  if (!match || !field) {
    return undefined;
  }
  if (!match[3]) {
    return { slug: match[1], field: field.value };
  }
  try {
    const selection = readWindowSelection(JSON.parse(decodeURIComponent(match[3])));
    if (!selection || !windowState(field.value)) {
      return undefined;
    }
    return { slug: match[1], field: field.value, selection };
  } catch {
    // A malformed stored suffix must never fall back to app-wide state.
    return undefined;
  }
}

export const windowState = (field: AppField) =>
  field === 'focused' || field === 'visible' || field === 'minimized';

export function appVariable(slug: string, field: AppField, selection?: WindowSelection) {
  const suffix =
    selection && windowState(field)
      ? `@${encodeURIComponent(JSON.stringify({ windows: selection.windows, title: selection.title }))}`
      : '';
  return `app.${slug}.${field}${suffix}`;
}

export function validAppVariable(id: string) {
  const parsed = parseAppVariable(id);
  if (!parsed) {
    return !id.startsWith('app.') || !id.includes('@');
  }
  const selection = parsed.selection;
  return (
    !selection ||
    selection.windows === 'main' ||
    selection.windows === 'all' ||
    !!selection.title.trim()
  );
}

/** Scoped variables used by saved conditions, bindings, and page auto-switch rules. */
export function watchedSelections(
  controls: readonly ControlConfig[],
  pages: readonly { autoSwitch?: { rules: readonly Predicate[] } }[] = [],
) {
  const selections = new Map<string, WindowSelection & { slug: string }>();
  const add = (id: string) => {
    const parsed = parseAppVariable(id);
    if (parsed?.selection && validAppVariable(id)) {
      const value = { slug: parsed.slug, ...parsed.selection };
      selections.set(JSON.stringify(value), value);
    }
  };
  const addPredicate = (condition: Predicate) => {
    if (condition.kind === 'compare') {
      for (const operand of [condition.left, condition.right]) {
        if (operand.kind === 'variable') {
          add(operand.id);
        }
      }
    }
  };
  for (const control of controls) {
    for (const binding of control.stateBindings ?? []) {
      add(binding.variableId);
    }
    if (control.scenario) {
      walkSteps(control.scenario, (step) => {
        if (step.kind === 'if') {
          addPredicate(step.condition);
        }
      });
    }
  }
  for (const page of pages) {
    for (const rule of page.autoSwitch?.rules ?? []) {
      addPredicate(rule);
    }
  }
  return [...selections.values()];
}

/** The id of a binding that picked an app state but no app yet. */
export const pendingAppVariable = (field: AppField) => `app..${field}`;

/** The app state a variable id names, with or without an app chosen yet. */
export const appFieldOf = (id: string): AppField | undefined =>
  parseAppVariable(id)?.field ??
  APP_STATES.find((state) => id === pendingAppVariable(state.value))?.value;

/** The label for a key the picker has no row for: the file name, or the Start menu id. */
export function appLabel(key: string) {
  const name = key.slice(key.indexOf(':') + 1);
  return key.startsWith('exe:') ? (name.split(/[\\/]/).pop() ?? name).replace(/\.exe$/i, '') : name;
}

function decodeAppSlug(slug: string): string {
  if (!slug.startsWith('u_') || slug.length <= 2 || (slug.length - 2) % 2 !== 0) {
    return slug;
  }
  const hex = slug.slice(2);
  if (!/^[0-9a-f]+$/i.test(hex)) {
    return slug;
  }
  try {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return slug;
  }
}

function selectionLabel(selection: WindowSelection): string {
  if (selection.windows === 'main') {
    return 'Main window';
  }
  if (selection.windows === 'all') {
    return 'All windows';
  }
  if (selection.windows === 'window') {
    return selection.title;
  }
  return `Title: "${selection.title}"`;
}

/** Readable display label for a `app.<slug>.<state>[@...]` variable id. */
export function formatAppVariableName(id: string, resolvedAppName?: string): string | undefined {
  const parsed = parseAppVariable(id);
  if (!parsed) {
    return undefined;
  }
  const app = resolvedAppName?.trim() || decodeAppSlug(parsed.slug);
  const state = APP_STATES.find((entry) => entry.value === parsed.field)?.label ?? parsed.field;
  return parsed.selection
    ? `${app} · ${state} (${selectionLabel(parsed.selection)})`
    : `${app} · ${state}`;
}

export function appRequest(
  op: AppOp,
  args: Record<string, unknown>,
  split: ActiveSplit | null = null,
): AppRequest {
  if (!isAppKey(args.app)) {
    throw new Error('Choose an app');
  }
  if (op === 'quit' && args.force === true) {
    throw new Error('Quit app cannot force close');
  }
  const request: AppRequest = { op, app: args.app };
  if (op === 'focus' || op === 'toggle' || op === 'minimize') {
    const windows = args.windows === undefined ? 'all' : args.windows;
    if (!['main', 'all', 'title', 'window'].includes(windows as string)) {
      throw new Error('Choose windows');
    }
    // "Specific window" keeps its exact title under its own key, so switching modes never loses the other text.
    const raw = windows === 'window' ? args.window : args.title;
    const selection = readWindowSelection({ windows, title: raw === undefined ? '' : raw });
    if (!selection) {
      throw new Error('The window title is not valid');
    }
    const title = selection.title.trim();
    if (windows === 'window' && !title) {
      throw new Error('Choose a window');
    }
    if (windows === 'title' && !title) {
      throw new Error('Enter a window title');
    }
    if (op === 'toggle' && args.hide === 'close' && args.force === true && windows !== 'all') {
      throw new Error('Force close requires All windows');
    }
    request.windows = selection.windows;
    request.title = title;
  }
  const rawPosition = args.position;
  if (rawPosition !== undefined && rawPosition !== '') {
    if (op !== 'open' && op !== 'focus' && op !== 'toggle') {
      throw new Error('This action cannot move a window');
    }
    if (rawPosition === 'beside') {
      if (split) {
        const region = companionRegion(split);
        if (region.display) {
          request.display = region.display;
        }
        request.position = region.position;
        request.splitSize = region.splitSize;
      }
    } else if (
      typeof rawPosition === 'string' &&
      (APP_POSITIONS as readonly string[]).includes(rawPosition)
    ) {
      request.position = rawPosition as AppPosition;
    } else {
      throw new Error('Choose a position');
    }
  }
  if (rawPosition !== 'beside' && typeof args.display === 'string' && args.display) {
    request.display = args.display;
  }
  if (args.hide === 'close') {
    request.hide = 'close';
  }
  if (args.force === true) {
    request.force = true;
  }
  return request;
}

/** Apps named by the app actions of every control, in order of first use. */
export function usedApps(controls: readonly ControlConfig[]): string[] {
  const used = new Set<string>();
  for (const control of controls) {
    for (const variant of control.variants) {
      if (isAppKey(variant.app)) {
        used.add(variant.app);
      }
    }
    if (control.scenario) {
      walkSteps(control.scenario, (step) => {
        if (
          step.kind === 'action' &&
          (step.action.id.startsWith('app.') || step.action.id === 'display.split')
        ) {
          const app = step.action.args?.app;
          if (isAppKey(app)) {
            used.add(app);
          }
        }
      });
    }
  }
  return [...used];
}

/** Everything to watch: apps used by actions, plus the ones added by hand. */
export const watchedKeys = (controls: readonly ControlConfig[], manual: readonly string[]) => [
  ...new Set([...usedApps(controls), ...manual.filter(isAppKey)]),
];
