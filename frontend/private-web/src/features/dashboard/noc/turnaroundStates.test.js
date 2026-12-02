import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import { destinationPoint } from '../../maps/airport/geo';
import { TURNAROUND_MATCH } from '../../maps/core/airborneDeparture';
import { PUJ_ARP } from '../../maps/core/cameraPresets';
import { mapMessages } from '../../maps/mapMessages';
import { departedAirborneKeysOf } from '../../maps/core/airborneMemory';
import { buildSituation, claimFixes, fixIdentity, toFlightsModel, toPictureModel } from '../../maps/traffic/situationModel';
import { flightFacts } from '../../maps/ui/followPanelModel';
import { flightTimeLine } from '../../maps/ui/FlightDataBlock';
import { buildBoard } from './boardModel';
import { consoleMessages } from './consoleMessages';
import { buildFigures } from './consoleModel';
import { buildPending } from './pendingModel';

// R4-ESTADOS, note of 29 November 2026: the QA of 28 November on the VPS (round 3), from the air picture to the board,
// «Pendientes», the data block and the panel of «Seguir en 3D». Flights, registrations and callsigns are the ones the
// QA read on the live feed; the times are those of that night (AST = UTC-4).
const NOW = Date.parse('2026-11-29T01:03:00Z'); // 21:03 AST
const MINUTE = 60_000;
const at = minutes => new Date(NOW + minutes * MINUTE).toISOString();
const t = createTranslator(consoleMessages, 'es');
const tm = createTranslator(mapMessages, 'es');
const plain = text => text.replaceAll(' ', ' ');

const AIRLINE = Object.freeze({ id: 'airline-ts', name: 'Air Transat', iataCode: 'TS', icaoCode: 'TSC' });

// A leg as the map flights send it, still to import (the proposal of the feed), both legs of one visit.
function leg(fields) {
  return {
    flightKey: null, visitKey: 'v:c-goie', proposalId: null, legId: null, turnaroundId: null, direction: 'Arrival',
    flightNumber: null, callsign: null, airline: AIRLINE, counterpart: { iataCode: 'YUL', icaoCode: 'CYUL' },
    scheduledAt: null, estimatedAt: null, actualAt: null, actualKind: null, phase: 'scheduled', providerStatus: null,
    aircraft: null, imported: false, turnaround: null, stand: null, suggestedStandCode: null, milestones: [],
    isDemo: false, demo: null, ...fields,
  };
}

// TS286 YUL–PUJ landed at 19:16 AST (23:16Z, runway time); TS287 PUJ–YUL planned at 20:40 AST without a registration.
const TS286 = leg({ flightKey: 'p:ts286', proposalId: 'ts286', flightNumber: 'TS286', callsign: 'TSC286',
  scheduledAt: at(-109), estimatedAt: at(-107), actualAt: at(-107), actualKind: 'Runway', phase: 'landed',
  providerStatus: 'Arrived', aircraft: { registration: 'C-GOIE', typeIcaoCode: 'A321' } });
const TS287 = leg({ flightKey: 'p:ts287', proposalId: 'ts287', direction: 'Departure', flightNumber: 'TS287',
  callsign: 'TSC287', scheduledAt: at(-23), phase: 'scheduled', providerStatus: 'Expected' });

function flightsOf(rows) {
  return toFlightsModel({ stationId: 'station-puj', stationCode: 'PUJ', serverTime: at(0), windowFrom: at(-360),
    windowTo: at(720), stationAirport: { iataCode: 'PUJ', icaoCode: 'MDPC', latitude: PUJ_ARP[1], longitude: PUJ_ARP[0] },
    flights: rows });
}

function pictureOf(aircraft) {
  return toPictureModel({ stationId: 'station-puj', status: 'Live', reason: null, serverTime: at(0), observedAt: at(0),
    ageSeconds: 2, refreshAfterSeconds: 10, source: null,
    center: { latitude: PUJ_ARP[1], longitude: PUJ_ARP[0], radiusNm: 250 }, aircraft });
}

// An aircraft of the picture `nm` from PUJ on `bearing`.
function plane({ bearing, nm, ...fields }) {
  const [longitude, latitude] = destinationPoint(PUJ_ARP, bearing, nm * 1852);
  return { hex: 'c0ffee', callsign: null, registration: null, typeIcaoCode: 'A321', category: 'A3', latitude, longitude,
    altitudeFeet: null, onGround: false, groundSpeedKnots: null, trackDegrees: null, verticalRateFeetPerMinute: null,
    squawk: null, positionAt: at(-0.05), matchedFlightKey: null, matchedBy: null, trail: [], ...fields };
}

// C-GOIE climbing out as TSC287, which the server matched by its registration to the landed TS286 (21:03 AST).
const C_GOIE = plane({ bearing: 315, nm: 30, callsign: 'TSC287', registration: 'C-GOIE', altitudeFeet: 18_486,
  groundSpeedKnots: 419, trackDegrees: 315, verticalRateFeetPerMinute: 2_200, matchedFlightKey: 'p:ts286',
  matchedBy: 'Registration' });

const situationOf = (rows, aircraft, nowMs = NOW) => buildSituation({ picture: pictureOf(aircraft),
  flights: flightsOf(rows), nowMs });
const boardOf = (situation, extra = {}) => buildBoard({ flights: situation.flights, aircraft: situation.aircraft,
  nowMs: NOW, t, ...extra });

describe('a turnaround never undoes a landing (QA round 3, TS286 → TS287)', () => {
  it('gives the climbing aircraft to the next leg, and the arrival stays landed', () => {
    const situation = situationOf([TS286, TS287], [C_GOIE]);
    const [aircraft] = situation.aircraft;
    expect(aircraft).toMatchObject({ id: 'f:p:ts287', flightKey: 'p:ts287', direction: 'Departure',
      matchedBy: TURNAROUND_MATCH, registration: 'C-GOIE', callsign: 'TSC287' });
    expect(situation.byId.has('f:p:ts286')).toBe(false);

    const board = boardOf(situation);
    const [arrival] = board.toImport.arrivals;
    expect(arrival.flightNumber).toBe('TS286');
    // «19:16 real», never «19:16 est.»
    expect(arrival.time).toEqual({ at: NOW - 107 * MINUTE, kind: 'actual', actualKind: 'Runway' });
    expect(arrival.status.key).not.toBe('enroute');
    const [departure] = board.toImport.departures;
    expect(departure.status.key).toBe('airborne');

    // «Pendientes»: «TS286 por importar, aterrizó hace 1 h 47 min», never «debía llegar hace 1 h 47 min».
    const pending = buildPending({ board, nowMs: NOW, t });
    const label = plain(pending.find(item => item.flightKey === 'p:ts286').label);
    expect(label).toContain('aterrizó hace 1 h 47 min');
    expect(label).not.toContain('debía llegar');
  });

  it('does the same for TS498 → TS499 (C-GOIO through 8,550 ft at 21:21 AST)', () => {
    const now = NOW + 18 * MINUTE;
    const ts498 = { ...TS286, flightKey: 'p:ts498', proposalId: 'ts498', visitKey: 'v:c-goio', flightNumber: 'TS498',
      actualAt: at(-70), estimatedAt: at(-70), aircraft: { registration: 'C-GOIO', typeIcaoCode: 'A21N' } };
    const ts499 = { ...TS287, flightKey: 'p:ts499', proposalId: 'ts499', visitKey: 'v:c-goio', flightNumber: 'TS499',
      scheduledAt: at(12) };
    const goio = plane({ bearing: 358, nm: 15, hex: 'c0ff01', callsign: 'TSC499', registration: 'C-GOIO',
      altitudeFeet: 8_550, groundSpeedKnots: 300, trackDegrees: 358, verticalRateFeetPerMinute: 1_800,
      positionAt: new Date(now - 3_000).toISOString(), matchedFlightKey: 'p:ts498', matchedBy: 'Registration' });
    const situation = situationOf([ts498, ts499], [goio], now);
    expect(situation.aircraft[0]).toMatchObject({ id: 'f:p:ts499', matchedBy: TURNAROUND_MATCH });
    const board = buildBoard({ flights: situation.flights, aircraft: situation.aircraft, nowMs: now, t });
    expect(board.toImport.arrivals[0].time.kind).toBe('actual');
    expect(board.toImport.departures[0].status.key).toBe('airborne');
  });

  it('leaves an aircraft whose landed arrival has no next leg as other traffic, never the arrival', () => {
    const situation = situationOf([TS286], [C_GOIE]);
    expect(situation.aircraft[0]).toMatchObject({ id: 'h:c0ffee', kind: 'other', flightKey: null, matchedBy: null });
    expect(boardOf(situation).toImport.arrivals[0].time.kind).toBe('actual');
  });

  it('keeps an arrival on its approach its own aircraft, and its landing roll within the ADS-B lag', () => {
    const inbound = { ...TS286, phase: 'approaching', actualAt: null, actualKind: null, estimatedAt: at(8) };
    const approaching = plane({ bearing: 254, nm: 12, callsign: 'TSC286', registration: 'C-GOIE', altitudeFeet: 3_900,
      groundSpeedKnots: 180, trackDegrees: 74, verticalRateFeetPerMinute: -800, matchedFlightKey: 'p:ts286',
      matchedBy: 'Registration' });
    expect(situationOf([inbound, TS287], [approaching]).aircraft[0].id).toBe('f:p:ts286');

    const justDown = { ...TS286, actualAt: at(-2), estimatedAt: at(-2) };
    const rolling = { ...approaching, altitudeFeet: 50, latitude: PUJ_ARP[1], longitude: PUJ_ARP[0],
      verticalRateFeetPerMinute: -200 };
    expect(situationOf([justDown, TS287], [rolling]).aircraft[0].id).toBe('f:p:ts286');
  });

  it('keeps a late arrival its aircraft when its stale runway time went by while it still flies in (1 December)', () => {
    // The provider predicted a landing 6 min ago and the read judged it gone by; the aircraft is still 40 NM out,
    // level at 8,000 ft and heading for PUJ. It stays the arrival, never «En vuelo» for TS287.
    const late = { ...TS286, actualAt: at(-6), estimatedAt: at(-6) };
    const holding = plane({ bearing: 74, nm: 40, callsign: 'TSC286', registration: 'C-GOIE', altitudeFeet: 8_000,
      groundSpeedKnots: 220, trackDegrees: 254, verticalRateFeetPerMinute: 0, matchedFlightKey: 'p:ts286',
      matchedBy: 'Registration' });
    const situation = situationOf([late, TS287], [holding]);
    expect(situation.aircraft[0]).toMatchObject({ id: 'f:p:ts286', matchedBy: 'Registration' });
    expect(boardOf(situation).toImport.departures[0].status.key).not.toBe('airborne');
    expect(departedAirborneKeysOf(situation.aircraft, situation.flights, NOW)).toEqual([]);
  });

  it('judges which flight a fix is at the time of the reads, as the motion store does, not at the render', () => {
    // The runway time is 1 min after the reads: a prediction then. A render 2 min later still gives the climbing
    // aircraft to the arrival, as claimFixes without a time (the motion store's ingest) does, until the next read.
    const soon = { ...TS286, actualAt: at(1), estimatedAt: at(1) };
    const picture = pictureOf([C_GOIE]);
    const flights = flightsOf([soon, TS287]);
    const owners = claimFixes({ picture, flights });
    const later = buildSituation({ picture, flights, nowMs: NOW + 2 * MINUTE });
    expect(fixIdentity(owners.fixes[0], owners).id).toBe('f:p:ts286');
    expect(later.aircraft[0].id).toBe('f:p:ts286');
  });

  it('says no «llega en» of the aircraft that climbs away from Punta Cana', () => {
    const situation = situationOf([TS286, TS287], [C_GOIE]);
    const facts = flightFacts(situation.aircraft[0], TS287, { station: { code: 'PUJ', point: PUJ_ARP } });
    expect(facts.distanceNm).toBeCloseTo(30, 0);
    expect(facts.etaMin).toBeNull();
    // Other traffic flying away (DWI5370 at 152 NM, growing): its distance, no countdown; closing on PUJ: «llega en».
    const away = { ...situation.aircraft[0], kind: 'other', flightKey: null, direction: null };
    expect(flightFacts(away, null, { station: { code: 'PUJ', point: PUJ_ARP } }).etaMin).toBeNull();
    const closing = { ...away, trackDeg: 135 };
    expect(flightFacts(closing, null, { station: { code: 'PUJ', point: PUJ_ARP } }).etaMin).toBeGreaterThan(0);
  });
});

describe('a departure seen in the air stays in the air (PAN-02 out of ADS-B coverage)', () => {
  it('reads TS287 «En vuelo» once its aircraft is gone, when the screen saw it in the air', () => {
    const situation = situationOf([TS286, TS287], []);
    expect(boardOf(situation).toImport.departures[0].status.key).not.toBe('airborne');
    const board = boardOf(situation, { departedAirborne: ['p:ts287'] });
    expect(board.toImport.departures[0].status.key).toBe('airborne');
    const line = flightTimeLine(TS287, NOW, { t: tm, airborne: true });
    expect(line.words).toMatch(/^Salió 20:40 · ADS-B est\.$/);
    expect(line.relative).toBeNull();
  });
});

describe('an arrival on the ground at the field has landed before the next read (AC1798)', () => {
  // AC1798, estimate 20:57 AST, on the ground at PUJ at 21:03 while the provider still says nothing of its landing.
  const AC1798 = leg({ flightKey: 'p:ac1798', proposalId: 'ac1798', visitKey: 'v:ac1798', flightNumber: 'AC1798',
    airline: { id: 'airline-ac', name: 'Air Canada', iataCode: 'AC', icaoCode: 'ACA' }, scheduledAt: at(-10),
    estimatedAt: at(-6), phase: 'approaching', providerStatus: 'Approaching' });
  const taxiing = plane({ bearing: 120, nm: 0.5, hex: 'c0ff02', callsign: 'ACA1798', onGround: true,
    groundSpeedKnots: 12, trackDegrees: 260, matchedFlightKey: 'p:ac1798', matchedBy: 'Callsign' });

  it('reads «aterrizó hace 6 min» with its estimate, never «debía llegar hace 6 min»', () => {
    const situation = situationOf([AC1798], [taxiing]);
    const board = boardOf(situation);
    const [arrival] = board.toImport.arrivals;
    expect(arrival.time).toEqual({ at: NOW - 6 * MINUTE, kind: 'estimated', landed: true });
    const label = plain(buildPending({ board, nowMs: NOW, t })[0].label);
    expect(label).toContain('aterrizó hace 6 min');
    // «Llegan en 60 min» does not count it.
    expect(buildFigures({ flights: situation.flights, aircraft: situation.aircraft, nowMs: NOW }).arriving60).toBe(0);

    const line = flightTimeLine(AC1798, NOW, { t: tm, grounded: true });
    expect(line.words).toBe('Aterrizó 20:57 · ADS-B est.');
    expect(line.relative).toBeNull();
  });

  it('still reads it overdue while its aircraft is in the air', () => {
    const board = boardOf(situationOf([AC1798], [{ ...taxiing, onGround: false, altitudeFeet: 799,
      verticalRateFeetPerMinute: -700 }]));
    expect(board.toImport.arrivals[0].time).toEqual({ at: NOW - 6 * MINUTE, kind: 'estimated' });
    expect(plain(buildPending({ board, nowMs: NOW, t })[0].label)).toContain('debía llegar hace 6 min');
    expect(flightTimeLine(AC1798, NOW, { t: tm }).words).toBe('Debía llegar 20:57');
  });
});
