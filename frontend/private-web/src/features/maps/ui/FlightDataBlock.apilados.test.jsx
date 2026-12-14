import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, localeFor, resetLanguageForTests } from '../../../i18n/languageStore';
import { kinematicsMessages } from '../kinematics/kinematicsMessages';
import { mapMessages } from '../mapMessages';
import {
  createAirPicture, createMapFlights, TRAFFIC_FLIGHT_KEY as KEY, TRAFFIC_NOON, TRAFFIC_STATION_ID, trafficInstant,
} from '../testing/trafficFixtures';
import { buildSituation, selectionTarget, toFlightsModel, toPictureModel } from '../traffic/situationModel';
import { createTelemetryStore } from '../traffic/telemetryStore';
import { landedMemory } from '../core/airborneMemory';
import FlightDataBlock, { saidByTheCard, statusLine, unconfirmedLandingLine } from './FlightDataBlock';

// 12 December 2026 (APILADOS): what the data block says of a real flight on the stand the API suggests, and of an
// arrival the map does not draw because nobody confirmed its landing (CM425 at PUJ: Unknown, scheduled 11:30, no
// runway time, no ADS-B). The lab's noon is 11:00 at Punta Cana.
const NOON = Date.parse(TRAFFIC_NOON);
const STATION = Object.freeze({ iataCode: 'PUJ', icaoCode: 'MDPC', name: 'Punta Cana International', latitude: 18.5674,
  longitude: -68.3634 });
const t = createTranslator(mapMessages, 'es');
const en = createTranslator(mapMessages, 'en');
const tk = createTranslator(kinematicsMessages, 'es');
const tkEn = createTranslator(kinematicsMessages, 'en');
const locale = localeFor('es');

/** ZZ500 (no live fix) made a proposal nobody imported, without a stand, with `fields`. */
const unimported = fields => ({ imported: false, turnaround: null, turnaroundId: null, legId: null, stand: null,
  providerStatus: 'Unknown', estimatedAt: null, ...fields });

function situationWith(fields) {
  const raw = createMapFlights();
  const flights = toFlightsModel({ ...raw, flights: raw.flights.map(row => (row.flightKey === KEY.noFix
    ? { ...row, ...unimported(fields) } : row)) });
  return buildSituation({ picture: toPictureModel(createAirPicture({ status: 'Disabled' })), flights, nowMs: NOON,
    estimates: [] });
}

function renderBlock(situation) {
  const store = createTelemetryStore({ clock: { now: () => Date.now() } });
  store.set(situation);
  return render(<FlightDataBlock target={selectionTarget({ kind: 'flight', id: KEY.noFix }, situation)} telemetry={store}
    station={STATION} stationId={TRAFFIC_STATION_ID} onClose={() => {}} onFollow={() => {}} />);
}

const block = () => screen.getByTestId('flight-data-block');
const sourceLine = () => block().querySelector('[data-source-line]');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOON);
});

afterEach(() => {
  cleanup();
  landedMemory.clear();
  act(() => resetLanguageForTests('es'));
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('the data block of a flight on its suggested stand or whose landing nobody confirmed (12 December 2026)', () => {
  it('names the suggested stand in the plan\'s status line, in Spanish and English', () => {
    const flight = { suggestedStandCode: 'b22', imported: false };
    expect(statusLine({ statusKey: 'suggestedStandNotImported' }, tk, flight)).toBe('Posición sugerida B22 · sin importar');
    expect(statusLine({ statusKey: 'suggestedStandNotImported' }, tkEn, flight)).toBe('Suggested stand B22 · not imported');
    expect(statusLine({ statusKey: 'suggestedStandNotImported', parkedStand: 'B24' }, tk, {}))
      .toBe('Posición sugerida B24 · sin importar');
    expect(statusLine({ statusKey: 'landingUnconfirmed' }, tk, flight)).toBe('Aterrizaje sin confirmar');
    // The awaiting texts stay for a stand-less flight.
    expect(statusLine({ statusKey: 'awaitingStandNotImported' }, tk, {})).toBe('Esperando posición · sin importar');
  });

  it('says when the map does not draw an arrival because nobody confirmed its landing', () => {
    const cm425 = { flightKey: 'p:cm425', direction: 'Arrival', isDemo: false, imported: false, phase: 'enroute',
      providerStatus: 'Unknown', scheduledAt: trafficInstant(-30 * 60), estimatedAt: null, actualAt: null,
      actualKind: null, milestones: [] };
    expect(unconfirmedLandingLine(cm425, NOON, { t, locale })).toMatchObject({
      words: 'Aterrizaje sin confirmar · programado 10:30' });
    expect(unconfirmedLandingLine(cm425, NOON, { t: en, locale }).words).toBe('Landing not confirmed · scheduled 10:30');
    expect(unconfirmedLandingLine({ ...cm425, estimatedAt: trafficInstant(-20 * 60) }, NOON, { t, locale }).words)
      .toBe('Aterrizaje sin confirmar · estimado 10:40');
    // Not with a confirmed landing (runway or on-block time, BLOCK_ON, the provider's word), not for a flight F-1
    // does not draw (merely scheduled), not for a demo flight or a departure, and not long before its time.
    expect(unconfirmedLandingLine({ ...cm425, phase: 'landed', actualAt: trafficInstant(-600), actualKind: 'Runway' },
      NOON, { t, locale })).toBeNull();
    expect(unconfirmedLandingLine({ ...cm425, milestones: [{ code: 'BLOCK_ON', actualAt: trafficInstant(-60) }] },
      NOON, { t, locale })).toBeNull();
    expect(unconfirmedLandingLine({ ...cm425, phase: 'arrived', stand: { code: 'A5' } }, NOON, { t, locale })).toBeNull();
    expect(unconfirmedLandingLine({ ...cm425, phase: 'scheduled' }, NOON, { t, locale })).toBeNull();
    expect(unconfirmedLandingLine({ ...cm425, isDemo: true }, NOON, { t, locale })).toBeNull();
    expect(unconfirmedLandingLine({ ...cm425, direction: 'Departure' }, NOON, { t, locale })).toBeNull();
    expect(unconfirmedLandingLine({ ...cm425, scheduledAt: trafficInstant(48 * 60) }, NOON, { t, locale })).toBeNull();
  });

  it('CM425 without a position says the landing is not confirmed, and «Seguir» says why it cannot follow', () => {
    renderBlock(situationWith({ phase: 'enroute', scheduledAt: trafficInstant(-30 * 60) }));
    expect(block()).toHaveAttribute('data-source', 'none');
    expect(sourceLine()).toHaveTextContent('Aterrizaje sin confirmar · programado 10:30');
    expect(block()).not.toHaveTextContent('Sin posición todavía');
    expect(block()).toHaveTextContent('Debía llegar 10:30');
    const follow = screen.getByRole('button', { name: 'Seguir' });
    expect(follow).toHaveAttribute('aria-disabled', 'true');
    expect(follow).toHaveAccessibleDescription(
      'No se puede seguir: el vuelo elegido no tiene ninguna posición conocida en el mapa.');
    cleanup();
    // Its landing confirmed by a runway time, an arrival the map does not draw keeps «Sin posición todavía».
    renderBlock(situationWith({ phase: 'landed', scheduledAt: trafficInstant(-30 * 60), actualAt: trafficInstant(-35 * 60),
      actualKind: 'Runway' }));
    expect(sourceLine()).toHaveTextContent('Sin posición todavía');
  });

  it('never says unconfirmed of an arrival the screens saw land by ADS-B (review of the 12 December 2026 note)', () => {
    // ADS-B saw ZZ500 on the ground 4 minutes ago (CN-65); the provider sent no runway time, and its estimate ended
    // after its 10 minutes at the hold, so the map draws nothing.
    act(() => landedMemory.remember([KEY.noFix], NOON - 4 * 60_000));
    renderBlock(situationWith({ phase: 'enroute', scheduledAt: trafficInstant(-30 * 60) }));
    expect(block()).not.toHaveTextContent('Aterrizaje sin confirmar');
    expect(sourceLine()).toHaveTextContent('Sin posición todavía');
  });

  it('says the suggested stand once on a parked flight: the stand line and the chip, not a third status line', () => {
    const flight = { suggestedStandCode: 'b22', imported: false, stand: null };
    const parked = { statusKey: 'suggestedStandNotImported', parkedStand: 'B22' };
    expect(saidByTheCard(parked, flight)).toBe(true);
    // Without a suggestion of its own (the stand it is drawn on) the status line is the only one that names it.
    expect(saidByTheCard(parked, { ...flight, suggestedStandCode: null })).toBe(false);
    expect(saidByTheCard({ statusKey: 'awaitingStandNotImported' }, flight)).toBe(false);
    expect(saidByTheCard({ statusKey: 'landingUnconfirmed' }, flight)).toBe(false);
  });
});
