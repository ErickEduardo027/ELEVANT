import { describe, expect, it } from 'vitest';
import { followHandoff, followSelectionKey, handoffLanded } from './followHandoff';

// D11 (11 December 2026): the selection a followed flight hands over to when its aircraft goes on under another id.

const LANDED = 'p:0193a6f2-0000-7000-8000-00000000a501';
const NEXT = 'p:0193a6f2-0000-7000-8000-00000000a502';
const row = (flightKey, overrides = {}) => ({ flightKey, visitKey: flightKey, legId: `leg-${flightKey.slice(-4)}`,
  flightNumber: flightKey === LANDED ? 'ZZ501' : 'ZZ502', direction: flightKey === LANDED ? 'Arrival' : 'Departure',
  isDemo: false, ...overrides });
const FLIGHTS = [row(LANDED), row(NEXT)];
const other = (hex, overrides = {}) => ({ id: `h:${hex}`, kind: 'other', hex, flightKey: null, lon: -68.36, lat: 18.57,
  callsign: 'JBU268', ...overrides });
const aviam = (flightKey, overrides = {}) => ({ id: `f:${flightKey}`, kind: 'aviam', hex: 'a0b001', flightKey,
  legId: `leg-${flightKey.slice(-4)}`, flightNumber: 'ZZ502', isDemo: false, lon: -68.36, lat: 18.57, ...overrides });
const ofFlight = map => key => map[key] ?? null;
const selected = { kind: 'flight', id: LANDED };

describe('followHandoff (D11)', () => {
  it('hands a flight whose aircraft goes on as other traffic over to that aircraft, by its address', () => {
    const drawn = [other('a0b001'), other('a0b002')];
    const next = followHandoff({ selection: selected, drawn, flights: FLIGHTS,
      aircraftOfFlight: ofFlight({ [LANDED]: 'h:a0b001' }) });
    expect(next.selection).toEqual({ kind: 'aircraft', id: 'a0b001' });
    expect(next.item).toBe(drawn[0]);
    expect(next.flight).toBe('ZZ501');
  });

  it('hands it over to the next flight of another visit its aircraft goes on as', () => {
    const drawn = [aviam(NEXT)];
    const next = followHandoff({ selection: selected, drawn, flights: FLIGHTS,
      aircraftOfFlight: ofFlight({ [LANDED]: `f:${NEXT}` }) });
    expect(next.selection).toEqual({ kind: 'flight', id: NEXT });
    expect(next.item).toBe(drawn[0]);
  });

  it('reads the flight by any id the map reads (a leg id), and the traffic\'s rows when the map has none', () => {
    const drawn = [other('a0b001')];
    const aircraftOfFlight = ofFlight({ [LANDED]: 'h:a0b001' });
    const byLeg = followHandoff({ selection: { kind: 'flight', id: 'leg-a501' }, drawn, flights: FLIGHTS, aircraftOfFlight });
    expect(byLeg.selection).toEqual({ kind: 'aircraft', id: 'a0b001' });
    const byTraffic = followHandoff({ selection: selected, drawn, flights: [], trafficFlights: FLIGHTS, aircraftOfFlight });
    expect(byTraffic.selection).toEqual({ kind: 'aircraft', id: 'a0b001' });
    // Without a flight number the notice names the flight by its id.
    const unnamed = followHandoff({ selection: selected, drawn, flights: [row(LANDED, { flightNumber: ' ' })],
      aircraftOfFlight });
    expect(unnamed.flight).toBe(LANDED);
  });

  it('never hands over while the flight is still drawn (its aircraft parked in its own stand)', () => {
    const drawn = [aviam(LANDED, { flightNumber: 'ZZ501', hex: null }), other('a0b001')];
    expect(followHandoff({ selection: selected, drawn, flights: FLIGHTS,
      aircraftOfFlight: ofFlight({ [LANDED]: 'h:a0b001' }) })).toBeNull();
  });

  it('never hands a demo flight over, nor to one', () => {
    const demoRows = [row(LANDED, { isDemo: true }), row(NEXT)];
    expect(followHandoff({ selection: selected, drawn: [other('a0b001')], flights: demoRows,
      aircraftOfFlight: ofFlight({ [LANDED]: 'h:a0b001' }) })).toBeNull();
    expect(followHandoff({ selection: selected, drawn: [aviam(NEXT, { isDemo: true })], flights: FLIGHTS,
      aircraftOfFlight: ofFlight({ [LANDED]: `f:${NEXT}` }) })).toBeNull();
  });

  it('stays put when the motion names no aircraft, one the write does not draw, or the flight itself', () => {
    const drawn = [other('a0b002')];
    for (const aircraftOfFlight of [ofFlight({}), ofFlight({ [LANDED]: 'h:a0b001' }), ofFlight({ [LANDED]: `f:${LANDED}` }),
      null]) {
      expect(followHandoff({ selection: selected, drawn, flights: FLIGHTS, aircraftOfFlight })).toBeNull();
    }
    // Drawn but hidden in a stand an ELEVANT visit holds: nothing the camera could follow.
    expect(followHandoff({ selection: selected, drawn: [other('a0b001', { hiddenInStand: true })], flights: FLIGHTS,
      aircraftOfFlight: ofFlight({ [LANDED]: 'h:a0b001' }) })).toBeNull();
  });

  it('hands over only a flight\'s selection: an aircraft\'s still names its aircraft, whatever it goes on as', () => {
    const aircraftOfFlight = ofFlight({ [LANDED]: 'h:a0b001' });
    expect(followHandoff({ selection: { kind: 'aircraft', id: 'a0b009' }, drawn: [other('a0b001')], flights: FLIGHTS,
      aircraftOfFlight })).toBeNull();
    expect(followHandoff({ selection: { kind: 'stand', id: 'A6' }, drawn: [other('a0b001')], flights: FLIGHTS,
      aircraftOfFlight })).toBeNull();
    expect(followHandoff({ selection: null, drawn: [other('a0b001')], flights: FLIGHTS, aircraftOfFlight })).toBeNull();
  });

  it('hands the aircraft back to a flight the follow left when the matcher gives it back (a matcher that flaps)', () => {
    // NEXT lost its aircraft back to LANDED, which this follow left a moment ago: only LANDED names it now.
    const drawn = [aviam(LANDED, { flightNumber: 'ZZ501' })];
    const next = followHandoff({ selection: { kind: 'flight', id: NEXT }, drawn, flights: FLIGHTS,
      aircraftOfFlight: ofFlight({ [NEXT]: `f:${LANDED}` }) });
    expect(next.selection).toEqual({ kind: 'flight', id: LANDED });
    expect(next).toMatchObject({ fromId: `f:${NEXT}`, toId: `f:${LANDED}`, flight: 'ZZ502' });
  });

  it('reads the flight on Monitoreo de vuelos, whose rows (a leg id, no flightKey) the map gets for it', () => {
    // The page hands the map its own row of the flight the traffic no longer draws, and selects it by its leg.
    const pageRows = [{ id: 'leg-a501', flightNumber: 'ZZ501', isDemo: false }];
    const drawn = [other('a0b001')];
    const next = followHandoff({ selection: { kind: 'flight', id: 'leg-a501' }, drawn, flights: pageRows,
      trafficFlights: FLIGHTS, aircraftOfFlight: ofFlight({ [LANDED]: 'h:a0b001' }) });
    expect(next).toMatchObject({ selection: { kind: 'aircraft', id: 'a0b001' }, toId: 'h:a0b001', fromId: `f:${LANDED}`,
      flight: 'ZZ501' });
    // A demo flight, as either list says, is never handed over.
    expect(followHandoff({ selection: { kind: 'flight', id: 'leg-a501' }, drawn,
      flights: [{ ...pageRows[0], isDemo: true }], trafficFlights: FLIGHTS,
      aircraftOfFlight: ofFlight({ [LANDED]: 'h:a0b001' }) })).toBeNull();
    // Without a map flight that carries its key, nothing names its aircraft.
    expect(followHandoff({ selection: { kind: 'flight', id: 'leg-a501' }, drawn, flights: pageRows,
      aircraftOfFlight: ofFlight({ [LANDED]: 'h:a0b001' }) })).toBeNull();
  });

  it('knows the page took the handoff under its own id for the same aircraft, and nothing else', () => {
    const drawn = [aviam(NEXT), other('a0b001', { hex: 'a0b009' })];
    const handoff = { from: `flight:${LANDED}`, to: `flight:${NEXT}`, toId: `f:${NEXT}` };
    expect(handoffLanded(handoff, { kind: 'flight', id: NEXT }, drawn)).toBe(true);
    // Monitoreo de vuelos writes the next flight by its leg.
    expect(handoffLanded(handoff, { kind: 'flight', id: `leg-${NEXT.slice(-4)}` }, drawn)).toBe(true);
    expect(handoffLanded(handoff, { kind: 'aircraft', id: 'a0b009' }, drawn)).toBe(false);
    expect(handoffLanded(handoff, null, drawn)).toBe(false);
    expect(handoffLanded(null, { kind: 'flight', id: NEXT }, drawn)).toBe(false);
  });

  it('keys a selection as OccMap does', () => {
    expect(followSelectionKey({ kind: 'aircraft', id: 'a0b001' })).toBe('aircraft:a0b001');
    expect(followSelectionKey(null)).toBe('');
  });
});
