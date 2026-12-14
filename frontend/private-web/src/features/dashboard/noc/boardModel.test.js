import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import {
  createAirPicture, createDemoBlock, createDemoFlights, createEstimates, createMapFlights, TRAFFIC_FLIGHT_KEY, TRAFFIC_NOON,
  trafficInstant,
} from '../../maps/testing/trafficFixtures';
import { buildSituation, toFlightsModel, toPictureModel } from '../../maps/traffic/situationModel';
import { readSelection, writeSelection } from '../../maps/core/mapSelection';
import {
  actualAhead, airborneFlightKeys, BOARD_HOURS_BACK, BOARD_LEGEND_KEYS, bestTime, boardFlightsOf, boardLegendKeys, buildBoard,
  filterVisits, flightPhaseAt, flightStatus, providerArrivalStatusKey, providerRunwayHappened, selectionIdOf, shownTime,
  VISIT_FILTERS,
} from './boardModel';
import { consoleMessages } from './consoleMessages';

const NOW = Date.parse(TRAFFIC_NOON);
const MINUTE = 60_000;
const t = createTranslator(consoleMessages, 'es');
const FLIGHTS = createMapFlights().flights;
const legOf = key => FLIGHTS.find(flight => flight.flightKey === key);
const numbers = strips => strips.map(item => item.flightNumber);

// A turnaround of the planning snapshot as the API sends it (OccTurnaroundResponse), synthetic.
function planTurnaround(id, overrides = {}) {
  return {
    id, operationCode: `PLAN-${id.slice(-3)}`, operationDate: '2026-11-13', status: 'Confirmed',
    airline: { id: 'airline-1', iataCode: 'ZZ', icaoCode: 'ZZZ', name: 'Zeta Air de prueba' },
    aircraft: null, stand: { id: 'stand-a5', code: 'A05', terminal: { id: 'terminal-a', code: 'A', name: 'Terminal A' } },
    arrival: null, departure: null, operation: null,
    agents: [{ assignmentId: `assignment-${id}`, agentId: 'agent-1', displayName: 'Agente de prueba' }],
    equipment: [], services: [],
    ...overrides,
  };
}

describe('boardModel', () => {
  it('orders arrivals and departures by their best time with its kind', () => {
    // Seven decimals, as .NET writes them, cut to milliseconds.
    expect(bestTime({ scheduledAt: '2026-11-13T15:00:00Z', estimatedAt: '2026-11-13T15:05:00.1234567+00:00',
      actualAt: null })).toEqual({ at: NOW + 5 * MINUTE + 123, kind: 'estimated' });
    expect(bestTime({ scheduledAt: '2026-11-13T15:00:00Z', actualAt: '2026-11-13T14:58:00Z' }))
      .toEqual({ at: NOW - 2 * MINUTE, kind: 'actual' });
    expect(bestTime({ scheduledAt: '2026-11-13T15:00:00Z' })).toEqual({ at: NOW, kind: 'scheduled' });
    expect(bestTime({ scheduledAt: null })).toBeNull();
    expect(bestTime(null)).toBeNull();

    const board = buildBoard({ flights: FLIGHTS, nowMs: NOW, t });
    // ZZ300 landed 22 min ago (actual), ZZ161 comes in 10 min (estimated), ZZ500 in 48 (estimated).
    expect(numbers(board.arrivals)).toEqual(['ZZ300', 'ZZ161', 'ZZ500']);
    expect(board.arrivals.map(item => item.time)).toEqual([
      { at: NOW - 22 * MINUTE, kind: 'actual', actualKind: 'OnBlock' }, { at: NOW + 10 * MINUTE, kind: 'estimated' },
      { at: NOW + 48 * MINUTE, kind: 'estimated' },
    ]);
    expect(numbers(board.departures)).toEqual(['ZZ700', 'ZZ301', 'ZZ162']);
    expect(board.departures.map(item => item.time.kind)).toEqual(['actual', 'scheduled', 'scheduled']);
    // The order does not depend on the order of the read.
    expect(numbers(buildBoard({ flights: [...FLIGHTS].reverse(), nowMs: NOW, t }).arrivals))
      .toEqual(['ZZ300', 'ZZ161', 'ZZ500']);

    // Each strip has the shape of OccFlightStrip, its stand normalized, and the keys the console selects with.
    expect(board.arrivals[1]).toMatchObject({
      id: TRAFFIC_FLIGHT_KEY.arrival, flightKey: TRAFFIC_FLIGHT_KEY.arrival, visitKey: TRAFFIC_FLIGHT_KEY.arrival,
      direction: 'Arrival', flightNumber: 'ZZ161', counterpartIata: 'MIA', standCode: 'A5', imported: true,
      status: { key: 'approaching', label: 'En aproximación', signal: null }, demo: false, estimated: false,
    });
    expect(board.arrivals[0].status).toMatchObject({ key: 'inOperation', label: 'En operación' });
    expect(board.departures[0].status).toMatchObject({ key: 'departed', label: 'Salió' });
    expect(board.arrivals[2].status.label).toBe('En ruta');
    expect(board.counts).toEqual({ arrivals: 3, departures: 3, toImport: 2, visits: 4 });
  });

  it('an actual time keeps the kind the map flights give it: a runway time only says that it landed (N23)', () => {
    const leg = actualKind => ({ scheduledAt: '2026-11-13T15:00:00Z', actualAt: '2026-11-13T14:58:00Z', actualKind });
    expect(bestTime(leg('Runway'))).toEqual({ at: NOW - 2 * MINUTE, kind: 'actual', actualKind: 'Runway' });
    expect(bestTime(leg('OnBlock'))).toEqual({ at: NOW - 2 * MINUTE, kind: 'actual', actualKind: 'OnBlock' });
    // A planning leg tells no kind, and an estimate or a schedule has none.
    expect(bestTime(leg(undefined))).toEqual({ at: NOW - 2 * MINUTE, kind: 'actual' });
    expect(bestTime({ scheduledAt: '2026-11-13T15:00:00Z', actualAt: null, actualKind: null }))
      .toEqual({ at: NOW, kind: 'scheduled' });
    // The strips carry it: ZZ300's on-block time, written by «Registrar llegada», and ZZ700's take-off.
    const board = buildBoard({ flights: FLIGHTS, nowMs: NOW, t });
    expect(board.arrivals.find(item => item.flightNumber === 'ZZ300').time.actualKind).toBe('OnBlock');
    expect(board.departures.find(item => item.flightNumber === 'ZZ700').time.actualKind).toBe('Runway');
  });

  it('an arrival without a stand reads «Llegada sin posición asignada» and turns attention within 60 min', () => {
    const demo = legOf(TRAFFIC_FLIGHT_KEY.demoArrival);
    // Due in 5 minutes, with only a suggested stand: no stand is assigned yet.
    expect(flightStatus(demo, { nowMs: NOW })).toEqual({ key: 'noStand', signal: 'attention' });
    const later = { ...demo, scheduledAt: new Date(NOW + 90 * MINUTE).toISOString(),
      estimatedAt: new Date(NOW + 90 * MINUTE).toISOString() };
    expect(flightStatus(later, { nowMs: NOW })).toEqual({ key: 'noStand', signal: null });
    expect(flightStatus(later, { nowMs: NOW + 30 * MINUTE })).toEqual({ key: 'noStand', signal: 'attention' });
    // Overdue and still without a stand: still attention.
    expect(flightStatus(later, { nowMs: NOW + 120 * MINUTE }).signal).toBe('attention');
    // A cancelled or diverted flight says so first; a departure never asks for a stand.
    expect(flightStatus({ ...demo, phase: 'cancelled' }, { nowMs: NOW })).toEqual({ key: 'cancelled', signal: 'attention' });
    expect(flightStatus({ ...demo, phase: 'diverted' }, { nowMs: NOW })).toEqual({ key: 'diverted', signal: 'attention' });
    expect(flightStatus(legOf(TRAFFIC_FLIGHT_KEY.demoDeparture), { nowMs: NOW }).key).toBe('scheduled');

    const [strip] = buildBoard({ flights: FLIGHTS, nowMs: NOW, t }).toImport.arrivals;
    expect(strip.status).toEqual({ key: 'noStand', label: 'Llegada sin posición asignada', signal: 'attention' });
    expect(strip.standCode).toBeNull();
    expect(buildBoard({ flights: FLIGHTS, nowMs: NOW, t: createTranslator(consoleMessages, 'en') })
      .toImport.arrivals[0].status.label).toBe('Arrival without an assigned stand');
  });

  it('proposals not imported go to Por importar and keep their demo mark', () => {
    const board = buildBoard({ flights: FLIGHTS, nowMs: NOW, t });
    expect(numbers(board.toImport.arrivals)).toEqual(['ZZ9001']);
    expect(numbers(board.toImport.departures)).toEqual(['ZZ9002']);
    expect(board.toImport.arrivals[0]).toMatchObject({ demo: true, imported: false,
      proposalId: legOf(TRAFFIC_FLIGHT_KEY.demoArrival).proposalId, visitKey: TRAFFIC_FLIGHT_KEY.demoArrival });
    expect(board.toImport.departures[0].demo).toBe(true);
    // They are not repeated on the tabs, and a pair without a turnaround is no «Escala» yet.
    expect([...numbers(board.arrivals), ...numbers(board.departures)]).not.toContain('ZZ9001');
    expect(board.visits.map(item => item.visitKey)).not.toContain(TRAFFIC_FLIGHT_KEY.demoArrival);

    // Once imported, the same key moves to «Llegadas».
    const imported = FLIGHTS.map(flight => (flight.visitKey === TRAFFIC_FLIGHT_KEY.demoArrival
      ? { ...flight, imported: true, turnaroundId: '5d000000-0000-4000-8000-000000009001' } : flight));
    const after = buildBoard({ flights: imported, nowMs: NOW, t });
    expect(after.toImport).toEqual({ arrivals: [], departures: [] });
    expect(numbers(after.arrivals)).toContain('ZZ9001');
    expect(after.arrivals.find(item => item.flightNumber === 'ZZ9001').demo).toBe(true);
  });

  it('marks a strip estimated only when its aircraft position is estimated', () => {
    // The situation the map draws: ZZ161 has its live aircraft, the demo arrival an estimated position (M6).
    const situation = buildSituation({ picture: toPictureModel(createAirPicture()),
      flights: toFlightsModel(createMapFlights()), nowMs: NOW, estimates: createEstimates() });
    const board = buildBoard({ flights: FLIGHTS, aircraft: situation.aircraft, nowMs: NOW, t });
    const all = [...board.arrivals, ...board.departures, ...board.toImport.arrivals, ...board.toImport.departures];
    expect(all.filter(item => item.estimated).map(item => item.flightNumber)).toEqual(['ZZ9001']);
    // ZZ161's time is an estimate, yet its aircraft is live: the time says «est.» by its kind, the strip is not estimated.
    const live = board.arrivals.find(item => item.flightNumber === 'ZZ161');
    expect(live).toMatchObject({ estimated: false, time: { kind: 'estimated' } });
    // Without the situation nothing is estimated.
    expect(buildBoard({ flights: FLIGHTS, nowMs: NOW, t }).toImport.arrivals[0].estimated).toBe(false);
  });

  it('the legend names only the marks the visible tab draws', () => {
    expect(BOARD_LEGEND_KEYS).toEqual(['attention', 'urgent', 'demo', 'estimated', 'delay']);
    const situation = buildSituation({ picture: toPictureModel(createAirPicture()),
      flights: toFlightsModel(createMapFlights()), nowMs: NOW, estimates: createEstimates() });
    const board = buildBoard({ flights: FLIGHTS, aircraft: situation.aircraft, nowMs: NOW, t });
    // «Llegadas» with «Por importar»: the demo arrival without a stand, due within the hour (amber), demo and estimated.
    const arrivals = [...board.arrivals, ...board.toImport.arrivals];
    expect(arrivals.find(item => item.flightNumber === 'ZZ9001')).toMatchObject({ demo: true, estimated: true,
      status: { key: 'noStand', signal: 'attention' } });
    // The synthetic day also runs a few arrivals late (CN-32): their delay chips add the delay to the legend.
    expect(boardLegendKeys({ strips: arrivals })).toEqual(['attention', 'demo', 'estimated', 'delay']);
    // Without the demo pair and the late ones the same tab has nothing to explain: no legend.
    const plain = arrivals.filter(item => !item.demo && !(item.delayMinutes >= 5));
    expect(plain.some(item => item.status.signal || item.estimated)).toBe(false);
    expect(boardLegendKeys({ strips: plain })).toEqual([]);
    // An urgent strip says so; a strip that is only demo, only that.
    expect(boardLegendKeys({ strips: [{ status: { signal: 'urgent' } }, { demo: true, status: { signal: null } }] }))
      .toEqual(['urgent', 'demo']);
    // «Escalas»: a visit without a stand or an agent draws the amber triangle; a demo visit its plate.
    expect(boardLegendKeys({ visits: [{ missing: ['agents'], demo: false }, { missing: [], demo: true }] }))
      .toEqual(['attention', 'demo']);
    expect(boardLegendKeys({ visits: [{ missing: null }, { missing: [] }] })).toEqual([]);
    expect(boardLegendKeys()).toEqual([]);
    // A delay chip (CN-32) names its meaning from 5 minutes, and the amber triangle it carries from 15.
    const late = minutes => ({ status: { signal: null }, delayMinutes: minutes });
    expect(boardLegendKeys({ strips: [late(4)] })).toEqual([]);
    expect(boardLegendKeys({ strips: [late(8)] })).toEqual(['delay']);
    expect(boardLegendKeys({ strips: [late(20)] })).toEqual(['attention', 'delay']);
  });

  it('groups the two legs of a visit and its missing resources', () => {
    const flights = FLIGHTS;
    const id161 = legOf(TRAFFIC_FLIGHT_KEY.arrival).turnaroundId;
    const id300 = legOf(TRAFFIC_FLIGHT_KEY.parkedArrival).turnaroundId;
    const morning = '5d000000-0000-4000-8000-000000000050';
    const planning = [
      planTurnaround(id161, { agents: [] }),
      planTurnaround(id300, { status: 'InProgress', stand: { id: 'stand-a2', code: 'A02', terminal: null } }),
      // Completed this morning, before the map's window: it stays on «Escalas».
      planTurnaround(morning, { status: 'Completed', stand: null, agents: [],
        arrival: { id: 'leg-50', flightNumber: 'ZZ50', origin: { iataCode: 'SDQ' }, destination: { iataCode: 'PUJ' },
          scheduledAt: '2026-11-13T11:00:00Z', estimatedAt: null, actualAt: '2026-11-13T11:05:00Z' },
        departure: { id: 'leg-51', flightNumber: 'ZZ51', origin: { iataCode: 'PUJ' }, destination: { iataCode: 'SDQ' },
          scheduledAt: '2026-11-13T12:00:00Z', estimatedAt: null, actualAt: '2026-11-13T12:10:00Z' } }),
    ];
    const { visits } = buildBoard({ flights, planningTurnarounds: planning, nowMs: NOW, t });
    // By the first time of each visit: this morning, ZZ300 on its stand since 22 min ago, ZZ700 gone 8 min ago, then
    // ZZ161 and ZZ500 to come.
    expect(visits.map(item => item.operationCode)).toEqual(['PLAN-050', 'ZZ300-1113', 'ZZ700-1113', 'ZZ161-1113',
      'ZZ500-1113']);

    const visit161 = visits.find(item => item.turnaroundId === id161);
    expect(visit161).toMatchObject({ visitKey: TRAFFIC_FLIGHT_KEY.arrival, standCode: 'A5', source: 'map',
      missing: ['agents'], agentsCount: 0, inOperation: false, airlineName: 'Zeta Air de prueba' });
    expect(visit161.arrival.flightNumber).toBe('ZZ161');
    expect(visit161.departure.flightNumber).toBe('ZZ162');

    const parked = visits.find(item => item.turnaroundId === id300);
    expect(parked).toMatchObject({ missing: [], inOperation: true, onStand: true, ended: false });
    expect([parked.arrival.flightNumber, parked.departure.flightNumber]).toEqual(['ZZ300', 'ZZ301']);
    // ZZ700 pushed back and left: its visit ended; ZZ500 is not in the day's planning snapshot, so nothing is claimed.
    expect(visits.find(item => item.operationCode === 'ZZ700-1113')).toMatchObject({ ended: true, onStand: false });
    expect(visits.find(item => item.operationCode === 'ZZ500-1113')).toMatchObject({ missing: null, agentsCount: null });

    const earlier = visits.find(item => item.turnaroundId === morning);
    expect(earlier).toMatchObject({ source: 'planning', completed: true, missing: [], standCode: null });
    expect(earlier.arrival).toMatchObject({ flightNumber: 'ZZ50', counterpartIata: 'SDQ', flightKey: null,
      time: { at: Date.parse('2026-11-13T11:05:00Z'), kind: 'actual' }, status: { key: 'completed', label: 'Completada' } });
    expect(earlier.departure.counterpartIata).toBe('SDQ');

    // ZZ500 departs tomorrow, past the map's window: its visit takes that leg from the planning snapshot.
    const id500 = legOf(TRAFFIC_FLIGHT_KEY.noFix).turnaroundId;
    const withDeparture = buildBoard({ flights, nowMs: NOW, t, planningTurnarounds: [planTurnaround(id500, {
      stand: { id: 'stand-b30', code: 'B30', terminal: null },
      departure: { id: 'leg-501', flightNumber: 'ZZ501', origin: { iataCode: 'PUJ' }, destination: { iataCode: 'MIA' },
        scheduledAt: '2026-11-14T05:00:00Z', estimatedAt: null, actualAt: null } })] });
    const visit500 = withDeparture.visits.find(item => item.turnaroundId === id500);
    expect(visit500.arrival.flightKey).toBe(TRAFFIC_FLIGHT_KEY.noFix);
    expect(visit500.departure).toMatchObject({ flightNumber: 'ZZ501', flightKey: null, legId: 'leg-501',
      counterpartIata: 'MIA', standCode: 'B30', time: { kind: 'scheduled' } });
    expect(visit500).toMatchObject({ missing: [], agentsCount: 1 });
    // Still one visit per turnaround, and the departure stays off «Salidas», which lists the map's window.
    expect(withDeparture.visits.filter(item => item.turnaroundId === id500)).toHaveLength(1);
    expect(numbers(withDeparture.departures)).not.toContain('ZZ501');
  });

  it('lists the map flights of the last two hours only, though the map reads six back (M3)', () => {
    expect(BOARD_HOURS_BACK).toBe(2);
    // A visit that ended three hours ago: in the map's wider read (MAP_FLIGHTS_WINDOW, 6 h back), off the board.
    const oldTurnaround = '5d000000-0000-4000-8000-000000000090';
    const done = {
      ...legOf(TRAFFIC_FLIGHT_KEY.parkedArrival), flightKey: 'l:old-arrival', legId: 'old-arrival',
      flightNumber: 'ZZ90', turnaroundId: oldTurnaround, scheduledAt: trafficInstant(-200 * 60),
      estimatedAt: null, actualAt: trafficInstant(-195 * 60),
    };
    const gone = {
      ...legOf(TRAFFIC_FLIGHT_KEY.parkedArrival), direction: 'Departure', flightKey: 'l:old-departure',
      legId: 'old-departure', flightNumber: 'ZZ91', phase: 'departed', turnaroundId: oldTurnaround,
      scheduledAt: trafficInstant(-185 * 60),
      estimatedAt: null, actualAt: trafficInstant(-180 * 60),
    };
    // Two hours ago to the minute stays: the server's own window (2 hours back) is inclusive.
    const edge = { ...done, flightKey: 'l:edge', legId: 'edge', flightNumber: 'ZZ92', turnaroundId: null,
      scheduledAt: trafficInstant(-120 * 60), actualAt: null };
    const wide = [...FLIGHTS, done, gone, edge];
    expect(boardFlightsOf(wide, NOW).map(item => item.flightNumber)).toEqual([...numbers(FLIGHTS), 'ZZ92']);
    const board = buildBoard({ flights: wide, nowMs: NOW, t });
    const before = buildBoard({ flights: FLIGHTS, nowMs: NOW, t });
    expect(numbers(board.arrivals)).toEqual(['ZZ92', ...numbers(before.arrivals)]);
    expect(numbers(board.departures)).toEqual(numbers(before.departures));
    expect(board.visits.map(item => item.turnaroundId)).not.toContain(oldTurnaround);
    expect(board.counts).toEqual({ ...before.counts, arrivals: before.counts.arrivals + 1 });
    // An aircraft still on its stand keeps both legs, however old its arrival, as the server keeps them.
    const parked = { ...done, phase: 'arrived', milestones: [] };
    const waiting = { ...gone, phase: 'scheduled', actualAt: null, milestones: [] };
    expect(boardFlightsOf([parked, waiting], NOW).map(item => item.flightNumber)).toEqual(['ZZ90', 'ZZ91']);
    // Without a best time a row stays; without a valid now, every row.
    expect(boardFlightsOf([{ flightKey: 'l:none' }], NOW)).toHaveLength(1);
    expect(boardFlightsOf(wide, Number.NaN)).toBe(wide);
    expect(boardFlightsOf(null, NOW)).toEqual([]);
  });

  it('filters visits by derived resource state', () => {
    const id161 = legOf(TRAFFIC_FLIGHT_KEY.arrival).turnaroundId;
    const id300 = legOf(TRAFFIC_FLIGHT_KEY.parkedArrival).turnaroundId;
    // ZZ161 has no stand yet, in the planning snapshot and in the map flights alike.
    const flights = FLIGHTS.map(flight => (flight.turnaroundId === id161 ? { ...flight, stand: null } : flight));
    const planning = [
      planTurnaround(id161, { stand: null }),
      planTurnaround(id300, { status: 'InProgress' }),
      planTurnaround('5d000000-0000-4000-8000-000000000060', { status: 'Completed', stand: null, agents: [] }),
      // Returned to the agent: still in operation (isInOperation), with the turnaround Confirmed.
      planTurnaround('5d000000-0000-4000-8000-000000000070', { operation: { id: 'op-70', status: 'Returned' } }),
    ];
    const { visits } = buildBoard({ flights, planningTurnarounds: planning, nowMs: NOW, t });
    const codes = list => list.map(item => item.operationCode).sort();
    expect(VISIT_FILTERS).toEqual(['all', 'inOperation', 'needsResources', 'completed']);
    expect(filterVisits(visits, 'all')).toHaveLength(visits.length);
    expect(codes(filterVisits(visits, 'inOperation'))).toEqual(['PLAN-070', 'ZZ300-1113', 'ZZ700-1113']);
    // The turnaround without a stand needs resources; a completed one never does.
    expect(codes(filterVisits(visits, 'needsResources'))).toEqual(['ZZ161-1113']);
    expect(codes(filterVisits(visits, 'completed'))).toEqual(['PLAN-060']);
    expect(filterVisits(undefined, 'all')).toEqual([]);
    expect(() => filterVisits(visits, 'inProgress')).toThrow(RangeError);
  });

  it('takes the stand of a visit from its map flights, fresher than the planning snapshot', () => {
    const id161 = legOf(TRAFFIC_FLIGHT_KEY.arrival).turnaroundId;
    const visitOf = board => board.visits.find(item => item.turnaroundId === id161);
    const lacking = board => filterVisits(board.visits, 'needsResources').map(item => item.operationCode);

    // Assigned on another screen after the snapshot was read (contratos 2.7: the map flights are re-read on
    // occ_planning, the snapshot on its 60 s poll): the snapshot has no stand yet, the map flights say A5.
    const assigned = buildBoard({ flights: FLIGHTS, planningTurnarounds: [planTurnaround(id161, { stand: null })],
      nowMs: NOW, t });
    expect(visitOf(assigned)).toMatchObject({ standCode: 'A5', missing: [], source: 'map' });
    expect(visitOf(assigned).arrival.status.key).toBe('approaching');
    expect(lacking(assigned)).toEqual([]);

    // Released on another screen: the snapshot still says A05, the map flights no stand, as the strip says.
    const released = FLIGHTS.map(flight => (flight.turnaroundId === id161 ? { ...flight, stand: null } : flight));
    const freed = buildBoard({ flights: released, planningTurnarounds: [planTurnaround(id161)], nowMs: NOW, t });
    expect(visitOf(freed)).toMatchObject({ standCode: null, missing: ['stand'] });
    expect(visitOf(freed).arrival.status).toMatchObject({ key: 'noStand', label: 'Llegada sin posición asignada' });
    expect(lacking(freed)).toEqual(['ZZ161-1113']);

    // The agents are still the snapshot's: the map flights carry none.
    const unstaffed = buildBoard({ flights: FLIGHTS, nowMs: NOW, t,
      planningTurnarounds: [planTurnaround(id161, { stand: null, agents: [] })] });
    expect(visitOf(unstaffed).missing).toEqual(['agents']);

    // A leg the map's window leaves out takes the stand of its visit too: ZZ501 leaves tomorrow from B30.
    const id500 = legOf(TRAFFIC_FLIGHT_KEY.noFix).turnaroundId;
    const ahead = buildBoard({ flights: FLIGHTS, nowMs: NOW, t, planningTurnarounds: [planTurnaround(id500, {
      stand: null,
      departure: { id: 'leg-501', flightNumber: 'ZZ501', origin: { iataCode: 'PUJ' }, destination: { iataCode: 'MIA' },
        scheduledAt: '2026-11-14T05:00:00Z', estimatedAt: null, actualAt: null } })] });
    expect(ahead.visits.find(item => item.turnaroundId === id500)).toMatchObject({ standCode: 'B30', missing: [],
      departure: { flightNumber: 'ZZ501', flightKey: null, standCode: 'B30' } });
  });

  it('reads «En posición» by the evidence of the stand states, never by the provider’s «Arrived»', () => {
    const id300 = legOf(TRAFFIC_FLIGHT_KEY.parkedArrival).turnaroundId;
    // ZZ300 before its operation starts, so that only the evidence of the stand decides: `milestones` are its
    // operation's (both legs carry them) and `arrival` replaces fields of its arrival leg.
    const flightsWith = (arrival, milestones = []) => FLIGHTS.map(flight => (flight.turnaroundId !== id300 ? flight : {
      ...flight, milestones, turnaround: { ...flight.turnaround, status: 'Confirmed', operationStatus: 'Assigned' },
      ...(flight.direction === 'Arrival' ? arrival : null) }));
    const read = flights => {
      const visit = buildBoard({ flights, nowMs: NOW, t }).visits.find(item => item.turnaroundId === id300);
      return [visit.arrival.status.key, visit.departure.status.key, visit.onStand];
    };
    const arrived = { phase: 'arrived', actualAt: null, actualKind: null };

    // The provider says «Arrived» and nothing recorded the on-block: it landed, it is not on its stand yet.
    expect(read(flightsWith(arrived))).toEqual(['landed', 'scheduled', false]);
    expect(t('status.landed')).toBe('Aterrizó');
    // A runway time only says that it landed, too.
    expect(read(flightsWith({ phase: 'landed', actualAt: trafficInstant(-22 * 60), actualKind: 'Runway' })))
      .toEqual(['landed', 'scheduled', false]);
    // OCC's «Registrar llegada» wrote the on-block time: on its stand, and its departure strip says so as well.
    expect(read(flightsWith({ ...arrived, actualAt: trafficInstant(-22 * 60), actualKind: 'OnBlock' })))
      .toEqual(['onStand', 'onStand', true]);
    // So does a recorded BLOCK_ON, whatever the provider says; and its PUSHBACK ends the visit.
    expect(read(flightsWith(arrived, [{ code: 'BLOCK_ON', actualAt: trafficInstant(-20 * 60) }])))
      .toEqual(['onStand', 'onStand', true]);
    expect(read(flightsWith(arrived, [{ code: 'BLOCK_ON', actualAt: trafficInstant(-20 * 60) },
      { code: 'PUSHBACK', actualAt: trafficInstant(-60) }]))).toEqual(['landed', 'departed', false]);
    // One flight alone reads the same way.
    const [leg] = flightsWith(arrived).filter(flight => flight.flightKey === TRAFFIC_FLIGHT_KEY.parkedArrival);
    expect(flightStatus(leg, { nowMs: NOW }).key).toBe('landed');
    expect(flightStatus({ ...leg, actualAt: trafficInstant(-22 * 60), actualKind: 'OnBlock' }, { nowMs: NOW }).key)
      .toBe('onStand');

    // A demo flight is on its stand from the server's on-block instant (in 5 minutes), not before.
    const demoTurnaround = '5d000000-0000-4000-8000-000000009001';
    const demo = FLIGHTS.map(flight => (flight.visitKey === TRAFFIC_FLIGHT_KEY.demoArrival ? { ...flight,
      imported: true, turnaroundId: demoTurnaround, stand: { id: 'stand-b21', code: 'B21', terminalCode: 'B' } } : flight));
    const demoVisit = nowMs => buildBoard({ flights: demo, nowMs, t }).visits
      .find(item => item.turnaroundId === demoTurnaround);
    expect(demoVisit(NOW)).toMatchObject({ onStand: false, arrival: { status: { key: 'approaching' } } });
    expect(demoVisit(NOW + 6 * MINUTE)).toMatchObject({ onStand: true, arrival: { status: { key: 'onStand' } },
      departure: { status: { key: 'onStand' } } });
  });

  it('says what operation each visit has and when its aircraft left its stand (N30)', () => {
    const visitOf = (board, turnaroundId) => board.visits.find(item => item.turnaroundId === turnaroundId);
    const id700 = legOf(TRAFFIC_FLIGHT_KEY.departed).turnaroundId;
    const board = buildBoard({ flights: FLIGHTS, nowMs: NOW, t });
    // ZZ700 pushed back 14 minutes ago and took off 8 minutes ago: the first evidence, its PUSHBACK, says when it left.
    expect(visitOf(board, id700)).toMatchObject({ operationStatus: 'PendingReview', departedAt: NOW - 14 * MINUTE,
      ended: true });
    // Without its PUSHBACK, its take-off.
    const takeoffOnly = FLIGHTS.map(flight => (flight.turnaroundId === id700 ? { ...flight, milestones: [] } : flight));
    expect(visitOf(buildBoard({ flights: takeoffOnly, nowMs: NOW, t }), id700).departedAt).toBe(NOW - 8 * MINUTE);
    // ZZ300 is still on A2, its operation in progress; ZZ500 has no operation yet. Neither left.
    expect(visitOf(board, legOf(TRAFFIC_FLIGHT_KEY.parkedArrival).turnaroundId))
      .toMatchObject({ operationStatus: 'InProgress', departedAt: null, onStand: true });
    expect(visitOf(board, legOf(TRAFFIC_FLIGHT_KEY.noFix).turnaroundId))
      .toMatchObject({ operationStatus: null, departedAt: null });
    // A diverted or a cancelled arrival ends its visit without leaving the stand.
    const id161 = legOf(TRAFFIC_FLIGHT_KEY.arrival).turnaroundId;
    for (const phase of ['diverted', 'cancelled']) {
      const flights = FLIGHTS.map(flight => (flight.flightKey === TRAFFIC_FLIGHT_KEY.arrival ? { ...flight, phase } : flight));
      expect(visitOf(buildBoard({ flights, nowMs: NOW, t }), id161), phase).toMatchObject({ ended: true, departedAt: null });
    }

    // A demo flight OCC imported: the server's clock took its aircraft off the stand 82 minutes ago (its off-block,
    // 30 minutes after its on-block), with neither a PUSHBACK nor a take-off time on its legs.
    const left = createDemoFlights(createDemoBlock({ imported: true, offBlockAfterMin: 30,
      appearAt: NOW - 120 * MINUTE }), { imported: true });
    const demoId = left.flights.find(flight => flight.flightKey === TRAFFIC_FLIGHT_KEY.demoArrival).turnaroundId;
    expect(visitOf(buildBoard({ flights: left.flights, nowMs: NOW, t }), demoId))
      .toMatchObject({ operationStatus: 'Assigned', departedAt: NOW - 82 * MINUTE, ended: true });
    // An off-block the clock already decided is no departure while the timeline keeps the aircraft parked.
    const parked = createDemoFlights(createDemoBlock({ imported: true, offBlockAfterMin: 30,
      appearAt: NOW - 20 * MINUTE }), { imported: true });
    expect(visitOf(buildBoard({ flights: parked.flights, nowMs: NOW, t }), demoId))
      .toMatchObject({ departedAt: null, onStand: true });

    // A turnaround the map's window leaves out: the planning snapshot's departure time and operation.
    const morning = planTurnaround('5d000000-0000-4000-8000-000000000050', {
      departure: { id: 'leg-51', flightNumber: 'ZZ51', origin: { iataCode: 'PUJ' }, destination: { iataCode: 'SDQ' },
        scheduledAt: '2026-11-13T07:00:00Z', estimatedAt: null, actualAt: '2026-11-13T07:04:00Z' },
      operation: { id: 'op-50', status: 'InProgress' } });
    expect(visitOf(buildBoard({ flights: FLIGHTS, planningTurnarounds: [morning], nowMs: NOW, t }), morning.id))
      .toMatchObject({ source: 'planning', operationStatus: 'InProgress', departedAt: Date.parse('2026-11-13T07:04:00Z') });
    expect(visitOf(buildBoard({ flights: FLIGHTS, planningTurnarounds: [planTurnaround(morning.id)], nowMs: NOW, t }),
      morning.id)).toMatchObject({ operationStatus: null, departedAt: null });
    // The map flights are fresher than the snapshot: ZZ700's operation is theirs.
    const stale = planTurnaround(id700, { operation: { id: 'op-700', status: 'InProgress' } });
    expect(visitOf(buildBoard({ flights: FLIGHTS, planningTurnarounds: [stale], nowMs: NOW, t }), id700).operationStatus)
      .toBe('PendingReview');
  });

  it('names a proposed arrival as the board names its phase, never in the provider’s words (N22)', () => {
    const arrival = (providerStatus, extra = {}) => ({ direction: 'Arrival', flightNumber: 'ZZ9001', providerStatus,
      runwayAt: null, ...extra });
    const said = (providerStatus, extra) => t(`status.${providerArrivalStatusKey(arrival(providerStatus, extra))}`);
    // The server's table (MapFlightPhases.cs, ADR-0042 decision 7): the phase of each word of the provider before the
    // flight's time; a word it does not know, «Landed» and «En Route» among them, is `unknown`.
    const phases = {
      Expected: 'scheduled', Unknown: 'scheduled', CheckIn: 'scheduled', Boarding: 'scheduled', GateClosed: 'scheduled',
      Delayed: 'scheduled', Departed: 'departed', EnRoute: 'enroute', Approaching: 'approaching', Arrived: 'arrived',
      Canceled: 'cancelled', Cancelled: 'cancelled', CanceledUncertain: 'cancelled', Diverted: 'diverted',
      Landed: 'unknown', 'En Route': 'unknown', 'Something else': 'unknown',
    };
    // What the board says of an arrival in that phase, on its assigned stand and not there yet.
    const boardKey = phase => flightStatus({ direction: 'Arrival', phase, stand: { code: 'A05' } },
      { nowMs: NOW, onStand: false }).key;
    for (const [word, phase] of Object.entries(phases)) {
      // In any case and without the spaces around it, as the server reads it.
      for (const written of [word, word.toUpperCase(), word.toLowerCase(), `  ${word}\t`]) {
        expect(providerArrivalStatusKey(arrival(written)), written).toBe(boardKey(phase));
      }
    }

    // Grouped as the board groups them: the provider's nuances are not kept.
    expect(['Approaching', 'Arrived', 'EnRoute', 'Departed', 'Canceled', 'Diverted'].map(word => said(word)))
      .toEqual(['En aproximación', 'Aterrizó', 'En ruta', 'En ruta', 'Cancelado', 'Desviado']);
    expect(['Delayed', 'CheckIn', 'GateClosed', 'Expected'].map(word => said(word))).toEqual(Array(4).fill('Programado'));
    // A word the server does not know is «Sin estado», as on the board.
    expect([said('Holding'), said('Landed'), said('En Route')]).toEqual(Array(3).fill('Sin estado'));
    // Without a word, as a leg nobody reports.
    expect([said(null), said(''), said('   ')]).toEqual(Array(3).fill('Programado'));

    // A runway time gone by says that it landed only when the same read no longer expects the flight (ADR-0042, note of
    // 12 December 2026: providerRunwayHappened): a word that says nothing, without a later revised time, lets it.
    for (const word of ['Approaching', 'EnRoute', 'Departed', 'Unknown', 'Something else', null]) {
      expect(providerArrivalStatusKey(arrival(word, { runwayAt: '2026-11-13T14:58:00Z' }), NOW), String(word)).toBe('landed');
    }
    expect(said('Approaching', { runwayAt: '2026-11-13T14:58:00.1234567+00:00' })).toBe('Aterrizó');
    // A word that says it has not landed here wins over it: the board's word for it, as without a runway time.
    for (const [word, key] of [['Expected', 'scheduled'], ['Delayed', 'scheduled'], ['Canceled', 'cancelled'],
      ['Diverted', 'diverted']]) {
      expect(providerArrivalStatusKey(arrival(word, { runwayAt: '2026-11-13T14:58:00Z' }), NOW), word).toBe(key);
    }
    expect(said('Expected', { runwayAt: '2026-11-13T14:58:00.1234567+00:00' })).toBe('Programado');

    // Only an arrival: a departure, or no item, has no answer.
    expect(providerArrivalStatusKey({ direction: 'Departure', providerStatus: 'Departed', runwayAt: null })).toBeNull();
    expect(providerArrivalStatusKey({ direction: 'Departure', providerStatus: 'Expected',
      runwayAt: '2026-11-13T14:58:00Z' })).toBeNull();
    expect(providerArrivalStatusKey(null)).toBeNull();
  });

  it('selects through the one store with the flightKey of the map flight', () => {
    const board = buildBoard({ flights: FLIGHTS, nowMs: NOW, t });
    const strip = board.arrivals.find(item => item.flightNumber === 'ZZ161');
    expect(selectionIdOf(strip, FLIGHTS)).toBe(TRAFFIC_FLIGHT_KEY.arrival);
    // A leg id or a turnaround id (a band bar, a pending item) resolves to the leg the map holds: of a visit, its arrival.
    const parked = legOf(TRAFFIC_FLIGHT_KEY.parkedArrival);
    expect(selectionIdOf({ legId: parked.legId }, FLIGHTS)).toBe(TRAFFIC_FLIGHT_KEY.parkedArrival);
    expect(selectionIdOf({ flightKey: null, turnaroundId: parked.turnaroundId }, FLIGHTS))
      .toBe(TRAFFIC_FLIGHT_KEY.parkedArrival);
    // Without a map flight, the leg id the URL accepts; nothing to select, null.
    expect(selectionIdOf({ flightKey: null, legId: 'leg-50', turnaroundId: 't-50' }, FLIGHTS)).toBe('leg-50');
    expect(selectionIdOf({}, FLIGHTS)).toBeNull();
    // Written and read back by the selection store of the maps lane, every other key of the URL kept.
    const query = writeSelection('stationId=s-1', { selection: { kind: 'flight', id: selectionIdOf(strip, FLIGHTS) } });
    expect(query.get('stationId')).toBe('s-1');
    expect(readSelection(query).selection).toEqual({ kind: 'flight', id: TRAFFIC_FLIGHT_KEY.arrival });
  });
});

// PAN-01 and MON-06 (QA of 28 November 2026): the API sent arrivals still in the air as «landed», with the provider's
// runway time, a prediction, as their actual time. The board never says «real» of a time to come, and a live airborne
// position contradicts a landing.
describe('boardModel · a landing still to come (note of 28 November 2026)', () => {
  const at = minutes => new Date(NOW + minutes * MINUTE).toISOString();
  const predicted = (key, minutes, extra = {}) => ({ flightKey: key, direction: 'Arrival', flightNumber: key,
    phase: 'landed', providerStatus: 'Expected', scheduledAt: at(minutes - 240), estimatedAt: null, actualAt: at(minutes),
    actualKind: 'Runway', milestones: [], ...extra });

  it('reads an actual time still ahead as an estimate', () => {
    const ws2448 = predicted('WS2448', 396);
    expect(actualAhead(ws2448, NOW)).toBe(true);
    expect(actualAhead(ws2448, NOW + 396 * MINUTE)).toBe(false);
    expect(actualAhead(ws2448, null)).toBe(false);
    expect(bestTime(ws2448, NOW)).toEqual({ at: NOW + 396 * MINUTE, kind: 'estimated' });
    // Its estimate first when it has one; without the server's time, as before.
    expect(bestTime({ ...ws2448, estimatedAt: at(390) }, NOW)).toEqual({ at: NOW + 390 * MINUTE, kind: 'estimated' });
    expect(bestTime(ws2448)).toEqual({ at: NOW + 396 * MINUTE, kind: 'actual', actualKind: 'Runway' });
    // Once reached it is what happened.
    expect(bestTime(predicted('B61669', -2), NOW)).toEqual({ at: NOW - 2 * MINUTE, kind: 'actual', actualKind: 'Runway' });
  });

  it('never reads «landed» from a runway time still ahead, nor while a live position says it flies', () => {
    expect(flightPhaseAt(predicted('AA2301', 55), { nowMs: NOW })).toBe('scheduled');
    // Its time has come (the estimate, else the predicted runway time, else the schedule): en route, as the server says.
    expect(flightPhaseAt(predicted('AA2301', 55, { scheduledAt: at(-10), estimatedAt: at(-5) }), { nowMs: NOW }))
      .toBe('enroute');
    expect(flightPhaseAt(predicted('AA2301', 55, { providerStatus: 'Approaching' }), { nowMs: NOW })).toBe('approaching');
    expect(flightPhaseAt(predicted('AA2301', 55, { providerStatus: 'Arrived' }), { nowMs: NOW })).toBe('enroute');
    expect(flightPhaseAt({ ...predicted('ZZ1', 30), direction: 'Departure', phase: 'departed', providerStatus: 'Boarding' },
      { nowMs: NOW })).toBe('scheduled');
    // A landing gone by is a landing, unless the air picture shows its aircraft live and in the air.
    const down = predicted('B61669', -2);
    expect(flightPhaseAt(down, { nowMs: NOW })).toBe('landed');
    expect(flightPhaseAt(down, { nowMs: NOW, airborne: true })).toBe('enroute');
    expect(flightPhaseAt({ ...down, phase: 'arrived' }, { nowMs: NOW, airborne: true })).toBe('enroute');
    // Any other phase is the server's.
    expect(flightPhaseAt({ ...down, phase: 'approaching' }, { nowMs: NOW, airborne: true })).toBe('approaching');

    const status = (flight, options) => flightStatus({ ...flight, stand: { code: 'A1' } }, { nowMs: NOW, ...options }).key;
    expect(status(predicted('WS2448', 396))).toBe('scheduled');
    expect(status(down)).toBe('landed');
    expect(status(down, { airborne: true })).toBe('enroute');
  });

  it('shows the strip «est.» with its time to come, and the live position over a landing', () => {
    const flights = [
      predicted('p:b61669', 1, { proposalId: 'b61669', imported: false }),
      predicted('l:ws2448', 396, { imported: true, turnaroundId: 't-ws', legId: 'ws', stand: { code: 'A1' } }),
      predicted('l:down', -3, { imported: true, turnaroundId: 't-down', legId: 'down', stand: { code: 'A2' } }),
      predicted('l:flying', -1, { imported: true, turnaroundId: 't-fly', legId: 'fly', stand: { code: 'A3' },
        estimatedAt: at(8) }),
    ];
    const aircraft = [{ flightKey: 'l:flying', quality: 'live', onGround: false },
      { flightKey: 'l:down', quality: 'live', onGround: true }];
    const board = buildBoard({ flights, aircraft, nowMs: NOW, t });
    const strip = key => [...board.arrivals, ...board.toImport.arrivals].find(item => item.flightKey === key);
    expect(strip('p:b61669').time).toEqual({ at: NOW + MINUTE, kind: 'estimated' });
    expect([strip('l:ws2448').time.kind, strip('l:ws2448').status.key]).toEqual(['estimated', 'scheduled']);
    expect([strip('l:down').time.kind, strip('l:down').status.key]).toEqual(['actual', 'landed']);
    expect([strip('l:flying').time, strip('l:flying').status.key])
      .toEqual([{ at: NOW + 8 * MINUTE, kind: 'estimated' }, 'enroute']);
    expect(shownTime(flights[3], { nowMs: NOW })).toEqual({ at: NOW - MINUTE, kind: 'actual', actualKind: 'Runway' });
    expect(shownTime({ ...flights[3], actualKind: 'OnBlock' }, { nowMs: NOW, airborne: true }).kind).toBe('actual');
  });

  it('takes as airborne only a live aircraft in the air', () => {
    expect([...airborneFlightKeys([
      { flightKey: 'a', quality: 'live', onGround: false }, { flightKey: 'b', quality: 'live', onGround: true },
      { flightKey: 'c', quality: 'estimated', onGround: false }, { flightKey: 'd', quality: 'stale', onGround: false },
      { quality: 'live', onGround: false }, null,
    ])]).toEqual(['a']);
    expect(airborneFlightKeys(null).size).toBe(0);
  });

  it('the importer says «landed» only of a runway time gone by', () => {
    // Ahead it is the provider's prediction and the word decides; gone by, a word that says nothing lets it be the
    // landing. Without the server's time, as before, it is taken as gone by.
    const item = { direction: 'Arrival', providerStatus: 'Approaching', runwayAt: at(9) };
    expect(providerArrivalStatusKey(item, NOW)).toBe('approaching');
    expect(providerArrivalStatusKey(item, NOW + 9 * MINUTE)).toBe('landed');
    expect(providerArrivalStatusKey(item)).toBe('landed');
    // «Expected» still expects it, before and after that time (ADR-0042, note of 12 December 2026).
    const expected = { ...item, providerStatus: 'Expected' };
    expect([NOW, NOW + 9 * MINUTE, NOW + 600 * MINUTE].map(nowMs => providerArrivalStatusKey(expected, nowMs)))
      .toEqual(['scheduled', 'scheduled', 'scheduled']);
  });
});

// 12 December 2026 at PUJ: «Importar vuelos» said «Aterrizó» of UA2122, polled at 15:42:48Z with the runway time 15:21Z,
// the word «Expected» and the revised time 17:35Z: the provider still expected it. A runway time gone by is the landing
// of an arrival, or the take-off of a departure, only when the same read no longer expects the flight
// (backend/Elevant.Application/Integration/ProviderRunwayTimes.cs, ADR-0042 note of 12 December 2026).
describe('boardModel · a runway time the provider still expects (note of 12 December 2026)', () => {
  const Z = text => Date.parse(text);
  const READ_AT = Z('2026-12-12T15:48:00Z');
  const RUNWAY = '2026-12-12T15:21:00Z';
  const later = minutes => new Date(Z(RUNWAY) + minutes * MINUTE).toISOString();
  const ua2122 = Object.freeze({ direction: 'Arrival', flightNumber: 'UA2122', providerStatus: 'Expected',
    scheduledAt: '2026-12-12T15:45:00Z', revisedAt: '2026-12-12T17:35:00Z', runwayAt: RUNWAY });
  const arrival = (providerStatus, extra = {}) => ({ ...ua2122, providerStatus, revisedAt: null, ...extra });
  const departure = (providerStatus, extra = {}) => ({ direction: 'Departure', flightNumber: 'UA1614', providerStatus,
    scheduledAt: '2026-12-12T15:10:00Z', revisedAt: null, runwayAt: RUNWAY, ...extra });
  const happened = (item, nowMs = READ_AT) => providerRunwayHappened(item, nowMs);

  it('UA2122 did not land: the importer names it by its word, never «Aterrizó»', () => {
    expect(happened(ua2122)).toBe(false);
    expect(providerArrivalStatusKey(ua2122, READ_AT)).toBe('scheduled');
    expect(t(`status.${providerArrivalStatusKey(ua2122, READ_AT)}`)).toBe('Programado');
    // Its revised time alone would say so too: without the word, it still lands 2 h 14 min after that runway time.
    expect(happened({ ...ua2122, providerStatus: 'Unknown' })).toBe(false);
  });

  it('an arrival landed when its word says so, or says nothing and no revised time expects it later', () => {
    // In the air on the last word, no revised time: the provider is often a poll late to say Arrived.
    expect(providerArrivalStatusKey(arrival('Approaching'), READ_AT)).toBe('landed');
    // The same with a revised time 2 h later: still expected.
    expect(providerArrivalStatusKey(arrival('Approaching', { revisedAt: later(120) }), READ_AT)).toBe('approaching');
    // Unknown with its gate time 8 min after the runway time: the taxi-in, it landed.
    expect(providerArrivalStatusKey(arrival('Unknown', { revisedAt: later(8) }), READ_AT)).toBe('landed');
    // Up to 30 minutes of taxi-in, never more.
    expect(happened(arrival('Unknown', { revisedAt: later(30) }))).toBe(true);
    expect(happened(arrival('Unknown', { revisedAt: later(30.5) }))).toBe(false);
    // A revised time before the runway time expects nothing.
    expect(happened(arrival('EnRoute', { revisedAt: later(-20) }))).toBe(true);
    // «Arrived» is believed, whatever the revised time.
    expect(providerArrivalStatusKey(arrival('Arrived'), READ_AT)).toBe('landed');
    expect(happened(arrival('Arrived', { revisedAt: later(120) }))).toBe(true);
    // Diverted landed elsewhere, cancelled will not come: their own words.
    expect(providerArrivalStatusKey(arrival('Diverted'), READ_AT)).toBe('diverted');
    expect(happened(arrival('Diverted'))).toBe(false);
    for (const word of ['CheckIn', 'Boarding', 'GateClosed', 'Delayed', 'Canceled', 'Cancelled', 'CanceledUncertain']) {
      expect(happened(arrival(word)), word).toBe(false);
    }
    // In any case and without the spaces around it, as the API reads it; a word it does not know says nothing.
    expect(happened(arrival('  eXPECTED\t'))).toBe(false);
    expect(happened(arrival(' arrived ', { revisedAt: later(120) }))).toBe(true);
    expect(happened(arrival('Landed', { revisedAt: later(120) }))).toBe(false);
    expect(happened(arrival('Landed'))).toBe(true);
    expect(happened(arrival(null))).toBe(true);
  });

  it('a runway time still ahead is the provider’s prediction: the word decides (note of 28 November 2026)', () => {
    const ahead = Z(RUNWAY) - MINUTE;
    for (const [word, key] of [['Expected', 'scheduled'], ['Approaching', 'approaching'], ['Arrived', 'landed'],
      ['Unknown', 'scheduled'], ['Diverted', 'diverted']]) {
      expect(happened(arrival(word), ahead), word).toBe(false);
      expect(providerArrivalStatusKey(arrival(word), ahead), word).toBe(key);
    }
    // Reached, it is judged: the very instant counts as gone by, as in the API.
    expect(happened(arrival('Approaching'), Z(RUNWAY))).toBe(true);
  });

  it('a departure took off when its word says so, or says nothing and no revised off-block comes after it', () => {
    expect(happened(departure('Boarding'))).toBe(false);
    expect(happened(departure('EnRoute'))).toBe(true);
    expect(happened(departure('Unknown', { revisedAt: later(4) }))).toBe(false);
    expect(happened(departure('Unknown', { revisedAt: later(0) }))).toBe(true);
    expect(happened(departure('Unknown'))).toBe(true);
    for (const word of ['Expected', 'CheckIn', 'GateClosed', 'Delayed', 'Canceled', 'Cancelled', 'CanceledUncertain']) {
      expect(happened(departure(word)), word).toBe(false);
    }
    for (const word of ['Departed', 'Approaching', 'Arrived', 'Diverted']) {
      expect(happened(departure(word, { revisedAt: later(60) })), word).toBe(true);
    }
    // The same word in both directions: diverted on its way it left, diverted inbound it did not land here.
    expect([happened(departure('Diverted')), happened(arrival('Diverted'))]).toEqual([true, false]);
    expect(happened(departure('Boarding'), Z(RUNWAY) - MINUTE)).toBe(false);
    // The importer's status key is only an arrival's.
    expect(providerArrivalStatusKey(departure('EnRoute'), READ_AT)).toBeNull();
  });

  it('judges the runway time at the provider read that sent it, as the API does; a demo at now (note of 28 November 2026)', () => {
    // Polled at 15:00 with the runway time 15:21 still ahead and the word «Approaching», nobody polled it again: at 15:48
    // that prediction has not come true because the clock went past it (ProviderRunwayTimes.JudgedAt: LastSeenAt).
    const stale = arrival('Approaching', { lastSeenAt: '2026-12-12T15:00:00Z' });
    expect(happened(stale)).toBe(false);
    expect(providerArrivalStatusKey(stale, READ_AT)).toBe('approaching');
    // A read after the runway time with the same words: it landed. The read's very instant counts as gone by.
    expect(happened({ ...stale, lastSeenAt: '2026-12-12T15:25:00Z' })).toBe(true);
    expect(happened({ ...stale, lastSeenAt: RUNWAY })).toBe(true);
    expect(providerArrivalStatusKey({ ...stale, lastSeenAt: '2026-12-12T15:25:00Z' }, READ_AT)).toBe('landed');
    // A read stamped after now is judged at now: a runway time still ahead of now stays the prediction.
    expect(happened({ ...stale, lastSeenAt: '2026-12-12T16:30:00Z' })).toBe(true);
    expect(happened({ ...stale, lastSeenAt: '2026-12-12T16:30:00Z' }, Z(RUNWAY) - MINUTE)).toBe(false);
    // A departure the same way: its take-off predicted at the read is not a take-off.
    expect(happened(departure('EnRoute', { lastSeenAt: '2026-12-12T15:00:00Z' }))).toBe(false);
    expect(happened(departure('EnRoute', { lastSeenAt: '2026-12-12T15:30:00Z' }))).toBe(true);
    // A demo proposal's runway time is the demo clock's when the feed is read (ADR-0041): judged at now.
    expect(happened({ ...stale, isDemo: true })).toBe(true);
    expect(happened({ ...stale, isDemo: true }, Z(RUNWAY) - MINUTE)).toBe(false);
    // Without now, at the read; an unreadable read time is no read time.
    expect(providerRunwayHappened(stale)).toBe(false);
    expect(providerRunwayHappened({ ...stale, lastSeenAt: '2026-12-12T15:25:00Z' })).toBe(true);
    expect(happened({ ...stale, lastSeenAt: 'not a time' })).toBe(true);
  });

  it('nothing happened without a runway time or a direction; without the server’s time it is taken as gone by', () => {
    expect(happened({ ...ua2122, providerStatus: 'Arrived', runwayAt: null })).toBe(false);
    expect(happened({ ...arrival('Approaching'), direction: 'Unknown' })).toBe(false);
    expect(happened(null)).toBe(false);
    expect(happened(undefined)).toBe(false);
    expect(providerRunwayHappened(arrival('Approaching'))).toBe(true);
    expect(providerRunwayHappened(ua2122)).toBe(false);
    // Seven decimals, as .NET writes them.
    expect(happened(arrival('Approaching', { runwayAt: '2026-12-12T15:21:00.1234567+00:00' }))).toBe(true);
  });
});

// PAN-02 (QA of 28 November 2026): departures already climbing on the live ADS-B read «Programado» on their strip. A
// departure whose aircraft is live and in the air within half an hour of its planned time is «En vuelo».
describe('boardModel · a departure in the air (PAN-02)', () => {
  const at = minutes => new Date(NOW + minutes * MINUTE).toISOString();
  const departure = (key, minutes, extra = {}) => ({ flightKey: key, direction: 'Departure', flightNumber: key,
    phase: 'scheduled', providerStatus: 'Boarding', scheduledAt: at(minutes), estimatedAt: null, actualAt: null,
    imported: true, turnaroundId: `t-${key}`, legId: key, stand: { code: 'A4' }, milestones: [], ...extra });

  it('reads a departure whose aircraft is live and airborne as departed, «En vuelo»', () => {
    const cm376 = departure('CM376', -34);
    expect(flightPhaseAt(cm376, { nowMs: NOW })).toBe('scheduled');
    expect(flightPhaseAt(cm376, { nowMs: NOW, airborne: true })).toBe('departed');
    expect(flightStatus(cm376, { nowMs: NOW, airborne: true })).toEqual({ key: 'airborne', signal: null });
    expect(flightStatus(cm376, { nowMs: NOW })).toEqual({ key: 'scheduled', signal: null });
    // Within the half-hour guard, by its estimate before its schedule.
    expect(flightStatus(departure('ZZ1', 30), { nowMs: NOW, airborne: true }).key).toBe('airborne');
    expect(flightStatus(departure('ZZ2', 31), { nowMs: NOW, airborne: true }).key).toBe('scheduled');
    expect(flightStatus(departure('ZZ3', 90, { estimatedAt: at(20) }), { nowMs: NOW, airborne: true }).key)
      .toBe('airborne');
    expect(flightStatus(departure('ZZ4', 10, { estimatedAt: at(45) }), { nowMs: NOW, airborne: true }).key)
      .toBe('scheduled');
    // Cancelled, diverted and completed keep their words.
    expect(flightStatus(departure('ZZ5', -5, { phase: 'cancelled' }), { nowMs: NOW, airborne: true }).key)
      .toBe('cancelled');
    expect(flightStatus(departure('ZZ6', -5, { turnaround: { status: 'Completed' } }), { nowMs: NOW, airborne: true })
      .key).toBe('completed');
    // An arrival in the air is en route, as before: never `airborne`.
    expect(flightStatus({ ...departure('ZZ7', -5), direction: 'Arrival', phase: 'enroute' },
      { nowMs: NOW, airborne: true }).key).toBe('enroute');
  });

  it('marks the strip from the live air picture only, and leaves the inbound far ahead of its departure alone', () => {
    const flights = [departure('l:cm376', -34), departure('l:later', 120),
      departure('p:wn783', -110, { imported: false, proposalId: 'wn783', turnaroundId: null })];
    const aircraft = [{ flightKey: 'l:cm376', quality: 'live', onGround: false },
      { flightKey: 'l:later', quality: 'live', onGround: false },
      // An estimated position in the air is no evidence that it left.
      { flightKey: 'p:wn783', quality: 'estimated', onGround: false }];
    const board = buildBoard({ flights, aircraft, nowMs: NOW, t });
    const strip = key => [...board.departures, ...board.toImport.departures].find(item => item.flightKey === key);
    expect(strip('l:cm376').status).toEqual({ key: 'airborne', label: 'En vuelo', signal: null });
    expect(strip('l:cm376').time).toEqual({ at: NOW - 34 * MINUTE, kind: 'scheduled' });
    expect(strip('l:later').status.key).toBe('scheduled');
    expect(strip('p:wn783').status.key).toBe('scheduled');
  });

  it('leaves a departure whose aircraft is the inbound on its approach, given to it by its registration, overdue', () => {
    // A departure-only visit due 5 minutes ago: its inbound, late, still sinks towards the station. The matcher gave it
    // to the departure by its registration; it says nothing of the departure, which stays «Debía salir».
    const flights = [departure('l:hi1001', -5), departure('l:climbs', -5), departure('l:called', -5)];
    const aircraft = [
      { flightKey: 'l:hi1001', direction: 'Departure', quality: 'live', onGround: false, matchedBy: 'Registration',
        vrateMs: -4 },
      { flightKey: 'l:climbs', direction: 'Departure', quality: 'live', onGround: false, matchedBy: 'Registration',
        vrateMs: 8 },
      { flightKey: 'l:called', direction: 'Departure', quality: 'live', onGround: false, matchedBy: 'Callsign',
        vrateMs: 0 }];
    expect([...airborneFlightKeys(aircraft)].sort()).toEqual(['l:called', 'l:climbs']);
    const board = buildBoard({ flights, aircraft, nowMs: NOW, t });
    const strip = key => board.departures.find(item => item.flightKey === key);
    expect(strip('l:hi1001').status.key).not.toBe('airborne');
    expect(strip('l:climbs').status.key).toBe('airborne');
    expect(strip('l:called').status.key).toBe('airborne');
  });
});
