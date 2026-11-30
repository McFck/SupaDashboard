// Control state and snapshot helpers shared across the runtime owner and command capture.
import { effectiveVariant } from '../../features/controls/control-state';
import type { ControlConfig } from '../../features/controls/model';
import type { VariableSnapshot, VariableValue } from '../../features/automation/variables';
import { settings } from '../../features/settings/state.svelte';

/** The state a control shows now: its variable binding first, else its manual state. */
export function controlStateId(
  control: ControlConfig,
  variables: Parameters<typeof effectiveVariant>[1],
) {
  return effectiveVariant(control, variables, settings.variants[control.id] ?? 0).stateId;
}

export function controlFingerprint(control: ControlConfig) {
  return JSON.stringify({
    scenario: control.scenario,
    stateBindings: control.stateBindings,
    stateRoles: control.stateRoles,
    states: control.variants.map((variant) => variant.id),
  });
}

export function variableValues(snapshot: VariableSnapshot): Record<string, VariableValue> {
  return Object.fromEntries(
    Object.entries(snapshot.records).map(([id, record]) => [id, record.value]),
  );
}
