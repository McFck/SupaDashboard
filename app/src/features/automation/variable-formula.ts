// Validation and evaluation of conditional formulas on custom user variables.
import { evaluatePredicate, type PredicateEnvironment } from './expression';
import { isRecord } from './plain-data';
import type { Predicate } from './scenario';
import { conditionIssue } from './validate';
import type { VariableRecord, VariableType, VariableValue } from './variables';

const MAX_RULES = 32;
const TEMPLATE_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;

export type VariableRule = {
  id: string;
  when: Predicate;
  value: VariableValue;
};

export type VariableFormula = {
  rules: VariableRule[];
  fallback: VariableValue;
};

function matchesType(type: VariableType, value: unknown, options?: readonly string[]): boolean {
  if (options && (typeof value !== 'string' || !options.includes(value))) {
    return false;
  }
  if (type === 'boolean') {
    return typeof value === 'boolean';
  }
  if (type === 'integer') {
    return typeof value === 'number' && Number.isSafeInteger(value);
  }
  if (type === 'float') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  return typeof value === 'string';
}

/** Validates a conditional variable formula against its variable type and allowed options. */
export function isVariableFormula(
  value: unknown,
  type: VariableType,
  options?: readonly string[],
): value is VariableFormula {
  if (!isRecord(value) || !Array.isArray(value.rules) || value.rules.length > MAX_RULES) {
    return false;
  }
  if (!matchesType(type, value.fallback, options)) {
    return false;
  }
  const seenIds = new Set<string>();
  for (const rule of value.rules) {
    if (!isRecord(rule) || typeof rule.id !== 'string' || !rule.id.trim()) {
      return false;
    }
    if (seenIds.has(rule.id)) {
      return false;
    }
    seenIds.add(rule.id);
    if (conditionIssue(rule.when) !== undefined) {
      return false;
    }
    if (!matchesType(type, rule.value, options)) {
      return false;
    }
  }
  return true;
}

function formatTokenValue(value: VariableValue): string {
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  return value;
}

function interpolateTemplate(
  source: string,
  lookup: (key: string) => VariableRecord | undefined,
  selfId: string,
): string {
  if (!source.includes('{{')) {
    return source;
  }
  return source.replace(TEMPLATE_TOKEN, (_match, rawKey: string) => {
    const record = lookup(rawKey.trim());
    if (!record || record.definition.id === selfId || record.definition.available === false) {
      return '';
    }
    return formatTokenValue(record.value);
  });
}

/** Evaluates ordered conditional rules against runtime state, returning the first match or fallback. */
export function evaluateVariableFormula(
  selfId: string,
  type: VariableType,
  formula: VariableFormula,
  env: PredicateEnvironment,
  lookup: (key: string) => VariableRecord | undefined,
  options?: readonly string[],
): VariableValue {
  let chosen: VariableValue = formula.fallback;
  for (const rule of formula.rules) {
    try {
      if (evaluatePredicate(rule.when, env)) {
        chosen = rule.value;
        break;
      }
    } catch {
      /* missing or mismatched operand skips this branch safely */
    }
  }
  if (type === 'string' && typeof chosen === 'string' && !options) {
    return interpolateTemplate(chosen, lookup, selfId);
  }
  return chosen;
}
