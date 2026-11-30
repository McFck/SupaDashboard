import { writable } from 'svelte/store';
import type { VariableSnapshot } from '../../features/automation/variables';
import { EMPTY_STATUS, type StatusSnapshot } from '../../features/media/now-playing';
import type { TileEffect } from '../../features/effects/effect-runtime';

export type RuntimeSnapshot = {
  effects?: TileEffect[];
  online: boolean;
  owner: boolean;
  revision: number;
  activePage: string;
  islandTabs?: Readonly<Record<string, string>>;
  variables: VariableSnapshot;
  busy: Readonly<Record<string, number>>;
  content: Readonly<Record<string, { slide: number; reload: number }>>;
  status: StatusSnapshot;
};
export const EMPTY: RuntimeSnapshot = {
  online: false,
  owner: false,
  revision: 0,
  activePage: 'page-1',
  islandTabs: {},
  variables: { revision: 0, records: {} },
  busy: {},
  content: {},
  status: EMPTY_STATUS,
};
export const runtimeView = writable<RuntimeSnapshot>(EMPTY);
