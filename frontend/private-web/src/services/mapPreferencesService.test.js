import { ElevantApiError } from '@elevant/api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getOccMapLayerPreferences: vi.fn(), saveOccMapLayerPreferences: vi.fn() }));
const auth = vi.hoisted(() => ({ handleUnauthorizedResponse: vi.fn(), readSession: vi.fn(() => null) }));
vi.mock('../features/auth/authService', () => auth);
vi.mock('../config/elevantApiClient', () => ({ createPrivateWebApiClient: () => api }));

const { MapPreferencesCommandError, createRemoteMapPreferencesAdapter, currentLayerAccountId, mapPreferencesFailure } =
  await import('./mapPreferencesService');

const ACCOUNT = '2B7C4E1A-9D3F-4C5B-8E6A-1F2D3C4B5A69';
const KEY = 'a0f1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d';
const httpError = (status, code) => new ElevantApiError({ kind: 'http', status, title: 'Rejected', code });

afterEach(() => vi.clearAllMocks());

describe('map preferences service (capas en la cuenta, 10 December 2026)', () => {
  it('reads the account with no cache and answers its version, date and choices', async () => {
    api.getOccMapLayerPreferences.mockResolvedValue({ version: 'AAAAAAAAB9E=', updatedAt: '2026-12-10T12:00:00.000Z',
      general: { rings: false }, screens: { panorama: { 'weather.radar': true }, monitoreo: null } });
    const controller = new AbortController();
    const adapter = createRemoteMapPreferencesAdapter();
    await expect(adapter.read({ signal: controller.signal })).resolves.toEqual({ version: 'AAAAAAAAB9E=',
      updatedAt: '2026-12-10T12:00:00.000Z', doc: { general: { rings: false }, screens: { panorama: { 'weather.radar': true } } } });
    expect(api.getOccMapLayerPreferences).toHaveBeenCalledWith({ signal: controller.signal, cache: 'no-store' });
    // An account that keeps nothing yet.
    api.getOccMapLayerPreferences.mockResolvedValue({ version: null, updatedAt: null, general: {}, screens: {} });
    await expect(adapter.read()).resolves.toEqual({ version: null, updatedAt: null, doc: { general: {}, screens: {} } });
  });

  it('saves the whole set as the client normalises it, with its key, and keepalive for a closing page', async () => {
    const answer = { version: 'AAAAAAAAB9I=', updatedAt: '2026-12-10T12:00:01.000Z', general: { route: false, rings: true },
      screens: { posiciones: { navaids: false } } };
    api.saveOccMapLayerPreferences.mockResolvedValue(answer);
    const adapter = createRemoteMapPreferencesAdapter();
    const command = { expectedVersion: 'AAAAAAAAB9E=', general: { rings: true, route: false },
      screens: { posiciones: { navaids: false }, panorama: {} } };
    await expect(adapter.save({ command, idempotencyKey: KEY })).resolves.toEqual({ version: 'AAAAAAAAB9I=',
      updatedAt: '2026-12-10T12:00:01.000Z', doc: { general: { route: false, rings: true },
        screens: { posiciones: { navaids: false } } } });
    await adapter.save({ command, idempotencyKey: KEY, keepalive: true });
    const body = { expectedVersion: 'AAAAAAAAB9E=', general: { rings: true, route: false },
      screens: { posiciones: { navaids: false } } };
    expect(api.saveOccMapLayerPreferences.mock.calls).toEqual([
      [body, KEY, { signal: undefined, cache: 'no-store' }],
      [body, KEY, { signal: undefined, cache: 'no-store', keepalive: true }],
    ]);
    expect(Object.keys(api.saveOccMapLayerPreferences.mock.calls[0][0].general)).toEqual(['rings', 'route']);
  });

  it('a set the client refuses never reaches the API; a 401 signs out as every read does', async () => {
    const adapter = createRemoteMapPreferencesAdapter();
    const refused = adapter.save({ command: { expectedVersion: null, general: { 'Not A Key': true }, screens: {} },
      idempotencyKey: KEY });
    await expect(refused).rejects.toBeInstanceOf(MapPreferencesCommandError);
    await expect(refused.catch(error => mapPreferencesFailure(error))).resolves.toBe('invalid');
    expect(api.saveOccMapLayerPreferences).not.toHaveBeenCalled();

    api.getOccMapLayerPreferences.mockRejectedValue(httpError(401));
    await expect(adapter.read()).rejects.toMatchObject({ status: 401 });
    expect(auth.handleUnauthorizedResponse).toHaveBeenCalledWith({ status: 401 });
    api.saveOccMapLayerPreferences.mockRejectedValue(httpError(409, 'version_conflict'));
    await expect(adapter.save({ command: { expectedVersion: null, general: {}, screens: {} }, idempotencyKey: KEY }))
      .rejects.toMatchObject({ status: 409, code: 'version_conflict' });
    expect(auth.handleUnauthorizedResponse).toHaveBeenCalledTimes(1);
  });

  it('names each failure for the store', () => {
    const aborted = new DOMException('The operation was aborted.', 'AbortError');
    const cases = [
      [httpError(404), 'unsupported'],
      [httpError(401), 'unauthorized'],
      [httpError(403, 'forbidden'), 'forbidden'],
      [httpError(409, 'version_conflict'), 'version_conflict'],
      [httpError(409), 'version_conflict'],
      [httpError(409, 'idempotency_conflict'), 'idempotency_conflict'],
      [httpError(400, 'invalid_preferences'), 'invalid'],
      [httpError(400), 'invalid'],
      [httpError(413), 'invalid'],
      [httpError(429), 'server'],
      [httpError(500), 'server'],
      [httpError(503), 'server'],
      [new ElevantApiError({ kind: 'malformed', status: 200 }), 'server'],
      [new MapPreferencesCommandError(new TypeError('bad')), 'invalid'],
      [aborted, 'aborted'],
      [new TypeError('Failed to fetch'), 'network'],
      [null, 'network'],
    ];
    for (const [error, failure] of cases) expect(mapPreferencesFailure(error), String(error?.status ?? error)).toBe(failure);
  });

  it("keeps the layers of the session's account: a UUID, lowercased; none without one", () => {
    auth.readSession.mockReturnValueOnce({ accountId: ACCOUNT, token: 't' });
    expect(currentLayerAccountId()).toBe(ACCOUNT.toLowerCase());
    for (const session of [null, {}, { accountId: 'usr-occ-1' }, { accountId: 42 }]) {
      auth.readSession.mockReturnValueOnce(session);
      expect(currentLayerAccountId(), JSON.stringify(session)).toBeNull();
    }
    auth.readSession.mockImplementationOnce(() => { throw new Error('No storage.'); });
    expect(currentLayerAccountId()).toBeNull();
  });
});
