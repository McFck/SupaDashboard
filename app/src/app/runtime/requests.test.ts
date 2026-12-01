import { afterEach, describe, expect, it, vi } from 'vitest';
import { get, writable } from 'svelte/store';
import { settings } from '../../features/settings/state.svelte';
import { handleRuntimeRequest } from './requests';
import { RuntimeSession } from './session.svelte';
import type { RuntimeRequest } from './protocol';
import { validMessage, validSnapshot } from './protocol';
import { EMPTY } from './state';

function fakeRuntime() {
  const variables = {
    createUser: vi.fn(),
    rename: vi.fn(),
    setPersistent: vi.fn(),
    remove: vi.fn(),
  };
  const runtime = {
    snapshots: writable({ revision: 1 }),
    variables,
    changePage: vi.fn(),
    changePageInDirection: vi.fn(),
    dispatchTrigger: vi.fn(async () => ({ status: 'completed' })),
    emitEvent: vi.fn(async () => {}),
    setVariable: vi.fn(async () => true),
  };
  const touched = () =>
    [...Object.values(runtime), ...Object.values(variables)].some(
      (value) => vi.isMockFunction(value) && value.mock.calls.length > 0,
    );
  return { runtime: runtime as unknown as RuntimeSession, touched };
}

const request = (type: string, payload?: unknown) => ({ type, payload }) as RuntimeRequest;
const priorSettings = structuredClone(settings);
let owner: RuntimeSession | undefined;

afterEach(async () => {
  await owner?.dispose();
  owner = undefined;
  Object.assign(settings, structuredClone(priorSettings));
});

describe('runtime requests from other windows', () => {
  it.each([
    ['unknown type', request('format-disk')],
    ['page change to a missing page', request('changePage', { page: 'nope', reason: 'dot' })],
    ['simulation without a control', request('simulate', { trigger: 'press' })],
    [
      'simulation with an unknown trigger',
      request('simulate', { controlId: 'a', trigger: 'boom' }),
    ],
    [
      'simulation with an oversized item id',
      request('simulate', { controlId: 'a', itemId: 'x'.repeat(129) }),
    ],
    ['event with an oversized id', request('emitEvent', { eventId: 'x'.repeat(257) })],
    ['event with a non-text parameter', request('emitEvent', { eventId: 'e', parameter: 1 })],
    ['stop without a control', request('stop', {})],
    ['variable set to an object', request('setVariable', { id: 'v', value: {} })],
    ['variable of an unknown type', request('createVariable', { name: 'n', type: 'date' })],
    ['rename without a name', request('renameVariable', { id: 'v' })],
    [
      'persistence that is not a boolean',
      request('setVariablePersistence', { id: 'v', persistent: 'yes' }),
    ],
    [
      'formula that is not an object',
      request('setVariableFormula', { id: 'v', formula: 'broken' }),
    ],
    ['formula without an id', request('setVariableFormula', { formula: null })],
    [
      'formula clear with an invalid static value',
      request('setVariableFormula', { id: 'v', formula: null, value: {} }),
    ],
    ['delete without an id', request('deleteVariable', { id: 3 })],
  ])('rejects %s without touching the runtime', async (_name, malformed) => {
    const { runtime, touched } = fakeRuntime();

    await expect(handleRuntimeRequest(runtime, malformed)).rejects.toThrow();

    expect(touched()).toBe(false);
  });

  it('passes valid requests to the runtime owner', async () => {
    const { runtime } = fakeRuntime();

    expect(
      await handleRuntimeRequest(runtime, request('simulate', { controlId: 'a', itemId: 'i' })),
    ).toEqual({ status: 'started' });
    await handleRuntimeRequest(runtime, request('emitEvent', { eventId: 'e', parameter: 'p' }));
    await handleRuntimeRequest(runtime, request('setVariable', { id: 'v', value: 2 }));

    expect(runtime.dispatchTrigger).toHaveBeenCalledWith('a', 'i', 'press');
    expect(runtime.emitEvent).toHaveBeenCalledWith('e', 'p');
    expect(runtime.setVariable).toHaveBeenCalledWith('v', 2);
  });

  it('acknowledges a simulation while the owner continues its run', async () => {
    const { runtime } = fakeRuntime();
    vi.mocked(runtime.dispatchTrigger).mockImplementation(() => new Promise(() => {}));

    await expect(
      handleRuntimeRequest(runtime, request('simulate', { controlId: 'a' })),
    ).resolves.toEqual({ status: 'started' });
    expect(runtime.dispatchTrigger).toHaveBeenCalledWith('a', '', 'press');
  });

  it('selects a valid island tab and returns the updated owner snapshot', async () => {
    settings.deck.pages.push({
      ...structuredClone(settings.deck.pages[0]),
      id: 'page-2',
      name: 'Page 2',
      items: [],
    });
    settings.deck.pinnedIslands = [
      {
        id: 'dock',
        enabled: true,
        edge: 'left',
        size: 26,
        header: 'auto',
        showOnApplets: false,
        tabs: [
          { id: 'home', pageId: 'page-1' },
          { id: 'other', pageId: 'page-2' },
        ],
      },
    ];
    owner = new RuntimeSession();

    const result = await handleRuntimeRequest(
      owner,
      request('selectIslandTab', { islandId: 'dock', tabId: 'other' }),
    );

    expect(result).toMatchObject({ islandTabs: { dock: 'other' } });
    expect(validSnapshot(result)).toBe(true);
    expect(get(owner.snapshots).islandTabs).toEqual({ dock: 'other' });
  });

  it.each([
    { islandId: 'missing', tabId: 'home' },
    { islandId: 'dock', tabId: 'missing' },
    { islandId: '', tabId: 'home' },
    { islandId: 'dock', tabId: '' },
  ])('rejects unavailable island selections: %j', async (payload) => {
    settings.deck.pinnedIslands = [
      {
        id: 'dock',
        enabled: true,
        edge: 'left',
        size: 26,
        header: 'auto',
        showOnApplets: false,
        tabs: [{ id: 'home', pageId: 'page-1' }],
      },
    ];
    owner = new RuntimeSession();
    await expect(handleRuntimeRequest(owner, request('selectIslandTab', payload))).rejects.toThrow(
      'Island tab is unavailable',
    );
    expect(get(owner.snapshots).islandTabs).toEqual({});
  });
});

describe('island tab protocol validation', () => {
  const message = {
    kind: 'request',
    sourceId: 'mirror',
    requestId: 'request',
    revision: 1,
    request: request('selectIslandTab', { islandId: 'dock', tabId: 'home' }),
  };

  it('accepts a valid selection and snapshot', () => {
    expect(validMessage(message)).toBe(true);
    expect(validSnapshot({ ...EMPTY, islandTabs: { dock: 'home' } })).toBe(true);
  });

  it.each([
    { islandId: '', tabId: 'home' },
    { islandId: 'dock', tabId: '' },
    { islandId: 3, tabId: 'home' },
    { islandId: 'dock', tabId: 'x'.repeat(129) },
    { islandId: 'dock', tabId: 'home', extra: true },
  ])('rejects malformed selection payloads: %j', (payload) => {
    expect(validMessage({ ...message, request: request('selectIslandTab', payload) })).toBe(false);
  });

  it.each([
    { '': 'home' },
    { dock: '' },
    { dock: 3 },
    { ['x'.repeat(129)]: 'home' },
    { dock: 'x'.repeat(129) },
  ])('rejects malformed snapshot island tabs: %j', (islandTabs) => {
    expect(validSnapshot({ ...EMPTY, islandTabs })).toBe(false);
  });
});
