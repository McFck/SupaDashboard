// Tracks ancestor page IDs while rendering nested island views to prevent recursive page cycles.
import { getContext, setContext } from 'svelte';

const KEY = Symbol('island-ancestry');
const EMPTY: ReadonlySet<string> = new Set();

export function getIslandAncestry(): () => ReadonlySet<string> {
  return getContext<(() => ReadonlySet<string>) | undefined>(KEY) ?? (() => EMPTY);
}

export function setIslandAncestry(read: () => ReadonlySet<string>) {
  setContext(KEY, read);
}
