import { ElevantApiError, createElevantApiClient } from '@elevant/api-client';
import { describe, expect, it } from 'vitest';
import { createRemoteMapPreferencesAdapter } from '../src/services/mapPreferencesService';
import {
  LAYER_PREFERENCES_PATH, createLayerPreferencesServer, layerPreferencesHandler,
} from './visual/occ/fixtures/layerPreferencesApi.mjs';

// The account's layers of the OCC visual suite (tests/visual/occ/fixtures/layerPreferencesApi.mjs) must answer as the
// API does: the shared client validates every answer strictly, so a stub that drifted from the contract would leave the
// maps «Solo en este navegador» instead of saving to the account. Here the real client and the web's adapter
// (services/mapPreferencesService.js) talk to the stub as the browser does.

const BASE_URL = 'https://api.elevant.test';
const NOW = Date.UTC(2026, 11, 10, 15, 0);
const KEY_A = '00000000-0000-4000-8000-00000000000a';
const KEY_B = '00000000-0000-4000-8000-00000000000b';

// A request as support/isolate.mjs hands it to the stub (Playwright's Request).
const requestOf = (method, headers = {}, body = null) => ({ method: () => method, headers: () => headers,
  postData: () => body });

function clientOn(handler) {
  return createElevantApiClient({
    baseUrl: BASE_URL,
    getAccessToken: () => 'visual-suite-token',
    fetch: async (input, init = {}) => {
      const url = new URL(String(input));
      const headers = Object.fromEntries(new Headers(init.headers).entries());
      const answer = handler(requestOf(init.method ?? 'GET', headers, init.body ?? null), url)
        ?? { status: 404, json: { title: 'Not Found', status: 404, code: 'not_found' } };
      return new Response(answer.json === undefined ? '' : JSON.stringify(answer.json), {
        status: answer.status,
        headers: { 'Content-Type': answer.status >= 400 ? 'application/problem+json' : 'application/json',
          ...answer.headers },
      });
    },
  });
}

const put = (server, body, key = KEY_A) => server.handle(requestOf('PUT', { 'idempotency-key': key },
  JSON.stringify(body)), new URL(`${BASE_URL}${LAYER_PREFERENCES_PATH}`));

async function refusal(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The call was not refused.');
}

describe('the account layers of the visual suite', () => {
  it('reads nothing kept, then saves, replays and refuses as the API does, through the strict client', async () => {
    const server = createLayerPreferencesServer({ now: () => NOW });
    const client = clientOn(layerPreferencesHandler(server));
    await expect(client.getOccMapLayerPreferences()).resolves.toEqual({ general: {}, screens: {}, version: null,
      updatedAt: null });
    expect(server.reads).toBe(1);

    const first = { expectedVersion: null, general: { daynight: false }, screens: { monitoreo: { navaids: true } } };
    const saved = await client.saveOccMapLayerPreferences(first, KEY_A);
    expect(saved).toEqual({ general: { daynight: false }, screens: { monitoreo: { navaids: true } },
      version: 'AAAAAAAAAAE=', updatedAt: new Date(NOW).toISOString() });
    await expect(client.getOccMapLayerPreferences()).resolves.toEqual(saved);
    // The same key and body again: the first answer, no second save.
    await expect(client.saveOccMapLayerPreferences(first, KEY_A)).resolves.toEqual(saved);
    expect(server.set.version).toBe('AAAAAAAAAAE=');
    // The same key with another body, and the version of before.
    const reused = await refusal(client.saveOccMapLayerPreferences({ ...first, general: {} }, KEY_A));
    expect(reused).toBeInstanceOf(ElevantApiError);
    expect(reused).toMatchObject({ status: 409, code: 'idempotency_conflict' });
    const stale = await refusal(client.saveOccMapLayerPreferences({ ...first, general: {} }, KEY_B));
    expect(stale).toMatchObject({ status: 409, code: 'version_conflict' });
    // The same set under a new key keeps its version and date.
    await expect(client.saveOccMapLayerPreferences({ ...first, expectedVersion: saved.version }, KEY_B))
      .resolves.toEqual(saved);
    expect(server.saves.map(entry => entry.status)).toEqual([200, 200, 409, 409, 200]);
    expect(server.saves[0]).toMatchObject({ idempotencyKey: KEY_A, body: { expectedVersion: null,
      general: { daynight: false }, screens: { monitoreo: { navaids: true } } } });
  });

  it('refuses what the API refuses: no key, an unknown screen or field, and a set against its rules', () => {
    const server = createLayerPreferencesServer({ now: () => NOW });
    const url = new URL(`${BASE_URL}${LAYER_PREFERENCES_PATH}`);
    const noKey = server.handle(requestOf('PUT', {}, JSON.stringify({ expectedVersion: null, general: {}, screens: {} })),
      url);
    expect(noKey).toMatchObject({ status: 400 });
    expect(noKey.json.code).toBeUndefined();
    expect(put(server, { expectedVersion: null, general: {}, screens: { mapa: {} } }).status).toBe(400);
    expect(put(server, { expectedVersion: null, general: {}, screens: {}, extra: 1 }).status).toBe(400);
    expect(put(server, { expectedVersion: null, general: { rings: 'yes' }, screens: {} }).status).toBe(400);
    const tooMany = put(server, { expectedVersion: null, screens: {},
      general: Object.fromEntries(Array.from({ length: 49 }, (_, index) => [`key${index}`, true])) });
    expect(tooMany).toMatchObject({ status: 400, json: { code: 'invalid_preferences', reasons: ['too_many_layers'] } });
    expect(put(server, { expectedVersion: null, general: { 'Bad.Key': true }, screens: {} }).json)
      .toMatchObject({ code: 'invalid_preferences', reasons: ['invalid_layer_key'] });
    expect(server.set).toBeNull();
    // Every other path is the screen's API.
    const other = layerPreferencesHandler(server, () => ({ status: 200, json: { other: true } }));
    expect(other(requestOf('GET'), new URL(`${BASE_URL}/api/v1/occ/weather`))).toEqual({ status: 200,
      json: { other: true } });
    expect(layerPreferencesHandler(server)(requestOf('GET'), new URL(`${BASE_URL}/api/v1/occ/weather`))).toBeNull();
  });

  it("the web's adapter reads and saves the stub's layers", async () => {
    const server = createLayerPreferencesServer({ now: () => NOW });
    const adapter = createRemoteMapPreferencesAdapter({ client: clientOn(layerPreferencesHandler(server)) });
    await expect(adapter.read()).resolves.toEqual({ version: null, updatedAt: null, doc: { general: {}, screens: {} } });
    const answer = await adapter.save({ command: { expectedVersion: null, general: {},
      screens: { monitoreo: { navaids: true } } }, idempotencyKey: KEY_A });
    expect(answer).toEqual({ version: 'AAAAAAAAAAE=', updatedAt: new Date(NOW).toISOString(),
      doc: { general: {}, screens: { monitoreo: { navaids: true } } } });
    await expect(adapter.read()).resolves.toEqual(answer);
  });
});
