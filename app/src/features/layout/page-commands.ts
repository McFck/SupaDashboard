// Page edits applied to the live settings as one undo step each. They return the page to select afterwards.
import { clonePlain } from '../automation/plain-data';
import type { PageAutoSwitch } from '../settings/schema';
import { settings } from '../settings/state.svelte';
import { cleanupOrphanMiniPages } from '../islands/commands';
import { islandPagesOwnedBy } from '../islands/model';
import { commit } from './history.svelte';
import { storedPlacements } from './placements';
import {
  addPage as buildAddPage,
  deletePage as buildDeletePage,
  duplicatePage as buildDuplicatePage,
  pageAfterRemoval,
  renamePage as buildRenamePage,
  reorderPage as buildReorderPage,
} from './pages';

/** Adds a blank page using `templateId`'s geometry; undefined at the page limit. */
export function addPage(templateId: string) {
  const result = buildAddPage(
    settings.deck.pages,
    settings.controls,
    templateId,
    settings.appletLayouts,
  );
  if (!result) {
    return undefined;
  }
  commit('Add page');
  settings.deck.pages = result.pages;
  return result.page.id;
}

export function renamePage(pageId: string, name: string) {
  const result = buildRenamePage(settings.deck.pages, pageId, name);
  if (!result) {
    return false;
  }
  commit('Rename page');
  settings.deck.pages = result.pages;
  return true;
}

/** Copies a page with new controls and placements; undefined at the page limit or when copying fails. */
export function duplicatePage(pageId: string) {
  const result = buildDuplicatePage(
    settings.deck.pages,
    pageId,
    settings.controls,
    settings.variants,
    settings.appletLayouts,
  );
  if (!result) {
    return undefined;
  }
  commit('Duplicate page');
  settings.deck.pages = result.pages;
  settings.controls = result.controls;
  settings.variants = result.variants;
  settings.appletLayouts = result.appletLayouts;
  return result.page.id;
}

/** Shows `appletId` on the page, or the deck when absent. The page keeps the layouts of every applet it has used. */
export function setPageApplet(pageId: string, appletId: string | undefined) {
  const page = settings.deck.pages.find((entry) => entry.id === pageId);
  if (!page || page.applet === appletId) {
    return;
  }
  commit('Change applet');
  const { applet: _previous, ...rest } = page;
  const next = appletId ? { ...rest, applet: appletId } : rest;
  settings.deck.pages = settings.deck.pages.map((entry) => (entry.id === pageId ? next : entry));
}

/** Excludes or includes a page in swipe navigation and page dots. */
export function setPageHidden(pageId: string, hidden: boolean) {
  const page = settings.deck.pages.find((entry) => entry.id === pageId);
  if (!page || Boolean(page.hidden) === hidden) {
    return;
  }
  commit(hidden ? 'Hide page from swipe' : 'Show page in swipe');
  const { hidden: _previous, ...rest } = page;
  const next = hidden ? { ...rest, hidden: true } : rest;
  settings.deck.pages = settings.deck.pages.map((entry) => (entry.id === pageId ? next : entry));
}

/** Sets or clears a page's auto-switch ruleset as one undo step. */
export function setPageAutoSwitch(pageId: string, autoSwitch: PageAutoSwitch | undefined) {
  const page = settings.deck.pages.find((entry) => entry.id === pageId);
  if (!page) {
    return;
  }
  const normalized = autoSwitch?.rules.length
    ? { rules: clonePlain(autoSwitch.rules), returnOnLeave: autoSwitch.returnOnLeave }
    : undefined;
  if (JSON.stringify(page.autoSwitch) === JSON.stringify(normalized)) {
    return;
  }
  commit('Edit auto-switch');
  const { autoSwitch: _previous, ...rest } = page;
  const next = normalized ? { ...rest, autoSwitch: normalized } : rest;
  settings.deck.pages = settings.deck.pages.map((entry) => (entry.id === pageId ? next : entry));
}

export function reorderPage(pageId: string, index: number) {
  const pages = settings.deck.pages;
  const target = pages.filter((page) => !page.island)[index];
  const result = target && buildReorderPage(pages, pageId, pages.indexOf(target));
  if (!result) {
    return;
  }
  commit('Reorder pages');
  settings.deck.pages = result.pages;
}

/** Deletes a page and its unshared controls; returns the page that takes its place in the tab order. */
export function deletePage(pageId: string) {
  const pages = settings.deck.pages;
  const order = pages.filter((entry) => !entry.island).map((entry) => entry.id);
  if (order.length <= 1 || !order.includes(pageId)) {
    return undefined;
  }
  const result = buildDeletePage(
    pages,
    pageId,
    settings.controls,
    settings.variants,
    settings.appletLayouts,
  );
  if (!result) {
    return undefined;
  }
  const placements = storedPlacements(settings).filter((entry) => entry.pageId === pageId);
  const controls = new Set(placements.map((entry) => entry.item.control));
  const removed = islandPagesOwnedBy(
    settings.controls.filter((control) => controls.has(control.id)),
  );
  commit('Delete page');
  settings.deck.pages = result.pages;
  settings.controls = result.controls;
  settings.variants = result.variants;
  settings.appletLayouts = result.appletLayouts;
  cleanupOrphanMiniPages(removed);
  return pageAfterRemoval(
    settings.deck.pages.filter((page) => !page.island),
    pageId,
    order,
  );
}
