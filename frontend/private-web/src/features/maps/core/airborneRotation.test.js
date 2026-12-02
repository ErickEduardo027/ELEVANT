import { describe, expect, it, vi } from 'vitest';
import { destinationPoint } from '../airport/geo';
import {
  arrivalStillInbound, EARLY_LANDING_MS, landedOnTheGround, onTheGroundAtStation, outboundEvidence, surelyOutbound,
  TURNAROUND_MATCH,
} from './airborneDeparture';
import { createDepartedMemory, DEPARTED_MEMORY_MS, departedAirborneKeysOf, departedGroundedKeysOf } from './airborneMemory';
import { PUJ_ARP } from './cameraPresets';

// R4-ESTADOS, note of 29 November 2026: the QA of 28 November on the VPS (round 3). The flights, registrations and
// callsigns are the ones the QA read on the live feed; the times are those of that night (AST = UTC-4).
const NOW = Date.parse('2026-11-29T01:03:00Z'); // 21:03 AST
const MINUTE = 60_000;
const NM = 1852;
const FPM = 0.3048 / 60;
const at = minutes => new Date(NOW + minutes * MINUTE).toISOString();
const near = (bearing, nm) => {
  const [lon, lat] = destinationPoint(PUJ_ARP, bearing, nm * NM);
  return { lon, lat };
};
// TS286 YUL–PUJ landed at 19:16 AST (23:16Z), runway time from the provider.
const ts286 = extra => ({ flightKey: 'p:ts286', direction: 'Arrival', flightNumber: 'TS286', phase: 'landed',
  scheduledAt: at(-109), estimatedAt: at(-107), actualAt: at(-107), actualKind: 'Runway', ...extra });

describe('arrivalStillInbound (a turnaround never undoes a landing)', () => {
  it('lets C-GOIE climbing out as TSC287 never be the landed TS286 (1 h 47 min after its landing)', () => {
    const climbing = { vrateMs: 2_200 * FPM, altM: 18_486 * 0.3048, ...near(315, 30) };
    expect(arrivalStillInbound(ts286(), climbing, { nowMs: NOW })).toBe(false);
    // Level and flying away from the field outside the approach area: the next leg.
    expect(arrivalStillInbound(ts286(), { vrateMs: 0, altM: 11_000, trackDeg: 315, ...near(315, 80) }, { nowMs: NOW }))
      .toBe(false);
    // TS498 landed at 19:53 AST, C-GOIO climbs through 8,550 ft as TSC499 at 21:21 AST.
    const ts498 = ts286({ flightKey: 'p:ts498', flightNumber: 'TS498', actualAt: at(-70) });
    expect(arrivalStillInbound(ts498, { vrateMs: 1_800 * FPM, altM: 8_550 * 0.3048, ...near(358, 15) },
      { nowMs: NOW + 18 * MINUTE })).toBe(false);
  });

  it('keeps an arrival inbound before its landing and on its roll-out, never once on its block', () => {
    const descending = { vrateMs: -800 * FPM, altM: 600, ...near(254, 3) };
    // Nothing says that it landed: always inbound (the inbound false positive stays guarded by outboundEvidence).
    expect(arrivalStillInbound(ts286({ phase: 'approaching', actualAt: null }), { vrateMs: 3 }, { nowMs: NOW })).toBe(true);
    // A runway time still ahead is the provider's prediction (PAN-01).
    expect(arrivalStillInbound(ts286({ actualAt: at(4) }), descending, { nowMs: NOW })).toBe(true);
    // Just after its runway time, descending or inside the approach area: still that arrival.
    expect(arrivalStillInbound(ts286({ actualAt: at(-2) }), descending, { nowMs: NOW })).toBe(true);
    expect(arrivalStillInbound(ts286({ actualAt: at(-2) }), { vrateMs: 0, altM: 30, ...near(80, 1) }, { nowMs: NOW }))
      .toBe(true);
    // Climbing, or level far away and flying off or with no track, just after it: not.
    expect(arrivalStillInbound(ts286({ actualAt: at(-2) }), { vrateMs: 5, ...near(80, 2) }, { nowMs: NOW })).toBe(false);
    expect(arrivalStillInbound(ts286({ actualAt: at(-2) }), { vrateMs: 0, altM: 9_000, trackDeg: 80, ...near(80, 40) },
      { nowMs: NOW })).toBe(false);
    expect(arrivalStillInbound(ts286({ actualAt: at(-2) }), { vrateMs: 0, altM: 9_000, ...near(80, 40) }, { nowMs: NOW }))
      .toBe(false);
    // The provider's «Arrived» without a time: only while it descends or flies the approach.
    expect(arrivalStillInbound(ts286({ phase: 'arrived', actualAt: null }), descending, { nowMs: NOW })).toBe(true);
    expect(arrivalStillInbound(ts286({ phase: 'arrived', actualAt: null }), { vrateMs: 6 }, { nowMs: NOW })).toBe(false);
    // On its block: never.
    expect(arrivalStillInbound(ts286({ actualAt: at(-1), actualKind: 'OnBlock' }), descending, { nowMs: NOW })).toBe(false);
    expect(arrivalStillInbound(ts286({ phase: 'approaching', actualAt: null,
      milestones: [{ code: 'BLOCK_ON', actualAt: at(-1) }] }), descending, { nowMs: NOW })).toBe(false);
    // Not an arrival.
    expect(arrivalStillInbound({ direction: 'Departure' }, descending, { nowMs: NOW })).toBe(false);
  });

  it('keeps a late arrival whose stale runway time went by while it still flies in (review of 1 December 2026)', () => {
    // AeroDataBox predicted 20:00, the 20:03 read judged it gone by; at 20:06 the aircraft is still 40 NM out.
    const late = ts286({ actualAt: at(-6) });
    const descending = { vrateMs: -800 * FPM, altM: 8_000 * 0.3048, trackDeg: 254, ...near(74, 40) };
    expect(arrivalStillInbound(late, descending, { nowMs: NOW })).toBe(true);
    // Level at 8,000 ft, 40 NM out, heading for the field: still that arrival, an hour later too.
    const level = { ...descending, vrateMs: 0 };
    expect(arrivalStillInbound(late, level, { nowMs: NOW })).toBe(true);
    expect(arrivalStillInbound(late, level, { nowMs: NOW + 60 * MINUTE })).toBe(true);
    // Inside the approach area, level and with no track, long after its runway time: still that arrival.
    expect(arrivalStillInbound(ts286(), { vrateMs: 0, altM: 900, ...near(250, 6) }, { nowMs: NOW })).toBe(true);
    // Level, the same 40 NM out, flying away: positive outbound evidence.
    expect(arrivalStillInbound(late, { ...level, trackDeg: 74 }, { nowMs: NOW })).toBe(false);
  });

  it('takes the aircraft moved to the next leg as outbound evidence', () => {
    expect(outboundEvidence({ matchedBy: TURNAROUND_MATCH, vrateMs: 0 })).toBe(true);
    expect(outboundEvidence({ matchedBy: 'Registration', vrateMs: 0 })).toBe(false);
  });
});

describe('landedOnTheGround (AC1798 on the ground before the next read)', () => {
  // AC1798, estimate 20:57 AST, seen at 799 ft descending at 20:48, on the ground at PUJ at 21:00.
  const ac1798 = extra => ({ flightKey: 'p:ac1798', direction: 'Arrival', phase: 'approaching', scheduledAt: at(-10),
    estimatedAt: at(-6), actualAt: null, ...extra });
  const taxiing = { quality: 'live', onGround: true, gsMs: 8, ...near(120, 0.6) };

  it('reads an arrival whose aircraft stands on the ground at the field after its time as landed', () => {
    expect(onTheGroundAtStation(taxiing)).toBe(true);
    expect(landedOnTheGround(ac1798(), { nowMs: NOW, grounded: true })).toBe(true);
    expect(EARLY_LANDING_MS).toBe(15 * MINUTE);
    expect(landedOnTheGround(ac1798({ estimatedAt: at(15) }), { nowMs: NOW, grounded: true })).toBe(true);
    expect(landedOnTheGround(ac1798({ estimatedAt: at(16) }), { nowMs: NOW, grounded: true })).toBe(false);
  });

  it('needs a live aircraft slow on the ground near the field, an arrival still open and no landing already', () => {
    expect(onTheGroundAtStation({ ...taxiing, quality: 'estimated' })).toBe(false);
    expect(onTheGroundAtStation({ ...taxiing, onGround: false })).toBe(false);
    expect(onTheGroundAtStation({ ...taxiing, gsMs: 60 })).toBe(false);
    expect(onTheGroundAtStation({ ...taxiing, ...near(120, 5) })).toBe(false);
    expect(landedOnTheGround(ac1798(), { nowMs: NOW })).toBe(false);
    expect(landedOnTheGround(ac1798({ phase: 'cancelled' }), { nowMs: NOW, grounded: true })).toBe(false);
    expect(landedOnTheGround(ac1798({ direction: 'Departure' }), { nowMs: NOW, grounded: true })).toBe(false);
    // A runway time gone by already says it: the provider's time decides.
    expect(landedOnTheGround(ac1798({ actualAt: at(-4) }), { nowMs: NOW, grounded: true })).toBe(false);
  });
});

describe('the departures seen in the air (PAN-02 out of ADS-B coverage)', () => {
  const ts287 = { flightKey: 'p:ts287', direction: 'Departure', phase: 'scheduled', scheduledAt: at(-23) };

  it('takes the departures whose aircraft is in the air for them', () => {
    const climbing = { flightKey: 'p:ts287', quality: 'live', onGround: false, direction: 'Departure',
      matchedBy: TURNAROUND_MATCH, vrateMs: 0, altM: 18_486 * 0.3048, ...near(315, 30) };
    expect(departedAirborneKeysOf([climbing], [ts287], NOW)).toEqual(['p:ts287']);
    // The inbound still on its approach given to the departure by its registration: not outbound.
    expect(departedAirborneKeysOf([{ ...climbing, matchedBy: 'Registration', vrateMs: -4 }], [ts287], NOW)).toEqual([]);
    expect(departedAirborneKeysOf([{ ...climbing, onGround: true }], [ts287], NOW)).toEqual([]);
    expect(departedAirborneKeysOf([climbing], [{ ...ts287, scheduledAt: at(90) }], NOW)).toEqual([]);
    expect(departedAirborneKeysOf(null, null, NOW)).toEqual([]);
  });

  it('remembers only strong evidence: one climb reading of an inbound near the field is not (review of 1 December)', () => {
    const inbound = { flightKey: 'p:ts287', quality: 'live', onGround: false, direction: 'Departure',
      matchedBy: 'Registration', vrateMs: 300 * FPM, altM: 2_500 * 0.3048, ...near(254, 8) };
    // Live, it reads as outbound for the moment (outboundEvidence), but the screens do not remember it.
    expect(outboundEvidence(inbound)).toBe(true);
    expect(surelyOutbound(inbound)).toBe(false);
    expect(departedAirborneKeysOf([inbound], [ts287], NOW)).toEqual([]);
    // Climbing outside the approach area, or broadcasting the departure's callsign: remembered.
    expect(departedAirborneKeysOf([{ ...inbound, altM: 9_000 * 0.3048 }], [ts287], NOW)).toEqual(['p:ts287']);
    expect(departedAirborneKeysOf([{ ...inbound, matchedBy: 'Callsign', vrateMs: 0 }], [ts287], NOW)).toEqual(['p:ts287']);
    expect(surelyOutbound({ ...inbound, altM: 9_000, lon: null })).toBe(false);
  });

  it('forgets a remembered departure whose aircraft stands at the field again, unless it has a take-off time', () => {
    const memory = createDepartedMemory();
    const listener = vi.fn();
    memory.subscribe(listener);
    memory.remember(['p:ts287', 'p:ts499'], NOW);
    // The go-around lands and parks: live, slow, on the ground at PUJ.
    const parked = { flightKey: 'p:ts287', quality: 'live', onGround: true, gsMs: 0, direction: 'Departure',
      ...near(120, 0.6) };
    const grounded = departedGroundedKeysOf([parked], [ts287], NOW + 15 * MINUTE);
    expect(grounded).toEqual(['p:ts287']);
    memory.forget(grounded);
    expect(memory.getSnapshot()).toEqual(['p:ts499']);
    expect(listener).toHaveBeenCalledTimes(2);
    memory.forget(['p:absent']);
    expect(listener).toHaveBeenCalledTimes(2);
    // A take-off time gone by says it left: nothing to forget. A future one is a prediction.
    expect(departedGroundedKeysOf([parked], [{ ...ts287, actualAt: at(-5) }], NOW)).toEqual([]);
    expect(departedGroundedKeysOf([parked], [{ ...ts287, actualAt: at(5) }], NOW)).toEqual(['p:ts287']);
    // Airborne or estimated: not standing at the field.
    expect(departedGroundedKeysOf([{ ...parked, onGround: false }], [ts287], NOW)).toEqual([]);
    expect(departedGroundedKeysOf([{ ...parked, quality: 'estimated' }], [ts287], NOW)).toEqual([]);
    expect(departedGroundedKeysOf(null, null, NOW)).toEqual([]);
  });

  it('remembers them for the operational day, telling its listeners only of a change', () => {
    const memory = createDepartedMemory();
    const listener = vi.fn();
    const stop = memory.subscribe(listener);
    expect(memory.getSnapshot()).toEqual([]);
    memory.remember(['p:ts287'], NOW);
    const first = memory.getSnapshot();
    expect(first).toEqual(['p:ts287']);
    expect(Object.isFrozen(first)).toBe(true);
    // TS287 leaves the coverage (21:24): nothing new, the same snapshot.
    memory.remember([], NOW + 21 * MINUTE);
    memory.remember(['p:ts287'], NOW + 22 * MINUTE);
    expect(memory.getSnapshot()).toBe(first);
    expect(listener).toHaveBeenCalledTimes(1);
    memory.remember(['p:ts499'], NOW + 30 * MINUTE);
    expect(memory.getSnapshot()).toEqual(['p:ts287', 'p:ts499']);
    expect(memory.has('p:ts499')).toBe(true);
    // A day after it was first seen, it is forgotten.
    memory.remember([], NOW + DEPARTED_MEMORY_MS + MINUTE);
    expect(memory.getSnapshot()).toEqual(['p:ts499']);
    memory.remember(['p:x'], Number.NaN);
    expect(memory.has('p:x')).toBe(false);
    memory.clear();
    expect(memory.getSnapshot()).toEqual([]);
    stop();
  });
});
