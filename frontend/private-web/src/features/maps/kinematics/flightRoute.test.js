import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { destinationPoint, haversineM, measurePolyline, pointAlong, pointToPolylineM } from '../airport/geo.js';
import { runwayEnd } from '../airport/runwayInUse.js';
import { REPLAY_KEYS, REPLAY_TIMES, replayFixAt } from '../lab/replayScenes';
import { TRAFFIC_NOON } from '../testing/trafficFixtures';
import { demoClock, fitDemoTrajectory } from './demoProfile.js';
import { alongAt, buildArrivalTrajectory, buildDepartureTrajectory, sampleTrajectory, trajectoryLine } from './estimator.js';
import { FLIGHT_ROUTE_MARKS, FLIGHT_ROUTE_PARTS, buildFlightRoute, projectInWindowForTests } from './flightRoute.js';
import { TRACK_CONFIG } from './handoff.js';
import { KINEMATICS_ORIGIN, createKinematicsLayout } from './kinematicsFixtures.js';
import { ROUTE_LABELS, kinematicsMessages } from './kinematicsMessages.js';
import { perfFor } from './perfProfiles.js';

// D13 (14 December 2026): how many times the route scans a stretch for the point nearest to another (geo.js
// nearestOnPolyline, as it is, only counted), and, while `scans.calls` is a list (watched), each stretch it slices
// (slicePolyline: its arguments and the slice) and each path it measures (measurePolyline), in order.
const scans = vi.hoisted(() => ({ count: 0, calls: null }));
vi.mock('../airport/geo.js', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    nearestOnPolyline: (...args) => {
      scans.count += 1;
      return actual.nearestOnPolyline(...args);
    },
    slicePolyline: (...args) => {
      const slice = actual.slicePolyline(...args);
      scans.calls?.push({ sliced: args, slice });
      return slice;
    },
    measurePolyline: path => {
      scans.calls?.push({ measured: path });
      return actual.measurePolyline(path);
    },
  };
});

/** What `run` slices and measures (scans.calls) while it runs, and what it returns. */
function watched(run) {
  scans.calls = [];
  try {
    const result = run();
    return { calls: scans.calls, result };
  } finally {
    scans.calls = null;
  }
}

/**
 * How many times, in `calls` (watched), the stretch of the line with these `coords` between `fromM` and `toM` was
 * sliced and that slice measured: how many times it was measured to be scanned (projectInWindow).
 */
const measuredStretches = (calls, coords, { fromM, toM }) => calls
  .filter(({ sliced }) => sliced && sliced[0].coords === coords && Object.is(sliced[1], fromM) && Object.is(sliced[2], toM))
  .filter(({ slice }) => calls.some(({ measured }) => measured === slice)).length;

/**
 * The route built by an instance of flightRoute.js loaded for this one call (vi.resetModules): it shares nothing with
 * the instance under test, whatever that one keeps and however it keys it.
 */
async function buildFreshRoute(...args) {
  vi.resetModules();
  const fresh = await import('./flightRoute.js');
  expect(fresh.buildFlightRoute).not.toBe(buildFlightRoute);
  return fresh.buildFlightRoute(...args);
}

// The route of the chosen flight on the synthetic aerodrome (kinematicsFixtures.js), with trajectories from the real
// estimator and demo profile on an explicit clock.
const T0 = Date.parse('2026-11-14T15:00:00Z');
const iso = ms => (ms === null ? null : new Date(ms).toISOString());
const parseInstant = value => (typeof value === 'string' ? Date.parse(value) : null);
const PERF = perfFor({ typeIcao: 'A320' });
const layout = createKinematicsLayout();
const END_09 = runwayEnd(layout, '09');
const standOf = code => layout.stands.find(stand => stand.code === code);
const nodePoint = id => layout.taxiGraph.nodes.find(node => node.id === id).p;
// The origin airport 400 km west, and a destination 2 000 km north-east.
const ORIGIN = destinationPoint(KINEMATICS_ORIGIN, 270, 400_000);
const DESTINATION = destinationPoint(KINEMATICS_ORIGIN, 45, 2_000_000);
const ARRIVAL = Object.freeze({ flightKey: 'p:11111111-0000-4000-8000-000000000001', direction: 'Arrival', isDemo: false });
const DEPARTURE = Object.freeze({ flightKey: 'p:22222222-0000-4000-8000-000000000002', direction: 'Departure', isDemo: false });
const DEMO = Object.freeze({ flightKey: 'p:33333333-0000-4000-8000-000000000003', direction: 'Arrival', isDemo: true });

/** A scheduled arrival from ORIGIN to `stand` (`null`: to an apron hold, where it waits), on its stand an hour after T0. */
function arrival(stand) {
  return buildArrivalTrajectory({
    times: { scheduledAtMs: T0 + 3_600_000, estimatedAtMs: null, actualAtMs: null, actualKind: null, blockOnAtMs: null, pushbackAtMs: null },
    origin: ORIGIN, layout, runwayEnd: END_09, stand, perf: PERF, imported: true,
  });
}

/**
 * A demo flight triggered at T0 to reach its stand 8 minutes later, as the API's demo block has it: imported onto
 * `stand` (`null`: imported without one, it waits at an apron hold), waiting there until its off-block is known.
 */
function demoVisit({ offBlockAfterMin = null, stand = standOf('S2') } = {}) {
  const onBlock = T0 + 8 * 60_000;
  const offBlock = offBlockAfterMin === null ? null : onBlock + offBlockAfterMin * 60_000;
  const clock = demoClock({
    demoFlightId: '6b1e2c3d-0000-4000-8000-000000000042', state: 'Active', phase: 'Approach', appearAt: iso(T0),
    touchdownAt: iso(onBlock - 216_000), onBlockAt: iso(onBlock), scheduledOffBlockAt: iso(onBlock + 3_600_000),
    offBlockAt: iso(offBlock), takeoffAt: iso(offBlock === null ? null : offBlock + 300_000),
    vanishAt: iso(offBlock === null ? null : offBlock + 900_000),
  }, parseInstant);
  return fitDemoTrajectory({ demo: clock, imported: true, stand, counterpart: ORIGIN, destination: ORIGIN, perf: PERF, layout });
}

const partsOf = (route, part) => route.features.filter(feature => feature.properties.part === part);
const coordsOf = feature => feature.geometry.coordinates;
const first = feature => coordsOf(feature)[0];
const last = feature => coordsOf(feature)[coordsOf(feature).length - 1];
const lengthOf = feature => measurePolyline(coordsOf(feature)).lengthM;
const markOf = (route, mark) => route.features.find(feature => feature.properties.mark === mark) ?? null;
const at = sample => [sample.lon, sample.lat];
const touchdownOf = trajectory => trajectory.legs.find(leg => leg.phase === 'landing').t0Ms;
const lineLength = trajectory => {
  const { cumM } = trajectoryLine(trajectory);
  return cumM[cumM.length - 1];
};

/** Trail points of a trajectory at `seconds` from `tMs`, as traffic/trailStore.js records them. */
const trailOf = (trajectory, tMs, seconds) => seconds.map(offset => {
  const sample = sampleTrajectory(trajectory, tMs + offset * 1000);
  return { at: tMs + offset * 1000, lon: sample.lon, lat: sample.lat, altM: sample.altM, onGround: sample.onGround };
});

/** Trail points `metres` to the left of where a trajectory has the aircraft at `seconds` from `tMs`: flown alongside it. */
const besideOf = (trajectory, tMs, seconds, metres) => seconds.map(offset => {
  const sample = sampleTrajectory(trajectory, tMs + offset * 1000);
  const [lon, lat] = destinationPoint(at(sample), sample.trackDeg - 90, metres);
  return { at: tMs + offset * 1000, lon, lat, altM: sample.altM, onGround: sample.onGround };
});
const lonLat = point => [point.lon, point.lat];

describe('route of the chosen flight', () => {
  it('the remaining part ends at the stand centre through the taxi route, or at the apron hold labelled position pending', () => {
    const toStand = arrival(standOf('S3'));
    const tMs = touchdownOf(toStand) - 120_000;
    const route = buildFlightRoute(ARRIVAL, toStand, [], tMs);
    const [remaining] = partsOf(route, 'remaining');
    expect(remaining.properties).toEqual({ id: `${ARRIVAL.flightKey}:remaining:0`, flightKey: ARRIVAL.flightKey, part: 'remaining' });
    expect(haversineM(first(remaining), at(sampleTrajectory(toStand, tMs)))).toBeLessThan(0.5);
    expect(haversineM(last(remaining), standOf('S3').center)).toBeLessThan(0.5);
    // Over the threshold, along the runway to its exit and down the taxi route: taxiway B, the apron lane, the lead-in.
    for (const [label, point, tolerance] of [
      ['threshold 09', END_09.threshold, 1], ['exit x2', nodePoint('x2'), 35], ['junction j2', nodePoint('j2'), 35],
      ['lane at l1', nodePoint('l1'), 35], ['lead-in of S3', nodePoint('ls-S3'), 35],
    ]) {
      expect(pointToPolylineM(point, coordsOf(remaining)).distanceM, label).toBeLessThan(tolerance);
    }
    // Its marks: the touchdown 300 m past the threshold, the runway exit and the stand.
    const touchdown = markOf(route, 'touchdown');
    expect(touchdown.properties).toEqual({ id: `${ARRIVAL.flightKey}:mark:touchdown`, flightKey: ARRIVAL.flightKey, part: 'mark', mark: 'touchdown' });
    expect(touchdown.geometry.type).toBe('Point');
    expect(haversineM(coordsOf(touchdown), END_09.threshold)).toBeCloseTo(300, 0);
    expect(haversineM(coordsOf(markOf(route, 'runwayExit')), nodePoint('x2'))).toBeLessThan(60);
    expect(markOf(route, 'stand').properties).toMatchObject({ part: 'mark', mark: 'stand', standCode: 'S3' });
    expect(haversineM(coordsOf(markOf(route, 'stand')), standOf('S3').center)).toBeLessThan(0.5);
    expect(markOf(route, 'apronHold')).toBeNull();

    // Without a stand it ends at the apron hold where the aircraft waits, marked «Posición por asignar».
    const holding = arrival(null);
    const waiting = buildFlightRoute(ARRIVAL, holding, [], touchdownOf(holding) - 120_000);
    const hold = layout.apronHolds.find(item => item.id === holding.meta.apronHoldId);
    expect(haversineM(last(partsOf(waiting, 'remaining')[0]), hold.p)).toBeLessThan(0.5);
    const pending = markOf(waiting, 'apronHold');
    expect(pending.properties).toMatchObject({ mark: 'apronHold', labelKey: 'positionPending', apronHoldId: hold.id });
    expect(haversineM(coordsOf(pending), hold.p)).toBeLessThan(0.5);
    expect(createTranslator(kinematicsMessages, 'es')(ROUTE_LABELS[pending.properties.labelKey])).toBe('Posición por asignar');
    expect(markOf(waiting, 'stand')).toBeNull();

    // Parked, nothing remains and only the stand is marked: the marks behind the aircraft are gone.
    const parked = buildFlightRoute(ARRIVAL, toStand, [], T0 + 7_200_000);
    expect(partsOf(parked, 'remaining')).toEqual([]);
    expect(partsOf(parked, 'mark').map(feature => feature.properties.mark)).toEqual(['stand']);
  });

  it("a demo flight's flown part from the origin airport is estimated", () => {
    const visit = demoVisit();
    expect(visit.meta.originPath.length).toBeGreaterThan(1);
    const tMs = T0 + 60_000;
    const route = buildFlightRoute(DEMO, visit, [], tMs);
    expect(partsOf(route, 'flownObserved')).toEqual([]);
    const estimated = partsOf(route, 'flownEstimated');
    expect(estimated).toHaveLength(1);
    expect(estimated[0].properties).toEqual({
      id: `${DEMO.flightKey}:flownEstimated:0`, flightKey: DEMO.flightKey, part: 'flownEstimated', labelKey: 'flownEstimated',
    });
    // From the origin airport itself, through where the aircraft appeared, to where it is now.
    expect(haversineM(first(estimated[0]), ORIGIN)).toBeLessThan(0.01);
    expect(pointToPolylineM(at(sampleTrajectory(visit, T0)), coordsOf(estimated[0])).distanceM).toBeLessThan(0.5);
    expect(haversineM(last(estimated[0]), at(sampleTrajectory(visit, tMs)))).toBeLessThan(0.5);
    // As long as the path from the origin plus what the aircraft has flown since it appeared.
    expect(Math.abs(lengthOf(estimated[0]) - (measurePolyline(visit.meta.originPath).lengthM + alongAt(visit, tMs)))).toBeLessThan(5);
    // What is still to fly starts where the estimate ends.
    expect(haversineM(first(partsOf(route, 'remaining')[0]), last(estimated[0]))).toBeLessThan(0.5);
    // The legend's words.
    expect(createTranslator(kinematicsMessages, 'es')(ROUTE_LABELS.flownEstimated)).toBe('Trayecto estimado');
    expect(createTranslator(kinematicsMessages, 'en')(ROUTE_LABELS.flownEstimated)).toBe('Estimated path');
  });

  it('observed parts come from the trail and are never joined across a break', () => {
    const trajectory = arrival(standOf('S1'));
    const tMs = touchdownOf(trajectory) - 60_000;
    // Seen every 10 s from 6 to 2 minutes ago, with a break mark, a hand-off snap (a new trail epoch) and a long gap.
    const trail = trailOf(trajectory, tMs, [-360, -350, -340, -300, -290, -250, -240, -150, -140]).map((point, index) => ({
      ...point, breakBefore: index === 3, trailEpoch: index >= 5 ? 1 : 0,
    }));
    const route = buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { breakMs: 60_000, origin: ORIGIN });
    const observed = partsOf(route, 'flownObserved');
    expect(observed.map(feature => feature.properties.id)).toEqual([0, 1, 2, 3].map(n => `${ARRIVAL.flightKey}:flownObserved:${n}`));
    const coords = trail.map(point => [point.lon, point.lat]);
    expect(observed.map(coordsOf)).toEqual([coords.slice(0, 3), coords.slice(3, 5), coords.slice(5, 7), coords.slice(7)]);
    // No line of the route joins two observed points either side of a break.
    const key = point => point.join(',');
    const across = new Set([[2, 3], [4, 5], [6, 7]].map(([a, b]) => `${key(coords[a])}>${key(coords[b])}`));
    for (const feature of route.features.filter(item => item.geometry.type === 'LineString')) {
      const line = coordsOf(feature);
      for (let index = 1; index < line.length; index += 1) {
        expect(across.has(`${key(line[index - 1])}>${key(line[index])}`), feature.properties.id).toBe(false);
      }
    }
    // Without `breakMs` the gap in time alone does not break it; a lone point after a break draws no line.
    expect(partsOf(buildFlightRoute(ARRIVAL, trajectory, trail, tMs), 'flownObserved')).toHaveLength(3);
    const lone = [...trail.slice(0, 3), { ...trail[3], breakBefore: true }];
    expect(partsOf(buildFlightRoute(ARRIVAL, trajectory, lone, tMs), 'flownObserved').map(coordsOf)).toEqual([coords.slice(0, 3)]);
    // In time order whatever order the points come in.
    expect(partsOf(buildFlightRoute(ARRIVAL, trajectory, [...trail].reverse(), tMs, { breakMs: 60_000 }), 'flownObserved').map(coordsOf))
      .toEqual(observed.map(coordsOf));
    // Estimated: from the origin to the first observed point, and from the last one to where the aircraft is now.
    const estimated = partsOf(route, 'flownEstimated');
    expect(estimated.map(feature => feature.properties.id)).toEqual([0, 1].map(n => `${ARRIVAL.flightKey}:flownEstimated:${n}`));
    expect(haversineM(first(estimated[0]), ORIGIN)).toBeLessThan(0.01);
    expect(last(estimated[0])).toEqual(coords[0]);
    expect(first(estimated[1])).toEqual(coords[8]);
    expect(haversineM(last(estimated[1]), at(sampleTrajectory(trajectory, tMs)))).toBeLessThan(0.5);
    // From the origin even when the trajectory begins at the last fix (rebuilt from it).
    const fix = { ...trail[8], gsMs: 80, trackDeg: END_09.headingTrue, positionAt: trail[8].at };
    const fromFix = buildArrivalTrajectory({ times: null, layout, runwayEnd: END_09, stand: standOf('S1'), perf: PERF, anchor: { kind: 'fix', fix } });
    const rebuilt = partsOf(buildFlightRoute(ARRIVAL, fromFix, trail, tMs, { origin: ORIGIN }), 'flownEstimated');
    expect(haversineM(first(rebuilt[0]), ORIGIN)).toBeLessThan(0.01);
    expect(last(rebuilt[0])).toEqual(coords[0]);
  });

  // Playback (10 December 2026, «Reproducción exacta del tráfico real»): a real aircraft drawn a few seconds behind its
  // newest fix.
  it('played back, nothing observed is drawn ahead of the aircraft and what it flew between two fixes is observed', () => {
    const trajectory = arrival(standOf('S1'));
    const tMs = touchdownOf(trajectory) - 120_000;
    // Seen every 4 s up to its fix now, and drawn 6 s late, between its fixes of 8 and 4 s ago.
    const trail = trailOf(trajectory, tMs, [-20, -16, -12, -8, -4, 0]);
    const coords = trail.map(lonLat);
    const drawnAt = tMs - 6_000;
    const drawn = at(sampleTrajectory(trajectory, drawnAt));
    const route = buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { aircraft: drawn, drawnAt, origin: ORIGIN, breakMs: 60_000 });
    // The observed part runs through the fixes it passed and on to it; the later ones are not drawn yet.
    const [observed] = partsOf(route, 'flownObserved');
    expect(coordsOf(observed)).toEqual([...coords.slice(0, 4), drawn]);
    const lines = route.features.filter(feature => feature.properties.part !== 'remaining' && feature.geometry.type === 'LineString');
    for (const later of coords.slice(4)) {
      expect(lines.some(feature => coordsOf(feature).some(point => haversineM(point, later) < 0.01))).toBe(false);
    }
    // Nothing estimated since its last fix (it is between two), and what is still to fly starts where it is drawn.
    expect(partsOf(route, 'flownEstimated').map(feature => feature.properties.id)).toEqual([`${ARRIVAL.flightKey}:flownEstimated:0`]);
    expect(first(partsOf(route, 'remaining')[0])).toEqual(drawn);
    // Carried on past its newest fix, the observed part ends at that fix and the part since is estimated.
    const carried = at(sampleTrajectory(trajectory, tMs + 3_000));
    const ahead = buildFlightRoute(ARRIVAL, trajectory, trail, tMs + 9_000, { aircraft: carried, drawnAt: tMs + 3_000,
      origin: ORIGIN, breakMs: 60_000 });
    expect(coordsOf(partsOf(ahead, 'flownObserved')[0])).toEqual(coords);
    const since = partsOf(ahead, 'flownEstimated')[1];
    expect(first(since)).toEqual(coords[5]);
    expect(haversineM(last(since), carried)).toBeLessThan(0.5);
    // Without the instant drawn the trail is cut at `tMs`, which keeps every point the server has sent.
    expect(coordsOf(partsOf(buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { aircraft: coords[5] }), 'flownObserved')[0]))
      .toEqual(coords);
  });

  it('the split follows the aircraft: later the remaining part is shorter', () => {
    const trajectory = arrival(standOf('S4'));
    const touchdown = touchdownOf(trajectory);
    let previous = null;
    for (const tMs of [touchdown - 300_000, touchdown - 120_000, touchdown + 30_000, touchdown + 90_000]) {
      const route = buildFlightRoute(ARRIVAL, trajectory, [], tMs);
      const [estimated] = partsOf(route, 'flownEstimated');
      const [remaining] = partsOf(route, 'remaining');
      const here = at(sampleTrajectory(trajectory, tMs));
      expect(haversineM(first(remaining), here)).toBeLessThan(0.5);
      expect(haversineM(last(estimated), here)).toBeLessThan(0.5);
      // Together they are the whole route.
      expect(Math.abs(lengthOf(estimated) + lengthOf(remaining) - lineLength(trajectory))).toBeLessThan(2);
      if (previous !== null) {
        const flown = alongAt(trajectory, tMs) - alongAt(trajectory, previous.tMs);
        expect(flown).toBeGreaterThan(0);
        expect(Math.abs(previous.remaining - lengthOf(remaining) - flown)).toBeLessThan(2);
        expect(Math.abs(lengthOf(estimated) - previous.estimated - flown)).toBeLessThan(2);
      }
      previous = { tMs, remaining: lengthOf(remaining), estimated: lengthOf(estimated) };
    }
    // Where the map draws the aircraft (a live one 800 m ahead of the plan on final): the remaining part starts there.
    const tMs = touchdown - 120_000;
    const planned = at(sampleTrajectory(trajectory, tMs));
    const drawn = destinationPoint(planned, END_09.headingTrue, 800);
    const onPlan = partsOf(buildFlightRoute(ARRIVAL, trajectory, [], tMs), 'remaining')[0];
    const ahead = partsOf(buildFlightRoute(ARRIVAL, trajectory, [], tMs, { aircraft: drawn }), 'remaining')[0];
    expect(first(ahead)).toEqual(drawn);
    expect(Math.abs(lengthOf(onPlan) - lengthOf(ahead) - 800)).toBeLessThan(2);
  });

  it('the part estimated since the last observed point follows the plan only when the aircraft is drawn on it', () => {
    const trajectory = arrival(standOf('S1'));
    const touchdown = touchdownOf(trajectory);
    const plan = trajectoryLine(trajectory).coords;
    const sinceOf = route => route.features.find(feature => feature.properties.id === `${ARRIVAL.flightKey}:flownEstimated:1`) ?? null;
    // A line from `a` to `b` that never leaves the straight segment between them.
    const expectStraight = (feature, a, b) => {
      expect(first(feature)).toEqual(a);
      expect(last(feature)).toEqual(b);
      for (const point of coordsOf(feature)) expect(pointToPolylineM(point, [a, b]).distanceM).toBeLessThan(1);
      expect(Math.abs(lengthOf(feature) - haversineM(a, b))).toBeLessThan(1);
    };
    // A line from `a` onto the plan and along it to `b`.
    const expectAlongPlan = (feature, a, b) => {
      expect(first(feature)).toEqual(a);
      expect(haversineM(last(feature), b)).toBeLessThan(0.5);
      for (const point of coordsOf(feature).slice(1)) expect(pointToPolylineM(point, plan).distanceM).toBeLessThan(1);
    };

    // A live aircraft on final flying alongside its plan 3 km north of it, within the hand-off's 2 NM (a schedule plan
    // that is not the way it flies, and live it is never rebuilt): its trail up to its last fix 15 s ago, and where the
    // map draws it now, carried straight on.
    const tMs = touchdown - 120_000;
    expect(3000).toBeLessThan(TRACK_CONFIG.snapAirM);
    const trail = besideOf(trajectory, tMs, [-75, -65, -55, -45, -35, -25, -15], 3000);
    const lastFix = lonLat(trail[trail.length - 1]);
    expect(trail.every(point => point.onGround === false)).toBe(true);
    expect(pointToPolylineM(lastFix, plan).distanceM).toBeCloseTo(3000, 0);
    const [live] = besideOf(trajectory, tMs, [0], 3000).map(lonLat);
    const alongside = buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { aircraft: live, origin: ORIGIN });
    // Straight from the last fix to the aircraft: never down to the plan, along it and back up.
    const straight = sinceOf(alongside);
    expect(straight.properties).toEqual({
      id: `${ARRIVAL.flightKey}:flownEstimated:1`, flightKey: ARRIVAL.flightKey, part: 'flownEstimated', labelKey: 'flownEstimated',
    });
    expectStraight(straight, lastFix, live);
    expect(first(partsOf(alongside, 'remaining')[0])).toEqual(live);

    // The same trail with the aircraft coasting on its plan (the hand-off re-anchors a fix within 2 NM on it), or where
    // its plan has it: from the last fix onto the plan and along it to the aircraft.
    const planned = at(sampleTrajectory(trajectory, tMs));
    const coasting = sinceOf(buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { aircraft: planned, origin: ORIGIN }));
    expectAlongPlan(coasting, lastFix, planned);
    expect(Math.abs(lengthOf(coasting) - (3000 + alongAt(trajectory, tMs) - alongAt(trajectory, tMs - 15_000)))).toBeLessThan(2);
    const byPlan = sinceOf(buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { origin: ORIGIN }));
    expectAlongPlan(byPlan, lastFix, planned);
    expect(Math.abs(lengthOf(byPlan) - lengthOf(coasting))).toBeLessThan(0.01);

    // A last fix 5 km off the plan, beyond 2 NM (the hand-off snaps there), joins the aircraft on its plan straight.
    expect(5000).toBeGreaterThan(TRACK_CONFIG.snapAirM);
    const far = besideOf(trajectory, tMs, [-35, -25, -15], 5000);
    expectStraight(sinceOf(buildFlightRoute(ARRIVAL, trajectory, far, tMs, { aircraft: planned })), lonLat(far[2]), planned);

    // Seen on the ground the limit is 150 m: taxiing along the apron lane, a last fix 120 m beside the plan joins it,
    // one 200 m beside it goes straight to the aircraft.
    const taxiing = touchdown + 150_000;
    const onLane = at(sampleTrajectory(trajectory, taxiing));
    expect(sampleTrajectory(trajectory, taxiing).phase).toBe('taxiIn');
    expect([120, 200].map(metres => metres < TRACK_CONFIG.snapGroundM)).toEqual([true, false]);
    for (const [metres, expectRoute] of [[120, expectAlongPlan], [200, expectStraight]]) {
      const ground = besideOf(trajectory, touchdown, [120, 130, 140], metres);
      const fix = lonLat(ground[2]);
      expect(ground.every(point => point.onGround === true)).toBe(true);
      expect(pointToPolylineM(fix, plan).distanceM).toBeCloseTo(metres, 0);
      expectRoute(sinceOf(buildFlightRoute(ARRIVAL, trajectory, ground, taxiing, { aircraft: onLane })), fix, onLane);
    }
  });

  it("a departure's remaining part runs stand, taxi route, runway, climb and the great circle to the destination", () => {
    const stand = standOf('S2');
    const offBlock = T0 + 3_600_000;
    const trajectory = buildDepartureTrajectory({
      times: { offBlockMs: offBlock, takeoffMs: null }, destination: DESTINATION, layout, runwayEnd: END_09, stand, perf: PERF,
    });
    const route = buildFlightRoute(DEPARTURE, trajectory, [], offBlock - 60_000);
    const [remaining] = partsOf(route, 'remaining');
    const coords = coordsOf(remaining);
    expect(haversineM(coords[0], stand.center)).toBeLessThan(0.5);
    expect(coords[coords.length - 1]).toEqual(DESTINATION);
    // In order: the stand, the holding point of taxiway A, the lift-off on the runway, the end of the drawn climb, the
    // great circle to the destination.
    const nearest = point => coords.reduce((best, coord, index) => {
      const distanceM = haversineM(coord, point);
      return distanceM < best.distanceM ? { index, distanceM } : best;
    }, { index: -1, distanceM: Infinity });
    const roll = trajectory.legs.find(leg => leg.phase === 'takeoff');
    const liftoff = roll.path.coords[roll.path.coords.length - 1];
    const line = trajectoryLine(trajectory).coords;
    const climbEnd = line[line.length - 1];
    const hold = nearest(nodePoint('hp-A-09-27'));
    const lift = nearest(liftoff);
    const top = nearest(climbEnd);
    expect(hold.distanceM).toBeLessThan(15);
    expect(lift.distanceM).toBeLessThan(1);
    expect(top.distanceM).toBeLessThan(1);
    expect(0 < hold.index && hold.index < lift.index && lift.index < top.index && top.index < coords.length - 1).toBe(true);
    expect(pointToPolylineM(liftoff, END_09.centerline).distanceM).toBeLessThan(1);
    // As long as the trajectory's line and the great circle from its end to the destination.
    expect(Math.abs(lengthOf(remaining) - (lineLength(trajectory) + haversineM(climbEnd, DESTINATION)))).toBeLessThan(5);
    // The stand is marked while the aircraft is there; once it is taxiing the route starts at the aircraft.
    expect(markOf(route, 'stand').properties).toMatchObject({ mark: 'stand', standCode: 'S2' });
    expect(partsOf(route, 'mark')).toHaveLength(1);
    const taxiing = buildFlightRoute(DEPARTURE, trajectory, [], offBlock + 240_000);
    expect(markOf(taxiing, 'stand')).toBeNull();
    expect(haversineM(first(partsOf(taxiing, 'remaining')[0]), at(sampleTrajectory(trajectory, offBlock + 240_000)))).toBeLessThan(0.5);
    expect(haversineM(first(partsOf(taxiing, 'flownEstimated')[0]), stand.center)).toBeLessThan(0.5);

    // A demo visit's trajectory holds both legs: the arrival row ends at the stand, the departure row starts there.
    const visit = demoVisit({ offBlockAfterMin: 30 });
    const inbound = buildFlightRoute(DEMO, visit, [], T0 + 60_000);
    const outbound = buildFlightRoute({ ...DEMO, direction: 'Departure' }, visit, [], T0 + 60_000);
    expect(haversineM(last(partsOf(inbound, 'remaining')[0]), stand.center)).toBeLessThan(0.5);
    expect(haversineM(first(partsOf(outbound, 'remaining')[0]), stand.center)).toBeLessThan(0.5);
    expect(last(partsOf(outbound, 'remaining')[0])).toEqual(ORIGIN);
    expect(partsOf(outbound, 'flownEstimated')).toEqual([]);
    expect(markOf(outbound, 'stand').properties.standCode).toBe('S2');
    expect(markOf(outbound, 'touchdown')).toBeNull();
  });

  it('a departure that does not leave yet draws no line to its destination, only the stand it waits at', () => {
    // An imported demo visit waits at its stand until PUSHBACK (plan «Ajustes» 2): the server has no off-block yet, so
    // its trajectory holds the arrival and an endless wait at S2, and no leg of the departure.
    const visit = demoVisit();
    expect(visit.legs.some(leg => leg.part === 'taxiOut' || leg.part === 'climb')).toBe(false);
    expect(visit.meta.destination).toEqual(ORIGIN);
    const stand = standOf('S2');
    const departureRow = { ...DEMO, direction: 'Departure' };
    const ids = route => route.features.map(feature => feature.properties.id);
    const lineStrings = route => route.features.filter(feature => feature.geometry.type === 'LineString');
    // Approaching, parked and two hours on (with where the map draws it and a destination given): no remaining part,
    // no great circle from the stand, nothing estimated; only the stand it leaves from, with its code.
    for (const [tMs, options] of [
      [T0 + 60_000, {}], [T0 + 20 * 60_000, {}], [T0 + 2 * 3_600_000, { aircraft: stand.center, destination: DESTINATION }],
    ]) {
      const route = buildFlightRoute(departureRow, visit, [], tMs, options);
      expect(lineStrings(route)).toEqual([]);
      expect(ids(route)).toEqual([`${DEMO.flightKey}:mark:stand`]);
      expect(markOf(route, 'stand').properties).toEqual({
        id: `${DEMO.flightKey}:mark:stand`, flightKey: DEMO.flightKey, part: 'mark', mark: 'stand', standCode: 'S2',
      });
      expect(haversineM(coordsOf(markOf(route, 'stand')), stand.center)).toBeLessThan(0.5);
    }
    // Its observed trail is still drawn, and nothing estimated joins it to the aircraft.
    const parkedAt = T0 + 20 * 60_000;
    const seen = [[-20, 30], [-10, 10]].map(([offset, metres]) => {
      const [lon, lat] = destinationPoint(stand.center, 0, metres);
      return { at: parkedAt + offset * 1000, lon, lat, altM: null, onGround: true };
    });
    const withTrail = buildFlightRoute(departureRow, visit, seen, parkedAt, { aircraft: stand.center });
    expect(ids(withTrail)).toEqual([`${DEMO.flightKey}:flownObserved:0`, `${DEMO.flightKey}:mark:stand`]);
    // Waiting at an apron hold (imported without a stand) nothing is marked.
    expect(buildFlightRoute(departureRow, demoVisit({ stand: null }), [], parkedAt).features).toEqual([]);
    // The arrival row of the same visit still runs to its stand.
    const inbound = buildFlightRoute(DEMO, visit, [], T0 + 60_000);
    expect(haversineM(last(partsOf(inbound, 'remaining')[0]), stand.center)).toBeLessThan(0.5);
  });

  it('marks a stand the API only suggests «Posición sugerida», arriving and leaving (12 December 2026)', () => {
    // A flight nobody imported goes to the stand the import form suggests (its trajectory's `meta.standSuggested`):
    // its route marks that stand as suggested, never as one assigned to it.
    const stand = standOf('S2');
    const es = createTranslator(kinematicsMessages, 'es');
    const en = createTranslator(kinematicsMessages, 'en');
    const inbound = buildArrivalTrajectory({
      times: { scheduledAtMs: T0 + 3_600_000, estimatedAtMs: null, actualAtMs: null, actualKind: null, blockOnAtMs: null, pushbackAtMs: null },
      origin: ORIGIN, layout, runwayEnd: END_09, stand, perf: PERF, imported: false, suggested: true,
    });
    expect(inbound.meta.standSuggested).toBe(true);
    const parked = markOf(buildFlightRoute(ARRIVAL, inbound, [], touchdownOf(inbound) - 120_000), 'stand');
    expect(parked.properties).toEqual({
      id: `${ARRIVAL.flightKey}:mark:stand`, flightKey: ARRIVAL.flightKey, part: 'mark', mark: 'stand', standCode: 'S2',
      labelKey: 'suggestedStand',
    });
    expect(haversineM(coordsOf(parked), stand.center)).toBeLessThan(0.5);
    expect(es(ROUTE_LABELS[parked.properties.labelKey])).toBe('Posición sugerida');
    expect(en(ROUTE_LABELS[parked.properties.labelKey])).toBe('Suggested stand');
    // Still marked once parked there, the one mark left.
    const there = buildFlightRoute(ARRIVAL, inbound, [], T0 + 7_200_000);
    expect(partsOf(there, 'mark').map(feature => feature.properties)).toEqual([parked.properties]);
    // The same stand assigned has no words.
    expect(markOf(buildFlightRoute(ARRIVAL, arrival(stand), [], touchdownOf(inbound) - 120_000), 'stand').properties)
      .not.toHaveProperty('labelKey');

    // Its departure leaves that stand: its push-back is marked the same way, an assigned stand without words.
    const offBlock = T0 + 3_600_000;
    const outbound = suggested => buildDepartureTrajectory({
      times: { offBlockMs: offBlock, takeoffMs: null }, destination: DESTINATION, layout, runwayEnd: END_09, stand, perf: PERF,
      suggested,
    });
    const leaving = markOf(buildFlightRoute(DEPARTURE, outbound(true), [], offBlock - 60_000), 'stand');
    expect(leaving.properties).toMatchObject({ mark: 'stand', standCode: 'S2', labelKey: 'suggestedStand' });
    expect(haversineM(coordsOf(leaving), stand.center)).toBeLessThan(0.5);
    expect(markOf(buildFlightRoute(DEPARTURE, outbound(false), [], offBlock - 60_000), 'stand').properties)
      .not.toHaveProperty('labelKey');

    // Stopped at it before its off-block is known (a live fix, no leg of its way out yet), the stand it waits at.
    const fix = { lon: stand.center[0], lat: stand.center[1], altM: 0, gsMs: 0, trackDeg: 180, onGround: true, positionAt: T0 };
    const waiting = buildDepartureTrajectory({
      times: { offBlockMs: null, takeoffMs: null }, destination: DESTINATION, layout, runwayEnd: END_09, stand, perf: PERF,
      suggested: true, anchor: { kind: 'fix', fix },
    });
    expect(waiting.legs.some(leg => leg.part === 'taxiOut' || leg.part === 'climb')).toBe(false);
    expect(buildFlightRoute(DEPARTURE, waiting, [], T0 + 60_000).features.map(feature => feature.properties)).toEqual([{
      id: `${DEPARTURE.flightKey}:mark:stand`, flightKey: DEPARTURE.flightKey, part: 'mark', mark: 'stand', standCode: 'S2',
      labelKey: 'suggestedStand',
    }]);
  });

  it('feature ids are stable between calls', () => {
    expect(FLIGHT_ROUTE_PARTS).toEqual(['flownObserved', 'flownEstimated', 'remaining', 'mark']);
    expect(FLIGHT_ROUTE_MARKS).toEqual(['touchdown', 'runwayExit', 'stand', 'apronHold']);
    const trajectory = arrival(standOf('S3'));
    const tMs = touchdownOf(trajectory) - 150_000;
    const trail = trailOf(trajectory, tMs, [-50, -40, -30]);
    const one = buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { origin: ORIGIN });
    // The same inputs give the same route, frozen.
    expect(buildFlightRoute(ARRIVAL, trajectory, trail, tMs, { origin: ORIGIN })).toEqual(one);
    expect(Object.isFrozen(one) && Object.isFrozen(one.features[0].properties) && Object.isFrozen(coordsOf(one.features[0])[0])).toBe(true);
    const ids = route => route.features.map(feature => feature.properties.id);
    const key = ARRIVAL.flightKey;
    expect(ids(one)).toEqual([
      `${key}:flownObserved:0`, `${key}:flownEstimated:0`, `${key}:flownEstimated:1`, `${key}:remaining:0`,
      `${key}:mark:touchdown`, `${key}:mark:runwayExit`, `${key}:mark:stand`,
    ]);
    // Thirty seconds later, with one more observed point, every part keeps its id.
    const later = buildFlightRoute(ARRIVAL, trajectory, [...trail, ...trailOf(trajectory, tMs, [-20])], tMs + 30_000, { origin: ORIGIN });
    expect(ids(later)).toEqual(ids(one));
    // Each id names its flight and its part, once.
    for (const { properties } of one.features) {
      expect(properties.id.startsWith(`${properties.flightKey}:${properties.part}:`)).toBe(true);
      expect(FLIGHT_ROUTE_PARTS).toContain(properties.part);
    }
    expect(new Set(ids(one)).size).toBe(one.features.length);
    // Without a trajectory only the trail is drawn; with nothing, nothing.
    expect(ids(buildFlightRoute(ARRIVAL, null, trail, tMs))).toEqual([`${key}:flownObserved:0`]);
    expect(buildFlightRoute(ARRIVAL, null, [], tMs).features).toEqual([]);
    expect(buildFlightRoute(null, null, null, Number.NaN)).toEqual({ type: 'FeatureCollection', features: [] });
  });
});

// D13 (14 December 2026): the visit the lab replays (lab/replayScenes.js, «airfield-3d-replay»), built as that scene
// builds it: CM893 (B738) from Panama to A6 over runway 08, and CM894 from A6 back to Panama; a fix every 3 s.
const LAB_NOON_MS = parseInstant(TRAFFIC_NOON);
const labAt = seconds => LAB_NOON_MS + seconds * 1_000;
const LAB_PTY = Object.freeze([-79.3835, 9.0714]);
const LAB_A6 = MDPC_LAYOUT.stands.find(stand => stand.code === 'A6');
const LAB_PERF = perfFor({ typeIcao: 'B738' });
const LAB_END_08 = runwayEnd(MDPC_LAYOUT, '08');
const LAB_ARRIVAL = buildArrivalTrajectory({
  times: { scheduledAtMs: labAt(REPLAY_TIMES.onBlockS), estimatedAtMs: null, actualAtMs: labAt(REPLAY_TIMES.touchdownS),
    actualKind: 'Runway', blockOnAtMs: labAt(REPLAY_TIMES.onBlockS), pushbackAtMs: null },
  origin: [...LAB_PTY], layout: MDPC_LAYOUT, runwayEnd: LAB_END_08, stand: LAB_A6, perf: LAB_PERF, imported: true,
});
const LAB_DEPARTURE = buildDepartureTrajectory({
  times: { offBlockMs: labAt(REPLAY_TIMES.offBlockS), takeoffMs: null }, destination: [...LAB_PTY], layout: MDPC_LAYOUT,
  runwayEnd: LAB_END_08, stand: LAB_A6, perf: LAB_PERF,
});
const LAB_ROWS = Object.freeze({
  arrival: Object.freeze({ flightKey: REPLAY_KEYS.arrival, direction: 'Arrival', isDemo: false }),
  departure: Object.freeze({ flightKey: REPLAY_KEYS.departure, direction: 'Departure', isDemo: false }),
});

/** The fixes the lab's read at `readAtMs` brings of the replayed aircraft, as trail points: its last one and 8 before. */
function labTrail(readAtMs) {
  const lastFixAt = Math.floor((readAtMs - 1_000) / 3_000) * 3_000;
  const trail = [];
  for (let at = lastFixAt - 8 * 3_000; at <= lastFixAt; at += 3_000) {
    const fix = replayFixAt(at);
    if (fix) trail.push({ at, lon: fix.longitude, lat: fix.latitude, onGround: fix.onGround });
  }
  return trail;
}

/**
 * The route rebuilds of following one leg of the visit (core/OccMap.jsx: writeFrameRoute), every `stepMs` from `fromS`
 * to `toS`: the trail of the last read (every 3 s, answered 0.5 s late), and, alternately, the aircraft played back
 * 3.2, 4.5 or 6 s late (`drawnAt`) or drawn now, or not given (its plan places it). Now and then it is drawn 8 m beside
 * its plan, or 60 m (CN-29 in the air).
 */
function labFrames(trajectory, fromS, toS, stepMs) {
  const frames = [];
  for (let tMs = labAt(fromS), n = 0; tMs <= labAt(toS); tMs += stepMs, n += 1) {
    const readAt = LAB_NOON_MS + Math.floor((tMs - 500 - LAB_NOON_MS) / 3_000) * 3_000;
    const trail = labTrail(readAt);
    const played = n % 2 === 0;
    const drawnAt = played ? tMs - [3_200, 4_500, 6_000][n % 3] : null;
    const truth = sampleTrajectory(trajectory, drawnAt ?? tMs);
    const besideM = [0, 0, 8, 0, 0, 60, 0][n % 7];
    const point = truth === null ? null
      : besideM > 0 ? destinationPoint([truth.lon, truth.lat], (truth.trackDeg ?? 0) - 90, besideM) : [truth.lon, truth.lat];
    const state = truth === null ? null : { trackDeg: truth.trackDeg, gsMs: truth.gsMs, onGround: truth.onGround };
    const aircraft = !played && n % 4 === 1 ? null : point;
    frames.push({ tMs, trail, besideM, options: { aircraft, drawnAt, state, origin: [...LAB_PTY], breakMs: 60_000 } });
  }
  return frames;
}

/**
 * The frames of following an aircraft the map plays back 3 s late (traffic/motionStore.js), one every `stepMs` from
 * `fromS` to `toS`: the trail of the last read (every 3 s, answered 0.5 s late) and the aircraft where it is drawn. At
 * 111 ms, as SwiftShader draws while following in 3D, an aircraft that slows down moves centimetres between frames.
 */
function playedFrames(trajectory, fromS, toS, stepMs) {
  const frames = [];
  for (let tMs = labAt(fromS); tMs <= labAt(toS); tMs += stepMs) {
    const drawnAt = tMs - 3_000;
    const truth = sampleTrajectory(trajectory, drawnAt);
    if (truth === null) continue;
    const readAt = LAB_NOON_MS + Math.floor((tMs - 500 - LAB_NOON_MS) / 3_000) * 3_000;
    const state = { trackDeg: truth.trackDeg, gsMs: truth.gsMs, onGround: truth.onGround };
    frames.push({
      tMs, trail: labTrail(readAt),
      options: { aircraft: [truth.lon, truth.lat], drawnAt, state, origin: [...LAB_PTY], breakMs: 60_000 },
    });
  }
  return frames;
}

describe('the route rebuilt while following (D13): the stretch measured once, each point projected once', () => {
  it('the lab builds the same visit: its fixes are where these trajectories put the aircraft; both are frozen', () => {
    const round6 = value => Math.round(value * 1e6) / 1e6;
    for (let s = 0; s <= REPLAY_TIMES.offBlockS + 200; s += 15) {
      const truth = sampleTrajectory(s < REPLAY_TIMES.offBlockS ? LAB_ARRIVAL : LAB_DEPARTURE, labAt(s));
      const fix = replayFixAt(labAt(s));
      expect([fix.longitude, fix.latitude], `${s} s`).toEqual([round6(truth.lon), round6(truth.lat)]);
    }
    for (const trajectory of [LAB_ARRIVAL, LAB_DEPARTURE]) {
      expect(Object.isFrozen(trajectory) && trajectory.legs.every(leg => Object.isFrozen(leg)
        && Object.isFrozen(leg.path) && Object.isFrozen(leg.path.coords) && leg.path.coords.every(Object.isFrozen))).toBe(true);
      const line = trajectoryLine(trajectory);
      expect(Object.isFrozen(line) && Object.isFrozen(line.coords) && Object.isFrozen(line.cumM)).toBe(true);
    }
    expect(trajectoryLine(LAB_ARRIVAL).coords).toHaveLength(1_046);
  });

  // The arrival from its approach through its touchdown and taxi-in to its stand; the departure from its stand through
  // its push-back and taxi-out. The route is rebuilt every 1.3 s of the visit (about one frame in 12 at SwiftShader's 9
  // a second), and one rebuild in five, every 6.5 s, is built again on a copy of the trajectory: a new identity, so that
  // build starts with nothing kept for it (within it, it keeps its own stretch and projections). Both must be the same,
  // bit for bit: what is kept changes nothing. The calculation before D13 is the reference further down
  // (projectInWindow against it, and every 111 ms frame of the slowest metres against a module of its own).
  for (const [leg, row, trajectory, fromS, toS] of [
    ['arrival', LAB_ROWS.arrival, LAB_ARRIVAL, 30, REPLAY_TIMES.offBlockS - 5],
    ['departure', LAB_ROWS.departure, LAB_DEPARTURE, REPLAY_TIMES.offBlockS - 30, REPLAY_TIMES.offBlockS + 200],
  ]) {
    it(`the ${leg} of the replayed visit, rebuilt every 1.3 s, equals the route built on a copy of its trajectory`, { timeout: 30_000 }, () => {
      const frames = labFrames(trajectory, fromS, toS, 1_300);
      let compared = 0;
      for (const [n, { tMs, trail, options }] of frames.entries()) {
        const route = buildFlightRoute(row, trajectory, trail, tMs, options);
        if (n % 5 !== 0) continue;
        expect(route, `${leg} at ${(tMs - LAB_NOON_MS) / 1_000} s`)
          .toStrictEqual(buildFlightRoute(row, structuredClone(trajectory), trail, tMs, options));
        compared += 1;
      }
      expect(compared).toBeGreaterThan(30);
      // Played back and not, on the plan, beside it, off it and not given, each compared.
      const comparedFrames = frames.filter((frame, n) => n % 5 === 0);
      expect(comparedFrames.filter(frame => frame.options.drawnAt !== null).length).toBeGreaterThan(10);
      expect(comparedFrames.filter(frame => frame.options.drawnAt === null).length).toBeGreaterThan(10);
      for (const besideM of [0, 8, 60]) expect(comparedFrames.filter(frame => frame.besideM === besideM).length).toBeGreaterThan(2);
      expect(comparedFrames.filter(frame => frame.options.aircraft === null).length).toBeGreaterThan(2);
    });
  }

  it('the same inputs twice give the same route without scanning again, and a rebuild between two reads scans once', () => {
    // One read's trail on final, and the aircraft played back between its last two fixes (the last observed point is
    // then the aircraft itself), or carried on past the newest one (the last observed point is that fix).
    const trail = labTrail(labAt(120));
    const [previousFix, newestFix] = trail.slice(-2).map(point => point.at);
    const frameAt = drawnAt => {
      const truth = sampleTrajectory(LAB_ARRIVAL, drawnAt);
      return { tMs: drawnAt + 4_500, options: { aircraft: [truth.lon, truth.lat], drawnAt, origin: [...LAB_PTY],
        breakMs: 60_000, state: { trackDeg: truth.trackDeg, gsMs: truth.gsMs, onGround: truth.onGround } } };
    };
    const scanned = (trajectory, { tMs, options }) => {
      const before = scans.count;
      const route = buildFlightRoute(LAB_ROWS.arrival, trajectory, trail, tMs, options);
      return { route, scanned: scans.count - before };
    };
    for (const [label, from, firstScans] of [['between two fixes', previousFix, 2], ['past the newest fix', newestFix, 3]]) {
      const trajectory = structuredClone(LAB_ARRIVAL);
      const frames = Array.from({ length: 12 }, (_, k) => frameAt(from + 200 + k * 200));
      const once = scanned(trajectory, frames[0]);
      // The aircraft and the first observed point, and the newest fix when the aircraft is past it.
      expect(once.scanned, label).toBe(firstScans);
      const again = scanned(trajectory, frames[0]);
      expect(again.route, label).toStrictEqual(once.route);
      expect(again.scanned, label).toBe(0);
      // Each later frame projects only the aircraft where it is drawn now.
      for (const frame of frames.slice(1)) expect(scanned(trajectory, frame).scanned, label).toBe(1);
    }
  });

  it("a demo visit's one trajectory holds both rows' stretches: rebuilt in turn, each equals the route built on a copy of it", () => {
    // The arrival row ends at the stand and the departure row starts there (two windows of one line), the aircraft and
    // its trail where the visit has them, from its approach to its climb.
    const visit = demoVisit({ offBlockAfterMin: 30 });
    const rows = [DEMO, { ...DEMO, direction: 'Departure' }];
    const onBlock = T0 + 8 * 60_000;
    let compared = 0;
    for (let tMs = T0 + 60_000; tMs <= onBlock + 40 * 60_000; tMs += 37_000) {
      const truth = sampleTrajectory(visit, tMs);
      const options = { aircraft: [truth.lon, truth.lat], origin: ORIGIN, breakMs: 60_000,
        state: { trackDeg: truth.trackDeg, gsMs: truth.gsMs, onGround: truth.onGround } };
      const trail = trailOf(visit, tMs, [-30, -20, -10]);
      for (const row of rows) {
        expect(buildFlightRoute(row, visit, trail, tMs, options), `${row.direction} at ${(tMs - T0) / 1_000} s`)
          .toStrictEqual(buildFlightRoute(row, structuredClone(visit), trail, tMs, options));
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(100);
  });

  it('two trajectories with the same window never share a projection or a measured stretch', async () => {
    // The arrival mirrored across the meridian 0: the same lengths to the bit, so the same window, on another line.
    const mirror = () => {
      const trajectory = structuredClone(LAB_ARRIVAL);
      for (const leg of trajectory.legs) leg.path.coords = leg.path.coords.map(([lng, lat]) => [-lng, lat]);
      return trajectory;
    };
    expect(trajectoryLine(mirror()).cumM).toStrictEqual(trajectoryLine(LAB_ARRIVAL).cumM);
    // The arrival's window (flightRoute.js: windowOf), the same on both.
    const window = {
      fromM: 0, toM: Math.min(lineLength(LAB_ARRIVAL), LAB_ARRIVAL.legs.find(leg => leg.part === 'parked').alongStartM),
    };
    const tMs = labAt(100);
    const truth = sampleTrajectory(LAB_ARRIVAL, tMs);
    const near = [truth.lon, truth.lat];
    const options = point => ({ aircraft: point, state: { trackDeg: truth.trackDeg, gsMs: truth.gsMs, onGround: true } });
    const remainingOf = route => partsOf(route, 'remaining')[0];
    // One point on each line, built on one line and at once on the other (two new trajectories each time): the second
    // line projects the point itself (one scan) on its own stretch of the window, sliced and measured once, and each
    // route is the one a module instance of its own builds, and the one built on a copy of its trajectory.
    for (const firstIsOriginal of [true, false]) {
      const original = structuredClone(LAB_ARRIVAL);
      const mirrored = mirror();
      const [first, second, point] = firstIsOriginal ? [original, mirrored, near] : [mirrored, original, [-near[0], near[1]]];
      const onFirst = buildFlightRoute(LAB_ROWS.arrival, first, [], tMs, options(point));
      const before = scans.count;
      const { calls, result: onSecond } = watched(() => buildFlightRoute(LAB_ROWS.arrival, second, [], tMs, options(point)));
      expect(scans.count - before).toBe(1);
      expect(measuredStretches(calls, trajectoryLine(second).coords, window)).toBe(1);
      expect(measuredStretches(calls, trajectoryLine(first).coords, window)).toBe(0);
      expect(onFirst).toStrictEqual(await buildFreshRoute(LAB_ROWS.arrival, first, [], tMs, options(point)));
      expect(onSecond).toStrictEqual(await buildFreshRoute(LAB_ROWS.arrival, second, [], tMs, options(point)));
      expect(onSecond).toStrictEqual(buildFlightRoute(LAB_ROWS.arrival, structuredClone(second), [], tMs, options(point)));
      // On its own line the point is the aircraft on its plan; on the other one it is half a world away.
      expect(lengthOf(remainingOf(onSecond)) - lengthOf(remainingOf(onFirst))).toBeGreaterThan(1_000_000);
    }
  });

  it('keeps at most 8 projections per line, dropping the one used longest ago', () => {
    const trajectory = structuredClone(LAB_ARRIVAL);
    const points = Array.from({ length: 10 }, (_, k) => {
      const truth = sampleTrajectory(LAB_ARRIVAL, labAt(40 + k * 9));
      return [truth.lon, truth.lat];
    });
    // Without a trail only the aircraft is projected: one scan per new point.
    const scansOf = list => {
      const before = scans.count;
      for (const point of list) buildFlightRoute(LAB_ROWS.arrival, trajectory, [], labAt(130), { aircraft: point });
      return scans.count - before;
    };
    expect(scansOf(points.slice(0, 8))).toBe(8);
    expect(scansOf(points.slice(0, 8))).toBe(0);
    // A ninth point: the first goes, the other seven stay.
    expect(scansOf([points[8]])).toBe(1);
    expect(scansOf(points.slice(1, 9))).toBe(0);
    expect(scansOf([points[0]])).toBe(1);
    // That dropped the second; the eight kept are the third to the ninth and the first.
    expect(scansOf([...points.slice(2, 9), points[0]])).toBe(0);
    expect(scansOf([points[1]])).toBe(1);
    expect(scansOf([points[9], points[1]])).toBe(1);
  });

  it('an aircraft drawn a few centimetres or one ulp from where it was is projected again: its route is its own', async () => {
    // On final and in its last metres to A6, played back 3 s late: drawn where it is, then 5 cm ahead, 5 cm beside,
    // 1 mm ahead, and one ulp east or north of there. Each point is projected (one scan: the first observed point and
    // the last one are kept), and the route is the one a module instance of its own builds.
    for (const s of [120, REPLAY_TIMES.onBlockS - 2]) {
      const trajectory = structuredClone(LAB_ARRIVAL);
      const tMs = labAt(s);
      const drawnAt = tMs - 3_000;
      const truth = sampleTrajectory(LAB_ARRIVAL, drawnAt);
      const trail = labTrail(LAB_NOON_MS + Math.floor((tMs - 500 - LAB_NOON_MS) / 3_000) * 3_000);
      const state = { trackDeg: truth.trackDeg, gsMs: truth.gsMs, onGround: truth.onGround };
      const options = aircraft => ({ aircraft, drawnAt, state, origin: [...LAB_PTY], breakMs: 60_000 });
      const drawn = [truth.lon, truth.lat];
      buildFlightRoute(LAB_ROWS.arrival, trajectory, trail, tMs, options(drawn));
      for (const [label, point] of [
        ['5 cm ahead', destinationPoint(drawn, truth.trackDeg, 0.05)],
        ['5 cm beside', destinationPoint(drawn, truth.trackDeg + 90, 0.05)],
        ['1 mm ahead', destinationPoint(drawn, truth.trackDeg, 0.001)],
        ['one ulp east', [nextUp(drawn[0]), drawn[1]]], ['one ulp north', [drawn[0], nextUp(drawn[1])]],
      ]) {
        expect(point, label).not.toEqual(drawn);
        const before = scans.count;
        const route = buildFlightRoute(LAB_ROWS.arrival, trajectory, trail, tMs, options(point));
        expect(scans.count - before, `${label} at ${s} s`).toBe(1);
        expect(route, `${label} at ${s} s`)
          .toStrictEqual(await buildFreshRoute(LAB_ROWS.arrival, trajectory, trail, tMs, options(point)));
      }
    }
  });

  it('every rebuild at 9 frames a second through the slowest metres is the route a module of its own builds', { timeout: 120_000 }, async () => {
    // The arrival's last metres into A6 and the departure's push-back, played back 3 s late, a frame every 111 ms as
    // SwiftShader draws while following in 3D: from one frame to the next the aircraft moves centimetres, or not at all.
    // Every rebuild, with what the route kept from the frames before, is compared.
    let compared = 0;
    let centimetres = 0;
    for (const [leg, row, trajectory, fromS, toS] of [
      ['arrival', LAB_ROWS.arrival, LAB_ARRIVAL, REPLAY_TIMES.onBlockS - 25, REPLAY_TIMES.onBlockS + 6],
      ['departure', LAB_ROWS.departure, LAB_DEPARTURE, REPLAY_TIMES.offBlockS, REPLAY_TIMES.offBlockS + 45],
    ]) {
      const followed = structuredClone(trajectory);
      let previous = null;
      for (const { tMs, trail, options } of playedFrames(trajectory, fromS, toS, 111)) {
        const route = buildFlightRoute(row, followed, trail, tMs, options);
        expect(route, `${leg} at ${(tMs - LAB_NOON_MS) / 1_000} s`)
          .toStrictEqual(await buildFreshRoute(row, followed, trail, tMs, options));
        compared += 1;
        const stepM = previous === null ? null : haversineM(previous, options.aircraft);
        if (stepM !== null && stepM > 0 && stepM < 0.1) centimetres += 1;
        previous = options.aircraft;
      }
    }
    expect(compared).toBeGreaterThan(600);
    expect(centimetres).toBeGreaterThan(30);
  });
});

// D13 (14 December 2026), F2 against the calculation it replaced. Before D13, projectInWindow kept nothing: it sliced
// and measured the stretch and scanned it on every call. projectInWindowBefore is that function as it was (15631ca7),
// verbatim, on geo.js as it is, taken with vi.importActual so that its scans are not counted (geo.test.js compares
// pointToPolylineM, F1, with the calculation before F1). Whatever projectInWindow kept from earlier calls, it must give
// the numbers projectInWindowBefore gives: Object.is on both, the same keys in the same order.
let geoAsItIs = null;

function projectInWindowBefore(line, point, { fromM, toM }) {
  const { haversineM, measurePolyline, nearestOnPolyline, pointAlong, slicePolyline } = geoAsItIs;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  if (!(toM > fromM)) return { alongM: fromM, distanceM: haversineM(point, pointAlong(line, fromM).p) };
  const hit = nearestOnPolyline(measurePolyline(slicePolyline(line, fromM, toM)), point);
  if (hit === null) return { alongM: fromM, distanceM: Infinity };
  return { alongM: clamp(fromM + hit.alongM, fromM, toM), distanceM: hit.distanceM };
}

/**
 * Runs `calls` (`{ label, line, point, window }`) in order through projectInWindow as it is and as it was before D13:
 * `{ differences, scanned }`, the labels of the calls whose projections are not the same bits, and for how many of
 * them projectInWindow scanned a stretch (it answered the others from what it kept, or without a stretch).
 */
function againstBefore(calls) {
  const differences = [];
  const before = scans.count;
  for (const { label, line, point, window } of calls) {
    const actual = projectInWindowForTests(line, point, window);
    const expected = projectInWindowBefore(line, point, window);
    const same = Object.keys(actual).join() === Object.keys(expected).join()
      && Object.is(actual.alongM, expected.alongM) && Object.is(actual.distanceM, expected.distanceM);
    if (!same) differences.push(label);
  }
  return { differences, scanned: scans.count - before };
}

/** Numbers in [0, 1) from a seed (mulberry32): the same inputs on every run. */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The next number above `value`: one ulp away. */
function nextUp(value) {
  if (value === 0) return Number.MIN_VALUE;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  view.setBigUint64(0, value > 0 ? bits + 1n : bits - 1n);
  return view.getFloat64(0);
}

/** A line as flightRoute.js keeps one per trajectory (lineOf): `{ coords, cumM, lengthM }`, frozen. */
const lineOfMeasures = (coords, cumM) => Object.freeze({ coords, cumM, lengthM: cumM.length > 0 ? cumM[cumM.length - 1] : 0 });
const lineOfTrajectory = trajectory => {
  const { coords, cumM } = trajectoryLine(trajectory);
  return lineOfMeasures(coords, cumM);
};
const mirroredPoint = ([lng, lat]) => [-lng, lat];
/** The line mirrored across the meridian 0, with the very same cumM: other points, the same windows to the bit. */
const mirroredLine = line => lineOfMeasures(Object.freeze(line.coords.map(point => Object.freeze(mirroredPoint(point)))), line.cumM);
/** A copy of the line: the same numbers, another identity. */
const copiedLine = line => lineOfMeasures(Object.freeze(line.coords.map(point => Object.freeze([...point]))), Object.freeze([...line.cumM]));

/**
 * Windows on `line`: all of it; between two vertices exactly, 1e-9 m inside and outside them, and at random; one point
 * (equal ends) and reversed; NaN, ±Infinity and -0 ends; past the end and before the start.
 */
function windowsOn(line, random) {
  const { cumM, lengthM } = line;
  const vertex = () => cumM[Math.floor(random() * cumM.length)];
  const [a, b] = [vertex(), vertex()].sort((x, y) => x - y);
  const [c, d] = [vertex(), vertex()].sort((x, y) => x - y);
  const inner = random() * lengthM;
  return [
    ['all of it', 0, lengthM], ['on vertices', a, b], ['1e-9 inside vertices', c + 1e-9, d - 1e-9],
    ['1e-9 outside vertices', c - 1e-9, d + 1e-9], ['at random', inner / 2, inner], ['one point', a, a],
    ['reversed', d, c], ['NaN from', Number.NaN, b], ['NaN to', a, Number.NaN], ['±Infinity', -Infinity, Infinity],
    ['-Infinity from', -Infinity, b], ['Infinity to', a, Infinity], ['-0 from', -0, lengthM],
    ['past the end', lengthM + 1, lengthM + 100], ['before the start', -100, 50],
  ].map(([label, fromM, toM]) => ({ label, fromM, toM }));
}

/**
 * Ten points to project on `line`: on it, on a vertex (twice), beside it (up to 3 km) and far from it (up to 3 000 km),
 * and 5 cm, 1 mm and one ulp (east, north) from the first one.
 */
function pointsOn(line, random) {
  const { coords, lengthM } = line;
  const vertex = () => [...coords[Math.floor(random() * coords.length)]];
  const onIt = [...pointAlong(line, random() * lengthM).p];
  const bearing = random() * 360;
  return [
    onIt, vertex(), destinationPoint(vertex(), random() * 360, random() * 3_000),
    destinationPoint(vertex(), random() * 360, 50_000 + random() * 3_000_000), vertex(),
    destinationPoint(onIt, bearing, 0.05), destinationPoint(onIt, bearing, 0.001), [nextUp(onIt[0]), onIt[1]],
    [onIt[0], nextUp(onIt[1])], [...pointAlong(line, random() * lengthM).p],
  ];
}

// The order the points come in for each window: ten in a cycle (more than the 8 kept), the cycle again (each one went
// before it came back), then one repeated between the others and the ones a few centimetres, a millimetre and an ulp
// from it.
const POINT_ORDER = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 5, 0, 7, 8, 0, 6]);

describe('projectInWindow against the calculation before D13 (F2): the same numbers, bit for bit', () => {
  beforeAll(async () => {
    geoAsItIs = await vi.importActual('../airport/geo.js');
  });

  it('on seeded lines and windows, the points repeated, cycled, close together and on other lines with the same measures', { timeout: 60_000 }, () => {
    const random = seededRandom(0xf2);
    const calls = [];
    for (let n = 0; n < 24; n += 1) {
      // Up to 40 vertices within 5 km (one line in six within 2 000 km), some repeated, some segments drawn twice.
      const count = 2 + Math.floor(random() * 39);
      const spanM = random() < 0.15 ? 2_000_000 : 5_000;
      const coords = [];
      while (coords.length < count) {
        const roll = random();
        if (coords.length > 0 && roll < 0.12) coords.push(coords[coords.length - 1]);
        else if (coords.length > 2 && roll < 0.22) {
          const from = Math.floor(random() * (coords.length - 1));
          coords.push(coords[from], coords[from + 1]);
        } else coords.push(destinationPoint(KINEMATICS_ORIGIN, random() * 360, random() * spanM));
      }
      const line = measurePolyline(coords);
      // Its mirror image (the same windows to the bit) and a copy, called in turn with it.
      const others = [['mirrored', mirroredLine(line)], ['copy', copiedLine(line)]];
      const windows = windowsOn(line, random);
      const points = pointsOn(line, random);
      const turn = (window, k) => {
        calls.push({ label: `line ${n}, ${window.label}, point ${k}`, line, point: points[k], window });
        for (const [name, other] of others) {
          calls.push({ label: `line ${n} ${name}, ${window.label}, point ${k}`, line: other, point: points[k], window });
        }
        calls.push({ label: `line ${n} mirrored, ${window.label}, point ${k} mirrored`, line: others[0][1],
          point: mirroredPoint(points[k]), window });
      };
      // Window after window, the points in their order; then the windows in turn for one point after another.
      for (const window of windows) for (const k of POINT_ORDER) turn(window, k);
      for (const k of [0, 5, 0, 9, 1]) for (const window of windows) turn(window, k);
    }
    const { differences, scanned } = againstBefore(calls);
    expect(differences).toEqual([]);
    expect(calls.length).toBeGreaterThan(40_000);
    // Many answers came from what it kept: those were compared too.
    const withStretch = calls.filter(({ window }) => window.toM > window.fromM).length;
    expect(withStretch - scanned).toBeGreaterThan(withStretch / 8);
  });

  it("on the lab visit's lines and a demo visit's, rebuilt as following does, and on lines with the same measures", { timeout: 60_000 }, () => {
    const random = seededRandom(0x1046);
    const calls = [];
    const arrival = lineOfTrajectory(LAB_ARRIVAL);
    expect(arrival.coords).toHaveLength(1_046);
    const mirror = mirroredLine(arrival);
    const copy = copiedLine(arrival);
    const departure = lineOfTrajectory(LAB_DEPARTURE);
    // The windows buildFlightRoute takes on them (windowOf): the arrival's up to its stand, the departure's from its
    // push-back.
    const arrivalWindow = { fromM: 0, toM: Math.min(arrival.lengthM, LAB_ARRIVAL.legs.find(leg => leg.part === 'parked').alongStartM) };
    const departureWindow = {
      fromM: LAB_DEPARTURE.legs.find(leg => leg.part === 'taxiOut' || leg.part === 'climb').alongStartM, toM: departure.lengthM,
    };
    // Each rebuild projects the aircraft and the first and last points of the read's trail, as buildFlightRoute does;
    // one in four also on the arrival's mirror image (the same point and its mirror) and on a copy of its line.
    for (const [leg, trajectory, line, window, fromS, toS] of [
      ['arrival', LAB_ARRIVAL, arrival, arrivalWindow, 30, REPLAY_TIMES.onBlockS + 10],
      ['departure', LAB_DEPARTURE, departure, departureWindow, REPLAY_TIMES.offBlockS - 10, REPLAY_TIMES.offBlockS + 200],
    ]) {
      for (const [n, { tMs, trail, options }] of labFrames(trajectory, fromS, toS, 2_300).entries()) {
        const sorted = [...trail].sort((a, b) => a.at - b.at);
        const points = [options.aircraft, sorted[0] ? lonLat(sorted[0]) : null, sorted.length > 0 ? lonLat(sorted[sorted.length - 1]) : null]
          .filter(point => point !== null);
        const label = `${leg} at ${(tMs - LAB_NOON_MS) / 1_000} s`;
        for (const point of points) calls.push({ label, line, point, window });
        if (leg !== 'arrival' || n % 4 !== 0) continue;
        for (const point of points) {
          calls.push({ label: `${label}, mirrored line`, line: mirror, point, window });
          calls.push({ label: `${label}, mirrored line and point`, line: mirror, point: mirroredPoint(point), window });
          calls.push({ label: `${label}, copy`, line: copy, point, window });
        }
      }
    }
    // A demo visit's one line holds two windows, its arrival row's and its departure row's, rebuilt in turn.
    const visit = demoVisit({ offBlockAfterMin: 30 });
    const visitLine = lineOfTrajectory(visit);
    const visitWindows = [
      { fromM: 0, toM: Math.min(visitLine.lengthM, visit.legs.find(leg => leg.part === 'parked').alongStartM) },
      { fromM: visit.legs.find(leg => leg.part === 'taxiOut' || leg.part === 'climb').alongStartM, toM: visitLine.lengthM },
    ];
    for (let tMs = T0 + 60_000; tMs <= T0 + 48 * 60_000; tMs += 37_000) {
      const truth = sampleTrajectory(visit, tMs);
      const trail = trailOf(visit, tMs, [-30, -20, -10]);
      for (const window of visitWindows) {
        for (const point of [[truth.lon, truth.lat], lonLat(trail[0]), lonLat(trail[2])]) {
          calls.push({ label: `demo visit at ${(tMs - T0) / 1_000} s, from ${window.fromM} m`, line: visitLine, point, window });
        }
      }
    }
    // And on the arrival's line, the edge windows with the points in their order.
    const points = pointsOn(arrival, random);
    for (const window of windowsOn(arrival, random)) {
      for (const k of POINT_ORDER) calls.push({ label: `arrival, ${window.label}, point ${k}`, line: arrival, point: points[k], window });
    }
    const { differences, scanned } = againstBefore(calls);
    expect(differences).toEqual([]);
    expect(calls.length).toBeGreaterThan(1_500);
    const withStretch = calls.filter(({ window }) => window.toM > window.fromM).length;
    expect(withStretch - scanned).toBeGreaterThan(withStretch / 4);
  });

  it('each line slices and measures its own stretch of a window, once, whatever another line with that window kept', () => {
    // The arrival's line, its mirror image (the same cumM: the same window to the bit) and a copy of it, one after the
    // other with the same window, and the arrival's again at the end.
    const arrival = lineOfTrajectory(LAB_ARRIVAL);
    const mirror = mirroredLine(arrival);
    const copy = copiedLine(arrival);
    const window = { fromM: 0, toM: Math.min(arrival.lengthM, LAB_ARRIVAL.legs.find(leg => leg.part === 'parked').alongStartM) };
    const points = [60, 120, 240].map(s => at(sampleTrajectory(LAB_ARRIVAL, labAt(s))));
    const callsOn = (name, line, list) => list.map((point, k) => ({ label: `${name}, point ${k}`, line, point, window }));
    const { calls, result } = watched(() => [
      againstBefore(callsOn('arrival', arrival, points)),
      againstBefore(callsOn('mirror', mirror, [...points, ...points.map(mirroredPoint)])),
      againstBefore(callsOn('copy', copy, points)),
      againstBefore(callsOn('arrival again', arrival, points.map(mirroredPoint))),
    ]);
    expect(result.flatMap(({ differences }) => differences)).toEqual([]);
    // Every point is new to its line: each one scanned once, on the line's own stretch.
    expect(result.map(({ scanned }) => scanned)).toEqual([3, 6, 3, 3]);
    for (const line of [arrival, mirror, copy]) expect(measuredStretches(calls, line.coords, window)).toBe(1);
  });

  it('points a few centimetres, a millimetre or one ulp apart are each projected on their own', () => {
    // The aircraft on the arrival's line (on final, taxiing, in its last metres to A6), then 5 cm ahead of it, 5 cm
    // beside it, 1 mm ahead and one ulp east or north: each one is scanned (never answered with the projection of the
    // point it is close to) and gives the bits it gave before, and the first point is still answered from what is kept.
    const arrival = lineOfTrajectory(LAB_ARRIVAL);
    const window = { fromM: 0, toM: Math.min(arrival.lengthM, LAB_ARRIVAL.legs.find(leg => leg.part === 'parked').alongStartM) };
    for (const s of [100, 300, REPLAY_TIMES.onBlockS - 3]) {
      const truth = sampleTrajectory(LAB_ARRIVAL, labAt(s));
      const drawn = [truth.lon, truth.lat];
      const kept = { label: `drawn at ${s} s`, line: arrival, point: drawn, window };
      expect(againstBefore([kept])).toEqual({ differences: [], scanned: 1 });
      for (const [label, point] of [
        ['5 cm ahead', destinationPoint(drawn, truth.trackDeg, 0.05)],
        ['5 cm beside', destinationPoint(drawn, truth.trackDeg + 90, 0.05)],
        ['1 mm ahead', destinationPoint(drawn, truth.trackDeg, 0.001)],
        ['one ulp east', [nextUp(drawn[0]), drawn[1]]], ['one ulp north', [drawn[0], nextUp(drawn[1])]],
      ]) {
        expect(point, label).not.toEqual(drawn);
        expect(againstBefore([{ label: `${label} at ${s} s`, line: arrival, point, window }]), label)
          .toEqual({ differences: [], scanned: 1 });
        expect(againstBefore([kept]), label).toEqual({ differences: [], scanned: 0 });
      }
    }
  });
});
