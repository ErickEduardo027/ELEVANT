import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import { destinationPoint } from '../../maps/airport/geo';
import { landedGroundAt, landedOnTheGround, onTheGroundAtStation } from '../../maps/core/airborneDeparture';
import {
  arrivalAirborneKeysOf, createDepartedMemory, landedGroundedKeysOf,
} from '../../maps/core/airborneMemory';
import { PUJ_ARP } from '../../maps/core/cameraPresets';
import { mapMessages } from '../../maps/mapMessages';
import { buildSituation, toFlightsModel, toPictureModel } from '../../maps/traffic/situationModel';
import { flightTimeLine } from '../../maps/ui/FlightDataBlock';
import { buildBoard } from './boardModel';
import { consoleMessages } from './consoleMessages';
import { buildFigures } from './consoleModel';
import { buildPending } from './pendingModel';

// CN-65, run 4 on the VPS (2 December 2026, noc/p02-watch.jsonl and noc/p06-landed-*.json): DL1916 stood on the ground
// at PUJ from 15:14 AST while the board and «Pendientes» still said «llega en 9 min», then «debía llegar hace 1 min»
// once its estimate (15:23) went by and its aircraft parked out of the ADS-B coverage, until the provider's next read
// (15:26) gave its runway time. B61078 read «debía llegar hace 1 min» during its landing roll (15:30). AST = UTC-4.
const MINUTE = 60_000;
const T0 = Date.parse('2026-12-02T19:00:00Z'); // 15:00 AST
const ast = (hh, mm, ss = 0) => T0 + ((hh - 15) * 60 + mm) * MINUTE + ss * 1_000;
const iso = ms => new Date(ms).toISOString();
const t = createTranslator(consoleMessages, 'es');
const tm = createTranslator(mapMessages, 'es');
const plain = text => text.replaceAll(String.fromCharCode(0xa0), ' ');

const AIRLINE = Object.freeze({ id: 'airline-dl', name: 'Delta', iataCode: 'DL', icaoCode: 'DAL' });

function leg(fields) {
  return {
    flightKey: null, visitKey: null, proposalId: null, legId: null, turnaroundId: null, direction: 'Arrival',
    flightNumber: null, callsign: null, airline: AIRLINE, counterpart: { iataCode: 'ATL', icaoCode: 'KATL' },
    scheduledAt: null, estimatedAt: null, actualAt: null, actualKind: null, phase: 'scheduled', providerStatus: null,
    aircraft: null, imported: false, turnaround: null, stand: null, suggestedStandCode: null, milestones: [],
    isDemo: false, demo: null, ...fields,
  };
}

// DL1916 ATL–PUJ, estimate 15:23 AST, the provider still «scheduled» while N389DN taxies at PUJ.
const DL1916 = leg({ flightKey: 'p:dl1916', proposalId: 'dl1916', visitKey: 'v:dl1916', flightNumber: 'DL1916',
  callsign: 'DAL1916', scheduledAt: iso(ast(15, 23)), estimatedAt: iso(ast(15, 23)),
  aircraft: { registration: 'N389DN', typeIcaoCode: 'A321' } });
// B61078 MCO–PUJ, estimate 15:29 AST, on its landing roll at 15:30.
const B61078 = leg({ flightKey: 'p:b61078', proposalId: 'b61078', visitKey: 'v:b61078', flightNumber: 'B61078',
  callsign: 'JBU1078', airline: { id: 'airline-b6', name: 'JetBlue', iataCode: 'B6', icaoCode: 'JBU' },
  counterpart: { iataCode: 'MCO', icaoCode: 'KMCO' }, scheduledAt: iso(ast(15, 29)), estimatedAt: iso(ast(15, 29)),
  aircraft: { registration: 'N570JB', typeIcaoCode: 'A320' } });

function situationOf(rows, aircraft, nowMs) {
  const flights = toFlightsModel({ stationId: 'station-puj', stationCode: 'PUJ', serverTime: iso(nowMs),
    windowFrom: iso(nowMs - 360 * MINUTE), windowTo: iso(nowMs + 720 * MINUTE),
    stationAirport: { iataCode: 'PUJ', icaoCode: 'MDPC', latitude: PUJ_ARP[1], longitude: PUJ_ARP[0] }, flights: rows });
  const picture = toPictureModel({ stationId: 'station-puj', status: 'Live', reason: null, serverTime: iso(nowMs),
    observedAt: iso(nowMs), ageSeconds: 2, refreshAfterSeconds: 10, source: null,
    center: { latitude: PUJ_ARP[1], longitude: PUJ_ARP[0], radiusNm: 250 }, aircraft });
  return buildSituation({ picture, flights, nowMs });
}

// An aircraft of the picture `km` from PUJ on `bearing`, seen 3 s before `nowMs`.
function plane({ bearing, km, nowMs, ...fields }) {
  const [longitude, latitude] = destinationPoint(PUJ_ARP, bearing, km * 1_000);
  return { hex: 'a47d11', callsign: null, registration: null, typeIcaoCode: 'A321', category: 'A3', latitude, longitude,
    altitudeFeet: null, onGround: false, groundSpeedKnots: null, trackDegrees: null, verticalRateFeetPerMinute: null,
    squawk: null, positionAt: iso(nowMs - 3_000), matchedFlightKey: null, matchedBy: null, trail: [], ...fields };
}

const n389dn = nowMs => plane({ bearing: 250, km: 1.44, nowMs, callsign: 'DAL1916', registration: 'N389DN',
  onGround: true, groundSpeedKnots: 12.8, trackDegrees: 264, matchedFlightKey: 'p:dl1916', matchedBy: 'Callsign' });

// The aircraft as the console hands a remembered landing to the board (ConsolePage.jsx: BOARD_AIRCRAFT_OF.landed).
const remembered = (flightKey, groundedSinceMs) => ({ quality: 'live', onGround: true, gsMs: 0, lon: PUJ_ARP[0],
  lat: PUJ_ARP[1], groundedSinceMs, flightKey });

const pendingOf = (board, nowMs) => buildPending({ board, nowMs, t }).map(item => plain(item.label));

describe('CN-65: an arrival on the ground before its estimate has landed', () => {
  it('reads DL1916 on the ground at 15:15 as landed now, never «llega en 8 min»', () => {
    const now = ast(15, 15, 19);
    const situation = situationOf([DL1916], [n389dn(now)], now);
    const [aircraft] = situation.aircraft;
    expect(onTheGroundAtStation(aircraft)).toBe(true);
    const board = buildBoard({ flights: situation.flights, aircraft: situation.aircraft, nowMs: now, t });
    const [strip] = board.toImport.arrivals;
    expect(strip.time).toEqual({ at: now, kind: 'estimated', landed: true });
    expect(strip.time.at).toBeLessThanOrEqual(now);
    expect(pendingOf(board, now)).toEqual(['DL1916 por importar, aterrizó ahora']);
    // «Llegan en 60 min» does not count it.
    expect(buildFigures({ flights: situation.flights, aircraft: situation.aircraft, nowMs: now }).arriving60).toBe(0);
    const line = flightTimeLine(DL1916, now, { t: tm, grounded: true });
    expect(line.words).toBe('Aterrizó 15:15 · ADS-B est.');
    expect(line.relative).toBeNull();
  });

  it('keeps the instant it was first seen there, «aterrizó hace 8 min» at 15:22, also once its aircraft parks', () => {
    const since = ast(15, 14, 19);
    const now = ast(15, 22, 32);
    const live = situationOf([DL1916], [n389dn(now)], now);
    const board = buildBoard({ flights: live.flights, aircraft: [...live.aircraft, remembered('p:dl1916', since)],
      nowMs: now, t });
    expect(board.toImport.arrivals[0].time).toEqual({ at: since, kind: 'estimated', landed: true });
    expect(pendingOf(board, now)).toEqual(['DL1916 por importar, aterrizó hace 8 min']);
    expect(flightTimeLine(DL1916, now, { t: tm, grounded: true, groundedSinceMs: since }).words)
      .toBe('Aterrizó 15:14 · ADS-B est.');

    // 15:25: its estimate went by and its aircraft is out of coverage (estimated); the provider has not read it yet.
    const later = ast(15, 25, 21);
    const parked = situationOf([DL1916], [], later);
    const stillLanded = buildBoard({ flights: parked.flights, aircraft: [remembered('p:dl1916', since)], nowMs: later,
      t });
    expect(stillLanded.toImport.arrivals[0].time).toEqual({ at: since, kind: 'estimated', landed: true });
    expect(pendingOf(stillLanded, later)).toEqual(['DL1916 por importar, aterrizó hace 11 min']);
  });

  it('reads B61078 on its landing roll as landed, never «debía llegar hace 1 min»', () => {
    const now = ast(15, 30, 53);
    const rolling = plane({ bearing: 90, km: 1.2, nowMs: now, hex: 'a7a1b2', callsign: 'JBU1078',
      registration: 'N570JB', onGround: true, groundSpeedKnots: 95, trackDegrees: 74, matchedFlightKey: 'p:b61078',
      matchedBy: 'Callsign' });
    const situation = situationOf([B61078], [rolling], now);
    expect(situation.aircraft[0].direction).toBe('Arrival');
    expect(onTheGroundAtStation(situation.aircraft[0])).toBe(true);
    const board = buildBoard({ flights: situation.flights, aircraft: situation.aircraft, nowMs: now, t });
    expect(pendingOf(board, now)).toEqual(['B61078 por importar, aterrizó hace 1 min']);
  });

  it('still never reads a departure on its take-off roll as on the ground at the field', () => {
    const point = destinationPoint(PUJ_ARP, 90, 1_200);
    const roll = { quality: 'live', onGround: true, gsMs: 60, lon: point[0], lat: point[1] };
    expect(onTheGroundAtStation({ ...roll, direction: 'Departure' })).toBe(false);
    expect(onTheGroundAtStation(roll)).toBe(false);
    expect(onTheGroundAtStation({ ...roll, direction: 'Arrival' })).toBe(true);
  });

  it('bounds the landing time by its estimate and by when it was first seen on the ground', () => {
    const now = ast(15, 22);
    expect(landedGroundAt(DL1916, { nowMs: now })).toBe(now);
    expect(landedGroundAt(DL1916, { nowMs: now, groundedSinceMs: ast(15, 14) })).toBe(ast(15, 14));
    expect(landedGroundAt(DL1916, { nowMs: ast(15, 40), groundedSinceMs: ast(15, 30) })).toBe(ast(15, 23));
    // The window of EARLY_LANDING_MS is measured from when it was first seen there.
    expect(landedOnTheGround(DL1916, { nowMs: ast(15, 20), grounded: true, groundedSinceMs: ast(15, 7) })).toBe(false);
    expect(landedOnTheGround(DL1916, { nowMs: ast(15, 20), grounded: true, groundedSinceMs: ast(15, 8) })).toBe(true);
  });
});

describe('CN-65: the memory of the arrivals seen landed on the ground', () => {
  it('remembers DL1916 from the instant it was first seen and forgets it if it flies again', () => {
    const first = ast(15, 14, 19);
    const situation = situationOf([DL1916], [n389dn(first)], first);
    expect(landedGroundedKeysOf(situation.aircraft, situation.flights, first)).toEqual(['p:dl1916']);
    // An arrival whose estimate is more than EARLY_LANDING_MS ahead is not this aircraft's landing.
    expect(landedGroundedKeysOf(situation.aircraft, situation.flights, ast(15, 7))).toEqual([]);

    const memory = createDepartedMemory();
    memory.remember(['p:dl1916'], first);
    memory.remember(['p:dl1916'], ast(15, 20));
    expect(memory.since('p:dl1916')).toBe(first);
    expect(memory.getEntries()).toEqual({ 'p:dl1916': first });
    const entries = memory.getEntries();
    memory.remember(['p:dl1916'], ast(15, 21));
    expect(memory.getEntries()).toBe(entries);

    const climbing = plane({ bearing: 250, km: 3, nowMs: first, callsign: 'DAL1916', registration: 'N389DN',
      altitudeFeet: 1_500, groundSpeedKnots: 140, trackDegrees: 70, verticalRateFeetPerMinute: -700,
      matchedFlightKey: 'p:dl1916', matchedBy: 'Callsign' });
    const flying = situationOf([DL1916], [climbing], first);
    expect(arrivalAirborneKeysOf(flying.aircraft, flying.flights)).toEqual(['p:dl1916']);
    memory.forget(arrivalAirborneKeysOf(flying.aircraft, flying.flights));
    expect(memory.getEntries()).toEqual({});
  });
});
