import { useSyncExternalStore } from 'react';
import { departedInTheAir, inTheAirForItsFlight, onTheGroundAtStation, surelyOutbound } from './airborneDeparture';

// PAN-02, note of 29 November 2026 (R4-ESTADOS): a departure the screen has seen in the air stays in the air. Once its
// aircraft leaves the ADS-B coverage the air picture no longer has it, and the departure would read «Debía salir … hace
// 46 min» again until the provider sends its runway time (TS287 at 21:24 of 28 November 2026). The screens remember it,
// by flight key, for the operational day: the board, Monitoreo and the data block read «En vuelo» or «Salió … est.».

/** How long a departure seen in the air is remembered: an operational day. */
export const DEPARTED_MEMORY_MS = 24 * 60 * 60_000;

const NO_KEYS = Object.freeze([]);
const finite = value => typeof value === 'number' && Number.isFinite(value);

const departuresByKey = flights => new Map((Array.isArray(flights) ? flights : NO_KEYS)
  .filter(row => row?.direction === 'Departure' && typeof row.flightKey === 'string').map(row => [row.flightKey, row]));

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
 * A memory of the departures seen in the air: `{ remember(keys, nowMs), forget(keys), has(key), getSnapshot(),
 * subscribe(listener), clear() }`. `remember` keeps each key from the first instant it was given and forgets it
 * `keepMs` after that; `forget` drops the keys given at once (departedGroundedKeysOf);
 * `getSnapshot` is a frozen sorted array, the same one until the keys change, for useSyncExternalStore.
 */
export function createDepartedMemory({ keepMs = DEPARTED_MEMORY_MS } = {}) {
  const seen = new Map();
  const listeners = new Set();
  let snapshot = NO_KEYS;
  const publish = () => {
    snapshot = Object.freeze([...seen.keys()].sort());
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
    forget(keys) {
      let changed = false;
      for (const key of keys ?? NO_KEYS) changed = seen.delete(key) || changed;
      if (changed) publish();
    },
    has: key => seen.has(key),
    getSnapshot: () => snapshot,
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

const serverSnapshot = () => NO_KEYS;

/** The keys of the departures the screens have seen in the air today (departedMemory), as a frozen sorted array. */
export function useDepartedAirborne(memory = departedMemory) {
  return useSyncExternalStore(memory.subscribe, memory.getSnapshot, serverSnapshot);
}
