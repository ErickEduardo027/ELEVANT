import { describe, expect, it } from 'vitest';
import { destinationPoint } from '../airport/geo';
import { PUJ_ARP } from '../core/cameraPresets';
import { arrivalOf, flightFacts, operationFacts, phaseKeyOf } from './followPanelModel';

// What the panel of «Seguir en 3D» says of the followed aircraft (CN-30).
const STATION = { code: 'PUJ', point: PUJ_ARP };
const KT = 1 / 1.943844;
const FPM = 1 / 196.8504;
const FT = 0.3048;
const at20Nm = destinationPoint(PUJ_ARP, 290, 20 * 1852);
const ROW = Object.freeze({
  flightKey: 'p:1', direction: 'Arrival', flightNumber: 'AA465', callsign: 'AAL465',
  airline: { name: 'American Airlines', iataCode: 'AA', icaoCode: 'AAL' },
  counterpart: { iataCode: 'MIA', icaoCode: 'KMIA' }, scheduledAt: '2026-11-13T15:14:00Z',
  estimatedAt: '2026-11-13T15:26:00Z', actualAt: null, phase: 'approaching', imported: true,
  turnaround: { operationCode: 'AA465-1113', status: 'Confirmed', operationStatus: 'Assigned' },
  stand: { code: 'B21', terminalCode: 'B' },
  aircraft: { registration: 'ZZ-AA465', typeIcaoCode: 'A321' },
  milestones: [{ code: 'BLOCK_ON', actualAt: '2026-11-13T15:30:00Z' }, { code: 'PUSHBACK', actualAt: null }],
});
const AIRBORNE = Object.freeze({
  id: 'f:p:1', kind: 'aviam', flightKey: 'p:1', lon: at20Nm[0], lat: at20Nm[1], altM: 3_800 * FT, gsMs: 261 * KT,
  vrateMs: -900 * FPM, trackDeg: 119.6, onGround: false, phase: 'approach', squawk: '2531', quality: 'live',
  typeIcao: 'A321', registration: 'ZZ-AA465', callsign: 'AAL465', flightNumber: 'AA465',
});

describe('the follow panel model (CN-30)', () => {
  it('reads the flight of an aircraft in the air: route, instruments, distance and arrival', () => {
    const facts = flightFacts(AIRBORNE, ROW, { station: STATION });
    expect(facts).toMatchObject({
      title: 'AA465', subtitle: 'AAL465', airline: 'American Airlines', type: 'A321', registration: 'ZZ-AA465',
      from: 'MIA', to: 'PUJ', altitude: { ft: 3_800, ground: false }, speedKt: 261, verticalFpm: -900, headingDeg: 120,
      squawk: '2531', phase: 'approach', source: 'live', estimated: false,
    });
    expect(facts.distanceNm).toBeCloseTo(20, 0);
    // 20 NM at 261 kt: about 5 minutes.
    expect(facts.etaMin).toBe(5);
  });

  it('reads other traffic without a row, and a departure from the station', () => {
    const other = flightFacts({ ...AIRBORNE, kind: 'other', flightKey: null, flightNumber: null, callsign: 'ACA1410' }, null,
      { station: STATION });
    // SEG-11: the airline's name, never the bare designator of its callsign.
    expect(other).toMatchObject({ title: 'ACA1410', airline: 'Air Canada', from: null, to: null });
    const departing = flightFacts({ ...AIRBORNE, direction: 'Departure', vrateMs: 2_000 * FPM, phase: null },
      { ...ROW, direction: 'Departure', counterpart: { iataCode: 'PTY' } }, { station: STATION });
    expect(departing).toMatchObject({ from: 'PUJ', to: 'PTY', etaMin: null, phase: 'climb' });
  });

  it('names the phase from what the aircraft does when the motion names none', () => {
    expect(phaseKeyOf({ onGround: true, gsMs: 0 })).toBe('stopped');
    expect(phaseKeyOf({ onGround: true, gsMs: 12 * KT })).toBe('taxiing');
    expect(phaseKeyOf({ onGround: false, vrateMs: 0 })).toBe('cruise');
    expect(phaseKeyOf({ onGround: false, vrateMs: -1_500 * FPM })).toBe('descent');
    expect(phaseKeyOf({ phase: 'taxiIn', onGround: true })).toBe('taxiIn');
    // A phase the signal contradicts gives way: on the runway at 137 kt after a plan's «final» is the landing roll.
    expect(phaseKeyOf({ phase: 'final', onGround: true, gsMs: 137 * KT })).toBe('landing');
    expect(phaseKeyOf({ phase: 'climb', onGround: true, gsMs: 140 * KT })).toBe('takeoff');
    expect(phaseKeyOf({ phase: 'taxiOut', onGround: false, vrateMs: 1_800 * FPM })).toBe('climb');
    // On the ground: no altitude, no vertical rate.
    expect(flightFacts({ ...AIRBORNE, onGround: true, altM: 14 }, ROW, { station: STATION })).toMatchObject({
      altitude: { ft: null, ground: true }, verticalFpm: null, etaMin: null,
    });
  });

  it('SEG-11: names the airline as the inspectors do, from its designator before a name in capitals', () => {
    const upper = { ...ROW, airline: { name: 'DELTA AIRLINES', iataCode: 'DL', icaoCode: 'DAL' } };
    expect(flightFacts(AIRBORNE, upper, { station: STATION }).airline).toBe('Delta Air Lines');
    const unknown = { ...ROW, airline: { name: 'ZETA AIR DE PRUEBA', iataCode: 'ZZ', icaoCode: 'ZZZ' } };
    expect(flightFacts(AIRBORNE, unknown, { station: STATION }).airline).toBe('Zeta Air De Prueba');
    const other = { ...AIRBORNE, kind: 'other', flightKey: null, flightNumber: null };
    expect(flightFacts({ ...other, callsign: 'DWI512' }, null, { station: STATION }).airline).toBe('Arajet');
    expect(flightFacts({ ...other, callsign: 'TOM42' }, null, { station: STATION }).airline).toBe('TUI Airways');
    // A designator the table does not know: no name rather than the bare code (the callsign already says it).
    expect(flightFacts({ ...other, callsign: 'KSZ810' }, null, { station: STATION }).airline).toBeNull();
  });

  it('MON-13: says when the position is estimated from the schedule', () => {
    expect(flightFacts({ ...AIRBORNE, quality: 'estimated' }, ROW, { station: STATION }))
      .toMatchObject({ source: 'estimated', estimated: true });
    expect(flightFacts({ ...AIRBORNE, quality: 'stale' }, ROW, { station: STATION }))
      .toMatchObject({ source: 'stale', estimated: false });
  });

  it('reads the operation of an ELEVANT flight: code, state, stand, times, delay and milestones', () => {
    const operation = operationFacts(ROW, { standMismatch: { assigned: 'B21', actual: 'B22' } }, { locale: 'es-DO' });
    expect(operation).toMatchObject({
      code: 'AA465-1113', status: 'Asignada', stand: 'B21', terminal: 'B', direction: 'arrival', imported: true,
      scheduled: '11:14', estimated: '11:26', actual: null, delayMin: 12, mismatch: { assigned: 'B21', actual: 'B22' },
    });
    expect(operation.milestones).toEqual([{ code: 'BLOCK_ON', at: '11:30' }]);
    expect(operationFacts(null)).toBeNull();
  });

  it('never shows «Real» of a time still to come (MON-06, note of 28 November 2026)', () => {
    // WS2448 at 22:25 AST: «Prog. 18:45 · Est. 22:48 · Real 22:48» while it flew; its actual time was a prediction.
    const row = { ...ROW, scheduledAt: '2026-11-28T22:45:00Z', estimatedAt: null, actualAt: '2026-11-29T02:48:00Z',
      actualKind: 'Runway', phase: 'landed' };
    const nowMs = Date.parse('2026-11-29T02:25:00Z');
    expect(operationFacts(row, null, { locale: 'es-DO', nowMs })).toMatchObject({
      scheduled: '18:45', estimated: '22:48', actual: null, delayMin: 243,
    });
    expect(operationFacts({ ...row, estimatedAt: '2026-11-29T02:40:00Z' }, null, { locale: 'es-DO', nowMs }))
      .toMatchObject({ estimated: '22:40', actual: null, delayMin: 235 });
    // Once reached, it is the actual time; without the instant, as the row says.
    expect(operationFacts(row, null, { locale: 'es-DO', nowMs: Date.parse('2026-11-29T02:50:00Z') }))
      .toMatchObject({ estimated: null, actual: '22:48' });
    expect(operationFacts(row, null, { locale: 'es-DO' })).toMatchObject({ actual: '22:48' });
  });

  it('MON-13: tells one arrival, the flight estimate before the count from distance and speed', () => {
    const facts = flightFacts(AIRBORNE, ROW, { station: STATION });
    expect(facts.etaMin).toBe(5);
    const operation = operationFacts(ROW, AIRBORNE, { locale: 'es-DO' });
    expect(arrivalOf(facts, operation)).toEqual({ kind: 'flight', at: operation.estimated });
    // No estimate in the row: the count.
    expect(arrivalOf(facts, operationFacts({ ...ROW, estimatedAt: null }, AIRBORNE, { locale: 'es-DO' })))
      .toEqual({ kind: 'count', min: 5 });
    // Other traffic, without an operation: the count.
    expect(arrivalOf(flightFacts(AIRBORNE, null, { station: STATION }), null)).toEqual({ kind: 'count', min: 5 });
    // Landed (an actual time) the row has no arrival to tell beyond the count, which the ground never has.
    const landed = operationFacts({ ...ROW, actualAt: '2026-11-13T15:20:00Z' }, AIRBORNE, { locale: 'es-DO' });
    expect(arrivalOf(facts, landed)).toEqual({ kind: 'count', min: 5 });
    expect(arrivalOf({ ...facts, altitude: { ft: null, ground: true }, etaMin: null }, operation)).toBeNull();
    // A departure never arrives here.
    expect(arrivalOf(facts, { ...operation, direction: 'departure' })).toBeNull();
    expect(arrivalOf(null, operation)).toBeNull();
  });
});
