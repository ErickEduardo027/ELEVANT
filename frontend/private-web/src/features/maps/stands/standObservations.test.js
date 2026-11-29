import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mapOccupancyToRampPositions } from '../../positions-map/positionsMapMappers';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { destinationPoint } from '../airport/geo';
import { layoutStandReferences } from '../airport/layoutIndex';
import { SCENARIO_AGENTS, boardStand, boardVisit } from '../testing/mapFixtures';
import { attachStandGeometry, deriveDisplayStatus, withStandDisplay } from './standModel';
import {
  NO_OBSERVATIONS, OBSERVATION_HOLD_MS, OBSERVED_STILL_BELOW_MS, nextStandObservations, observedAircraftName,
  observedStandOfAircraft,
} from './standObservations';
import { legendEntries } from '../ui/legendEntries';
import { createTranslator } from '../../../i18n/languageStore';
import { mapMessages } from '../mapMessages';
import { buildStandFeatures } from './standFeatures';
import { standTooltip } from './standInteractions';
import { standStatus } from './standStatus';
import { useStandObservations } from './useStandObservations';

// «Ocupado · obs.» (owner decision of 2026-11-28, POS-01): a stand without a visit where ADS-B sees an aircraft parked.
const NOW = Date.parse('2026-11-28T18:07:00Z');
const SECOND = 1000;
const iso = ms => new Date(ms).toISOString();
const REFERENCES = layoutStandReferences(MDPC_LAYOUT);
const { marta } = SCENARIO_AGENTS;

const positionsOf = stands => attachStandGeometry(mapOccupancyToRampPositions(REFERENCES, { positions: stands }, iso(NOW)),
  MDPC_LAYOUT);
const FREE = positionsOf([boardStand('A05', { coveredBy: [marta], turnarounds: [] }), boardStand('A06', { turnarounds: [] })]);
const standOf = (stands, code) => stands.find(stand => stand.id === code);
const centreOf = code => standOf(FREE, code).geometry.center;

// An aircraft of the map situation (traffic/situationModel.js), live on the ground at `at` ([lng, lat]).
function aircraftAt(at, { id = 'h:0c2f1a', gsMs = 0, onGround = true, quality = 'live', positionAt = NOW, ...extra } = {}) {
  return Object.freeze({
    id, hex: id.startsWith('h:') ? id.slice(2) : null, kind: 'other', lon: at[0], lat: at[1], gsMs, onGround, quality,
    positionAt, ageS: 0, callsign: 'AAL1619', registration: 'N123AA', typeIcao: 'A321', hiddenInStand: false, ...extra,
  });
}
const read = (previous, aircraft, nowMs = NOW, stands = FREE) => nextStandObservations(previous, { stands, aircraft, nowMs });

describe('nextStandObservations', () => {
  it('a parked aircraft inside a free stand is observed there, with who it is and since when', () => {
    const reading = read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5'))]);
    expect([...reading.observed.keys()]).toEqual(['A5']);
    expect(reading.observed.get('A5')).toEqual({
      aircraftId: 'h:0c2f1a', hex: '0C2F1A', callsign: 'AAL1619', flightNumber: null, registration: 'N123AA',
      typeIcao: 'A321', since: NOW,
    });
    expect(observedAircraftName(reading.observed.get('A5'))).toBe('AAL1619 · N123AA · A321');
  });

  it('a moving, airborne or estimated aircraft marks nothing', () => {
    const at = centreOf('A5');
    expect(read(NO_OBSERVATIONS, [aircraftAt(at, { gsMs: OBSERVED_STILL_BELOW_MS })]).observed.size).toBe(0);
    expect(read(NO_OBSERVATIONS, [aircraftAt(at, { onGround: false, gsMs: 0 })]).observed.size).toBe(0);
    expect(read(NO_OBSERVATIONS, [aircraftAt(at, { quality: 'estimated' })]).observed.size).toBe(0);
    // Under 2 kt it stands still; a speed nobody knows is a still aircraft too, as the stand model reads it.
    expect(read(NO_OBSERVATIONS, [aircraftAt(at, { gsMs: OBSERVED_STILL_BELOW_MS - 0.1 })]).observed.size).toBe(1);
    expect(read(NO_OBSERVATIONS, [aircraftAt(at, { gsMs: null })]).observed.size).toBe(1);
  });

  it('an aircraft inside a stand OCC assigned a visit to is read on that stand, never lent to a neighbour', () => {
    const assigned = positionsOf([boardStand('A05', { turnarounds: [boardVisit({ nowMs: NOW, arrivalInMin: 90 })] }),
      boardStand('A06', { turnarounds: [] })]);
    // The stand model decides whether it shows: the assignment wins while the visit is live (below).
    expect([...read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5'))], NOW, assigned).observed.keys()]).toEqual(['A5']);
  });

  it('keeps the observation while the aircraft is in the box at any speed and for the hold once it left, then frees', () => {
    const parked = read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5'))]);
    // Pushing back inside the box: still the same aircraft, since the same instant, and the same object.
    const pushing = read(parked, [aircraftAt(centreOf('A5'), { gsMs: 2 })], NOW + 5 * SECOND);
    expect(pushing.observed).toBe(parked.observed);
    // Out of the box (200 m away, taxiing): the stand keeps it for the hold, measured from the last read it was there.
    const away = destinationPoint(centreOf('A5'), 0, 200);
    const left = read(pushing, [aircraftAt(away, { gsMs: 6 })], NOW + 10 * SECOND);
    expect(left.observed.get('A5')).toMatchObject({ aircraftId: 'h:0c2f1a', since: NOW });
    const later = read(left, [aircraftAt(away, { gsMs: 6 })], NOW + 5 * SECOND + OBSERVATION_HOLD_MS - 1);
    expect(later.observed.has('A5')).toBe(true);
    const gone = read(later, [aircraftAt(away, { gsMs: 6 })], NOW + 5 * SECOND + OBSERVATION_HOLD_MS);
    expect(gone.observed.size).toBe(0);
    // A read without the aircraft (another one far away) holds it the same way.
    const missing = read(parked, [aircraftAt(away, { id: 'h:aaaaaa', gsMs: 8 })], NOW + 20 * SECOND);
    expect(missing.observed.has('A5')).toBe(true);
  });

  it('a taxiing aircraft crossing boxes never marks them, so the stands do not flicker', () => {
    let reading = NO_OBSERVATIONS;
    ['A5', 'A6', 'A5'].forEach((code, index) => {
      reading = read(reading, [aircraftAt(centreOf(code), { gsMs: 5 })], NOW + index * 5 * SECOND);
      expect(reading.observed.size).toBe(0);
    });
  });

  it('reads each aircraft on one stand, and nothing without stands or without a picture time', () => {
    const two = read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5')), aircraftAt(centreOf('A6'), { id: 'h:bbbbbb' })]);
    expect([...two.observed.keys()].sort()).toEqual(['A5', 'A6']);
    expect(observedStandOfAircraft([])).toEqual(new Map());
    expect(read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5'))], NOW, [])).toBe(NO_OBSERVATIONS);
    // The picture's time from its aircraft when no instant is given.
    expect(nextStandObservations(NO_OBSERVATIONS, { stands: FREE, aircraft: [aircraftAt(centreOf('A5'))] })
      .observed.get('A5').since).toBe(NOW);
    expect(nextStandObservations(NO_OBSERVATIONS, { stands: FREE, aircraft: [] })).toBe(NO_OBSERVATIONS);
  });
});

describe('the stand model with an observation', () => {
  const observed = read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5'))]).observed;

  it('a free stand with a parked aircraft reads «Ocupado · obs.», the others stay free', () => {
    const shown = withStandDisplay(FREE, { nowMs: NOW, observedByStand: observed });
    const [a5, a6] = [standOf(shown, 'A5'), standOf(shown, 'A6')];
    expect(a5).toMatchObject({ displayStatus: 'observed', signals: [] });
    expect(a5.display).toMatchObject({ state: 'observed', visit: null, aircraftType: 'A321', footprint: null });
    expect(a5.display.observed).toBe(observed.get('A5'));
    expect(a6.displayStatus).toBe('available');
    expect(observedStandOfAircraft(shown)).toEqual(new Map([['h:0c2f1a', 'A5']]));
    expect(shown.filter(stand => stand.displayStatus === 'observed')).toHaveLength(1);
    expect(standStatus(a5)).toEqual({
      state: 'observed', reason: { key: 'observed', params: { aircraft: 'AAL1619 · N123AA · A321', sinceAt: NOW } }, next: null,
    });
  });

  it('an assigned stand keeps its assignment whatever ADS-B sees on it', () => {
    const planned = positionsOf([boardStand('A05', { turnarounds: [boardVisit({ nowMs: NOW, arrivalInMin: 90 })] })]);
    expect(deriveDisplayStatus(standOf(planned, 'A5'), { nowMs: NOW, observedByStand: observed }))
      .toMatchObject({ state: 'planned', observed: null });
    // Without the observation, a free stand is free, as before.
    expect(deriveDisplayStatus(standOf(FREE, 'A5'), { nowMs: NOW })).toMatchObject({ state: 'available', observed: null });
  });

  it('a stand whose only visit pushed back, not yet released by OCC, reads «Ocupado · obs.» with an aircraft parked', () => {
    // B25's case of the review: the board keeps the visit until «Liberar»; another aircraft parks there hours later.
    const left = boardVisit({ nowMs: NOW, flight: 'DM401', arrivalInMin: -300, departureInMin: -240, arrived: true });
    const pushedBack = [{ code: 'BLOCK_ON', actualAt: iso(NOW - 298 * 60 * SECOND) },
      { code: 'PUSHBACK', actualAt: iso(NOW - 240 * 60 * SECOND) }];
    const flightsByTurnaround = { 'turn-DM401': [
      { direction: 'Arrival', phase: 'arrived', milestones: pushedBack },
      { direction: 'Departure', phase: 'scheduled', milestones: pushedBack },
    ] };
    const served = positionsOf([boardStand('A05', { turnarounds: [left] }), boardStand('A06', { turnarounds: [] })]);
    const reading = read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5'))], NOW, served).observed;
    expect(reading.get('A5')).toMatchObject({ aircraftId: 'h:0c2f1a', since: NOW });
    const shown = withStandDisplay(served, { nowMs: NOW, flightsByTurnaround, observedByStand: reading });
    expect(standOf(shown, 'A5')).toMatchObject({ displayStatus: 'observed' });
    expect(standOf(shown, 'A5').display).toMatchObject({ state: 'observed', visit: null, observed: reading.get('A5') });
    expect(observedStandOfAircraft(shown)).toEqual(new Map([['h:0c2f1a', 'A5']]));
    // The same once its departure leg departed.
    const departed = withStandDisplay(served, { nowMs: NOW, observedByStand: reading,
      flightsByTurnaround: { 'turn-DM401': { direction: 'Departure', phase: 'departed' } } });
    expect(standOf(departed, 'A5').displayStatus).toBe('observed');
    // While the board alone still holds the visit (no map flights say it left), the assignment wins.
    expect(standOf(withStandDisplay(served, { nowMs: NOW, observedByStand: reading }), 'A5').displayStatus)
      .not.toBe('observed');
  });
});

describe('what the map and its legend say of «Ocupado · obs.»', () => {
  const observed = read(NO_OBSERVATIONS, [aircraftAt(centreOf('A5'))]).observed;
  const shown = withStandDisplay(FREE, { nowMs: NOW, observedByStand: observed });
  const properties = (collection, id) => collection.features.find(feature => feature.id === id)?.properties;

  it('the terminal chip counts it as taken, its full label names the aircraft, and the tooltip too', () => {
    const features = buildStandFeatures(shown, { nowMs: NOW });
    const free = buildStandFeatures(FREE, { nowMs: NOW });
    expect(properties(features.groups, 'A').busy).toBe(properties(free.groups, 'A').busy + 1);
    expect(properties(features.polygons, 'A5').state).toBe('observed');
    expect(properties(features.labels, 'A5')).toMatchObject({ label1: 'A5', label2: 'A5', glyph: null, footprint: null });
    expect(properties(features.labels, 'A5').label3.split('\n').slice(0, 2)).toEqual(['A5', 'AAL1619 · N123AA · A321 · obs.']);
    const tip = standTooltip('A5', shown, createTranslator(mapMessages, 'es'), 'es');
    expect(tip.title).toBe('A5 · Ocupado · obs.');
    expect(tip.detail).toContain('AAL1619 · N123AA · A321 · obs.');
    expect(standTooltip('A5', shown, createTranslator(mapMessages, 'en'), 'en').title).toBe('A5 · Occupied · obs.');
  });

  it('the legend lists the state only while a stand reads it', () => {
    expect(legendEntries({ stands: shown }).states).toContain('observed');
    expect(legendEntries({ stands: FREE }).states).not.toContain('observed');
  });
});

describe('useStandObservations', () => {
  it('keeps the previous reading between two reads, and its identity while nothing changes', () => {
    const parked = [aircraftAt(centreOf('A5'))];
    const { result, rerender } = renderHook(({ stands, aircraft }) => useStandObservations(stands, aircraft),
      { initialProps: { stands: FREE, aircraft: parked } });
    const first = result.current;
    expect([...first.keys()]).toEqual(['A5']);
    rerender({ stands: FREE, aircraft: [aircraftAt(centreOf('A5'), { positionAt: NOW + 5 * SECOND })] });
    expect(result.current).toBe(first);
    const away = destinationPoint(centreOf('A5'), 0, 200);
    rerender({ stands: FREE, aircraft: [aircraftAt(away, { gsMs: 6, positionAt: NOW + 10 * SECOND })] });
    expect(result.current).toBe(first);
    rerender({ stands: FREE, aircraft: [aircraftAt(away, { gsMs: 6, positionAt: NOW + 5 * SECOND + OBSERVATION_HOLD_MS })] });
    expect(result.current.size).toBe(0);
  });
});
