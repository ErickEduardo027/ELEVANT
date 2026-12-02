import { describe, expect, it } from 'vitest';
import { PUJ_ARP } from './cameraPresets';
import {
  createDepartedMemory, departedAirborneKeysOf, departedGroundedKeysOf, departedOutOfSightKeysOf, departedSeenKeysOf,
} from './airborneMemory';

// PAN-02, corrida 4 en el VPS (2 de diciembre de 2026, noc/p05-cn45.json y noc/mon/fo-stale-P57027.json): Panorama, ya
// abierto, decía «P57027 por importar, debía salir hace 1 h 35 min», y su bloque «Debía salir 13:46 · hace 1 h 51 min»
// mientras dibujaba su avión, HP-1715CMP, «Sin actualizar» y después «est.» a 37,000 ft rumbo 189° hacia BOG. El
// avión se había visto en el aire subiendo dentro del área de aproximación, dado por matrícula: prueba de que salía
// mientras estaba en vivo, no bastante para recordarlo el día; al pasar a «sin actualizar» o «estimado» la salida volvía
// a «Debía salir».
const SCHEDULED = '2026-12-02T17:46:00Z';
const NOW = Date.parse('2026-12-02T19:37:10Z');
const KEY = 'p:01a233a0-b92d-7c63-b8eb-8333484abac1';
const FLIGHTS = [{ flightKey: KEY, direction: 'Departure', flightNumber: 'P57027', phase: 'Scheduled', scheduledAt: SCHEDULED,
  estimatedAt: null, actualAt: null }];
// 8 NM south-west of the field: inside the approach area (15 NM, below 6,000 ft).
const NEAR = [PUJ_ARP[0] - 0.09, PUJ_ARP[1] - 0.09];
const climbingOut = (quality, extra = {}) => ({ flightKey: KEY, direction: 'Departure', quality, onGround: false,
  matchedBy: 'Registration', vrateMs: 8, altM: 1_200, lon: NEAR[0], lat: NEAR[1], trackDeg: 225, ...extra });
// What the map drew at 19:37: the estimate at cruise towards BOG, with no climb of its own.
const ESTIMATED_CRUISE = { flightKey: KEY, direction: 'Departure', quality: 'estimated', onGround: false, matchedBy: null,
  vrateMs: 0, altM: 11_278, lon: -70.1, lat: 15.2, trackDeg: 189 };

describe('PAN-02: an open page recomputes a departure when its aircraft turns stale or estimated', () => {
  it('a climb near the field, matched by registration, is seen but not remembered for the day', () => {
    const live = [climbingOut('live')];
    expect(departedSeenKeysOf(live, FLIGHTS, NOW)).toEqual([KEY]);
    expect(departedAirborneKeysOf(live, FLIGHTS, NOW)).toEqual([]);
  });

  it('the departure seen in the air on the page has left once its aircraft is stale or estimated', () => {
    const seen = departedSeenKeysOf([climbingOut('live')], FLIGHTS, NOW);
    expect(departedOutOfSightKeysOf([climbingOut('stale', { vrateMs: 0 })], FLIGHTS, NOW, seen)).toEqual([KEY]);
    expect(departedOutOfSightKeysOf([ESTIMATED_CRUISE], FLIGHTS, NOW, seen)).toEqual([KEY]);
  });

  it('through the memories, as useMapSituation writes them, the departure ends in departedMemory', () => {
    const seenMemory = createDepartedMemory();
    const departed = createDepartedMemory();
    const frame = (aircraft, at) => {
      departed.forget(departedGroundedKeysOf(aircraft, FLIGHTS, at));
      seenMemory.forget(departedGroundedKeysOf(aircraft, FLIGHTS, at));
      const left = [...departedAirborneKeysOf(aircraft, FLIGHTS, at),
        ...departedOutOfSightKeysOf(aircraft, FLIGHTS, at, seenMemory.getSnapshot())];
      seenMemory.remember(departedSeenKeysOf(aircraft, FLIGHTS, at), at);
      departed.remember(left, at);
    };
    frame([climbingOut('live')], NOW - 60_000);
    expect(departed.has(KEY)).toBe(false);
    frame([climbingOut('stale')], NOW - 30_000);
    expect(departed.has(KEY)).toBe(true);
    frame([ESTIMATED_CRUISE], NOW);
    expect(departed.getSnapshot()).toEqual([KEY]);
  });

  it('a weak climb near the field, then stale on short final, is an inbound going around: the departure is not remembered', () => {
    const seenMemory = createDepartedMemory();
    const departed = createDepartedMemory();
    const frame = (aircraft, at) => {
      departed.remember([...departedAirborneKeysOf(aircraft, FLIGHTS, at),
        ...departedOutOfSightKeysOf(aircraft, FLIGHTS, at, seenMemory.getSnapshot())], at);
      seenMemory.remember(departedSeenKeysOf(aircraft, FLIGHTS, at), at);
    };
    frame([climbingOut('live', { vrateMs: 2, trackDeg: 45 })], NOW - 120_000);
    expect(seenMemory.has(KEY)).toBe(true);
    // Sinking towards the runway (the field lies north-east of NEAR), then level but still heading for it, then an
    // estimate with nothing to tell.
    frame([climbingOut('stale', { vrateMs: -4, altM: 400, trackDeg: 45 })], NOW - 60_000);
    frame([climbingOut('stale', { vrateMs: 0, altM: 300, trackDeg: 45 })], NOW - 30_000);
    frame([climbingOut('estimated', { vrateMs: null, trackDeg: null })], NOW);
    expect(departed.has(KEY)).toBe(false);
    // Climbing away from the field, or out of the approach area, it does leave.
    expect(departedOutOfSightKeysOf([climbingOut('stale', { vrateMs: 0, trackDeg: 225 })], FLIGHTS, NOW, [KEY])).toEqual([KEY]);
  });

  it('a page opened after the aircraft left the coverage reads a stale fix that is surely outbound', () => {
    const far = { lon: PUJ_ARP[0] - 0.6, lat: PUJ_ARP[1] - 0.6, altM: 6_000 };
    expect(departedOutOfSightKeysOf([climbingOut('stale', far)], FLIGHTS, NOW)).toEqual([KEY]);
    expect(departedOutOfSightKeysOf([climbingOut('stale', { matchedBy: 'Callsign', vrateMs: 0 })], FLIGHTS, NOW)).toEqual([KEY]);
  });

  it('nothing else proves a departure: a schedule estimate never seen in the air, a weak stale fix, the ground, a closed or far-off leg', () => {
    expect(departedOutOfSightKeysOf([ESTIMATED_CRUISE], FLIGHTS, NOW)).toEqual([]);
    expect(departedOutOfSightKeysOf([climbingOut('stale')], FLIGHTS, NOW)).toEqual([]);
    expect(departedOutOfSightKeysOf([climbingOut('stale', { vrateMs: -4, lon: -70.1, lat: 15.2 })], FLIGHTS, NOW)).toEqual([]);
    expect(departedOutOfSightKeysOf([climbingOut('live')], FLIGHTS, NOW, [KEY])).toEqual([]);
    expect(departedOutOfSightKeysOf([{ ...ESTIMATED_CRUISE, onGround: true }], FLIGHTS, NOW, [KEY])).toEqual([]);
    expect(departedOutOfSightKeysOf([ESTIMATED_CRUISE], [{ ...FLIGHTS[0], phase: 'Cancelled' }], NOW, [KEY])).toEqual([]);
    const later = [{ ...FLIGHTS[0], scheduledAt: new Date(NOW + 2 * 60 * 60_000).toISOString() }];
    expect(departedOutOfSightKeysOf([ESTIMATED_CRUISE], later, NOW, [KEY])).toEqual([]);
    // Arrivals are not departures.
    expect(departedOutOfSightKeysOf([{ ...ESTIMATED_CRUISE, direction: 'Arrival' }],
      [{ ...FLIGHTS[0], direction: 'Arrival' }], NOW, [KEY])).toEqual([]);
  });

  it('a departure seen in the air whose aircraft stands at the field again is forgotten', () => {
    const grounded = [{ flightKey: KEY, direction: 'Departure', quality: 'live', onGround: true, gsMs: 0, lon: PUJ_ARP[0], lat: PUJ_ARP[1] }];
    expect(departedGroundedKeysOf(grounded, FLIGHTS, NOW)).toEqual([KEY]);
  });
});
