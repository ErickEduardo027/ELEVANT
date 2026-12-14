import { describe, expect, it } from 'vitest';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { haversineM } from '../airport/geo';
import { AWAITING_STAND_MAX_MS, sampleTrajectory } from '../kinematics/estimator';
import { createAirPicture, createMapFlights } from '../testing/trafficFixtures';
import { createMotionStore } from './motionStore';
import { toFlightsModel, toPictureModel } from './situationModel';

// 12 December 2026 at PUJ, 11:30 to 11:40 local: CM425 (COPA from PTY) and UA2122 (United from EWR), two feed proposals
// nobody imported and without a stand, drawn «est.» «GND» on one point of taxiway D (terminal A's apron hold ah-a), one
// silhouette under two tags. The rows are the Development API's GET occ/map/flights of 15:48:26Z
// (D:/elevant-wt/.logs/arreglos-10dic/apilados-diagnostico.md), replayed through the real motion store with the ADS-B
// picture disabled, as the old API sent them and as the new one does (its runway-time rule, the suggested stands and
// the provider's terminal). Every instant is explicit; nothing reads a clock.

const Z = text => Date.parse(text);
const iso = ms => new Date(ms).toISOString();
const FROM = Z('2026-12-12T15:15:00Z');
const TO = Z('2026-12-12T17:50:00Z');
const STEP_MS = 10_000;
const SEPARATION_M = 30;
const point = item => [item.lon, item.lat];
const standOf = code => MDPC_LAYOUT.stands.find(stand => stand.code === code);
const holdOf = id => MDPC_LAYOUT.apronHolds.find(hold => hold.id === id);
const UA = 'p:01a2671f-0000-7000-8000-000000002122';
const CM = 'p:01a2671f-7828-7464-92a5-a6957cd3e629';
const UA_DEPARTURE = 'p:01a2671f-0000-7000-8000-000000001614';
// The two stands the import form preselected for them that day (different ones, both terminal B), as codes the plan
// knows.
const UA_STAND = 'B22';
const CM_STAND = 'B24';

function leg(fields) {
  return {
    flightKey: null, visitKey: null, proposalId: null, legId: null, turnaroundId: null, direction: 'Arrival',
    flightNumber: null, callsign: null, airline: null, counterpart: null, scheduledAt: null, estimatedAt: null,
    actualAt: null, actualKind: null, phase: 'scheduled', providerStatus: null, aircraft: null, imported: false,
    turnaround: null, stand: null, suggestedStandCode: null, milestones: [], isDemo: false, demo: null,
    ...fields,
  };
}

/** UA2122 as the old API sent it at 15:48: the runway time 15:21Z taken as actual although the read said Expected. */
const ua2122Old = () => leg({
  flightKey: UA, visitKey: UA, proposalId: '01a2671f-0000-7000-8000-000000002122', flightNumber: 'UA2122',
  callsign: 'UAL2122', airline: { id: 'ua', name: 'United', iataCode: 'UA', icaoCode: 'UAL' },
  counterpart: { iataCode: 'EWR', icaoCode: 'KEWR', name: 'Newark', latitude: 40.6925, longitude: -74.1687 },
  scheduledAt: '2026-12-12T15:45:00Z', estimatedAt: '2026-12-12T17:35:00Z', actualAt: '2026-12-12T15:21:00Z',
  actualKind: 'Runway', phase: 'landed', providerStatus: 'Expected',
  aircraft: { registration: 'N17430', typeIcaoCode: null, model: 'Boeing 737 MAX 9', sizeCategory: 'Narrowbody' },
});

/** CM425: Unknown, scheduled 15:30Z; the server calls it 'enroute' once that time has come. */
const cm425 = nowMs => leg({
  flightKey: CM, visitKey: CM, proposalId: '01a2671f-7828-7464-92a5-a6957cd3e629', flightNumber: 'CM425',
  callsign: 'CMP425', airline: { id: 'cm', name: 'COPA', iataCode: 'CM', icaoCode: 'CMP' },
  counterpart: { iataCode: 'PTY', icaoCode: 'MPTO', name: 'Tocumen', latitude: 9.0714, longitude: -79.3835 },
  scheduledAt: '2026-12-12T15:30:00Z', phase: nowMs >= Z('2026-12-12T15:30:00Z') ? 'enroute' : 'scheduled',
  providerStatus: 'Unknown',
  aircraft: { registration: null, typeIcaoCode: 'B738', model: 'Boeing 737-800', sizeCategory: 'Narrowbody' },
});

/** UA2122 as the new API sends it (step 1): no actual time, the estimate 17:35Z; 'enroute' once that has come. */
const ua2122New = nowMs => ({
  ...ua2122Old(), actualAt: null, actualKind: null,
  phase: nowMs >= Z('2026-12-12T17:35:00Z') ? 'enroute' : 'scheduled',
});

/** The new API's keys on a row: the stand the import form suggests and the provider's terminal. */
const withKeys = (row, stand) => ({ ...row, suggestedStandCode: stand, terminalCode: 'B' });

/** One read of the station at `nowMs` with `rows`. */
function readAt(nowMs, rows) {
  const flights = createMapFlights({ serverTime: iso(nowMs), windowFrom: iso(nowMs - 6 * 3_600_000),
    windowTo: iso(nowMs + 12 * 3_600_000), flights: rows });
  return {
    picture: toPictureModel(createAirPicture({ status: 'Disabled', serverTime: iso(nowMs) })),
    flights: toFlightsModel(flights),
  };
}

/**
 * Replays reads every 10 s from 15:15Z to 17:50Z (`rowsAt(nowMs)` the rows of each), and reports what the store draws
 * on the ground: `{ store, closest, ground: Map<flightKey, [{ t, point, statusKey, gsMs }]> }`, `closest` the nearest
 * two drawn ground aircraft ever came (`{ m, t, keys }`).
 */
function replay(rowsAt, { from = FROM, to = TO } = {}) {
  const store = createMotionStore();
  const ground = new Map();
  let closest = { m: Infinity, t: null, keys: null };
  for (let t = from; t <= to; t += STEP_MS) {
    store.ingest(readAt(t, rowsAt(t)));
    const drawn = store.estimatesAt(t).filter(item => item.onGround === true && item.opacity > 0);
    for (const item of drawn) {
      const list = ground.get(item.flightKey) ?? [];
      list.push({ t, point: point(item), statusKey: item.statusKey, gsMs: item.gsMs });
      ground.set(item.flightKey, list);
    }
    for (let i = 0; i < drawn.length; i += 1) {
      for (let j = i + 1; j < drawn.length; j += 1) {
        const m = haversineM(point(drawn[i]), point(drawn[j]));
        if (m < closest.m) closest = { m, t: iso(t), keys: [drawn[i].flightKey, drawn[j].flightKey] };
      }
    }
  }
  return { store, closest, ground };
}

const nearHold = sample => MDPC_LAYOUT.apronHolds.some(hold => haversineM(sample.point, hold.p) < 1);

describe('12 December 2026 at PUJ: two estimated arrivals never share a point (APILADOS)', () => {
  it('with the old API rows: UA2122 waits at the hold 10 minutes at most and CM425 is never put on the ground', { timeout: 60_000 }, () => {
    const { closest, ground } = replay(t => [
      ...(t >= Z('2026-12-12T15:21:00Z') ? [ua2122Old()] : []),
      cm425(t),
    ]);
    expect(closest.m).toBe(Infinity);
    // CM425: nobody confirmed its landing (Unknown, no runway time, no ADS-B): never drawn on the ground.
    expect(ground.has(CM)).toBe(false);
    // UA2122: confirmed by its runway time, it taxis to an apron hold and waits there AWAITING_STAND_MAX_MS at most,
    // although its on-block (the estimate 17:35Z) is more than two hours later.
    const ua = ground.get(UA);
    expect(ua.length).toBeGreaterThan(0);
    const held = ua.filter(sample => sample.gsMs === 0 && nearHold(sample));
    expect(held.length).toBeGreaterThan(0);
    expect(held.at(-1).t - held[0].t).toBeLessThanOrEqual(AWAITING_STAND_MAX_MS);
    expect(held.every(sample => sample.statusKey === 'awaitingStandNotImported')).toBe(true);
    expect(ua.at(-1).t).toBeLessThan(Z('2026-12-12T15:40:00Z'));
  });

  it('with the new API rows: neither is landed, so neither is drawn on the ground; UA2122 only flies in', { timeout: 60_000 }, () => {
    const { store, closest, ground } = replay(t => [withKeys(ua2122New(t), UA_STAND), withKeys(cm425(t), CM_STAND)]);
    expect(closest.m).toBe(Infinity);
    expect(ground.size).toBe(0);
    // UA2122 from 17:35Z: 'enroute' without a confirmed landing, planned to its suggested stand but drawn in the air
    // only, fading out at its derived touchdown (before 17:35Z: it is not drawn at all).
    const ua = store.trajectoryOf(UA);
    expect(ua.meta).toMatchObject({ landing: 'unconfirmed', statusKey: 'landingUnconfirmed', standCode: UA_STAND,
      standSuggested: true });
    expect(ua.legs.every(leg => leg.onGround !== true)).toBe(true);
    expect(ua.endMs).toBeLessThanOrEqual(Z('2026-12-12T17:35:00Z'));
    expect(ua.meta.fade.endMs - ua.meta.fade.startMs).toBe(8_000);
    expect(sampleTrajectory(ua, ua.meta.fade.startMs + 4_000)).toMatchObject({ onGround: false,
      statusKey: 'landingUnconfirmed' });
    expect(sampleTrajectory(ua, ua.endMs)).toBeNull();
    // Its route still runs on to the stand the API suggests.
    const route = store.trajectoryForRoute(readAt(TO, [withKeys(ua2122New(TO), UA_STAND)]).flights.byKey.get(UA));
    expect(route.meta).toMatchObject({ landing: 'confirmed', standCode: UA_STAND, standSuggested: true });
    expect(haversineM(route.legs.at(-1).path.coords[0], standOf(UA_STAND).center)).toBeLessThan(1);
    // CM425: drawn in the air before its derived touchdown, never after it.
    const cm = store.trajectoryOf(CM);
    expect(cm.meta.landing).toBe('unconfirmed');
    expect(store.estimatesAt(cm.endMs + 1_000).some(item => item.flightKey === CM)).toBe(false);
    expect(store.estimatesAt(cm.meta.fade.startMs - 60_000).find(item => item.flightKey === CM))
      .toMatchObject({ onGround: false });
  });

  it('confirmed with their suggested stands, each taxis to its own stand and parks there', { timeout: 60_000 }, () => {
    // As the throwaway reproduction had them: UA2122 on the runway at 15:32Z, CM425 at 15:27Z, both Arrived.
    const confirmed = (row, runway) => ({ ...row, actualAt: runway, actualKind: 'Runway', phase: 'landed',
      providerStatus: 'Arrived', estimatedAt: iso(Z(runway) + 6 * 60_000) });
    const rowsAt = t => [
      ...(t >= Z('2026-12-12T15:32:00Z') ? [withKeys(confirmed(ua2122New(t), '2026-12-12T15:32:00Z'), UA_STAND)] : []),
      ...(t >= Z('2026-12-12T15:27:00Z') ? [withKeys(confirmed(cm425(t), '2026-12-12T15:27:00Z'), CM_STAND)] : []),
    ];
    const { store, closest, ground } = replay(rowsAt);
    expect(closest.m).toBeGreaterThanOrEqual(SEPARATION_M);
    for (const [key, code] of [[UA, UA_STAND], [CM, CM_STAND]]) {
      const samples = ground.get(key);
      const last = samples.at(-1);
      expect(last.t).toBe(TO);
      expect(haversineM(last.point, standOf(code).center)).toBeLessThan(1);
      expect(last).toMatchObject({ statusKey: 'suggestedStandNotImported', gsMs: 0 });
      // Never at an apron hold on the way.
      expect(samples.some(nearHold)).toBe(false);
      expect(store.trajectoryOf(key)).toMatchObject({ endMs: Infinity, meta: { standCode: code, standSuggested: true } });
    }
  });

  it('a suggestion that appears between two reads changes the plan without a jump', { timeout: 30_000 }, () => {
    const runway = Z('2026-12-12T15:32:00Z');
    const row = suggested => ({ ...ua2122New(runway), actualAt: iso(runway), actualKind: 'Runway', phase: 'landed',
      providerStatus: 'Arrived', ...(suggested ? { suggestedStandCode: UA_STAND, terminalCode: 'B' } : {}) });
    const store = createMotionStore();
    store.ingest(readAt(runway, [row(false)]));
    const before = store.trajectoryOf(UA);
    expect(before.meta).toMatchObject({ standCode: null, apronHoldId: 'ah-a' });
    // On the landing roll a read brings its suggested stand.
    const change = runway + 10_000;
    const drawnBefore = store.estimatesAt(change).find(item => item.flightKey === UA);
    store.ingest(readAt(change, [row(true)]));
    expect(store.trajectoryOf(UA).meta).toMatchObject({ standCode: UA_STAND, standSuggested: true });
    let previous = store.estimatesAt(change).find(item => item.flightKey === UA);
    expect(haversineM(point(previous), point(drawnBefore))).toBeLessThan(1);
    for (let t = change + 250; t <= change + 120_000; t += 250) {
      const next = store.estimatesAt(t).find(item => item.flightKey === UA);
      // Never further in a quarter of a second than 80 m/s would take it (it rolls out at about 70 m/s).
      expect(haversineM(point(previous), point(next))).toBeLessThan(20);
      previous = next;
    }
    const parkedAt = store.trajectoryOf(UA).legs.find(leg => leg.phase === 'parked').t0Ms;
    const parked = store.estimatesAt(parkedAt + 60_000).find(item => item.flightKey === UA);
    expect(haversineM(point(parked), standOf(UA_STAND).center)).toBeLessThan(1);
  });

  it('without a suggestion a stand-less arrival waits at its own terminal\'s hold; its departure leaves the suggested stand', { timeout: 30_000 }, () => {
    const runway = Z('2026-12-12T15:32:00Z');
    const landedRow = { ...ua2122New(runway), actualAt: iso(runway), actualKind: 'Runway', phase: 'landed',
      providerStatus: 'Arrived', terminalCode: 'B' };
    const store = createMotionStore();
    store.ingest(readAt(runway, [landedRow]));
    const trajectory = store.trajectoryOf(UA);
    expect(trajectory.meta).toMatchObject({ standCode: null, apronHoldId: 'ah-b' });
    const wait = trajectory.legs.at(-1);
    expect(wait).toMatchObject({ phase: 'holding', durationMs: AWAITING_STAND_MAX_MS });
    expect(haversineM(wait.path.coords[0], holdOf('ah-b').p)).toBeLessThan(1);
    // UA1614, its paired departure nobody imported, with its arrival's suggested stand: once it took off it left from
    // that stand, with its push-back.
    const takeoff = Z('2026-12-12T16:56:00Z');
    const departure = leg({
      flightKey: UA_DEPARTURE, visitKey: UA, direction: 'Departure', flightNumber: 'UA1614', callsign: 'UAL1614',
      counterpart: { iataCode: 'IAD', icaoCode: 'KIAD', name: 'Dulles', latitude: 38.9531, longitude: -77.4565 },
      scheduledAt: '2026-12-12T16:56:00Z', actualAt: iso(takeoff), actualKind: 'Runway', phase: 'departed',
      providerStatus: 'Departed', aircraft: ua2122Old().aircraft, suggestedStandCode: UA_STAND, terminalCode: 'B',
    });
    const later = createMotionStore();
    later.ingest(readAt(takeoff, [{ ...landedRow, suggestedStandCode: UA_STAND }, departure]));
    const out = later.trajectoryOf(UA_DEPARTURE);
    expect(out.meta).toMatchObject({ standCode: UA_STAND, standSuggested: true });
    expect(out.legs[0].phase).toBe('pushback');
    expect(haversineM(point(sampleTrajectory(out, out.startMs)), standOf(UA_STAND).center)).toBeLessThan(1);
    // Before it leaves (still boarding, not drawn) the route of the chosen departure starts at that stand too, and its
    // mark says the stand is only suggested (kinematics/flightRoute.js).
    const boarding = { ...departure, actualAt: null, actualKind: null, phase: 'scheduled', providerStatus: 'Boarding' };
    const waiting = createMotionStore();
    const read = readAt(runway, [{ ...landedRow, suggestedStandCode: UA_STAND }, boarding]);
    waiting.ingest(read);
    expect(waiting.trajectoryOf(UA_DEPARTURE)).toBeNull();
    const route = waiting.trajectoryForRoute(read.flights.byKey.get(UA_DEPARTURE));
    expect(route.meta).toMatchObject({ standCode: UA_STAND, standSuggested: true });
    expect(route.legs[0].phase).toBe('pushback');
  });
});
