'use client';

import { isOccMapLayerVersion } from '@elevant/api-client';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { createCommandKeyHolder } from '../../../services/commandKeys';
import {
  createRemoteMapPreferencesAdapter, currentLayerAccountId, mapPreferencesFailure,
} from '../../../services/mapPreferencesService';
import {
  ACCOUNT_LAYER_SCREENS, EMPTY_LAYER_DOCUMENT, LAYERS_STORAGE_PREFIX, LAYERS_V1_STORAGE_KEY, LAYER_SCOPES,
  MAP_LAYER_SCREENS, WEATHER_V1_STORAGE_PREFIX, applyLayerOperation, cleanLayerDocument, isChosenLayerKey,
  layerChoicesOf, layerOriginsOf, legacyLayerDocument, readLayerOverrides, sameLayerDocument, withoutUnknownLayerKeys,
} from './layersMenu';

// The layers a person chooses on the OCC maps («Tráfico», «Referencias» and «Clima»), kept in the person's account
// (Erick, 10 December 2026: «en la cuenta, por pantalla y general»; ADR-0043). One document per account (core/layersMenu.js:
// applyLayerOperation) holds a general set for every screen with a layers menu and each screen's own; a screen applies
// its own choice, else the general one, else the default of the view on screen, so a zoom, a view, «Seguir» or a panel
// never changes what is kept. The API keeps it (services/mapPreferencesService.js: GET and PUT
// api/v1/me/preferences/occ-map-layers); this module keeps a copy and the changes not saved yet in the browser.
//
// - Start: the browser's copy of the account (LAYER_CACHE_PREFIX + account id) applies at once, then one read of the
//   account per page load, another when the tab gets the focus after five minutes, and another when the account-change
//   feed announces `account_preferences` (OccShellProvider: refreshMapLayerPreferences). What the account answers is the
//   base and the changes not saved yet apply over it.
// - A change applies at once and goes to the browser's copy; 600 ms after the last one the whole set is saved, one save at
//   a time, with the version read and an Idempotency-Key (services/commandKeys.js): a save without an answer is sent again
//   with the same key and the same body. A save the account takes is the new base; `version_conflict` reads the account
//   again, rebases and saves again (three rounds at most, then it waits); `idempotency_conflict` tries once with a new
//   key; a 400 tries once without the keys this client does not know. No answer, a server error or conflicts that go on
//   wait 2 s, 4 s … up to 60 s, or until the browser is online or the tab visible again. A change the person undid
//   before the account was read again is never sent. A tab that hides saves its own changes at once, a closing page
//   sends what is left with `keepalive`, and a change another tab left unsaved for 10 s is saved by the next tab that
//   reads the copy.
// - A 401 with the session still open is tried again while the session renews itself (authService.js:
//   handleUnauthorizedResponse), a few times in a row at most.
// - An API without the layers (404), a session that ended or keeps being refused (401), an account that may not keep them
//   (403) or a set the API refuses twice leave the choices in this browser only («Solo en este navegador»); the account is
//   read again on a focus five minutes later, and after a 401 as soon as a map or the tab comes back (a renewed session,
//   or a new sign-in of the same account).
// - A late answer never undoes a newer one: a read sent before this browser took the account's last answer loses when its
//   date is older or it found nothing kept. One sent afterwards always wins, even when the account went back to an older
//   set (a restored database), so the copy never holds a set the account no longer has (withAnswer).
// - Other tabs follow the copy through the `storage` event; the versions make the slower of two tabs read and rebase.
// - The browser's choices of before (core/layersMenu.js: legacyLayerDocument) are carried over once per account: saved
//   with no expected version when the account keeps nothing yet, dropped when it already keeps something (the account
//   wins), and then removed from the browser.
// - «mapa» (the map lab's screen), and every screen of a simulated user (an account id that is not a UUID), keep their
//   choices in memory only: nothing is read or sent.
// No function here throws.

export { ACCOUNT_LAYER_SCREENS, LAYER_SCOPES, MAP_LAYER_SCREENS };

/** The screen of a map that names none (the map lab): its choices last in memory until the page closes. */
export const DEFAULT_LAYER_SCREEN = MAP_LAYER_SCREENS.map;

/** The account change after which the layers are read again (the account-change feed, OccShellProvider). */
export const MAP_LAYER_PREFERENCE_RESOURCES = Object.freeze(['account_preferences']);

/** Where the browser keeps its copy of each account's layers: `LAYER_CACHE_PREFIX + account id`. */
export const LAYER_CACHE_PREFIX = 'elevant-occ-map-layers:v3:';

/** The paces of the store. */
export const LAYER_PREFERENCES_TIMING = Object.freeze({
  // A change waits this long for the next one before the set is saved.
  debounceMs: 600,
  // A tab that gets the focus reads the account again once this long has passed since the last read.
  focusReadAfterMs: 5 * 60_000,
  // A change another tab still left unsaved after this long is saved by this tab.
  adoptAfterMs: 10_000,
  // A read or a save without an answer is tried again after 2 s, 4 s, 8 s … up to 60 s.
  retryFirstMs: 2_000,
  retryMaxMs: 60_000,
  // Version conflicts read the account again and save again at most this many times in a row before waiting.
  conflictRounds: 3,
  // A session the API refuses while it is still open is tried again at most this many times in a row.
  sessionRetries: 3,
});

const SAVE_ACTION = 'occ-map-layers.save';
const MAX_OPERATIONS = 200;
const NO_CHOICES = Object.freeze({});

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isAccountScreen = screen => ACCOUNT_LAYER_SCREENS.includes(screen);
const isScreen = screen => typeof screen === 'string' && screen.length > 0;

function defaultId() {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

// A change kept in the browser's copy until the account takes it.
const isOperation = op => isPlainObject(op) && typeof op.id === 'string' && op.id.length > 0 && op.id.length <= 64
  && Number.isFinite(op.at) && LAYER_SCOPES.includes(op.scope)
  && (op.scope === 'general' || isAccountScreen(op.screen))
  && ((op.kind === 'set' && isChosenLayerKey(op.key) && typeof op.on === 'boolean') || op.kind === 'reset');

const freezeOperation = op => Object.freeze({ id: op.id, at: op.at, kind: op.kind, scope: op.scope,
  ...(op.scope === 'screen' ? { screen: op.screen } : {}), ...(op.kind === 'set' ? { key: op.key, on: op.on } : {}) });

// Whether `later` makes `earlier` change nothing any more, so the copy keeps at most one change per key and scope.
function supersedes(later, earlier) {
  if (later.kind === 'reset') {
    return later.scope === 'general' || (earlier.scope === 'screen' && earlier.screen === later.screen);
  }
  if (earlier.kind !== 'set' || earlier.key !== later.key) return false;
  return later.scope === 'general' || (earlier.scope === 'screen' && earlier.screen === later.screen);
}

function compact(ops) {
  const kept = [];
  for (const op of ops) {
    for (let index = kept.length - 1; index >= 0; index -= 1) {
      if (supersedes(op, kept[index])) kept.splice(index, 1);
    }
    kept.push(op);
  }
  return kept.slice(-MAX_OPERATIONS);
}

const emptyCache = () => Object.freeze({ version: null, updatedAt: null, doc: null, ops: Object.freeze([]),
  migratedAt: null, readAt: null, answeredAt: null });

// The browser's copy of an account (`{ version, updatedAt, doc, ops, migratedAt, readAt, answeredAt }`): `doc` is what
// the account answered last (null until it answers), `ops` the changes not saved yet, `migratedAt` when the browser's
// choices of before were carried over (or found nothing to carry), `readAt` the last read of the account and
// `answeredAt` when this browser last took an answer of the account (withAnswer).
function cleanCache(value) {
  if (!isPlainObject(value)) return null;
  const version = isOccMapLayerVersion(value.version) ? value.version : null;
  const updatedAt = version !== null && typeof value.updatedAt === 'string' && !Number.isNaN(Date.parse(value.updatedAt))
    ? value.updatedAt : null;
  const known = isPlainObject(value.doc) && (version === null || updatedAt !== null);
  return Object.freeze({
    version: known ? version : null,
    updatedAt: known ? updatedAt : null,
    doc: known ? (version === null ? EMPTY_LAYER_DOCUMENT : cleanLayerDocument(value.doc)) : null,
    ops: Object.freeze(compact((Array.isArray(value.ops) ? value.ops : []).filter(isOperation).map(freezeOperation))),
    migratedAt: Number.isFinite(value.migratedAt) ? value.migratedAt : null,
    readAt: Number.isFinite(value.readAt) ? value.readAt : null,
    answeredAt: known && Number.isFinite(value.answeredAt) ? value.answeredAt : null,
  });
}

function parseCache(text) {
  if (typeof text !== 'string') return null;
  try {
    return cleanCache(JSON.parse(text));
  } catch {
    return null;
  }
}

// The copy after an answer of the account taken at `at`: its state, unless the copy already holds a newer one.
// - A read (`sentAt`) sent after this browser last took an answer of the account (`answeredAt`, in this tab or another)
//   says what the account holds now and always replaces the copy, even with an older date: a restored database or a
//   server clock set back. One sent before may be a slow answer of an older state, which its older date tells; nothing
//   kept is older too, because the API never removes a set.
// - A save (`expected`, the version it replaced) is newer than that version; against any other, its date decides.
function withAnswer(cache, answer, { at, sentAt = null, expected }) {
  if (cache.doc !== null && cache.version !== null && answer.version !== cache.version) {
    const olderDate = answer.version === null || Date.parse(answer.updatedAt) < Date.parse(cache.updatedAt);
    const mayBeLate = sentAt === null ? expected !== cache.version
      : cache.answeredAt !== null && sentAt <= cache.answeredAt;
    if (olderDate && mayBeLate) return cache;
  }
  return { ...cache, version: answer.version, updatedAt: answer.version === null ? null : answer.updatedAt,
    doc: answer.version === null ? EMPTY_LAYER_DOCUMENT : cleanLayerDocument(answer.doc), answeredAt: at };
}

const sameSnapshot = (left, right) => left.status === right.status && left.reason === right.reason
  && left.account === right.account && left.resettable === right.resettable
  && JSON.stringify(left.chosen) === JSON.stringify(right.chosen)
  && JSON.stringify(left.origins) === JSON.stringify(right.origins);

// What «Restablecer» would change (the menus say when it has nothing to do): `screen`, the screen keeps choices of its
// own; `general`, the document keeps any choice, the general set or a screen's (resetting every scope empties both).
const NOTHING_TO_RESET = Object.freeze({ screen: false, general: false });
const GENERAL_TO_RESET = Object.freeze({ screen: false, general: true });
const BOTH_TO_RESET = Object.freeze({ screen: true, general: true });
const keepsChoices = scope => isPlainObject(scope) && Object.keys(scope).length > 0;

function resettableOf(doc, screen) {
  const screens = isPlainObject(doc?.screens) ? doc.screens : NO_CHOICES;
  if (keepsChoices(screens[screen])) return BOTH_TO_RESET;
  return keepsChoices(doc?.general) || Object.values(screens).some(keepsChoices) ? GENERAL_TO_RESET : NOTHING_TO_RESET;
}

/** What a map of no screen reads: nothing chosen and nothing kept (a page that gives its own layers). */
export const NO_LAYER_PREFERENCES = Object.freeze({ screen: null, chosen: NO_CHOICES, origins: NO_CHOICES,
  status: 'memory', reason: null, account: false, scoped: false, resettable: NOTHING_TO_RESET });

/**
 * A store of the layers kept in the account. The app uses one per page (useMapLayerPreferences); tests create their
 * own with:
 * - `adapter`: `{ read(), save({ command, idempotencyKey, keepalive }) }` (by default the API's,
 *   services/mapPreferencesService.js), whose failures mapPreferencesFailure names;
 * - `storage` (by default the browser's `localStorage`), `readAccountId` (by default the session's, a UUID or null),
 *   `now`, `timers` (`setTimeout` and `clearTimeout`), `events` (the window: focus, online, storage, pagehide and the
 *   document's visibilitychange), `newKey` (the Idempotency-Key), `newId` and `timing`.
 * `snapshot(screen)` is `{ screen, chosen, origins, status, reason, account, scoped, resettable }`: the choices the
 * screen applies (`{ [key]: boolean }`), where each comes from (`screen` or `general`), and how they are kept: `memory`,
 * or for the account `loading` (read from the browser's copy, the account not answered yet), `saved`, `saving`,
 * `offline` (no answer), `retrying` (`reason` `server`, `conflict`, repeated ones, or `session`, one that renews itself)
 * or `local` (only in this browser: `reason` `unsupported`, `unauthorized`, `forbidden` or `rejected`); `resettable`
 * says whether «Restablecer» would change anything (`{ screen, general }`: the screen keeps choices of its own; anything
 * is kept at all).
 */
export function createMapLayerPreferencesStore({
  adapter: givenAdapter = null,
  storage: givenStorage,
  readAccountId = currentLayerAccountId,
  now = () => Date.now(),
  timers = globalThis,
  events = typeof window === 'undefined' ? null : window,
  newKey,
  newId = defaultId,
  timing = LAYER_PREFERENCES_TIMING,
} = {}) {
  let adapterInstance = givenAdapter;
  const adapter = () => {
    adapterInstance ??= createRemoteMapPreferencesAdapter();
    return adapterInstance;
  };
  const storage = () => {
    if (givenStorage !== undefined) return givenStorage;
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  };
  const listeners = new Set();
  const snapshots = new Map();
  const memory = new Map();
  let revision = 0;
  let resolved = false;
  let session = null;
  let accountSubscribers = 0;
  let attached = false;
  let disposed = false;
  // The page is closing (pagehide): what was left is already on its way.
  let leaving = false;

  const notify = () => listeners.forEach(listener => listener());
  const emit = () => {
    revision += 1;
    notify();
  };
  const accountIdNow = () => {
    try {
      return readAccountId() ?? null;
    } catch {
      return null;
    }
  };

  // --- The browser's copy -------------------------------------------------------------------------------------------

  function readCache(key) {
    try {
      return parseCache(storage()?.getItem(key));
    } catch {
      return null;
    }
  }

  function writeCache(s) {
    try {
      const store = storage();
      if (!store) throw new Error('No storage.');
      store.setItem(s.key, JSON.stringify(s.cache));
      s.writeFailed = false;
    } catch {
      // A private window or a full storage: this page keeps its copy in memory.
      s.writeFailed = true;
    }
  }

  // The copy as the other tabs left it; a page whose storage refuses to write keeps its own.
  function fresh(s) {
    if (!s.writeFailed) {
      const stored = readCache(s.key);
      if (stored !== null) s.cache = stored;
    }
    return s.cache;
  }

  function update(s, change) {
    s.cache = cleanCache(change(fresh(s))) ?? emptyCache();
    writeCache(s);
  }

  // The browser's choices of before 10 December 2026, carried over once (core/layersMenu.js: legacyLayerDocument).
  function readLegacy() {
    const store = storage();
    const parsed = key => {
      try {
        const text = store?.getItem(key);
        return typeof text === 'string' ? JSON.parse(text) : undefined;
      } catch {
        return undefined;
      }
    };
    const views = {};
    const weather = {};
    let hasViews = false;
    for (const screen of Object.values(MAP_LAYER_SCREENS)) {
      const kept = parsed(`${LAYERS_STORAGE_PREFIX}${screen}`);
      if (kept !== undefined) {
        hasViews = true;
        views[screen] = kept;
      }
      const turnedOn = parsed(`${WEATHER_V1_STORAGE_PREFIX}${screen}`);
      if (turnedOn !== undefined) weather[screen] = turnedOn;
    }
    return legacyLayerDocument({ views, weather, general: readLayerOverrides(store), hasViews });
  }

  function removeLegacy() {
    const store = storage();
    const keys = [LAYERS_V1_STORAGE_KEY, ...Object.values(MAP_LAYER_SCREENS)
      .flatMap(screen => [`${LAYERS_STORAGE_PREFIX}${screen}`, `${WEATHER_V1_STORAGE_PREFIX}${screen}`])];
    for (const key of keys) {
      try {
        store?.removeItem(key);
      } catch {
        // A storage that refuses keeps them; the account's copy says they were carried over, so nothing reads them.
      }
    }
  }

  // --- The account's session ----------------------------------------------------------------------------------------

  function open(id) {
    const key = `${LAYER_CACHE_PREFIX}${id}`;
    const s = {
      id, key, cache: readCache(key) ?? emptyCache(), legacy: null, writeFailed: false, closed: false,
      started: false, stale: false, reading: null, readDirty: false, readPending: false, lastReadAttemptAt: null,
      confirmed: false, mode: 'sync', localReason: null, failure: null, flushTimer: null, inFlight: false,
      outbox: null, conflictRounds: 0, conflictWaits: 0, sessionRetries: 0, idempotencyRetried: false,
      unknownDropped: false, holder: createCommandKeyHolder(newKey), own: new Set(),
    };
    if (s.cache.migratedAt === null) s.legacy = readLegacy();
    return s;
  }

  function close(s) {
    s.closed = true;
    if (s.flushTimer !== null) timers.clearTimeout(s.flushTimer);
    s.flushTimer = null;
    if (s.failure?.timer != null) timers.clearTimeout(s.failure.timer);
  }

  // The session of the account signed in now: a new account opens its own (the other's copy stays for its next sign-in).
  function resolveAccount({ quiet = false } = {}) {
    const id = accountIdNow();
    resolved = true;
    if ((session?.id ?? null) === id) return session;
    if (session) close(session);
    session = id === null || disposed ? null : open(id);
    revision += 1;
    if (!quiet) notify();
    return session;
  }

  const sameAccount = s => !s.closed && accountIdNow() === s.id;

  // What the account's copy is based on: the account's answer, or the browser's choices of before while they wait to
  // be carried over to an account that keeps nothing yet.
  function baseOf(s) {
    const { doc, version, migratedAt } = s.cache;
    if (doc !== null && (version !== null || migratedAt !== null)) return doc;
    return migratedAt === null ? s.legacy ?? EMPTY_LAYER_DOCUMENT : EMPTY_LAYER_DOCUMENT;
  }

  const documentOf = s => s.cache.ops.reduce((doc, op) => applyLayerOperation(doc, op), baseOf(s));

  // The save the copy still needs, or null: nothing is ever sent before the account answered once.
  function commandOf(s) {
    const { doc, version } = s.cache;
    if (doc === null) return null;
    const target = documentOf(s);
    if (sameLayerDocument(target, doc)) return null;
    return Object.freeze({ expectedVersion: version, general: target.general, screens: target.screens });
  }

  // Nothing left to save: the changes the account already holds are dropped, with a save of them that had no answer (the
  // person may have undone it since), and the carry-over is done. Never while a save is in flight.
  function settle(s) {
    s.outbox = null;
    settleConflicts(s);
    if (s.cache.ops.length === 0 && s.cache.migratedAt !== null) return;
    const carrying = s.cache.migratedAt === null;
    update(s, cache => ({ ...cache, ops: [], migratedAt: cache.migratedAt ?? now() }));
    s.own.clear();
    if (carrying) {
      removeLegacy();
      s.legacy = null;
    }
    emit();
  }

  function settleConflicts(s) {
    s.conflictRounds = 0;
    s.conflictWaits = 0;
  }

  function statusOf(s) {
    if (s.mode === 'local') return { status: 'local', reason: s.localReason };
    if (s.failure) return { status: s.failure.reason === 'network' ? 'offline' : 'retrying', reason: s.failure.reason };
    if (!s.confirmed) return { status: 'loading', reason: null };
    if (s.inFlight || s.cache.ops.length > 0 || commandOf(s) !== null) return { status: 'saving', reason: null };
    return { status: 'saved', reason: null };
  }

  // --- Saving -------------------------------------------------------------------------------------------------------

  function schedule(s, delayMs) {
    if (s.closed || s.mode === 'local') return;
    if (s.flushTimer !== null) timers.clearTimeout(s.flushTimer);
    s.flushTimer = timers.setTimeout(() => {
      s.flushTimer = null;
      void flush(s);
    }, Math.max(0, delayMs));
  }

  // When this tab saves what the copy holds: its own changes once the last one waited the debounce; another tab's once
  // they are older than adoptAfterMs (that tab may still be saving them); a carry-over alone at once.
  function scheduleDue(s) {
    if (s.closed || s.mode === 'local' || s.failure || s.inFlight || s.cache.doc === null) return;
    if (commandOf(s) === null) {
      settle(s);
      return;
    }
    const { ops } = s.cache;
    const own = ops.filter(op => s.own.has(op.id)).map(op => op.at);
    const others = ops.filter(op => !s.own.has(op.id)).map(op => op.at);
    let due = ops.length === 0 ? now() : Number.POSITIVE_INFINITY;
    if (own.length > 0) due = Math.max(...own) + timing.debounceMs;
    if (others.length > 0) due = Math.min(due, Math.min(...others) + timing.adoptAfterMs);
    schedule(s, due - now());
  }

  async function flush(s) {
    if (s.flushTimer !== null) {
      timers.clearTimeout(s.flushTimer);
      s.flushTimer = null;
    }
    if (s.closed || s.inFlight || s.mode === 'local' || !sameAccount(s)) return;
    fresh(s);
    if (s.outbox === null) {
      const command = commandOf(s);
      if (command === null) {
        if (s.cache.doc !== null) settle(s);
        return;
      }
      s.outbox = { command, ops: new Set(s.cache.ops.map(op => op.id)) };
    }
    const { command } = s.outbox;
    s.inFlight = true;
    emit();
    let answer;
    try {
      answer = await s.holder.run(SAVE_ACTION, command, idempotencyKey => adapter().save({ command, idempotencyKey }));
    } catch (error) {
      s.inFlight = false;
      saveFailed(s, error);
      return;
    }
    s.inFlight = false;
    // A session closed meanwhile (another account, or the page's store replaced) keeps its copy as it was: the next
    // sign-in of that account reads it again.
    if (!s.closed) saved(s, answer);
  }

  function saved(s, answer) {
    const sent = s.outbox?.ops ?? new Set();
    const expected = s.outbox?.command.expectedVersion;
    s.outbox = null;
    clearFailure(s);
    settleConflicts(s);
    s.sessionRetries = 0;
    s.idempotencyRetried = false;
    s.unknownDropped = false;
    s.confirmed = true;
    const carrying = fresh(s).migratedAt === null;
    update(s, cache => ({ ...withAnswer(cache, answer, { at: now(), expected }),
      ops: cache.ops.filter(op => !sent.has(op.id)), migratedAt: cache.migratedAt ?? now() }));
    for (const id of sent) s.own.delete(id);
    if (carrying) {
      removeLegacy();
      s.legacy = null;
    }
    emit();
    scheduleDue(s);
  }

  function saveFailed(s, error) {
    if (s.closed) return;
    const failure = mapPreferencesFailure(error);
    if (failure === 'aborted') {
      emit();
      return;
    }
    // No answer: the same key and the same body next time.
    if (failure === 'network' || failure === 'server') {
      retryLater(s, failure);
      return;
    }
    s.outbox = null;
    if (failure === 'version_conflict') {
      s.conflictRounds += 1;
      if (s.conflictRounds > timing.conflictRounds) {
        // The next try reads the account first; until a save is taken, each new conflict waits longer.
        s.conflictWaits += 1;
        s.readPending = true;
        retryLater(s, 'conflict', s.conflictWaits);
        return;
      }
      emit();
      void read(s);
      return;
    }
    if (failure === 'idempotency_conflict') {
      if (s.idempotencyRetried) {
        retryLater(s, 'server');
        return;
      }
      // The 409 settled the key (services/commandKeys.js): the next save takes a new one.
      s.idempotencyRetried = true;
      emit();
      void flush(s);
      return;
    }
    if (failure === 'invalid' && !s.unknownDropped) {
      s.unknownDropped = true;
      update(s, cache => (cache.doc === null ? cache : { ...cache, doc: withoutUnknownLayerKeys(cache.doc) }));
      if (s.legacy !== null) s.legacy = withoutUnknownLayerKeys(s.legacy);
      emit();
      void flush(s);
      return;
    }
    if (failure === 'unauthorized' && renewing(s)) return;
    goLocal(s, failure === 'invalid' ? 'rejected' : failure);
  }

  // A 401 while the session is still open: the adapter asked for its renewal (handleUnauthorizedResponse), so the same
  // read or save goes again in a moment; false once the session ended or was refused too many times in a row.
  function renewing(s) {
    if (!sameAccount(s) || s.sessionRetries >= timing.sessionRetries) return false;
    s.sessionRetries += 1;
    retryLater(s, 'session', s.sessionRetries);
    return true;
  }

  function goLocal(s, reason) {
    clearFailure(s);
    s.outbox = null;
    s.mode = 'local';
    s.localReason = reason;
    if (s.flushTimer !== null) timers.clearTimeout(s.flushTimer);
    s.flushTimer = null;
    emit();
  }

  function clearFailure(s) {
    if (s.failure?.timer != null) timers.clearTimeout(s.failure.timer);
    s.failure = null;
  }

  function retryLater(s, reason, attempts = (s.failure?.attempts ?? 0) + 1) {
    if (s.failure?.timer != null) timers.clearTimeout(s.failure.timer);
    const delay = Math.min(timing.retryMaxMs, timing.retryFirstMs * 2 ** (attempts - 1));
    s.failure = { reason, attempts, timer: timers.setTimeout(() => retryNow(s), delay) };
    emit();
  }

  function retryNow(s) {
    if (s.closed || !s.failure) return;
    if (s.failure.timer != null) timers.clearTimeout(s.failure.timer);
    s.failure = { ...s.failure, timer: null };
    if (s.readPending || s.cache.doc === null) void read(s);
    else void flush(s);
  }

  // --- Reading ------------------------------------------------------------------------------------------------------

  async function read(s) {
    if (s.closed) return undefined;
    if (s.reading) {
      s.readDirty = true;
      return s.reading;
    }
    if (!sameAccount(s)) return undefined;
    s.reading = (async () => {
      let failed = false;
      do {
        s.readDirty = false;
        const sentAt = now();
        s.lastReadAttemptAt = sentAt;
        try {
          const answer = await adapter().read();
          if (s.closed) return;
          readDone(s, answer, sentAt);
        } catch (error) {
          if (s.closed) return;
          failed = true;
          readFailed(s, error);
        }
      } while (!failed && s.readDirty && !s.closed);
    })();
    try {
      await s.reading;
    } finally {
      s.reading = null;
    }
    scheduleDue(s);
    return undefined;
  }

  function readDone(s, answer, sentAt) {
    s.readPending = false;
    s.confirmed = true;
    s.sessionRetries = 0;
    clearFailure(s);
    // A save that had no answer is not sent as it was: this read says whether the account took it, and the next save is
    // what the copy still needs now (the same one keeps its key, services/commandKeys.js).
    if (!s.inFlight) s.outbox = null;
    if (s.mode === 'local') {
      // The account answers again: the next save may try each way out once more.
      s.mode = 'sync';
      s.localReason = null;
      s.idempotencyRetried = false;
      s.unknownDropped = false;
    }
    const carrying = fresh(s).migratedAt === null;
    update(s, cache => {
      const next = { ...withAnswer(cache, answer, { at: now(), sentAt }), readAt: now() };
      // An account that already keeps layers wins over the browser's choices of before.
      return next.migratedAt === null && next.version !== null ? { ...next, migratedAt: now() } : next;
    });
    if (carrying && s.cache.migratedAt !== null) {
      removeLegacy();
      s.legacy = null;
    }
    emit();
  }

  function readFailed(s, error) {
    const failure = mapPreferencesFailure(error);
    if (failure === 'aborted') return;
    if (failure === 'unauthorized') {
      s.readPending = true;
      if (renewing(s)) return;
    }
    if (failure === 'unsupported' || failure === 'unauthorized' || failure === 'forbidden') {
      goLocal(s, failure);
      return;
    }
    s.readPending = true;
    retryLater(s, failure === 'network' ? 'network' : 'server');
  }

  // --- The page's events --------------------------------------------------------------------------------------------

  // A session the API refused (401) is renewed or signed in again without a new page: the account is read again as soon
  // as a map comes back (the screen after a new sign-in) or the tab does, not five minutes later.
  const refused = s => s.mode === 'local' && s.localReason === 'unauthorized';

  function onFocus() {
    leaving = false;
    const s = resolveAccount();
    if (!s || s.closed) return;
    if (s.failure) {
      retryNow(s);
      return;
    }
    const lastRead = Math.max(s.cache.readAt ?? 0, s.lastReadAttemptAt ?? 0);
    if (!refused(s) && now() - lastRead < timing.focusReadAfterMs) return;
    if (s.reading) return;
    if (accountSubscribers > 0) void read(s);
    else s.stale = true;
  }

  function onOnline() {
    if (session?.failure) retryNow(session);
  }

  // A tab that hides may not come back: its own changes are saved now, while the page still runs, not after the wait.
  function onVisibility() {
    const visibility = events?.document?.visibilityState;
    if (visibility === 'visible') onFocus();
    const s = session;
    if (visibility !== 'hidden' || leaving || !s || s.flushTimer === null || s.failure) return;
    if (s.cache.ops.some(op => s.own.has(op.id))) void flush(s);
  }

  // Another tab changed the copy: it applies here, and its changes are saved here if that tab leaves them unsaved.
  function onStorage(event) {
    const s = session;
    if (!s || s.closed || s.writeFailed || event?.key !== s.key) return;
    const stored = readCache(s.key);
    if (stored === null) return;
    s.cache = stored;
    if (stored.migratedAt !== null) s.legacy = null;
    emit();
    scheduleDue(s);
  }

  // A closing page sends what is left with keepalive (the same key and body as the save it would have sent): what the copy
  // needs now, never an older save without an answer, whose version tells the API which came first. The copy keeps the
  // changes until the account has them.
  function onPageHide() {
    leaving = true;
    const s = session;
    if (!s || s.mode === 'local' || !sameAccount(s)) return;
    fresh(s);
    const command = commandOf(s);
    if (command === null) return;
    const idempotencyKey = s.holder.keyFor(SAVE_ACTION, command);
    try {
      Promise.resolve(adapter().save({ command, idempotencyKey, keepalive: true })).catch(() => {});
    } catch {
      // The next page saves it.
    }
  }

  function attach() {
    if (attached || !events) return;
    attached = true;
    events.addEventListener('focus', onFocus);
    events.addEventListener('online', onOnline);
    events.addEventListener('storage', onStorage);
    events.addEventListener('pagehide', onPageHide);
    events.document?.addEventListener('visibilitychange', onVisibility);
  }

  function detach() {
    if (!attached || !events) return;
    attached = false;
    events.removeEventListener('focus', onFocus);
    events.removeEventListener('online', onOnline);
    events.removeEventListener('storage', onStorage);
    events.removeEventListener('pagehide', onPageHide);
    events.document?.removeEventListener('visibilitychange', onVisibility);
  }

  // --- Changes ------------------------------------------------------------------------------------------------------

  const memoryGroup = screen => (isAccountScreen(screen) ? 'account' : screen);
  const memoryScreens = screen => (isAccountScreen(screen) ? ACCOUNT_LAYER_SCREENS : [screen]);

  function change(screen, operation) {
    if (disposed || !isScreen(screen)) return;
    const s = isAccountScreen(screen) ? resolveAccount() : null;
    if (s === null) {
      const group = memoryGroup(screen);
      const screens = memoryScreens(screen);
      const before = memory.get(group) ?? EMPTY_LAYER_DOCUMENT;
      const after = applyLayerOperation(before, operation, screens);
      if (sameLayerDocument(after, before, screens)) return;
      memory.set(group, after);
      emit();
      return;
    }
    fresh(s);
    const before = documentOf(s);
    if (sameLayerDocument(applyLayerOperation(before, operation), before)) return;
    const op = freezeOperation({ id: newId(), at: now(), ...operation });
    update(s, cache => ({ ...cache, ops: compact([...cache.ops, op]) }));
    s.own.add(op.id);
    emit();
    if (!s.failure && !s.inFlight) schedule(s, timing.debounceMs);
  }

  function snapshotOf(screen) {
    const account = isAccountScreen(screen) ? session : null;
    const doc = account ? documentOf(account) : memory.get(memoryGroup(screen)) ?? EMPTY_LAYER_DOCUMENT;
    const { status, reason } = account ? statusOf(account) : { status: 'memory', reason: null };
    return Object.freeze({ screen, chosen: layerChoicesOf(doc, screen), origins: layerOriginsOf(doc, screen), status,
      reason, account: account !== null, scoped: isAccountScreen(screen), resettable: resettableOf(doc, screen) });
  }

  return Object.freeze({
    /** The choices `screen` applies and how they are kept; the same object while nothing changes. */
    snapshot(screen) {
      if (!isScreen(screen)) return NO_LAYER_PREFERENCES;
      if (!resolved) resolveAccount({ quiet: true });
      const cached = snapshots.get(screen);
      if (cached?.revision === revision) return cached.value;
      const next = snapshotOf(screen);
      const value = cached && sameSnapshot(cached.value, next) ? cached.value : next;
      snapshots.set(screen, { revision, value });
      return value;
    },
    /**
     * Calls `listener` after every change; a screen of the account starts reading it (once per page, again when an
     * announcement or a focus found it stale, and when the API had refused the session). Returns the function that
     * stops it.
     */
    subscribe(screen, listener) {
      listeners.add(listener);
      const counted = isAccountScreen(screen);
      if (counted) {
        accountSubscribers += 1;
        const s = disposed ? null : resolveAccount();
        if (s) {
          attach();
          if (!s.started || s.stale || (refused(s) && !s.reading)) {
            s.started = true;
            s.stale = false;
            void read(s);
          }
        }
      }
      return () => {
        listeners.delete(listener);
        if (counted) accountSubscribers -= 1;
      };
    },
    /** Turns `key` on or off for `screen` (`scope` 'screen') or for every screen (`scope` 'general'). */
    set(screen, scope, key, on) {
      if (!LAYER_SCOPES.includes(scope) || !isChosenLayerKey(key)) return;
      change(screen, { kind: 'set', scope, ...(scope === 'screen' ? { screen } : {}), key, on: Boolean(on) });
    },
    /** «Restablecer»: empties the screen's own choices (`scope` 'screen') or every choice (`scope` 'general'). */
    reset(screen, scope) {
      if (!LAYER_SCOPES.includes(scope)) return;
      change(screen, { kind: 'reset', scope, ...(scope === 'screen' ? { screen } : {}) });
    },
    /** The account announced a change (`account_preferences`): read it again, now or when a map next needs it. */
    refresh() {
      if (disposed) return;
      const s = resolveAccount();
      if (!s) return;
      if (accountSubscribers > 0 && s.started) void read(s);
      else s.stale = true;
    },
    /** Stops every timer and listener. */
    dispose() {
      disposed = true;
      if (session) close(session);
      detach();
    },
  });
}

let pageStore = null;
const store = () => {
  pageStore ??= createMapLayerPreferencesStore();
  return pageStore;
};

/** The choices `screen` applies now and how they are kept (createMapLayerPreferencesStore: snapshot). */
export const readMapLayerPreferences = screen => store().snapshot(screen);

/** Calls `listener` after every change of the layers; returns the function that stops it. */
export const subscribeMapLayerPreferences = (screen, listener) => store().subscribe(screen, listener);

/** Turns `key` on or off for `screen` or (`scope` 'general') for every screen. */
export const setMapLayerPreference = (screen, scope, key, on) => store().set(screen, scope, key, on);

/** «Restablecer» the screen's own choices or (`scope` 'general') every choice. */
export const resetMapLayerPreferences = (screen, scope) => store().reset(screen, scope);

/**
 * The account-change feed announced `account_preferences` (OccShellProvider): the layers are read again, at once while
 * a map shows them, else when one next does. Before any map read them there is nothing to refresh.
 */
export function refreshMapLayerPreferences() {
  pageStore?.refresh();
}

const serverSnapshots = new Map();
function serverSnapshotOf(screen) {
  if (!isScreen(screen)) return NO_LAYER_PREFERENCES;
  if (!serverSnapshots.has(screen)) {
    serverSnapshots.set(screen, Object.freeze({ ...NO_LAYER_PREFERENCES, screen,
      status: isAccountScreen(screen) ? 'loading' : 'memory', scoped: isAccountScreen(screen) }));
  }
  return serverSnapshots.get(screen);
}

const doNothing = () => {};

/**
 * The layers `screen` keeps, for a map or a route: `{ screen, chosen, origins, status, reason, account, scoped,
 * resettable, set(scope, key, on), reset(scope) }` (createMapLayerPreferencesStore: snapshot). A `null` screen keeps
 * nothing and changes nothing (a map whose page gives its own layers). The server render has nothing chosen.
 */
export function useMapLayerPreferences(screen) {
  const named = isScreen(screen) ? screen : null;
  const subscribe = useCallback(listener => (named === null ? doNothing : subscribeMapLayerPreferences(named, listener)),
    [named]);
  const getSnapshot = useCallback(() => (named === null ? NO_LAYER_PREFERENCES : readMapLayerPreferences(named)), [named]);
  const getServerSnapshot = useCallback(() => serverSnapshotOf(named), [named]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const set = useCallback((scope, key, on) => {
    if (named !== null) setMapLayerPreference(named, scope, key, on);
  }, [named]);
  const reset = useCallback(scope => {
    if (named !== null) resetMapLayerPreferences(named, scope);
  }, [named]);
  return useMemo(() => Object.freeze({ ...snapshot, set, reset }), [snapshot, set, reset]);
}

/**
 * Replaces the page's store (tests): with `options`, one created with them (createMapLayerPreferencesStore); without,
 * the default one is created again when next used. The browser's copies and its entries of before are removed.
 */
export function resetMapLayerPreferencesForTests(options) {
  pageStore?.dispose();
  pageStore = options === undefined ? null : createMapLayerPreferencesStore(options);
  try {
    const local = globalThis.localStorage;
    const keys = [];
    for (let index = 0; index < (local?.length ?? 0); index += 1) keys.push(local.key(index));
    for (const key of keys) {
      if (typeof key === 'string' && (key.startsWith(LAYER_CACHE_PREFIX) || key.startsWith(LAYERS_STORAGE_PREFIX)
        || key.startsWith(WEATHER_V1_STORAGE_PREFIX) || key === LAYERS_V1_STORAGE_KEY)) local.removeItem(key);
    }
  } catch {
    // Nothing is kept where storage is refused.
  }
}
