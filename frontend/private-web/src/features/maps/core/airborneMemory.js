import { useSyncExternalStore } from 'react';
import { departedInTheAir, inTheAirForItsFlight } from './airborneDeparture';

// PAN-02, note of 29 November 2026 (R4-ESTADOS): a departure the screen has seen in the air stays in the air. Once its
// aircraft leaves the ADS-B coverage the air picture no longer has it, and the departure would read «Debía salir … hace
// 46 min» again until the provider sends its runway time (TS287 at 21:24 of 28 November 2026). The screens remember it,
// by flight key, for the operational day: the board, Monitoreo and the data block read «En vuelo» or «Salió … est.».

/** How long a departure seen in the air is remembered: an operational day. */
export const DEPARTED_MEMORY_MS = 24 * 60 * 60_000;

const NO_KEYS = Object.freeze([]);
const finite = value => typeof value === 'number' && Number.isFinite(value);

/**
 * The keys of the departures among `flights` (map flights) that `aircraft` (the situation's RenderAircraft) shows in
 * the air at `nowMs` as having left (airborneDeparture.js: inTheAirForItsFlight and departedInTheAir). Sorted. Pure.
 */
export function departedAirborneKeysOf(aircraft, flights, nowMs) {
  const byKey = new Map((Array.isArray(flights) ? flights : NO_KEYS)
    .filter(row => row?.direction === 'Departure' && typeof row.flightKey === 'string').map(row => [row.flightKey, row]));
  const keys = new Set();
  for (const item of Array.isArray(aircraft) ? aircraft : NO_KEYS) {
    const flight = typeof item?.flightKey === 'string' ? byKey.get(item.flightKey) : undefined;
    if (flight && departedInTheAir(flight, { nowMs, airborne: inTheAirForItsFlight(item) })) keys.add(flight.flightKey);
  }
  return [...keys].sort();
}

/**
 * A memory of the departures seen in the air: `{ remember(keys, nowMs), has(key), getSnapshot(), subscribe(listener),
 * clear() }`. `remember` keeps each key from the first instant it was given and forgets it `keepMs` after that;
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
