// The account's layers in the visual suite (Capas en la cuenta, 10 December 2026): GET and PUT
// api/v1/me/preferences/occ-map-layers answered as the API answers them (AccountPreferencesController and
// EfAccountPreferencesStore, lane L5), for the synthetic OCC account of fixtures/occApi.mjs. One server per test, shared
// by every page and browser context of that test, so a second context of the same account reads what the first saved,
// as two computers of one person would. Without it the isolation answers these paths with its Problem Details 404, as
// an API from before the layers were kept, and the web keeps the layers in the browser only («Solo en este navegador»).
//
// - GET answers `{ general, screens, version, updatedAt }`: nothing chosen and no version nor date until the first save.
// - PUT replaces the whole set. It needs an Idempotency-Key (a UUID) and the version read (`expectedVersion`, null
//   before the first save): another version is a 409 `version_conflict`; the same key again answers the first answer
//   when the body is the same and a 409 `idempotency_conflict` when it is not; a set the rules refuse is a 400
//   `invalid_preferences` with its `reasons`, and a body that is not one a 400 without a code. A set equal to the saved
//   one keeps its version and date.
// - Every answer carries Cache-Control no-store.
// `reads` counts the GETs and `saves` lists every PUT (`{ idempotencyKey, body, status }`), so a spec can say what the
// page sent; `set` is what the account keeps now.

/** The path of the account's layers. */
export const LAYER_PREFERENCES_PATH = '/api/v1/me/preferences/occ-map-layers';

/** The screens the account keeps layers for, in ordinal order (@elevant/api-client: OCC_MAP_LAYER_SCREENS). */
export const LAYER_PREFERENCE_SCREENS = Object.freeze(['monitoreo', 'panorama', 'planificacion', 'posiciones']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LAYER_KEY = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){0,3}$/;
const MAX_PER_SCOPE = 48;
const NO_STORE = Object.freeze({ 'cache-control': 'no-store' });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// A version as the API writes one: the row's rowversion, eight bytes in base64.
const versionOf = n => Buffer.from([0, 0, 0, 0, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
  .toString('base64');

// The section of RFC 9110 each refusal names, as ASP.NET writes it.
const SECTIONS = Object.freeze({ 400: 1, 405: 6, 409: 10 });
const problem = (status, title, extra = {}) => ({ status, headers: NO_STORE,
  json: { type: `https://tools.ietf.org/html/rfc9110#section-15.5.${SECTIONS[status]}`, title, status, ...extra } });

// One scope with its keys in ordinal order, or the reason it breaks the rules (null when it is not a scope at all).
function scopeOf(value) {
  if (!isRecord(value)) return null;
  if (!Object.values(value).every(on => typeof on === 'boolean')) return null;
  const keys = Object.keys(value).sort();
  if (keys.some(key => key.length > 40 || !LAYER_KEY.test(key))) return { reason: 'invalid_layer_key' };
  if (keys.length > MAX_PER_SCOPE) return { reason: 'too_many_layers' };
  return { scope: Object.fromEntries(keys.map(key => [key, value[key]])) };
}

// The canonical set of a PUT body, or the answer that refuses it.
function canonicalSet(body) {
  if (!isRecord(body) || Object.keys(body).some(key => !['expectedVersion', 'general', 'screens'].includes(key))
    || !isRecord(body.screens) || Object.keys(body.screens).some(screen => !LAYER_PREFERENCE_SCREENS.includes(screen))) {
    return { refused: problem(400, 'One or more validation errors occurred.') };
  }
  const reasons = new Set();
  const expectedVersion = body.expectedVersion ?? null;
  if (expectedVersion !== null && (typeof expectedVersion !== 'string' || expectedVersion.length > 64)) {
    reasons.add('invalid_expected_version');
  }
  const general = scopeOf(body.general);
  const screens = {};
  if (general === null) return { refused: problem(400, 'One or more validation errors occurred.') };
  if (general.reason) reasons.add(general.reason);
  for (const screen of LAYER_PREFERENCE_SCREENS) {
    if (body.screens[screen] === null || body.screens[screen] === undefined) continue;
    const scope = scopeOf(body.screens[screen]);
    if (scope === null) return { refused: problem(400, 'One or more validation errors occurred.') };
    if (scope.reason) reasons.add(scope.reason);
    else if (Object.keys(scope.scope).length > 0) screens[screen] = scope.scope;
  }
  if (reasons.size > 0) {
    return { refused: problem(400, 'Las capas no cumplen las reglas.', { code: 'invalid_preferences',
      reasons: [...reasons] }) };
  }
  return { expectedVersion, general: general.scope, screens };
}

/** The account's layers on the stub API (see above). `now` gives the instant of each save. */
export function createLayerPreferencesServer({ now = () => Date.now() } = {}) {
  let saved = 0;
  const receipts = new Map();
  const server = { reads: 0, saves: [], set: null };

  const answer = () => (server.set === null
    ? { general: {}, screens: {}, version: null, updatedAt: null }
    : structuredClone(server.set));

  server.handle = (request, url) => {
    if (url.pathname !== LAYER_PREFERENCES_PATH) return null;
    const method = request.method();
    if (method === 'GET') {
      server.reads += 1;
      return { status: 200, json: answer(), headers: NO_STORE };
    }
    if (method !== 'PUT') return problem(405, 'Method Not Allowed');
    const idempotencyKey = request.headers()['idempotency-key'] ?? null;
    let body = null;
    try {
      body = JSON.parse(request.postData() ?? '');
    } catch {
      body = null;
    }
    const entry = { idempotencyKey, body, status: 0 };
    server.saves.push(entry);
    const settle = result => {
      entry.status = result.status;
      return result;
    };
    if (typeof idempotencyKey !== 'string' || !UUID.test(idempotencyKey)) {
      return settle(problem(400, 'One or more validation errors occurred.'));
    }
    const set = canonicalSet(body);
    if (set.refused) return settle(set.refused);
    const sent = JSON.stringify(set);
    const receipt = receipts.get(idempotencyKey);
    if (receipt) {
      return settle(receipt.sent === sent ? { status: 200, json: structuredClone(receipt.answer), headers: NO_STORE }
        : problem(409, 'La clave de idempotencia ya se usó con otro cuerpo.', { code: 'idempotency_conflict' }));
    }
    if (set.expectedVersion !== (server.set?.version ?? null)) {
      return settle(problem(409, 'Las capas cambiaron desde que se leyeron.', { code: 'version_conflict' }));
    }
    const same = server.set !== null && JSON.stringify({ general: server.set.general, screens: server.set.screens })
      === JSON.stringify({ general: set.general, screens: set.screens });
    if (!same) {
      saved += 1;
      server.set = { general: set.general, screens: set.screens, version: versionOf(saved),
        updatedAt: new Date(now()).toISOString() };
    }
    const result = answer();
    receipts.set(idempotencyKey, { sent, answer: result });
    return settle({ status: 200, json: result, headers: NO_STORE });
  };
  return server;
}

/** The handler of a screen's stub API (`base`, support/isolate.mjs) with the account's layers of `server` in front. */
export function layerPreferencesHandler(server, base = null) {
  return (request, url) => server.handle(request, url) ?? base?.(request, url) ?? null;
}
