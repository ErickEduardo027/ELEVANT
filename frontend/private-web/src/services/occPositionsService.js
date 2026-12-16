import { normalizedTurnaroundReason } from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { KEYED_WRITE_UNCONFIRMED } from './failedWrites';
import { placementReasons } from './occFlightFeedService';
import { isServerFailure, problemMessage, uncertainServerError } from './problemMessages';

function client() {
  return createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });
}

/**
 * Spanish explanation of each Problem Details code of the positions map: the arrival and its correction (3-N08), the
 * aircraft type seen on arrival (3-B) and the stand commands with their version and key (3-N10). The server title is
 * never shown; a code this map does not list falls back to the shared messages by status.
 */
export const POSITION_PROBLEM_MESSAGES = Object.freeze({
  invalid_position_request: 'Revisa los datos: la matrícula (por ejemplo HI1055) y una hora de llegada que no sea futura.',
  reason_required: 'Indica el motivo de la corrección (entre 5 y 500 caracteres).',
  arrival_locked: 'La llegada ya no se puede registrar ni corregir: la operación ya se entregó a OCC.',
  aircraft_type_unavailable: 'El tipo de avión ya no está disponible. Elige otro.',
  aircraft_type_locked: 'El tipo de avión ya no se puede cambiar: la operación ya se entregó a OCC.',
  stand_unavailable: 'La posición está ocupada o reservada en ese horario. Elige otra o libérala primero.',
  turnaround_closed: 'El vuelo ya está cerrado, cancelado o desviado.',
  version_conflict: 'El vuelo cambió mientras lo revisabas. Se actualizó; revisa e intenta de nuevo.',
  idempotency_conflict: 'Ese envío ya se usó con otros datos. Se actualizó; intenta de nuevo.',
  expected_version_required: 'Actualiza el vuelo antes de guardar los cambios.',
  not_found: 'La operación o la posición ya no está disponible.',
});

const FORBIDDEN = 'Tu acceso no permite registrar llegadas ni asignar posiciones.';
const READ_FALLBACK = 'No se pudieron leer las posiciones. Revisa la conexión e intenta de nuevo.';
const INVALID_LOCATION = 'La ubicación no es válida: elige un punto dentro del mapa.';
// No key travels with a location: placing the stand again at the same point leaves it as the first time would.
const LOCATION_UNCONFIRMED = 'No se pudo confirmar el cambio de la ubicación. Puedes repetirlo: el resultado es el mismo.';
const VERSION_FORBIDDEN = 'Tu acceso no permite consultar este vuelo: no puedes registrar su llegada ni cambiar su posición.';
const VERSION_FALLBACK = 'No se pudo consultar la versión del vuelo. Revisa la conexión e intenta de nuevo.';

/**
 * Why the version of a flight could not be read (3-N10), in Spanish: until it is read, the positions map offers no
 * command for that flight. An expired session, a missing permission or a flight that is gone say so, a 5xx says the
 * server failed, with the reference for support (10-dic), and any other failure (the network, an unreadable answer) is
 * one the screen retries. The server title is never shown.
 */
export function positionVersionMessage(error) {
  if (error?.status === 401 || isServerFailure(error))
    return problemMessage({ status: error.status, traceId: error.traceId }, {}, { register: 'tu' });
  switch (error?.status) {
    case 403: return VERSION_FORBIDDEN;
    case 404: return POSITION_PROBLEM_MESSAGES.not_found;
    default: return VERSION_FALLBACK;
  }
}

const refusal = () => Object.assign(new Error('invalid_position_request'), { status: 400, code: 'invalid_position_request' });
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = value => typeof value === 'string' && ID.test(value) && !/^[0-]+$/.test(value);
// An ISO date-time with its offset, as the screen's `toISOString` writes it.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2})$/i;
const isInstant = value => typeof value === 'string' && INSTANT.test(value) && !Number.isNaN(Date.parse(value));
const within = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;

/**
 * What the shared client refuses of a positions command, checked before sending it (10-dic): the client refuses a body with
 * a TypeError and so does fetch when no answer comes, so once these passed, the TypeError of the call is the lost answer
 * and the intent keeps its key. The client does not export these checks (recordOccArrival, assignOccStand and
 * locateOccStand in packages/api-client/src/client.ts), so the same rules are written here.
 */
function checkedArrival({ aircraftRegistration, arrivedAt, aircraftTypeId, reason }) {
  const registration = typeof aircraftRegistration === 'string' ? aircraftRegistration.trim().toUpperCase() : '';
  if (!/^[A-Z0-9-]{2,10}$/.test(registration) || (arrivedAt !== null && !isInstant(arrivedAt))
    || (aircraftTypeId !== null && !isId(aircraftTypeId))) throw refusal();
  if (reason === null) return;
  try { normalizedTurnaroundReason(reason); } catch { throw refusal(); }
}

function checkedStand({ standId, reason }) {
  if (!isId(standId) || (typeof reason === 'string' && reason.trim().length > 500)) throw refusal();
}

function checkedLocation({ latitude, longitude }) {
  const cleared = latitude === null && longitude === null;
  if (!cleared && !(within(latitude, 90) && within(longitude, 180))) throw refusal();
}

/**
 * The error a positions screen shows: its Spanish message by code, keeping the status, the code and the rules of the
 * ElevantApiError so the screen decides whether to re-read (409, 412, 428) before a new intent. An answer that never
 * came has no status and says `fallback`. A `command` the server failed (5xx) says it too, because nobody knows whether
 * it was saved, with the reference for support (10-dic).
 */
export function translatePositionError(error, fallback = READ_FALLBACK, { command = false } = {}) {
  if (error?.name === 'AbortError') return error;
  if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
  const status = Number.isInteger(error?.status) ? error.status : null;
  const code = typeof error?.code === 'string' ? error.code : null;
  const reasons = Array.isArray(error?.reasons) ? [...error.reasons] : [];
  // A combined-stand rule (ADR-0030) explains itself: 9A anula la 10, solo fuselaje estrecho, etc.
  const rules = code === 'stand_unavailable' || (!code && status === 409) ? placementReasons(error) : [];
  const message = rules.length ? rules.join(' ')
    : problemMessage(error, POSITION_PROBLEM_MESSAGES, { register: 'tu', forbidden: FORBIDDEN, fallback,
      ...(command && { serverError: uncertainServerError(fallback, { register: 'tu' }) }) });
  return Object.assign(new Error(message), { status, code, reasons });
}

/** The server says the flight moved: the screen re-reads it before a new intent. */
export const isStalePosition = error => error?.status === 409 || error?.status === 412 || error?.status === 428;

async function guarded(request, fallback, options) {
  try { return await request(); } catch (error) { throw translatePositionError(error, fallback, options); }
}

/** An arrival or a stand command, always with its key (commandHeaders): a retry of the same intent is not applied twice. */
const sent = request => guarded(request, KEYED_WRITE_UNCONFIRMED, { command: true });

/**
 * The headers of a positions command (3-N10): the intent's Idempotency-Key and the ETag of the flight's version on
 * screen, always together. Without them nothing is sent: the screen reads the flight first (428, like the server), so a
 * retry never repeats an arrival or a stand change and a stale version is never missed. The server still accepts the
 * older screens that send neither (expand).
 */
function commandHeaders({ ifMatch = null, idempotencyKey = null } = {}) {
  if (!ifMatch || !idempotencyKey) {
    throw Object.assign(new Error(POSITION_PROBLEM_MESSAGES.expected_version_required),
      { status: 428, code: 'expected_version_required', reasons: [] });
  }
  return { ifMatch, idempotencyKey };
}

/**
 * The positions board of a station's date with each stand's coverage windows (N26), so the maps tell who covers a stand
 * now instead of reading the names of the day as «now». An API that does not know the windows answers without them.
 */
export const loadOccPositions = (stationId, date, { signal } = {}) =>
  guarded(() => client().getOccPositions(stationId, date, { signal, includeCoverage: true, includeAgents: true }), READ_FALLBACK);

/**
 * Records the arrival (3-N08): the registration, the actual time in UTC (the screen converts it from the station's
 * local time; null is «now»), the aircraft type seen (3-B, optional) and, to correct a recorded arrival, the reason.
 */
export const recordOccArrival = (turnaroundId, { aircraftRegistration, arrivedAt = null, aircraftTypeId = null,
  reason = null }, headers) =>
  sent(() => {
    const command = { aircraftRegistration, arrivedAt, aircraftTypeId, reason };
    const intent = commandHeaders(headers);
    checkedArrival(command);
    return client().recordOccArrival(turnaroundId, command, intent);
  });

export const assignOccStand = (turnaroundId, standId, reason = null, headers) =>
  sent(() => {
    const intent = commandHeaders(headers);
    checkedStand({ standId, reason });
    return client().assignOccStand(turnaroundId, { standId, reason }, intent);
  });

export const releaseOccStand = (turnaroundId, headers) =>
  sent(() => client().releaseOccStand(turnaroundId, commandHeaders(headers)));

async function located(request) {
  try { return await request(); } catch (error) {
    const translated = translatePositionError(error, LOCATION_UNCONFIRMED, { command: true });
    if (translated.status === 403) translated.message = 'Tu acceso no permite ubicar posiciones en el mapa.';
    if (translated.status === 400) translated.message = INVALID_LOCATION;
    throw translated;
  }
}

/** Places a stand (WGS84) or clears it with null coordinates (ADR-0027). */
export const locateOccStand = (standId, latitude, longitude, operationDate) =>
  located(() => {
    checkedLocation({ latitude, longitude });
    return client().locateOccStand(standId, { latitude, longitude, operationDate });
  });
