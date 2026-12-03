import { useSyncExternalStore } from 'react';
import {
  departedInTheAir, inTheAirForItsFlight, landedOnTheGround, leavingTheField, onTheGroundAtStation, surelyOutbound,
} from './airborneDeparture';

// PAN-02, note of 29 November 2026 (R4-ESTADOS): a departure the screen has seen in the air stays in the air. Once its
// aircraft leaves the ADS-B coverage the air picture no longer has it, and the departure would read «Debía salir … hace
// 46 min» again until the provider sends its runway time (TS287 at 21:24 of 28 November 2026). The screens remember it,
// by flight key, for the operational day: the board, Monitoreo and the data block read «En vuelo» or «Salió … est.».

/** How long a departure seen in the air is remembered: an operational day. */
export const DEPARTED_MEMORY_MS = 24 * 60 * 60_000;

const NO_KEYS = Object.freeze([]);
const finite = value => typeof value === 'number' && Number.isFinite(value);

const NO_ENTRIES = Object.freeze({});

const legsByKey = direction => flights => new Map((Array.isArray(flights) ? flights : NO_KEYS)
  .filter(row => row?.direction === direction && typeof row.flightKey === 'string').map(row => [row.flightKey, row]));
const departuresByKey = legsByKey('Departure');
const arrivalsByKey = legsByKey('Arrival');

/**
 * The keys of the departures among `flights` (map flights) that `aircraft` (the situation's RenderAircraft) shows in
 * the air at `nowMs` as having left (airborneDeparture.js: inTheAirForItsFlight and departedInTheAir), on evidence
 * strong enough to remember (surelyOutbound, review of 1 December 2026: a callsign match, or outbound outside the
 * approach area; a single climb reading of an inbound near the field is not). Sorted. Pure.
 */
export function departedAirborneKeysOf(aircraft, flights, nowMs) {
  const byKey = departuresByKey(flights);
  const keys = new Set();
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (!flight || !surelyOutbound(item)) continue;
    if (departedInTheAir(flight, { nowMs, airborne: inTheAirForItsFlight(item) })) keys.add(flight.flightKey);
  }
  return [...keys].sort();
}

/**
 * PAN-02, corrida 4 (2 de diciembre de 2026, P57027): the keys of the departures among `flights` that `aircraft` shows in
 * the air for their flight at `nowMs` (inTheAirForItsFlight and departedInTheAir), on any outbound evidence, also one too
 * weak to remember for the day (a climb inside the approach area of an aircraft matched by registration). While the
 * aircraft stays live the board reads it live; useMapSituation keeps these keys in departedSeenMemory so that
 * departedOutOfSightKeysOf can still tell the departure left once its aircraft turns stale or estimated. Sorted. Pure.
 */
export function departedSeenKeysOf(aircraft, flights, nowMs) {
  const byKey = departuresByKey(flights);
  const keys = new Set();
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (flight && departedInTheAir(flight, { nowMs, airborne: inTheAirForItsFlight(item) })) keys.add(flight.flightKey);
  }
  return [...keys].sort();
}

const OUT_OF_SIGHT = new Set(['stale', 'estimated']);

/**
 * PAN-02, corrida 4 (2 de diciembre de 2026): the keys of the departures among `flights` whose aircraft `aircraft` no
 * longer shows live, «Sin actualizar» (`stale`) or at an estimated position (`estimated`), off the ground, and that left
 * by what the screen saw of them: `seen` (the keys of departedSeenMemory: seen in the air for their flight while live on
 * this page) while the fix the screens still draw looks like it leaves the field (leavingTheField: not descending, and
 * outside the approach area or on a track away from the field; review of 2 December 2026: a single climb seen near the
 * field may be an inbound levelling off or going around, which then goes stale on short final), or a stale fix that is
 * itself surely outbound (surelyOutbound: its callsign, or a climb outside the
 * approach area), as a page opened after the aircraft left the coverage reads it. Neither cancelled nor diverted, the
 * planned time at most DEPARTED_EARLY_MS ahead (departedInTheAir). useMapSituation adds them to departedMemory, so an
 * open page recomputes the departure the moment its aircraft turns stale or estimated, instead of going back to
 * «Debía salir … hace 1 h 35 min». A schedule estimate of a departure never seen in the air proves nothing. Sorted. Pure.
 */
export function departedOutOfSightKeysOf(aircraft, flights, nowMs, seen = NO_KEYS) {
  const byKey = departuresByKey(flights);
  const seenKeys = new Set(Array.isArray(seen) ? seen : NO_KEYS);
  const keys = new Set();
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (!flight || !OUT_OF_SIGHT.has(item.quality) || item.onGround === true) continue;
    const evidence = (seenKeys.has(flight.flightKey) && leavingTheField(item))
      || (item.quality === 'stale' && surelyOutbound(item));
    if (evidence && departedInTheAir(flight, { nowMs, airborne: true })) keys.add(flight.flightKey);
  }
  return [...keys].sort();
}

/**
 * The keys of the departures among `flights` whose aircraft `aircraft` shows live on the ground at the field
 * (airborneDeparture.js: onTheGroundAtStation) while the provider has given no take-off time gone by: a departure the
 * screens remembered in the air that stands at the field again never left (review of 1 December 2026: a go-around or a
 * wrong match), so useMapSituation forgets it. Sorted. Pure.
 */
export function departedGroundedKeysOf(aircraft, flights, nowMs) {
  const byKey = departuresByKey(flights);
  const keys = new Set();
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (!flight || !onTheGroundAtStation(item)) continue;
    const given = typeof flight.actualAt === 'string' ? Date.parse(flight.actualAt) : Number.NaN;
    if (Number.isFinite(given) && finite(nowMs) && given <= nowMs) continue;
    keys.add(flight.flightKey);
  }
  return [...keys].sort();
}

/**
 * CN-65 (2 December 2026, DL1916 and AA2256 at PUJ): the keys of the arrivals among `flights` (map flights) whose
 * aircraft `aircraft` (the situation's RenderAircraft) shows live on the ground at the field at `nowMs`
 * (airborneDeparture.js: onTheGroundAtStation) and that have landed by it (landedOnTheGround: no runway time gone by yet,
 * the planned time at most EARLY_LANDING_MS ahead). The screens remember when they first saw each (landedMemory), so the
 * arrival keeps its estimated landing time once its aircraft parks out of the ADS-B coverage. Sorted. Pure.
 */
export function landedGroundedKeysOf(aircraft, flights, nowMs) {
  const byKey = arrivalsByKey(flights);
  const keys = new Set();
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (!flight || !onTheGroundAtStation(item)) continue;
    if (landedOnTheGround(flight, { nowMs, grounded: true })) keys.add(flight.flightKey);
  }
  return [...keys].sort();
}

/**
 * CN-65, review of 2 December 2026: the arrivals among `flights` whose aircraft `aircraft` the screens no longer see
 * live, but whose last fix is «Sin actualizar» (`stale`) on the ground within ON_FIELD_M of the field (a page opened or
 * reloaded after the aircraft parked out of the ADS-B coverage), and that had landed by that fix (landedOnTheGround,
 * from the fix's `positionAt`: its planned time at most EARLY_LANDING_MS after it, no runway time gone by). A frozen
 * object of each flight key and the fix's `positionAt`, for landedMemory.rememberSince: the landing keeps the instant
 * the aircraft was last seen there, never the reload. Pure.
 */
export function landedStaleSinceOf(aircraft, flights, nowMs) {
  const byKey = arrivalsByKey(flights);
  const since = {};
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (!flight || item.quality !== 'stale' || !finite(item.positionAt) || !finite(nowMs) || item.positionAt > nowMs) continue;
    if (!onTheGroundAtStation({ ...item, quality: 'live', direction: 'Arrival' })) continue;
    if (landedOnTheGround(flight, { nowMs, grounded: true, groundedSinceMs: item.positionAt })) {
      since[flight.flightKey] = Math.min(since[flight.flightKey] ?? Infinity, item.positionAt);
    }
  }
  return Object.freeze(since);
}

/**
 * The keys of the arrivals among `flights` whose aircraft `aircraft` shows live in the air (inTheAirForItsFlight): the
 * situation gives an arrival only the aircraft still flying it in (traffic/situationModel.js: claimFixes), so an arrival
 * the screens remembered on the ground that flies again was a wrong reading, and useMapSituation forgets it. Sorted.
 */
export function arrivalAirborneKeysOf(aircraft, flights) {
  const byKey = arrivalsByKey(flights);
  const keys = new Set();
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (flight && inTheAirForItsFlight(item)) keys.add(flight.flightKey);
  }
  return [...keys].sort();
}

/**
 * A memory of the departures seen in the air (and, CN-65, of the arrivals seen landed on the ground): `{ remember(keys, nowMs), rememberSince(since, nowMs), forget(keys), has(key), getSnapshot(),
 * subscribe(listener), clear() }`. `remember` keeps each key from the first instant it was given and forgets it
 * `keepMs` after that; `forget` drops the keys given at once (departedGroundedKeysOf);
 * `getSnapshot` is a frozen sorted array, the same one until the keys change, for useSyncExternalStore, and
 * `getEntries` a frozen object of each key and the instant it was first given (`since(key)` reads one), likewise.
 */
export function createDepartedMemory({ keepMs = DEPARTED_MEMORY_MS } = {}) {
  const seen = new Map();
  const listeners = new Set();
  let snapshot = NO_KEYS;
  let entries = NO_ENTRIES;
  const publish = () => {
    snapshot = Object.freeze([...seen.keys()].sort());
    entries = Object.freeze(Object.fromEntries(snapshot.map(key => [key, seen.get(key)])));
    for (const listener of listeners) listener();
  };
  return {
    remember(keys, nowMs) {
      if (!finite(nowMs)) return;
      let changed = false;
      for (const [key, at] of seen) {
        if (nowMs - at > keepMs) {
          seen.delete(key);
          changed = true;
        }
      }
      for (const key of keys ?? NO_KEYS) {
        if (typeof key !== 'string' || seen.has(key)) continue;
        seen.set(key, nowMs);
        changed = true;
      }
      if (changed) publish();
    },
    // Like remember, but each key from its own instant (`since`: an object of key and milliseconds, landedStaleSinceOf),
    // never later than `nowMs`; a key already remembered keeps its instant.
    rememberSince(since, nowMs) {
      if (!finite(nowMs)) return;
      let changed = false;
      for (const [key, at] of seen) {
        if (nowMs - at > keepMs) {
          seen.delete(key);
          changed = true;
        }
      }
      for (const [key, at] of Object.entries(since ?? NO_ENTRIES)) {
        if (seen.has(key) || !finite(at) || nowMs - at > keepMs) continue;
        seen.set(key, Math.min(at, nowMs));
        changed = true;
      }
      if (changed) publish();
    },
    forget(keys) {
      let changed = false;
      for (const key of keys ?? NO_KEYS) changed = seen.delete(key) || changed;
      if (changed) publish();
    },
    has: key => seen.has(key),
    since: key => seen.get(key) ?? null,
    getSnapshot: () => snapshot,
    getEntries: () => entries,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear() {
      if (seen.size === 0) return;
      seen.clear();
      publish();
    },
  };
}

/** The memory the OCC screens share (useMapSituation writes it, the board, Monitoreo and the data block read it). */
export const departedMemory = createDepartedMemory();

/**
 * The departures this page has seen in the air for their flight on any outbound evidence (departedSeenKeysOf, PAN-02,
 * 2 de diciembre de 2026): not «left» by itself, only the evidence departedOutOfSightKeysOf reads once the aircraft turns
 * stale or estimated. useMapSituation writes it and forgets a departure whose aircraft stands at the field again.
 */
export const departedSeenMemory = createDepartedMemory();

/**
 * The memory of the arrivals the screens have seen landed on the ground at the field (CN-65, landedGroundedKeysOf), with
 * the instant each was first seen there: useMapSituation writes it, the board and the data block read it.
 */
export const landedMemory = createDepartedMemory();

const serverSnapshot = () => NO_KEYS;
const serverEntries = () => NO_ENTRIES;

/** The keys of the departures the screens have seen in the air today (departedMemory), as a frozen sorted array. */
export function useDepartedAirborne(memory = departedMemory) {
  return useSyncExternalStore(memory.subscribe, memory.getSnapshot, serverSnapshot);
}

/**
 * The arrivals the screens have seen landed on the ground at the field today (landedMemory, CN-65), as a frozen object of
 * each flight key and the instant (milliseconds) its aircraft was first seen there.
 */
export function useLandedOnTheGround(memory = landedMemory) {
  return useSyncExternalStore(memory.subscribe, memory.getEntries, serverEntries);
}
