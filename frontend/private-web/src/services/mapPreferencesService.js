import { ElevantApiError, createElevantApiClient, normalizedOccMapLayerPreferencesSave } from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';

// «Capas» of the OCC maps kept in the person's account (10 December 2026, ADR-0043): the remote adapter of
// features/maps/core/mapLayerPreferences.js over the API client's GET and PUT api/v1/me/preferences/occ-map-layers. It
// only reads and writes: when to read, how to rebase and what a failure means for the screen is the store's
// (mapPreferencesFailure names each failure for it). The account is always the session's: the API resolves it from the
// token, so this module never sends an account id. A 401 signs out through handleUnauthorizedResponse, as every read
// does; every failure is thrown again as it came.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The private web's client, created on each call so it always reads the session's current token.
const defaultClient = () => createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });

// The client of a closing page's last save: the token as it is, without the renewal the private web's client waits for
// before each request (a lock between tabs, config/elevantApiClient.js). The browser grants that lock in a later task, and
// a page that closes runs none, so `fetch`, whose `keepalive` outlives the page, would never be called.
const closingPageClient = () => createElevantApiClient({ baseUrl: process.env.NEXT_PUBLIC_ELEVANT_API_URL,
  getAccessToken: () => readSession()?.token });

/**
 * The account whose layers the maps keep: the session's account id when it is a UUID, lowercased; null without a
 * session or for a simulated user (the prototype's ids are not UUIDs), whose layers stay in memory.
 */
export function currentLayerAccountId() {
  try {
    const id = readSession()?.accountId;
    return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** A command the API client's rules refuse, before any request: the store treats it as a 400. */
export class MapPreferencesCommandError extends Error {
  constructor(cause) {
    super('The layer preferences are not a valid save.');
    this.name = 'MapPreferencesCommandError';
    this.cause = cause;
  }
}

// The answer as the store keeps it: the version, its instant and the document (screens without choices left out).
function toLayerState(answer) {
  const screens = {};
  for (const [screen, choices] of Object.entries(answer?.screens ?? {})) {
    if (choices !== null && choices !== undefined) screens[screen] = { ...choices };
  }
  return Object.freeze({
    version: answer?.version ?? null,
    updatedAt: answer?.updatedAt ?? null,
    doc: Object.freeze({ general: { ...(answer?.general ?? {}) }, screens }),
  });
}

async function guarded(request) {
  try {
    return await request();
  } catch (error) {
    if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
}

/**
 * The layers kept in the account, over the API. `read({ signal })` answers `{ version, updatedAt, doc }` (version and
 * updatedAt null while the account keeps nothing); `save({ command, idempotencyKey, keepalive })` replaces the whole set
 * (`command`: `{ expectedVersion, general, screens }`) and answers the stored one with its new version. `keepalive` lets
 * the last save of a closing page outlive it, sent at once with the token of the moment (`closingClient`). A command the
 * client's rules refuse throws MapPreferencesCommandError before any request. `client` is the API client or a function
 * that creates it (by default, the private web's), and `closingClient` the same for that last save.
 */
export function createRemoteMapPreferencesAdapter({ client = defaultClient,
  closingClient = client === defaultClient ? closingPageClient : client } = {}) {
  const creator = given => (typeof given === 'function' ? given : () => given);
  const api = creator(client);
  const closingApi = creator(closingClient);
  return Object.freeze({
    async read({ signal } = {}) {
      return toLayerState(await guarded(() => api().getOccMapLayerPreferences({ signal, cache: 'no-store' })));
    },
    async save({ command, idempotencyKey, keepalive = false, signal } = {}) {
      let body;
      try {
        body = normalizedOccMapLayerPreferencesSave(command);
      } catch (error) {
        throw new MapPreferencesCommandError(error);
      }
      const options = { signal, cache: 'no-store', ...(keepalive ? { keepalive: true } : {}) };
      const target = keepalive ? closingApi : api;
      return toLayerState(await guarded(() => target().saveOccMapLayerPreferences(body, idempotencyKey, options)));
    },
  });
}

/**
 * What a failed read or save means for the layers:
 * - `unsupported`: 404, an API from before the layers were kept in the account;
 * - `unauthorized` (401) and `forbidden` (403): the account cannot keep them now;
 * - `version_conflict` (409, or a 409 without a code): another save came first, read again and rebase;
 * - `idempotency_conflict` (409): the key was used with another body;
 * - `invalid`: 400, 413 or a command the client's rules refuse;
 * - `server`: 5xx, 429 or an answer the client cannot read;
 * - `aborted`, and `network` for anything else (no answer).
 */
export function mapPreferencesFailure(error) {
  if (error instanceof MapPreferencesCommandError) return 'invalid';
  if (error?.name === 'AbortError') return 'aborted';
  if (!(error instanceof ElevantApiError)) return 'network';
  if (error.kind !== 'http') return 'server';
  const { status, code } = error;
  if (status === 404) return 'unsupported';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 409) return code === 'idempotency_conflict' ? 'idempotency_conflict' : 'version_conflict';
  if (status === 429 || status >= 500) return 'server';
  if (status >= 400) return 'invalid';
  return 'server';
}
