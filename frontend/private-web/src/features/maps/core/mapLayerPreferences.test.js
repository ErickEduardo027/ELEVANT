import { ElevantApiError } from '@elevant/api-client';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYERS_STORAGE_PREFIX, LAYERS_V1_STORAGE_KEY, WEATHER_V1_STORAGE_PREFIX, resolveLayers } from './layersMenu';
import {
  DEFAULT_LAYER_SCREEN, LAYER_CACHE_PREFIX, LAYER_PREFERENCES_TIMING, MAP_LAYER_PREFERENCE_RESOURCES,
  createMapLayerPreferencesStore, readMapLayerPreferences, refreshMapLayerPreferences, resetMapLayerPreferencesForTests,
  useMapLayerPreferences,
} from './mapLayerPreferences';

// Capas en la cuenta (Erick, 10 December 2026): the layers of the OCC maps kept in the account, a copy in the browser.

const ACCOUNT = '2b7c4e1a-9d3f-4c5b-8e6a-1f2d3c4b5a69';
const OTHER_ACCOUNT = '7d1e3c2b-4a5f-4e6d-9c8b-0a1b2c3d4e5f';
const CACHE_KEY = `${LAYER_CACHE_PREFIX}${ACCOUNT}`;
const START = Date.parse('2026-12-10T12:00:00.000Z');

// A version as the API writes it (the row's rowversion in base64) and the instant of each save.
const versionOf = n => Buffer.from([0, 0, 0, 0, 0, 0, (n >> 8) & 255, n & 255]).toString('base64');
const stampOf = n => new Date(START - 3_600_000 + n * 1000).toISOString();
const httpError = (status, code) => new ElevantApiError({ kind: 'http', status, title: 'Rejected', code });
const offline = () => new TypeError('Failed to fetch');

// A Storage in memory, shared by the tabs of one browser, that can be told to refuse every call.
function memoryStorage(initial = {}, { refuse = false } = {}) {
  const items = new Map(Object.entries(initial));
  const guard = () => {
    if (refuse) throw new DOMException('The storage refused.', 'SecurityError');
  };
  return {
    items,
    getItem: key => { guard(); return items.has(key) ? items.get(key) : null; },
    setItem: (key, value) => { guard(); items.set(key, String(value)); },
    removeItem: key => { guard(); items.delete(key); },
  };
}

// The account's layers on the API: GET and PUT with the version expected and an Idempotency-Key, replaying a key sent
// again with the same body. `failures` holds what the next reads and saves fail with.
function createServer({ general = {}, screens = {}, saved = false } = {}) {
  const state = { n: saved ? 1 : 0, doc: { general, screens } };
  const keys = new Map();
  const failures = { read: [], save: [] };
  const answer = () => ({ version: state.n === 0 ? null : versionOf(state.n), updatedAt: state.n === 0 ? null
    : stampOf(state.n), doc: structuredClone(state.doc) });
  const adapter = {
    read: vi.fn(async () => {
      const failure = failures.read.shift();
      if (failure) throw failure;
      return answer();
    }),
    save: vi.fn(async ({ command, idempotencyKey }) => {
      const failure = failures.save.shift();
      if (failure) throw failure;
      const body = JSON.stringify(command);
      if (keys.has(idempotencyKey)) {
        if (keys.get(idempotencyKey).body !== body) throw httpError(409, 'idempotency_conflict');
        return keys.get(idempotencyKey).answer;
      }
      if ((command.expectedVersion ?? null) !== (state.n === 0 ? null : versionOf(state.n))) {
        throw httpError(409, 'version_conflict');
      }
      state.n += 1;
      state.doc = { general: { ...command.general }, screens: structuredClone(command.screens) };
      const result = answer();
      keys.set(idempotencyKey, { body, answer: result });
      return result;
    }),
  };
  return {
    adapter,
    failures,
    state,
    // Another device saves.
    elsewhere(doc) {
      state.n += 1;
      state.doc = doc;
    },
    saves: () => adapter.save.mock.calls.map(([call]) => call),
  };
}

// The window of one tab: focus, online, storage and pagehide, and the document's visibilitychange.
function fakeWindow() {
  const target = new EventTarget();
  target.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  return target;
}

let keyCount = 0;
const newKey = () => `00000000-0000-4000-8000-${String((keyCount += 1)).padStart(12, '0')}`;

function openTab({ server, storage = memoryStorage(), account = ACCOUNT, timing } = {}) {
  const events = fakeWindow();
  const store = createMapLayerPreferencesStore({ adapter: server?.adapter ?? null, storage, readAccountId: typeof account === 'function' ? account : () => account,
    events, newKey, ...(timing ? { timing } : {}) });
  const stops = [];
  return {
    store,
    events,
    storage,
    show(screen) {
      const stop = store.subscribe(screen, () => {});
      stops.push(stop);
      return stop;
    },
    close() {
      stops.splice(0).forEach(stop => stop());
      store.dispose();
    },
  };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const cacheOf = storage => JSON.parse(storage.items.get(CACHE_KEY) ?? 'null');
// Tells a tab that another tab wrote the copy (the browser fires `storage` only in the other tabs).
const tellOtherTab = tab => tab.events.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));

// The tab hides (another tab, another window, or a page about to close).
function hide(page) {
  page.events.document.visibilityState = 'hidden';
  page.events.document.dispatchEvent(new Event('visibilitychange'));
}

const tabs = [];
function tab(options) {
  const opened = openTab(options);
  tabs.push(opened);
  return opened;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  tabs.splice(0).forEach(opened => opened.close());
  resetMapLayerPreferencesForTests();
  vi.useRealTimers();
});

describe('the layers kept in the account (10 December 2026)', () => {
  it('opens with the browser copy at once, reads the account once per page and rebases on its answer', async () => {
    const storage = memoryStorage({ [CACHE_KEY]: JSON.stringify({ version: versionOf(1), updatedAt: stampOf(1),
      doc: { general: { rings: false }, screens: {} }, ops: [], migratedAt: START - 1000, readAt: START - 1000 }) });
    const server = createServer({ general: { navaids: true }, screens: { monitoreo: { route: false } }, saved: true });
    server.elsewhere({ general: { navaids: true }, screens: { monitoreo: { route: false } } });
    const page = tab({ server, storage });
    // Before the account answers, the copy applies.
    expect(page.store.snapshot('panorama')).toMatchObject({ chosen: { rings: false }, status: 'loading', account: true,
      scoped: true });
    page.show('panorama');
    page.show('monitoreo');
    page.show('panorama');
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(1);
    expect(page.store.snapshot('panorama')).toMatchObject({ chosen: { navaids: true }, status: 'saved' });
    expect(page.store.snapshot('monitoreo').chosen).toEqual({ route: false, navaids: true });
    expect(cacheOf(storage)).toMatchObject({ version: versionOf(2), doc: { general: { navaids: true } } });
    // Nothing to save: no PUT.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.adapter.save).not.toHaveBeenCalled();
    // The same snapshot while nothing changes (useSyncExternalStore).
    expect(page.store.snapshot('panorama')).toBe(page.store.snapshot('panorama'));
  });

  it('saves the whole set 600 ms after the last change, with the version read and one key', async () => {
    const server = createServer({ general: { navaids: true }, saved: true });
    const page = tab({ server });
    page.show('monitoreo');
    await settle();
    page.store.set('monitoreo', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(400);
    page.store.set('monitoreo', 'screen', 'traffic.labels', true);
    page.store.set('monitoreo', 'general', 'weather.radar', true);
    // Applied at once, kept in the copy, not sent yet.
    expect(page.store.snapshot('monitoreo')).toMatchObject({ status: 'saving',
      chosen: { 'traffic.labels': true, rings: false, 'weather.radar': true, navaids: true } });
    expect(cacheOf(page.storage).ops).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(599);
    expect(server.adapter.save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(server.saves()).toEqual([{ idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/), command: {
      expectedVersion: versionOf(1),
      general: { navaids: true, 'weather.radar': true },
      screens: { monitoreo: { rings: false, 'traffic.labels': true } },
    } }]);
    expect(page.store.snapshot('monitoreo').status).toBe('saved');
    expect(cacheOf(page.storage)).toMatchObject({ version: versionOf(2), ops: [] });
    // A choice equal to what is applied changes nothing and sends nothing.
    page.store.set('monitoreo', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.adapter.save).toHaveBeenCalledTimes(1);
  });

  it("applies the screen's own choice, else the general one; a general choice clears the screens; «Restablecer»", async () => {
    const server = createServer();
    const page = tab({ server });
    page.show('panorama');
    await settle();
    page.store.set('panorama', 'general', 'rings', false);
    page.store.set('panorama', 'screen', 'rings', true);
    page.store.set('posiciones', 'screen', 'route', true);
    expect(page.store.snapshot('panorama')).toMatchObject({ chosen: { rings: true }, origins: { rings: 'screen' } });
    expect(page.store.snapshot('monitoreo')).toMatchObject({ chosen: { rings: false }, origins: { rings: 'general' } });
    // The route is on by default; chosen on, it stays on whatever the view.
    expect(page.store.snapshot('posiciones').chosen).toEqual({ route: true, rings: false });
    // «Todas las pantallas» from Monitoreo: every screen shows it, Panorama's own choice goes.
    page.store.set('monitoreo', 'general', 'rings', true);
    expect(page.store.snapshot('panorama')).toMatchObject({ chosen: { rings: true }, origins: { rings: 'general' } });
    await vi.advanceTimersByTimeAsync(600);
    expect(server.saves().at(-1).command).toEqual({ expectedVersion: null, general: { rings: true },
      screens: { posiciones: { route: true } } });
    // «Restablecer» a screen: back to the general set and the view's defaults.
    page.store.reset('posiciones', 'screen');
    expect(page.store.snapshot('posiciones').chosen).toEqual({ rings: true });
    page.store.reset('panorama', 'general');
    expect(page.store.snapshot('panorama').chosen).toEqual({});
    await vi.advanceTimersByTimeAsync(600);
    expect(server.saves().at(-1).command).toEqual({ expectedVersion: versionOf(1), general: {}, screens: {} });
    expect(server.state.doc).toEqual({ general: {}, screens: {} });
  });

  it('says whether «Restablecer» has anything to do in each scope, and keeps the same snapshot while nothing changes',
    async () => {
      const server = createServer();
      const page = tab({ server });
      page.show('panorama');
      await settle();
      const nothing = { screen: false, general: false };
      expect(page.store.snapshot('panorama').resettable).toEqual(nothing);
      // A general choice: every screen can reset every scope, none its own.
      page.store.set('panorama', 'general', 'rings', false);
      expect(page.store.snapshot('panorama').resettable).toEqual({ screen: false, general: true });
      expect(page.store.snapshot('planificacion').resettable).toEqual({ screen: false, general: true });
      // A screen's own choice: that screen can reset its own; another screen's choices count for every scope.
      page.store.set('posiciones', 'screen', 'route', true);
      expect(page.store.snapshot('posiciones').resettable).toEqual({ screen: true, general: true });
      page.store.reset('panorama', 'general');
      expect(page.store.snapshot('panorama').resettable).toEqual(nothing);
      page.store.set('posiciones', 'screen', 'route', true);
      expect(page.store.snapshot('panorama').resettable).toEqual({ screen: false, general: true });
      // The same object while what it says does not change.
      const before = page.store.snapshot('posiciones');
      page.store.set('panorama', 'screen', 'navaids', true);
      expect(page.store.snapshot('posiciones')).toBe(before);
      page.store.reset('posiciones', 'screen');
      expect(page.store.snapshot('posiciones').resettable).toEqual({ screen: false, general: true });
      // «mapa» keeps its own in memory: only its own.
      page.store.set('mapa', 'screen', 'rings', false);
      expect(page.store.snapshot('mapa').resettable).toEqual({ screen: true, general: true });
    });

  it('a version conflict reads the account again and rebases, three rounds at most, then waits', async () => {
    const server = createServer({ general: { navaids: true }, saved: true });
    const page = tab({ server });
    page.show('panorama');
    await settle();
    // Another device saves meanwhile: the save expects the old version, reads again and keeps both choices.
    server.elsewhere({ general: { navaids: true, centrelines: true }, screens: {} });
    page.store.set('panorama', 'screen', 'rings', false);
    // (A timer of no delay set while the fake clock ticks runs a millisecond later.)
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.saves().map(save => save.command.expectedVersion)).toEqual([versionOf(1), versionOf(2)]);
    expect(server.state.doc).toEqual({ general: { centrelines: true, navaids: true }, screens: { panorama: { rings: false } } });
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved',
      chosen: { rings: false, centrelines: true, navaids: true } });
    expect(server.adapter.read).toHaveBeenCalledTimes(2);

    // A device that saves before each of our tries: after three rounds the store waits, then reads first.
    server.adapter.read.mockClear();
    server.adapter.save.mockClear();
    const save = server.adapter.save.getMockImplementation();
    server.adapter.save.mockImplementation(async call => {
      server.elsewhere({ ...server.state.doc });
      return save(call);
    });
    page.store.set('panorama', 'screen', 'navaids', false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.adapter.save).toHaveBeenCalledTimes(4);
    expect(server.adapter.read).toHaveBeenCalledTimes(3);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'retrying', reason: 'conflict',
      chosen: { navaids: false } });
    server.adapter.save.mockImplementation(save);
    await vi.advanceTimersByTimeAsync(LAYER_PREFERENCES_TIMING.retryFirstMs);
    expect(server.adapter.read).toHaveBeenCalledTimes(4);
    expect(page.store.snapshot('panorama').status).toBe('saved');
    expect(server.state.doc.screens.panorama).toEqual({ navaids: false, rings: false });
  });

  it('without an answer it sends the same key and body again: 2 s, 4 s … up to 60 s, at once when online or visible', async () => {
    const server = createServer({ saved: true });
    const page = tab({ server });
    page.show('posiciones');
    await settle();
    server.failures.save.push(offline(), httpError(503), offline(), offline(), offline(), offline(), offline());
    page.store.set('posiciones', 'screen', 'navaids', false);
    await vi.advanceTimersByTimeAsync(600);
    expect(page.store.snapshot('posiciones')).toMatchObject({ status: 'offline', reason: 'network',
      chosen: { navaids: false } });
    // A change meanwhile waits for the save that has no answer yet.
    page.store.set('posiciones', 'screen', 'rings', true);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(server.adapter.save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.adapter.save).toHaveBeenCalledTimes(2);
    expect(page.store.snapshot('posiciones')).toMatchObject({ status: 'retrying', reason: 'server' });
    await vi.advanceTimersByTimeAsync(4_000);
    await vi.advanceTimersByTimeAsync(8_000);
    await vi.advanceTimersByTimeAsync(16_000);
    await vi.advanceTimersByTimeAsync(32_000);
    expect(server.adapter.save).toHaveBeenCalledTimes(6);
    // The wait never grows past 60 s.
    await vi.advanceTimersByTimeAsync(59_999);
    expect(server.adapter.save).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.adapter.save).toHaveBeenCalledTimes(7);
    const [first, ...retries] = server.saves();
    for (const retry of retries) expect(retry).toEqual(first);
    expect(first.command.screens).toEqual({ posiciones: { navaids: false } });
    // Online again: it tries at once, then saves the change made meanwhile with a new key.
    page.events.dispatchEvent(new Event('online'));
    await settle();
    await vi.advanceTimersByTimeAsync(600);
    const last = server.saves().slice(-2);
    expect(last[0]).toEqual(first);
    expect(last[1].command.screens).toEqual({ posiciones: { navaids: false, rings: true } });
    expect(last[1].idempotencyKey).not.toBe(first.idempotencyKey);
    expect(page.store.snapshot('posiciones').status).toBe('saved');

    // A tab that becomes visible again tries at once too.
    server.failures.save.push(offline());
    page.store.set('posiciones', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(600);
    expect(page.store.snapshot('posiciones').status).toBe('offline');
    page.events.document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(page.store.snapshot('posiciones').status).toBe('saved');
  });

  it('a reused key tries once with a new one; a 400 tries once without the keys of a newer web, then stays local', async () => {
    const server = createServer({ general: { 'traffic.future': true }, saved: true });
    const page = tab({ server });
    page.show('panorama');
    await settle();
    server.failures.save.push(httpError(409, 'idempotency_conflict'), httpError(400, 'invalid_preferences'));
    page.store.set('panorama', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(600);
    const [reused, renewed, trimmed] = server.saves();
    expect(renewed.idempotencyKey).not.toBe(reused.idempotencyKey);
    expect(renewed.command).toEqual(reused.command);
    expect(reused.command.general).toEqual({ 'traffic.future': true });
    // The key this web does not know goes once the API refused the set with it.
    expect(trimmed.command).toEqual({ expectedVersion: versionOf(1), general: {}, screens: { panorama: { rings: false } } });
    expect(page.store.snapshot('panorama').status).toBe('saved');

    // Refused twice: the choices stay in this browser.
    server.failures.save.push(httpError(400), httpError(400));
    page.store.set('panorama', 'screen', 'rings', true);
    await vi.advanceTimersByTimeAsync(600);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'local', reason: 'rejected', chosen: { rings: true } });
    page.store.set('panorama', 'screen', 'navaids', true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.adapter.save).toHaveBeenCalledTimes(5);
    expect(page.store.snapshot('panorama').chosen).toEqual({ rings: true, navaids: true });
  });

  it('an API without the layers (404), an ended session (401) and a 403 keep them in this browser; a focus five minutes later reads again', async () => {
    const legacy = { [`${LAYERS_STORAGE_PREFIX}panorama`]: '{"region":{"rings":false}}',
      [`${WEATHER_V1_STORAGE_PREFIX}panorama`]: '["weather.radar"]' };
    const storage = memoryStorage(legacy);
    const server = createServer();
    server.failures.read.push(httpError(404));
    const page = tab({ server, storage });
    page.show('panorama');
    await settle();
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'local', reason: 'unsupported',
      chosen: { rings: false, 'weather.radar': true } });
    page.store.set('panorama', 'screen', 'navaids', true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.adapter.save).not.toHaveBeenCalled();
    // The browser's choices of before stay until the account keeps them.
    expect(storage.items.get(`${LAYERS_STORAGE_PREFIX}panorama`)).toBe(legacy[`${LAYERS_STORAGE_PREFIX}panorama`]);
    page.events.dispatchEvent(new Event('focus'));
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(1);

    // Five minutes later the API keeps them: they are carried over with what changed meanwhile.
    await vi.advanceTimersByTimeAsync(LAYER_PREFERENCES_TIMING.focusReadAfterMs);
    page.events.dispatchEvent(new Event('focus'));
    await settle();
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(2);
    expect(server.saves()).toEqual([expect.objectContaining({ command: { expectedVersion: null, general: {},
      screens: { panorama: { navaids: true, rings: false, 'weather.radar': true } } } })]);
    expect(page.store.snapshot('panorama').status).toBe('saved');
    expect([...storage.items.keys()]).toEqual([CACHE_KEY]);

    for (const [status, reason] of [[401, 'unauthorized'], [403, 'forbidden']]) {
      const other = createServer();
      let account = ACCOUNT;
      other.adapter.read.mockImplementation(async () => {
        // A 401 with no renewal left signs the person out (services/mapPreferencesService.js: guarded).
        if (status === 401) account = null;
        throw httpError(status);
      });
      const signedOut = tab({ server: other, account: () => account });
      signedOut.show('monitoreo');
      await settle();
      expect(signedOut.store.snapshot('monitoreo')).toMatchObject({ status: 'local', reason });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(other.adapter.read).toHaveBeenCalledTimes(1);
    }
  });

  it('a session refused again and again reads the account as soon as a map or the tab comes back; a 404 waits', async () => {
    const server = createServer({ general: { rings: false }, saved: true });
    const page = tab({ server });
    const refuse = () => server.failures.read.push(...Array.from({ length: 4 }, () => httpError(401)));
    refuse();
    page.show('panorama');
    await settle();
    // Three tries more while the session says it is open (2, 4 and 8 s), and then the layers stay in this browser.
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'retrying', reason: 'session' });
    await vi.advanceTimersByTimeAsync(14_000);
    expect(server.adapter.read).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.adapter.read).toHaveBeenCalledTimes(4);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'local', reason: 'unauthorized' });
    page.store.set('panorama', 'screen', 'navaids', true);
    // The tab comes back with the session renewed: the account is read at once and the change made meanwhile is saved.
    page.events.dispatchEvent(new Event('focus'));
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(600);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved', chosen: { rings: false, navaids: true } });
    expect(server.state.doc.screens).toEqual({ panorama: { navaids: true } });

    // Refused again: the screen shown after the person signs in again with the same account reads it at once.
    refuse();
    page.store.refresh();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'local', reason: 'unauthorized' });
    page.show('monitoreo');
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(10);
    expect(page.store.snapshot('monitoreo')).toMatchObject({ status: 'saved', chosen: { rings: false } });

    // An API without the layers (404) is not asked again by a new map or an early focus.
    server.failures.read.push(httpError(404));
    page.store.refresh();
    await settle();
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'local', reason: 'unsupported' });
    page.show('posiciones');
    page.events.dispatchEvent(new Event('focus'));
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(11);
  });

  it('one 401 of a session that renews itself is tried again alone, and never says that the session ended', async () => {
    const server = createServer({ saved: true });
    const page = tab({ server });
    const seen = [];
    page.store.subscribe('panorama', () => seen.push(page.store.snapshot('panorama').status));
    await settle();
    server.failures.save.push(httpError(401));
    page.store.set('panorama', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(600);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'retrying', reason: 'session',
      chosen: { rings: false } });
    // The tab keeps the focus all along: no event, and the choice reaches the account.
    await vi.advanceTimersByTimeAsync(LAYER_PREFERENCES_TIMING.retryFirstMs);
    expect(server.state.doc.screens).toEqual({ panorama: { rings: false } });
    expect(page.store.snapshot('panorama').status).toBe('saved');
    // So does the next one, at its own pace, and a read refused once.
    page.store.set('panorama', 'screen', 'navaids', true);
    await vi.advanceTimersByTimeAsync(600);
    expect(server.state.doc.screens).toEqual({ panorama: { navaids: true, rings: false } });
    server.elsewhere({ general: { route: false }, screens: {} });
    server.failures.read.push(httpError(401));
    page.store.refresh();
    await settle();
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'retrying', reason: 'session' });
    await vi.advanceTimersByTimeAsync(LAYER_PREFERENCES_TIMING.retryFirstMs);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved', chosen: { route: false } });
    expect(seen).not.toContain('local');
  });

  it('an account that went back to an older set (a restored database) replaces the copy, and saves go on', async () => {
    const storage = memoryStorage({ [CACHE_KEY]: JSON.stringify({ version: versionOf(9), updatedAt: stampOf(9),
      doc: { general: { rings: false }, screens: {} }, ops: [], migratedAt: START - 1000, readAt: START - 1000,
      answeredAt: START - 1000 }) });
    const server = createServer({ general: { navaids: true }, saved: true });
    const page = tab({ server, storage });
    page.show('panorama');
    await settle();
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved', chosen: { navaids: true } });
    expect(cacheOf(storage)).toMatchObject({ version: versionOf(1), updatedAt: stampOf(1) });
    page.store.set('panorama', 'screen', 'route', false);
    await vi.advanceTimersByTimeAsync(600);
    expect(server.saves().map(save => save.command.expectedVersion)).toEqual([versionOf(1)]);
    expect(server.state.doc).toEqual({ general: { navaids: true }, screens: { panorama: { route: false } } });

    // A slow read of before the last save, with its older version and date, still loses.
    const answerOf = server.adapter.read.getMockImplementation();
    let late;
    server.adapter.read.mockImplementation(() => {
      const answer = answerOf();
      return new Promise(resolve => { late = () => resolve(answer); });
    });
    page.store.refresh();
    await settle();
    page.store.set('panorama', 'screen', 'rings', true);
    await vi.advanceTimersByTimeAsync(600);
    late();
    await settle();
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved',
      chosen: { navaids: true, rings: true, route: false } });
    expect(cacheOf(storage).version).toBe(versionOf(3));
  });

  it('a save without an answer that the person undid is never sent again, by the next change or by a closing page', async () => {
    for (const closing of [false, true]) {
      const server = createServer({ saved: true });
      const page = tab({ server });
      page.show('panorama');
      await settle();
      server.failures.save.push(offline());
      page.store.set('panorama', 'screen', 'rings', false);
      await vi.advanceTimersByTimeAsync(600);
      expect(page.store.snapshot('panorama').status).toBe('offline');
      page.store.reset('panorama', 'screen');
      // The account's hint reads it again before the retry: it holds what the screen shows, so nothing is left.
      page.store.refresh();
      await settle();
      expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved', chosen: {} });
      server.adapter.save.mockClear();
      if (closing) {
        page.events.dispatchEvent(new Event('pagehide'));
        await settle();
        expect(server.adapter.save).not.toHaveBeenCalled();
        expect(server.state.doc.screens).toEqual({});
      } else {
        page.store.set('panorama', 'screen', 'navaids', true);
        await vi.advanceTimersByTimeAsync(600);
        expect(server.saves().map(save => save.command.screens)).toEqual([{ panorama: { navaids: true } }]);
        expect(server.state.doc.screens).toEqual({ panorama: { navaids: true } });
        expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved', chosen: { navaids: true } });
      }
    }
  });

  it('a closing page sends what the copy needs now, not the older save that had no answer', async () => {
    const server = createServer({ saved: true });
    const page = tab({ server });
    page.show('panorama');
    await settle();
    server.failures.save.push(offline());
    page.store.set('panorama', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(600);
    page.store.set('panorama', 'screen', 'rings', true);
    expect(page.store.snapshot('panorama').status).toBe('offline');
    page.events.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(server.saves().at(-1)).toMatchObject({ keepalive: true, command: { screens: { panorama: { rings: true } } } });
    expect(server.state.doc.screens).toEqual({ panorama: { rings: true } });
  });

  it('conflicts that go on wait longer each time, up to 60 s, until a save is taken', async () => {
    const server = createServer({ saved: true });
    const page = tab({ server });
    page.show('panorama');
    await settle();
    const save = server.adapter.save.getMockImplementation();
    const sentAt = [];
    server.adapter.save.mockImplementation(async () => {
      sentAt.push(Date.now());
      throw httpError(409, 'version_conflict');
    });
    page.store.set('panorama', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(300_000);
    // Four at once (the save and three rounds), and then one after each wait.
    const waits = sentAt.slice(1).map((at, index) => Math.round((at - sentAt[index]) / 1000));
    expect(waits).toEqual([0, 0, 0, 2, 4, 8, 16, 32, 60, 60, 60]);
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'retrying', reason: 'conflict' });
    // A save taken starts the waits again.
    server.adapter.save.mockImplementation(save);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.store.snapshot('panorama').status).toBe('saved');
    sentAt.length = 0;
    server.adapter.save.mockImplementation(async () => {
      sentAt.push(Date.now());
      throw httpError(409, 'version_conflict');
    });
    page.store.set('panorama', 'screen', 'rings', true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sentAt).toHaveLength(5);
  });

  it('a tab that hides saves its own changes at once; a page that closes sends them only once', async () => {
    const server = createServer({ saved: true });
    const storage = memoryStorage();
    const page = tab({ server, storage });
    const other = tab({ server, storage });
    page.show('panorama');
    other.show('monitoreo');
    await settle();
    page.store.set('panorama', 'screen', 'rings', false);
    tellOtherTab(other);
    // The other tab leaves the change to the tab that made it.
    hide(other);
    await settle();
    expect(server.adapter.save).not.toHaveBeenCalled();
    hide(page);
    await settle();
    expect(server.saves()).toEqual([{ command: { expectedVersion: versionOf(1), general: {},
      screens: { panorama: { rings: false } } }, idempotencyKey: expect.any(String) }]);
    expect(page.store.snapshot('panorama').status).toBe('saved');

    // Closing from sight, the browser fires pagehide and then hides the page: one save, the one with keepalive.
    page.events.document.visibilityState = 'visible';
    page.store.set('panorama', 'screen', 'navaids', true);
    page.events.dispatchEvent(new Event('pagehide'));
    hide(page);
    await settle();
    expect(server.adapter.save).toHaveBeenCalledTimes(2);
    expect(server.saves().at(-1)).toMatchObject({ keepalive: true });
  });

  it('a read that found nothing kept, sent before the first save landed, never undoes it; one sent after does', async () => {
    const server = createServer();
    const storage = memoryStorage();
    const page = tab({ server, storage });
    const other = tab({ server, storage });
    page.show('panorama');
    other.show('monitoreo');
    await settle();
    // Both tabs read the account again while it still keeps nothing; the answers come after the first save (a slow
    // network).
    const answerOf = server.adapter.read.getMockImplementation();
    const late = [];
    server.adapter.read.mockImplementation(() => {
      const answer = answerOf();
      return new Promise(resolve => { late.push(() => resolve(answer)); });
    });
    page.store.refresh();
    other.store.refresh();
    await settle();
    expect(late).toHaveLength(2);
    page.store.set('panorama', 'general', 'rings', false);
    await vi.advanceTimersByTimeAsync(600);
    expect(server.state.n).toBe(1);
    tellOtherTab(other);
    late.splice(0).forEach(answer => answer());
    await settle();
    expect(page.store.snapshot('panorama')).toMatchObject({ status: 'saved', chosen: { rings: false } });
    expect(other.store.snapshot('monitoreo')).toMatchObject({ status: 'saved', chosen: { rings: false } });
    expect(cacheOf(storage)).toMatchObject({ version: versionOf(1), doc: { general: { rings: false } } });

    // The account's set is gone (a database reset): a read sent afterwards says so, and the next save starts again.
    server.adapter.read.mockImplementation(answerOf);
    server.state.n = 0;
    server.state.doc = { general: {}, screens: {} };
    await vi.advanceTimersByTimeAsync(1);
    page.store.refresh();
    await settle();
    expect(page.store.snapshot('panorama').chosen).toEqual({});
    expect(cacheOf(storage)).toMatchObject({ version: null, doc: { general: {}, screens: {} } });
    page.store.set('panorama', 'screen', 'navaids', true);
    await vi.advanceTimersByTimeAsync(600);
    expect(server.saves().at(-1).command).toEqual({ expectedVersion: null, general: {},
      screens: { panorama: { navaids: true } } });
    expect(page.store.snapshot('panorama').status).toBe('saved');
  });

  it("carries the browser's choices of before over once, and never over what the account already keeps", async () => {
    const legacy = () => memoryStorage({
      [`${LAYERS_STORAGE_PREFIX}panorama`]: '{"region":{"rings":false},"approach":{"rings":true}}',
      [`${LAYERS_STORAGE_PREFIX}posiciones`]: '{"airfield":{"navaids":false}}',
      [`${LAYERS_STORAGE_PREFIX}mapa`]: '{"region":{"route":false}}',
      [`${WEATHER_V1_STORAGE_PREFIX}monitoreo`]: '["weather.sigmet"]',
      [LAYERS_V1_STORAGE_KEY]: '{"centrelines":true}',
      unrelated: 'kept',
    });
    // An account that keeps nothing yet: one save with no expected version, then the old entries go.
    const fresh = legacy();
    const empty = createServer();
    const first = tab({ server: empty, storage: fresh });
    expect(first.store.snapshot('panorama').chosen).toEqual({ rings: false });
    first.show('panorama');
    await settle();
    await settle();
    expect(empty.saves()).toEqual([expect.objectContaining({ command: { expectedVersion: null, general: {}, screens: {
      monitoreo: { 'weather.sigmet': true }, panorama: { rings: false }, posiciones: { navaids: false } } } })]);
    expect([...fresh.items.keys()].sort()).toEqual([CACHE_KEY, 'unrelated']);
    expect(cacheOf(fresh).migratedAt).toBe(START);
    first.close();
    // Once: a later page does not carry anything over again.
    const again = tab({ server: empty, storage: fresh });
    again.show('panorama');
    await settle();
    expect(empty.adapter.save).toHaveBeenCalledTimes(1);

    // An account that already keeps layers wins: nothing is sent and the old entries go.
    const kept = legacy();
    const full = createServer({ general: { route: false }, saved: true });
    const second = tab({ server: full, storage: kept });
    second.show('monitoreo');
    await settle();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(full.adapter.save).not.toHaveBeenCalled();
    expect(second.store.snapshot('panorama').chosen).toEqual({ route: false });
    expect([...kept.items.keys()].sort()).toEqual([CACHE_KEY, 'unrelated']);

    // Nothing to carry: no save, and it is not looked for again.
    const blank = memoryStorage();
    const third = tab({ server: createServer(), storage: blank });
    third.show('posiciones');
    await settle();
    expect(cacheOf(blank)).toMatchObject({ version: null, migratedAt: Date.now() });
    expect(third.store.snapshot('posiciones').status).toBe('saved');
  });

  it('other tabs follow the copy, and a change a closed tab left unsaved is saved by the next one', async () => {
    const server = createServer({ saved: true });
    const storage = memoryStorage();
    const first = tab({ server, storage });
    const second = tab({ server, storage });
    first.show('panorama');
    second.show('monitoreo');
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(2);
    first.store.set('panorama', 'general', 'rings', false);
    tellOtherTab(second);
    expect(second.store.snapshot('monitoreo').chosen).toEqual({ rings: false });
    await vi.advanceTimersByTimeAsync(600);
    tellOtherTab(second);
    await settle();
    expect(server.adapter.save).toHaveBeenCalledTimes(1);
    expect(second.store.snapshot('monitoreo')).toMatchObject({ status: 'saved', chosen: { rings: false } });

    // The first tab closes before its save: the other saves it once the change is 10 s old.
    first.store.set('panorama', 'screen', 'navaids', true);
    tellOtherTab(second);
    first.close();
    await vi.advanceTimersByTimeAsync(LAYER_PREFERENCES_TIMING.adoptAfterMs - 1);
    expect(server.adapter.save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.adapter.save).toHaveBeenCalledTimes(2);
    expect(server.state.doc).toEqual({ general: { rings: false }, screens: { panorama: { navaids: true } } });
    expect(cacheOf(storage).ops).toEqual([]);
  });

  it('a closing page sends what is left with keepalive and the same key as the save it would have sent', async () => {
    const server = createServer({ saved: true });
    const page = tab({ server });
    page.show('panorama');
    await settle();
    page.store.set('panorama', 'screen', 'traffic.trails', true);
    page.events.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(server.saves()).toEqual([{ command: { expectedVersion: versionOf(1), general: {},
      screens: { panorama: { 'traffic.trails': true } } }, idempotencyKey: expect.any(String), keepalive: true }]);
    // The page came back (back-forward cache): the save it sends is the same, the API answers as the first time.
    await vi.advanceTimersByTimeAsync(600);
    const [closing, back] = server.saves();
    expect(back.idempotencyKey).toBe(closing.idempotencyKey);
    expect(back.command).toEqual(closing.command);
    expect(server.state.n).toBe(2);
    expect(page.store.snapshot('panorama').status).toBe('saved');
    // Nothing left: a closing page sends nothing.
    page.events.dispatchEvent(new Event('pagehide'));
    expect(server.adapter.save).toHaveBeenCalledTimes(2);
  });

  it('«mapa» and a session without an account keep the choices in memory: nothing is read or sent', async () => {
    const server = createServer();
    const storage = memoryStorage();
    const page = tab({ server, storage });
    expect(DEFAULT_LAYER_SCREEN).toBe('mapa');
    page.show('mapa');
    page.store.set('mapa', 'screen', 'rings', false);
    page.store.set('mapa', 'general', 'route', false);
    expect(page.store.snapshot('mapa')).toMatchObject({ chosen: { route: false, rings: false }, status: 'memory',
      scoped: false });
    // Another screen keeps nothing of it.
    expect(page.store.snapshot('panorama').chosen).toEqual({});

    const simulated = tab({ server, storage, account: null });
    simulated.show('panorama');
    simulated.store.set('panorama', 'general', 'rings', false);
    simulated.store.set('posiciones', 'screen', 'navaids', true);
    expect(simulated.store.snapshot('monitoreo')).toMatchObject({ chosen: { rings: false }, status: 'memory',
      account: false, scoped: true });
    expect(simulated.store.snapshot('posiciones').chosen).toEqual({ rings: false, navaids: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.adapter.read).not.toHaveBeenCalled();
    expect(server.adapter.save).not.toHaveBeenCalled();
    expect(storage.items.size).toBe(0);
  });

  it('a storage that refuses keeps the copy on this page, and nothing throws', async () => {
    const server = createServer({ saved: true });
    const page = tab({ server, storage: memoryStorage({}, { refuse: true }) });
    expect(() => page.show('panorama')).not.toThrow();
    await settle();
    expect(() => page.store.set('panorama', 'screen', 'rings', false)).not.toThrow();
    expect(page.store.snapshot('panorama').chosen).toEqual({ rings: false });
    await vi.advanceTimersByTimeAsync(600);
    expect(server.state.doc.screens).toEqual({ panorama: { rings: false } });
    expect(page.store.snapshot('panorama').status).toBe('saved');
    // Bad copies read as none.
    for (const text of ['{not json', '[]', 'null', '{"version":"not base64!","doc":{}}']) {
      const other = tab({ server, storage: memoryStorage({ [CACHE_KEY]: text }) });
      expect(other.store.snapshot('panorama').chosen, text).toEqual({});
    }
  });

  it('the account hint reads again while a map shows the layers, else when one next does', async () => {
    expect(MAP_LAYER_PREFERENCE_RESOURCES).toEqual(['account_preferences']);
    // Before any map, nothing to refresh.
    expect(() => refreshMapLayerPreferences()).not.toThrow();
    const server = createServer({ saved: true });
    resetMapLayerPreferencesForTests({ adapter: server.adapter, storage: memoryStorage(), readAccountId: () => ACCOUNT,
      events: fakeWindow(), newKey });
    const { result, unmount } = renderHook(({ screen }) => useMapLayerPreferences(screen),
      { initialProps: { screen: 'panorama' } });
    await act(settle);
    expect(server.adapter.read).toHaveBeenCalledTimes(1);
    server.elsewhere({ general: { rings: false }, screens: {} });
    await act(async () => {
      refreshMapLayerPreferences();
      await settle();
    });
    expect(server.adapter.read).toHaveBeenCalledTimes(2);
    expect(result.current.chosen).toEqual({ rings: false });
    unmount();
    server.elsewhere({ general: {}, screens: {} });
    refreshMapLayerPreferences();
    await settle();
    expect(server.adapter.read).toHaveBeenCalledTimes(2);
    // The next map reads it.
    const next = renderHook(() => useMapLayerPreferences('monitoreo'));
    await act(settle);
    expect(server.adapter.read).toHaveBeenCalledTimes(3);
    expect(next.result.current.chosen).toEqual({});
    next.unmount();
  });

  it('useMapLayerPreferences follows the screen and changes it; a null screen keeps nothing', async () => {
    resetMapLayerPreferencesForTests({ adapter: createServer().adapter, storage: memoryStorage(),
      readAccountId: () => null, events: fakeWindow() });
    const { result } = renderHook(() => useMapLayerPreferences('posiciones'));
    const first = result.current;
    expect(first).toMatchObject({ screen: 'posiciones', chosen: {}, status: 'memory', scoped: true });
    act(() => result.current.set('screen', 'navaids', false));
    expect(result.current.chosen).toEqual({ navaids: false });
    expect(result.current.origins).toEqual({ navaids: 'screen' });
    expect(readMapLayerPreferences('posiciones').chosen).toEqual({ navaids: false });
    act(() => result.current.reset('screen'));
    expect(result.current.chosen).toEqual({});
    // An unknown scope or a locked key changes nothing.
    act(() => result.current.set('everywhere', 'rings', false));
    act(() => result.current.set('general', 'traffic.aviam', false));
    expect(result.current.chosen).toEqual({});
    const none = renderHook(() => useMapLayerPreferences(null));
    act(() => none.result.current.set('screen', 'rings', false));
    expect(none.result.current).toMatchObject({ screen: null, chosen: {}, scoped: false });
    expect(resolveLayers('region', none.result.current.chosen).rings).toBe(true);
  });

  it('a new account opens its own copy', async () => {
    let account = ACCOUNT;
    const server = createServer({ saved: true });
    const storage = memoryStorage();
    const store = createMapLayerPreferencesStore({ adapter: server.adapter, storage, readAccountId: () => account,
      events: fakeWindow(), newKey });
    const stop = store.subscribe('panorama', () => {});
    await settle();
    store.set('panorama', 'screen', 'rings', false);
    await vi.advanceTimersByTimeAsync(600);
    account = OTHER_ACCOUNT;
    store.refresh();
    expect(store.snapshot('panorama').chosen).toEqual({});
    expect(storage.items.has(`${LAYER_CACHE_PREFIX}${OTHER_ACCOUNT}`)).toBe(false);
    expect(cacheOf(storage).doc.screens).toEqual({ panorama: { rings: false } });
    stop();
    store.dispose();
  });
});
