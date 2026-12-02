import { expect, it } from 'vitest';
import fixture from './browser-actions.fixture.json';
import type { PluginBrowserAction } from './contracts';

type Kind = PluginBrowserAction['kind'];
type Input<K extends 'page' | 'media' | 'pointer'> = Extract<
  PluginBrowserAction,
  { kind: K }
>['input'];
type Examples<K extends 'page' | 'media' | 'pointer'> = Record<Input<K>['kind'], Input<K>>;

it('keeps an action fixture for every browser command in the kit', () => {
  const page = {
    top: { kind: 'top' },
    bottom: { kind: 'bottom' },
    page_up: { kind: 'page_up' },
    page_down: { kind: 'page_down' },
    back: { kind: 'back' },
    forward: { kind: 'forward' },
    reload: { kind: 'reload' },
  } satisfies Examples<'page'>;
  const media = {
    toggle: { kind: 'toggle' },
    play: { kind: 'play' },
    pause: { kind: 'pause' },
    seek: { kind: 'seek', seconds: -10 },
    speed: { kind: 'speed', rate: 1.5 },
    fullscreen: { kind: 'fullscreen' },
  } satisfies Examples<'media'>;
  const pointer = {
    begin: { kind: 'begin' },
    move: { kind: 'move', dx: 12, dy: -8 },
    click: { kind: 'click' },
    down: { kind: 'down' },
    up: { kind: 'up' },
    cancel: { kind: 'cancel' },
  } satisfies Examples<'pointer'>;
  // TypeScript widens string literals in JSON imports, so check the fixture against typed examples.
  const examples = {
    tab: (['next', 'previous', 'new', 'close', 'reopen'] as const).map((input) => ({
      kind: 'tab',
      input,
    })),
    select_tab: [{ kind: 'select_tab', tab: 1 }],
    close_tab: [{ kind: 'close_tab', tab: 1 }],
    move_tab: [{ kind: 'move_tab', tab: 1, anchor: 2, side: 'after' }],
    group: [{ kind: 'group', group: 2, collapsed: true }],
    move_tab_to_display: [{ kind: 'move_tab_to_display', tab: 1, display: '7' }],
    open: [{ kind: 'open', url: 'https://example.org/', destination: 'new' }],
    check_tab_split: [{ kind: 'check_tab_split' }, { kind: 'check_tab_split', cover: true }],
    split_tab: [
      {
        kind: 'split_tab',
        session: '12345678123412341234123456789abc',
        url: 'https://example.org/',
        bounds: { left: -900, top: 0, width: 900, height: 900 },
      },
      {
        kind: 'split_tab',
        session: '12345678123412341234123456789abc',
        url: 'https://example.org/',
        bounds: { left: -900, top: 0, width: 900, height: 900 },
        cover: { left: -1350, top: 0, width: 1350, height: 1350 },
      },
    ],
    restore_split_tab: [{ kind: 'restore_split_tab', session: '12345678123412341234123456789abc' }],
    window_fullscreen: [{ kind: 'window_fullscreen' }],
    suspend: (['toggle', 'on', 'off'] as const).map((mode) => ({ kind: 'suspend', mode })),
    pointer: Object.values(pointer).map((input) => ({ kind: 'pointer', tab: 1, input })),
    page: Object.values(page).map((input) => ({ kind: 'page', input })),
    media: Object.values(media).map((input) => ({ kind: 'media', input })),
  } satisfies Record<Kind, PluginBrowserAction[]>;
  expect(fixture).toEqual(Object.values(examples).flat());
});
