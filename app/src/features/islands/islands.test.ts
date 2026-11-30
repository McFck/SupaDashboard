import { describe, expect, it, vi } from 'vitest';
import type { VariableSnapshot, VariableValue } from '../automation/variables';
import type { ControlConfig } from '../controls/model';
import { DEFAULT_PAGE, DEFAULTS } from '../settings/defaults';
import type { IslandTab } from './model';
import {
  cropPageLayout,
  normalizeIslandOptions,
  normalizePinnedIslands,
  resolveActiveTab,
  stepIslandTab,
  tabTargetPage,
} from './model';
import { IslandController } from './island-controller';
import { inferTabStatusVariable, renderStatusTemplate, resolveTabStatus } from './status';

const tabs: IslandTab[] = [
  { id: 'first', pageId: 'page-1' },
  { id: 'second', pageId: 'page-2' },
  { id: 'third', pageId: 'page-3' },
];

function variable(value: VariableValue, available = true): VariableSnapshot {
  return {
    revision: 1,
    records: {
      status: {
        definition: {
          id: 'status',
          name: 'Status',
          type:
            typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'float' : 'string',
          owner: 'test',
          persistent: false,
          readOnly: false,
          initialValue: value,
          available,
        },
        value,
      },
    },
  };
}

describe('island options', () => {
  it('normalizes titles, tab ids, and pinned sizes without changing valid selections', () => {
    expect(
      normalizeIslandOptions({
        title: '  Tools  ',
        header: 'bottom',
        tabs: [{ id: ' one ', pageId: ' page-1 ', label: ' Home ', statusMode: 'dot' }],
      }),
    ).toEqual({
      title: 'Tools',
      header: 'bottom',
      tabs: [{ id: 'one', pageId: 'page-1', label: 'Home', statusMode: 'dot' }],
    });
    expect(normalizeIslandOptions(undefined)).toEqual({ header: 'auto', tabs: [] });
    expect(
      normalizePinnedIslands([
        { id: 'left', edge: 'left', size: 1, tabs },
        { id: 'right', edge: 'right', size: 26, enabled: false, showOnApplets: true },
        { id: 'bottom', edge: 'bottom', size: 90 },
      ]),
    ).toMatchObject([
      { id: 'left', edge: 'left', size: 1, enabled: true, tabs },
      { id: 'right', edge: 'right', size: 2, enabled: false, showOnApplets: true },
      { id: 'bottom', edge: 'bottom', size: 3, enabled: true },
    ]);
  });

  it.each(['slide', 'fade', 'scale', 'none'] as const)(
    'normalizes island transition %s',
    (transition) => {
      expect(normalizeIslandOptions({ transition }).transition).toBe(
        transition === 'slide' ? undefined : transition,
      );
    },
  );

  it.each(['slide', 'fade', 'scale', 'none'] as const)(
    'normalizes pinned island transition %s',
    (transition) => {
      expect(normalizePinnedIslands([{ edge: 'left', transition }])[0].transition).toBe(
        transition === 'slide' ? undefined : transition,
      );
    },
  );

  it.each([
    { tabs: 'wrong' },
    { tabs: [{}] },
    { tabs: [{ pageId: '' }] },
    { tabs: [{ pageId: 'page-1', statusMode: 'unknown' }] },
    { header: 'side' },
    { transition: 'flip' },
  ])('rejects malformed island options: %j', (raw) => {
    expect(() => normalizeIslandOptions(raw)).toThrow();
  });

  it.each([
    { raw: [{ edge: 'left' }, { edge: 'left' }] },
    { raw: [{ edge: 'left' }, { edge: 'right' }, { edge: 'top' }, { edge: 'bottom' }, {}] },
    { raw: [{ edge: 'left', enabled: 'yes' }] },
    { raw: [{ edge: 'left', showOnApplets: 1 }] },
    { raw: [{ edge: 'left', tabs: [{ pageId: 2 }] }] },
    { raw: [{ edge: 'left', transition: 'flip' }] },
  ])('rejects malformed pinned islands: %j', ({ raw }) => {
    expect(() => normalizePinnedIslands(raw)).toThrow();
  });
});

describe('island navigation', () => {
  it('resolves missing selections and wraps in both directions', () => {
    expect(resolveActiveTab(tabs, 'second')).toEqual(tabs[1]);
    expect(resolveActiveTab(tabs, 'deleted')).toEqual(tabs[0]);
    expect(resolveActiveTab([], 'first')).toBeUndefined();
    expect(stepIslandTab(tabs, 'third', 'next')).toEqual(tabs[0]);
    expect(stepIslandTab(tabs, 'first', 'prev')).toEqual(tabs[2]);
    expect(stepIslandTab([], 'first', 'next')).toBeUndefined();
  });

  it('allows a deck page and rejects missing, applet, and ancestor pages', () => {
    const pages = [DEFAULT_PAGE, { ...DEFAULT_PAGE, id: 'applet', applet: 'subway' }];
    expect(tabTargetPage(tabs[0], pages, new Set())).toEqual(DEFAULT_PAGE);
    expect(tabTargetPage(tabs[0], pages, new Set(['page-1']))).toBeUndefined();
    expect(tabTargetPage({ id: 'a', pageId: 'applet' }, pages, new Set())).toBeUndefined();
    expect(tabTargetPage(tabs[1], pages, new Set())).toBeUndefined();
  });
});

describe('tab status', () => {
  const explicit: IslandTab = { id: 'tab', pageId: 'page-1', statusVariable: 'status' };

  it.each([
    [true, {}],
    [false, null],
    [3, { text: '3' }],
    [0, null],
    [-2, null],
    ['playing', { text: 'playing' }],
    ['idle', null],
    ['off', null],
  ] as const)('resolves explicit variable value %j', (value, expected) => {
    expect(resolveTabStatus(explicit, DEFAULT_PAGE, [], variable(value))).toEqual(expected);
  });

  it('honors dot, value, and off modes and unavailable variables', () => {
    expect(
      resolveTabStatus({ ...explicit, statusMode: 'dot' }, DEFAULT_PAGE, [], variable(5)),
    ).toEqual({});
    expect(
      resolveTabStatus({ ...explicit, statusMode: 'value' }, DEFAULT_PAGE, [], variable(5)),
    ).toEqual({ text: '5' });
    expect(
      resolveTabStatus({ ...explicit, statusMode: 'off' }, DEFAULT_PAGE, [], variable(5)),
    ).toBeNull();
    expect(resolveTabStatus(explicit, DEFAULT_PAGE, [], variable(true, false))).toBeNull();
    expect(
      resolveTabStatus(
        { ...explicit, statusVariable: 'missing' },
        DEFAULT_PAGE,
        [],
        variable(true),
      ),
    ).toBeNull();
  });

  it('infers the first state-bound control on the tab page', () => {
    const page = {
      ...DEFAULT_PAGE,
      items: [
        { id: 'first', control: 'plain', x: 0, y: 0, w: 1, h: 1 },
        { id: 'second', control: 'bound', x: 1, y: 0, w: 1, h: 1 },
      ],
    };
    const controls: ControlConfig[] = [
      { id: 'plain', name: 'Plain', type: 'button', variants: [] },
      {
        id: 'bound',
        name: 'Bound',
        type: 'button',
        variants: [],
        stateBindings: [{ variableId: ' status ', cases: [] }],
      },
    ];
    expect(inferTabStatusVariable(page, controls)).toBe('status');
    expect(resolveTabStatus(tabs[0], page, controls, variable(true))).toEqual({});
    expect(inferTabStatusVariable(undefined, controls)).toBeUndefined();
  });

  it('renders custom {{binding}} status templates by variable id or name', () => {
    expect(
      normalizeIslandOptions({
        tabs: [{ id: 't1', pageId: 'page-1', statusTemplate: ' {{status}} online ' }],
      }),
    ).toEqual({
      header: 'auto',
      tabs: [{ id: 't1', pageId: 'page-1', statusTemplate: '{{status}} online' }],
    });
    expect(() =>
      normalizeIslandOptions({ tabs: [{ id: 't1', pageId: 'page-1', statusTemplate: 123 }] }),
    ).toThrow(/template/i);
    expect(renderStatusTemplate('{{status}} online', variable(3))).toBe('3 online');
    expect(renderStatusTemplate('{{Status}}', variable('Live'))).toBe('Live');
    expect(renderStatusTemplate('{{missing}}', variable(3))).toBe('');
    expect(
      resolveTabStatus(
        { id: 't', pageId: 'page-1', statusTemplate: '{{status}} in VC' },
        undefined,
        [],
        variable(2),
      ),
    ).toEqual({ text: '2 in VC' });
    expect(
      resolveTabStatus(
        { id: 't', pageId: 'page-1', statusTemplate: 'Mic: {{status}}' },
        undefined,
        [],
        variable(false),
      ),
    ).toEqual({ text: 'Mic: Off' });
    expect(
      resolveTabStatus(
        { id: 't', pageId: 'page-1', statusTemplate: '{{status}}' },
        undefined,
        [],
        variable(false),
      ),
    ).toBeNull();
  });
});

describe('island controller', () => {
  it('selects and steps, then reconciles deleted tabs and islands', () => {
    const settings = structuredClone(DEFAULTS);
    settings.deck.pinnedIslands = normalizePinnedIslands([{ id: 'dock', edge: 'left', tabs }]);
    const onChange = vi.fn();
    const controller = new IslandController(
      () => settings,
      () => true,
      onChange,
    );
    expect(controller.select('dock', 'second')).toBe(true);
    expect(controller.step('dock', 'next')).toBe(true);
    expect(controller.snapshot()).toEqual({ dock: 'third' });
    expect(controller.select('dock', 'missing')).toBe(false);
    settings.deck.pinnedIslands[0].tabs = [tabs[0], tabs[1]];
    controller.reconcile();
    expect(controller.snapshot()).toEqual({ dock: 'first' });
    settings.deck.pinnedIslands = [];
    controller.reconcile();
    expect(controller.snapshot()).toEqual({});
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('ignores selection and stepping from a non-owner', () => {
    const settings = structuredClone(DEFAULTS);
    settings.deck.pinnedIslands = normalizePinnedIslands([{ id: 'dock', edge: 'left', tabs }]);
    const onChange = vi.fn();
    const controller = new IslandController(
      () => settings,
      () => false,
      onChange,
    );
    expect(controller.select('dock', 'second')).toBe(false);
    expect(controller.step('dock', 'next')).toBe(false);
    expect(controller.snapshot()).toEqual({});
    expect(onChange).not.toHaveBeenCalled();
  });

  it('crops empty outer margins so island widgets fill available space', () => {
    const cropped = cropPageLayout({
      ...DEFAULT_PAGE,
      rows: 4,
      cols: 6,
      gap: 14,
      items: [
        { id: 'a', control: 'c1', x: 2, y: 1, w: 2, h: 1 },
        { id: 'b', control: 'c2', x: 3, y: 2, w: 1, h: 1 },
      ],
    });
    expect(cropped.cols).toBe(2);
    expect(cropped.rows).toBe(2);
    expect(cropped.gap).toBe(8);
    expect(cropped.items).toEqual([
      { id: 'a', control: 'c1', x: 0, y: 0, w: 2, h: 1 },
      { id: 'b', control: 'c2', x: 1, y: 1, w: 1, h: 1 },
    ]);
  });
});
