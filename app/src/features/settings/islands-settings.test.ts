import { describe, expect, it } from 'vitest';
import { DEFAULTS } from './defaults';
import { migrate } from './normalize';

describe('settings v25 islands migration', () => {
  it('migrates v24 pages and controls without losing their data', () => {
    const saved = { ...structuredClone(DEFAULTS), version: 24 };
    const second = {
      ...structuredClone(saved.deck.pages[0]),
      id: 'page-2',
      name: 'Second',
      items: saved.deck.pages[0].items.map((item) => ({ ...item, id: `second-${item.id}` })),
    };
    saved.deck.pages.push(second);
    saved.controls[0].name = 'Custom previous';
    saved.controls[0].variants[0].label = 'Back';

    const loaded = migrate(saved);

    expect(loaded.version).toBe(25);
    expect(loaded.deck.pages).toEqual(saved.deck.pages);
    expect(loaded.controls[0]).toMatchObject({
      id: saved.controls[0].id,
      name: 'Custom previous',
      variants: [{ label: 'Back' }],
    });
    expect(saved.version).toBe(24);
  });

  it('preserves valid pinned islands and island control options', () => {
    const saved = structuredClone(DEFAULTS);
    const tabs = [{ id: 'tab', pageId: 'page-1', label: 'Home', statusMode: 'dot' }];
    const pinned = [
      {
        id: 'dock',
        enabled: true,
        edge: 'left',
        size: 2,
        header: 'top',
        showOnApplets: true,
        tabs,
      },
    ];
    const options = { title: 'Tools', header: 'bottom', tabs };
    const loaded = migrate({
      ...saved,
      version: 24,
      deck: { ...saved.deck, pinnedIslands: pinned },
      controls: [
        ...saved.controls,
        { id: 'island', name: 'Island', type: 'island', variants: [], options },
      ],
    });

    expect(loaded.deck.pinnedIslands).toEqual(pinned);
    expect(loaded.controls.find((control) => control.id === 'island')?.options).toEqual(options);
  });

  it('rejects duplicate pinned edges and malformed island options', () => {
    const saved = structuredClone(DEFAULTS);
    expect(() =>
      migrate({
        ...saved,
        version: 24,
        deck: {
          ...saved.deck,
          pinnedIslands: [{ edge: 'left' }, { edge: 'left' }],
        },
      }),
    ).toThrow('Duplicate pinned island edge');
    expect(() =>
      migrate({
        ...saved,
        version: 24,
        controls: [
          ...saved.controls,
          { id: 'island', type: 'island', variants: [], options: { tabs: [{ pageId: 7 }] } },
        ],
      }),
    ).toThrow('Island tab must reference a page');
  });

  it('keeps widgets in an older pinned tab even when they exceed the current dock size', () => {
    const saved = structuredClone(DEFAULTS);
    const item = { id: 'tab-widget', control: saved.controls[0].id, x: 2, y: 0, w: 1, h: 1 };
    saved.deck.pages.push({
      ...saved.deck.pages[0],
      id: 'older-tab',
      cols: 3,
      hidden: true,
      items: [item],
    });
    const loaded = migrate({
      ...saved,
      deck: {
        ...saved.deck,
        pinnedIslands: [{ edge: 'left', size: 2, tabs: [{ pageId: 'older-tab' }] }],
      },
    });
    expect(loaded.deck.pages.find((page) => page.id === 'older-tab')).toMatchObject({
      island: true,
      cols: 3,
      items: [item],
    });
  });

  it('recovers a navigable page when the settings contain only private tabs', () => {
    const saved = structuredClone(DEFAULTS);
    const tab = { ...saved.deck.pages[0], island: true };
    const loaded = migrate({ ...saved, deck: { pages: [tab], activePage: tab.id } });
    expect(loaded.deck.pages.find((page) => page.id === tab.id)).toMatchObject({
      island: true,
      items: tab.items,
    });
    expect(loaded.deck.pages.find((page) => page.id === loaded.deck.activePage)).toMatchObject({
      items: [],
    });
    expect(loaded.deck.activePage).not.toBe(tab.id);
  });
});
