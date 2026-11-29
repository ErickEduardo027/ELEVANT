import { normalizeStandCode } from '../../../services/standCodes';
import { haversineM, pointInPolygon } from '../airport/geo';

// «Ocupado · obs.» (owner decision of 2026-11-28 on POS-01): a stand without a live OCC visit, where the live air picture
// shows an aircraft parked in its box. It is what ADS-B sees, never an assignment: the stand model (standModel.js:
// deriveDisplayStatus) reads it only for a stand without a visit, so any OCC assignment wins over it. Computed on the
// screen from what it already reads (the stands placed on the airport layout and the aircraft of the map situation):
// no endpoint and no request of its own. Pure: stands/useStandObservations.js keeps the previous reading between two
// reads of the picture.
//
// Every stand reads what ADS-B sees, the assigned ones too (fix of 2026-11-28): the board keeps a visit on its stand
// after push-back until OCC presses «Liberar», and deriveDisplayStatus already draws such a stand «Libre», so leaving
// out the stands with a visit hid an aircraft parked later on any stand that served a flight earlier in the day. The
// aircraft stays on its nearest stand, so an assigned stand does not lend it to an overlapping neighbour, and the
// stand model ignores the reading while that stand shows a live visit: the OCC assignment still wins.
//
// A stand starts to read an aircraft when that aircraft stands still (under 2 kt) on the ground inside its box, so a
// taxiing aircraft that crosses a box never marks it. It keeps reading it while that aircraft is inside the box at any
// speed, and for OBSERVATION_HOLD_MS once it left the box or the picture, so an aircraft pushing back, a position that
// jitters on the edge of the box or a read without it does not make the stand flicker.

/** Below this ground speed (2 kt) an aircraft stands still: ADS-B speed on the ground is noise under it. */
export const OBSERVED_STILL_BELOW_MS = (2 * 1852) / 3600;
/** How long a stand keeps reading an aircraft once it left the box or the picture (the hysteresis). */
export const OBSERVATION_HOLD_MS = 30 * 1000;

const EMPTY = Object.freeze(new Map());
/** The reading before any read: no stand reads an aircraft. */
export const NO_OBSERVATIONS = Object.freeze({ entries: EMPTY, observed: EMPTY, key: '' });

const finite = value => typeof value === 'number' && Number.isFinite(value);
const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const codeOf = stand => normalizeStandCode(stand?.id ?? stand?.code);
const isStill = item => !(finite(item?.gsMs) && item.gsMs >= OBSERVED_STILL_BELOW_MS);

// An aircraft the picture sees on the ground: a live or stale fix (never a position estimated from the schedule), drawn
// on the map (not hidden inside a stand an ELEVANT aircraft holds) and with a position.
const isSeenOnGround = item => item != null && typeof item === 'object' && typeof item.id === 'string'
  && (item.quality === 'live' || item.quality === 'stale') && item.onGround === true && item.hiddenInStand !== true
  && finite(item.lon) && finite(item.lat);

// The instant of a reading: the picture's time, as each aircraft carries it (its position instant plus its age).
function readingTime(aircraft) {
  let at = null;
  for (const item of aircraft) {
    if (!finite(item?.positionAt)) continue;
    const time = item.positionAt + (finite(item.ageS) ? item.ageS * 1000 : 0);
    if (at === null || time > at) at = time;
  }
  return at;
}

// The stands an aircraft at `point` is inside, with how far it is from each centre.
function standsAround(point, boxes) {
  const inside = [];
  for (const box of boxes) {
    if (!pointInPolygon(point, box.polygon)) continue;
    inside.push({ box, distanceM: Array.isArray(box.center) ? haversineM(point, box.center) : Infinity });
  }
  return inside;
}

const observationOf = (item, since) => Object.freeze({
  aircraftId: item.id,
  hex: text(item.hex)?.toUpperCase() ?? null,
  callsign: text(item.callsign),
  flightNumber: text(item.flightNumber),
  registration: text(item.registration)?.toUpperCase() ?? null,
  typeIcao: text(item.typeIcao)?.toUpperCase() ?? null,
  since,
});

/**
 * What a stand that reads «Ocupado · obs.» calls the aircraft ADS-B sees on it (`display.observed`): its flight or
 * callsign, its registration and its type, «AA1619 · N123AA · A321», each when known; its ADS-B address when nothing
 * else names it; null without any.
 */
export function observedAircraftName(observed) {
  if (observed === null || typeof observed !== 'object') return null;
  const name = observed.flightNumber ?? observed.callsign ?? null;
  const parts = [name, observed.registration !== name ? observed.registration : null, observed.typeIcao]
    .filter(Boolean);
  if (parts.length === 0) return observed.hex ?? null;
  return parts.join(' · ');
}

const keyOf = observed => [...observed.entries()].map(([code, item]) => [code, item.aircraftId, item.callsign,
  item.flightNumber, item.registration, item.typeIcao, item.since].join('|')).sort().join('/');

/**
 * The next reading of the stands from `previous` (the last one, NO_OBSERVATIONS at first): `{ entries, observed, key }`.
 * `stands` are the stands of a screen placed on the airport layout (standModel.js: attachStandGeometry, a `geometry`
 * with its `polygon` and `center`), `aircraft` the aircraft of the map situation (traffic/situationModel.js:
 * buildSituation), `nowMs` the instant of the reading (by default the picture's, from its aircraft).
 * - An aircraft is read on one stand at most: among the stands whose box holds it, the one whose centre is nearest,
 *   assigned or not. The stand model (deriveDisplayStatus) shows the reading only on a stand without a live visit.
 * - `observed` maps the normalized code of each stand that reads an aircraft to `{ aircraftId, hex, callsign,
 *   flightNumber, registration, typeIcao, since }`, `since` the instant it was first read there. It keeps its identity
 *   while none of that changes, so the stands and the map write nothing between two reads of the same parking.
 * Without stands or aircraft nothing is read (an empty picture says nothing is parked).
 */
export function nextStandObservations(previous = NO_OBSERVATIONS, { stands = [], aircraft = [], nowMs } = {}) {
  const before = previous ?? NO_OBSERVATIONS;
  const list = Array.isArray(aircraft) ? aircraft.filter(isSeenOnGround) : [];
  const boxes = (Array.isArray(stands) ? stands : [])
    .filter(stand => stand !== null && typeof stand === 'object' && Array.isArray(stand.geometry?.polygon))
    .map(stand => ({ code: codeOf(stand), polygon: stand.geometry.polygon, center: stand.geometry.center }))
    .filter(box => box.code !== '');
  const now = finite(nowMs) ? nowMs : readingTime(Array.isArray(aircraft) ? aircraft : []);
  if (boxes.length === 0 || now === null) return before.observed.size === 0 ? before : NO_OBSERVATIONS;

  // Where each aircraft is: the nearest stand whose box holds it, whether OCC assigned that stand a visit or not.
  const at = new Map();
  for (const item of list) {
    const around = standsAround([item.lon, item.lat], boxes);
    if (around.length === 0) continue;
    around.sort((first, second) => first.distanceM - second.distanceM || first.box.code.localeCompare(second.box.code));
    const code = around[0].box.code;
    if (!at.has(code)) at.set(code, []);
    at.get(code).push(item);
  }

  const entries = new Map();
  for (const box of boxes) {
    const held = before.entries.get(box.code) ?? null;
    const here = at.get(box.code) ?? [];
    // The aircraft it read, still inside the box at any speed: it keeps reading it, since the same instant.
    const same = held === null ? null : here.find(item => item.id === held.aircraftId) ?? null;
    if (same !== null) {
      entries.set(box.code, { ...observationOf(same, held.since), lastSeenAt: now });
      continue;
    }
    // The aircraft it read left the box or the picture: the stand keeps it for the hold, then frees or reads another.
    if (held !== null && now - held.lastSeenAt < OBSERVATION_HOLD_MS) {
      entries.set(box.code, held);
      continue;
    }
    // A new aircraft parked in the box (the first by id when two are, so a read always picks the same one).
    const parked = here.filter(isStill).sort((first, second) => first.id.localeCompare(second.id))[0] ?? null;
    if (parked !== null) entries.set(box.code, { ...observationOf(parked, now), lastSeenAt: now });
  }

  const observed = new Map([...entries.entries()].map(([code, entry]) => {
    const { lastSeenAt, ...item } = entry;
    return [code, Object.freeze(item)];
  }));
  const key = keyOf(observed);
  if (key === before.key) return { entries, observed: before.observed, key };
  return { entries, observed: observed.size === 0 ? EMPTY : observed, key };
}

/**
 * The stand an aircraft is read on (`observed` of nextStandObservations, by aircraft id): `Map<aircraftId, code>`, for
 * the data block's «En B22 · obs.». Only the stands that read «Ocupado · obs.» (`stands` as the screen derived them).
 */
export function observedStandOfAircraft(stands = []) {
  const byAircraft = new Map();
  for (const stand of Array.isArray(stands) ? stands : []) {
    const observed = stand?.display?.observed;
    if (stand?.displayStatus !== 'observed' || typeof observed?.aircraftId !== 'string') continue;
    byAircraft.set(observed.aircraftId, codeOf(stand));
  }
  return byAircraft;
}
