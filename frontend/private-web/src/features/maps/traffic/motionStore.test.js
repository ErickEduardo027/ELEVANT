import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import { parseInstant } from '../../../services/serverClock';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { destinationPoint, haversineM } from '../airport/geo';
import { runwayEnd } from '../airport/runwayInUse';
import { demoClock, fitDemoTrajectory } from '../kinematics/demoProfile';
import { buildArrivalTrajectory, buildDepartureTrajectory, sampleTrajectory } from '../kinematics/estimator';
import { STATUS_MESSAGES, kinematicsMessages } from '../kinematics/kinematicsMessages';
import { perfFor } from '../kinematics/perfProfiles';
import { ktToMs, nmToM } from '../kinematics/units';
import {
  createAirPicture, createDemoBlock, createDemoFlights, createMapFlights, TRAFFIC_FLIGHT_KEY as KEY, TRAFFIC_HEX as HEX,
  TRAFFIC_NOON, trafficInstant,
} from '../testing/trafficFixtures';
import { FINAL_VOTE, FORGET_AFTER_MS, arrivalsOnFinal, createMotionStore, planInputsKey } from './motionStore';
import { buildSituation, selectionTarget, toFlightsModel, toPictureModel } from './situationModel';

// The motion store on the synthetic traffic of the lab's noon (testing/trafficFixtures.js) over the signed Punta Cana
// layout, with the real kinematics. Every instant is explicit; nothing reads a clock.
const NOON = Date.parse(TRAFFIC_NOON);
const at = seconds => NOON + seconds * 1_000;
const DISABLED = toPictureModel(createAirPicture({ status: 'Disabled' }));
const LIVE = toPictureModel(createAirPicture());
const point = item => [item.lon, item.lat];
const standOf = code => MDPC_LAYOUT.stands.find(stand => stand.code === code);
const holdOf = id => MDPC_LAYOUT.apronHolds.find(hold => hold.id === id);
const JFK = [-73.7781, 40.6413];
const es = createTranslator(kinematicsMessages, 'es');

/** The real trajectory builders, counting their calls (and the anchor each one was asked for). */
function spied() {
  const calls = { demo: 0, arrival: [], departure: [] };
  const build = {
    fitDemoTrajectory: input => {
      calls.demo += 1;
      return fitDemoTrajectory(input);
    },
    buildArrivalTrajectory: input => {
      calls.arrival.push(input.anchor?.kind ?? 'schedule');
      return buildArrivalTrajectory(input);
    },
    buildDepartureTrajectory: input => {
      calls.departure.push(input.anchor?.kind ?? 'schedule');
      return buildDepartureTrajectory(input);
    },
  };
  return { build, calls };
}

const flightsOf = response => toFlightsModel(response);
/** The demo pair alone, on `block`. */
const demoOnly = (block, options) => {
  const response = createDemoFlights(block, options);
  return flightsOf({ ...response, flights: response.flights.filter(row => row.isDemo) });
};
const demoEstimate = (store, tMs, key = KEY.demoArrival) => store.estimatesAt(tMs).find(item => item.flightKey === key);
/** A flights read `seconds` after noon that lists none of the station's flights (the demo pair dismissed by the server). */
const noFlights = (seconds, overrides = {}) => flightsOf({ ...createMapFlights({ serverTime: trafficInstant(seconds) }),
  flights: [], ...overrides });
/** The situation at `nowMs` with the store's estimates, as useMapSituation builds it. */
const situationOf = (store, { picture, flights }, nowMs = NOON) => buildSituation({ picture, flights, nowMs,
  estimates: store.estimatesAt(nowMs), estimatesChangeAt: store.nextChangeAt(nowMs) });

describe('motion store (design F4, contracts 2.3)', () => {
  it('caches a trajectory by its inputs and rebuilds it only when they change', () => {
    const { build, calls } = spied();
    const store = createMotionStore({ build });
    const block = () => createDemoBlock({ appearAt: at(-60) });
    const read = () => ({ picture: DISABLED, flights: flightsOf(createDemoFlights(block())) });
    store.ingest(read());
    // The demo visit, and the real flights F-1 draws: ZZ161 approaching, ZZ300 parked, ZZ500 en route, ZZ700 leaving.
    expect(calls.demo).toBe(1);
    expect(calls.arrival).toEqual(['schedule', 'schedule', 'schedule']);
    expect(calls.departure).toEqual(['schedule']);
    const first = store.trajectoryOf(KEY.demoArrival);
    // The next reads bring the same flights in new objects, or the same objects: nothing is built again.
    store.ingest(read());
    const same = read();
    store.ingest(same);
    store.ingest(same);
    expect([calls.demo, calls.arrival.length, calls.departure.length]).toEqual([1, 3, 1]);
    expect(store.trajectoryOf(KEY.demoArrival)).toBe(first);
    // OCC imports the demo flight with B21: only its visit is built again.
    store.ingest({ picture: DISABLED, flights: flightsOf(createDemoFlights(createDemoBlock({ imported: true, appearAt: at(-60) }),
      { imported: true })) });
    expect([calls.demo, calls.arrival.length, calls.departure.length]).toEqual([2, 3, 1]);
    expect(store.trajectoryOf(KEY.demoArrival)).not.toBe(first);
    expect(store.trajectoryOf(KEY.demoArrival).meta.standCode).toBe('B21');

    // The key: equal rows give equal keys; any time, stand or milestone gives another.
    const [arrival] = createMapFlights().flights;
    expect(planInputsKey(arrival)).toBe(planInputsKey({ ...arrival }));
    expect(planInputsKey({ ...arrival, estimatedAt: trafficInstant(660) })).not.toBe(planInputsKey(arrival));
    expect(planInputsKey({ ...arrival, stand: { ...arrival.stand, code: 'A6' } })).not.toBe(planInputsKey(arrival));
    expect(planInputsKey({ ...arrival, milestones: [{ code: 'BLOCK_ON', actualAt: trafficInstant(5) }] }))
      .not.toBe(planInputsKey(arrival));
    expect(planInputsKey(arrival, { runway: { arrival: '26', departure: '26' } })).not.toBe(planInputsKey(arrival));
    // A demo flight's key is its clock: its server phase and row phase move with the time, its instants stay.
    const demo = flightsOf(createDemoFlights(block())).byKey.get(KEY.demoArrival);
    expect(planInputsKey({ ...demo, phase: 'landed', demo: { ...demo.demo, phase: 'TaxiIn' } })).toBe(planInputsKey(demo));
    expect(planInputsKey({ ...demo, demo: { ...demo.demo, offBlockAt: trafficInstant(900) } })).not.toBe(planInputsKey(demo));
  });

  it('a demo flight follows fitDemoTrajectory with the server instants on runway 08', { timeout: 30_000 }, () => {
    // A live arrival on final for 26 turns the runway of real flights; the demo flight still lands on 08.
    const end26 = runwayEnd(MDPC_LAYOUT, '26');
    const [longitude, latitude] = destinationPoint(end26.threshold, end26.headingTrue + 180, nmToM(6));
    const base = createAirPicture();
    const on26 = { ...base.aircraft[1], latitude, longitude, altitudeFeet: 1_900, groundSpeedKnots: 150,
      trackDegrees: end26.headingTrue, verticalRateFeetPerMinute: -700, onGround: false };
    const picture = toPictureModel({ ...base, aircraft: [on26] });
    expect(arrivalsOnFinal(picture.aircraft, MDPC_LAYOUT))
      .toEqual([{ trackDeg: end26.headingTrue, positionAt: Date.parse(on26.positionAt) }]);
    const block = createDemoBlock({ appearAt: at(-60) });
    const store = createMotionStore();
    store.ingest({ picture, flights: flightsOf(createDemoFlights(block)) });
    expect(store.runway()).toEqual({ arrival: '26', departure: '26', source: 'live' });
    // The same trajectory the map would fit by hand: not imported, so to terminal B's apron hold (B21 is suggested).
    const expected = fitDemoTrajectory({
      demo: demoClock(block, parseInstant), imported: false, apronHold: holdOf('ah-b'), counterpart: JFK, destination: JFK,
      perf: perfFor({ typeIcao: 'A320' }), layout: MDPC_LAYOUT,
    });
    for (const seconds of [-60, 0, 150, 220, 300, 420]) {
      const estimate = demoEstimate(store, at(seconds));
      const wanted = sampleTrajectory(expected, at(seconds));
      expect(haversineM(point(estimate), point(wanted)), `${seconds} s`).toBeLessThan(0.01);
      expect(estimate.altM, `${seconds} s`).toBeCloseTo(wanted.altM, 6);
      expect(estimate).toMatchObject({ mode: 'estimate', positionAt: at(seconds) });
    }
    expect(store.trajectoryOf(KEY.demoArrival).meta).toMatchObject({ runwayIdent: '08', departureRunwayIdent: '08' });
    // Wheels on 08 at touchdownAt: 300 m past its threshold.
    const touchdown = demoEstimate(store, parseInstant(block.touchdownAt));
    expect(haversineM(point(touchdown), runwayEnd(MDPC_LAYOUT, '08').threshold)).toBeCloseTo(300, 0);
    // Not before it appears; it moves while it flies.
    expect(demoEstimate(store, at(-61))).toBeUndefined();
    expect(store.isAnimating(at(0))).toBe(true);
  });

  it('real flights keep the runway of the arrivals last seen on final for half an hour', { timeout: 30_000 }, () => {
    // Other traffic on final for 26, seen 6 s before noon; ZZ500, en route without a fix, is planned to land on 26.
    const end26 = runwayEnd(MDPC_LAYOUT, '26');
    const [longitude, latitude] = destinationPoint(end26.threshold, end26.headingTrue + 180, nmToM(6));
    const base = createAirPicture();
    const on26 = { ...base.aircraft[1], latitude, longitude, altitudeFeet: 1_900, groundSpeedKnots: 150,
      trackDegrees: end26.headingTrue, verticalRateFeetPerMinute: -700, onGround: false };
    const { build, calls } = spied();
    const store = createMotionStore({ build });
    const flights = flightsOf(createMapFlights());
    store.ingest({ picture: toPictureModel({ ...base, aircraft: [on26] }), flights });
    const by26 = { arrival: '26', departure: '26', source: 'live' };
    expect(store.runway()).toEqual(by26);
    const zz500 = store.trajectoryOf(KEY.noFix);
    expect(zz500.meta.runwayIdent).toBe('26');
    const built = calls.arrival.length;
    // It lands, and nobody else is on final for the next half hour: the runway stays and nothing is built again.
    const quiet = seconds => toPictureModel(createAirPicture({ serverTime: trafficInstant(seconds), aircraft: [] }));
    for (const minutes of [1, 10, 29]) {
      store.ingest({ picture: quiet(minutes * 60), flights });
      expect(store.runway(), `${minutes} min`).toEqual(by26);
      expect(store.trajectoryOf(KEY.noFix), `${minutes} min`).toBe(zz500);
    }
    expect(calls.arrival.length).toBe(built);
    // Past FINAL_VOTE.keepMs since it was seen, the preferred runway again, and ZZ500 is planned on 08.
    expect(FINAL_VOTE.keepMs).toBe(30 * 60_000);
    store.ingest({ picture: quiet(30 * 60), flights });
    expect(store.runway()).toEqual({ arrival: '08', departure: '08', source: 'default' });
    expect(store.trajectoryOf(KEY.noFix).meta.runwayIdent).toBe('08');
    // A newer arrival on final turns the runway at once, inside the half hour of the one before.
    const turning = createMotionStore();
    turning.ingest({ picture: toPictureModel({ ...base, aircraft: [on26] }), flights });
    const on08 = { ...base.aircraft[0], matchedFlightKey: null, matchedBy: null, positionAt: trafficInstant(300), trail: [] };
    turning.ingest({ picture: toPictureModel(createAirPicture({ serverTime: trafficInstant(305), aircraft: [on08] })), flights });
    expect(turning.runway()).toEqual({ arrival: '08', departure: '08', source: 'live' });
  });

  it('an un-imported demo waits at the apron hold awaiting a stand, not imported', () => {
    // Fired ten minutes before noon for 8 minutes: it reached the hold before its on-block, two minutes ago.
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ appearAt: at(-600) })) });
    const waiting = demoEstimate(store, at(0));
    expect(waiting).toMatchObject({ statusKey: 'awaitingStandNotImported', gsMs: 0, onGround: true, opacity: 1 });
    expect(haversineM(point(waiting), holdOf('ah-b').p)).toBeLessThan(0.5);
    expect(es(STATUS_MESSAGES[waiting.statusKey])).toBe('Esperando posición · sin importar');
    expect(store.followTargets(KEY.demoArrival)).toMatchObject({ stand: null, apronHold: holdOf('ah-b').p });
    // Standing still, nothing animates.
    expect(store.isAnimating(at(0))).toBe(false);
  });

  // C4F guard (7-dic, CM9007/CM9009 a saltos): a taxiing demo flight has its track `f:<flight>` and sampleAhead says
  // where it will be at the next write, ahead of where sample draws it now, so the keyframes have a pair that moves.
  it('sampleAhead of a taxiing demo flight answers a later position than sample, changing nothing (C4F)', () => {
    const store = createMotionStore();
    const flights = demoOnly(createDemoBlock({ appearAt: at(-400) }));
    store.ingest({ picture: DISABLED, flights });
    const item = situationOf(store, { picture: DISABLED, flights }).byId.get(`f:${KEY.demoArrival}`);
    expect(item).toBeDefined();
    const [sampled] = store.sample([item], at(0));
    expect(sampled).toMatchObject({ id: `f:${KEY.demoArrival}`, onGround: true });
    expect(sampled.gsMs).toBeGreaterThan(0);
    for (const aheadMs of [133, 500]) {
      const [ahead] = store.sampleAhead([sampled], at(0) + aheadMs);
      expect(ahead.id).toBe(sampled.id);
      const movedM = haversineM(point(ahead), point(sampled));
      // Taxi speed over the interval, give or take: it moves, and not further than 26 kt would take it.
      expect(movedM, `${aheadMs} ms`).toBeGreaterThan(0.05);
      expect(movedM, `${aheadMs} ms`).toBeLessThan(ktToMs(26) * (aheadMs / 1000) + 0.5);
    }
    // Peeking changed nothing: sample at the same instant draws it where it did.
    const [again] = store.sample([item], at(0));
    expect(haversineM(point(again), point(sampled))).toBeLessThan(0.001);
  });

  it('importing the demo continues from where it is drawn without a jump', { timeout: 30_000 }, () => {
    // Taxiing to terminal B's hold at noon (touchdown 136 s before), when OCC imports it with B21.
    const store = createMotionStore();
    const appearAt = at(-400);
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ appearAt })) });
    const before = Array.from({ length: 6 }, (_, step) => demoEstimate(store, at(-5 + step)));
    expect(before[5]).toMatchObject({ onGround: true, statusKey: null });
    expect(before[5].gsMs).toBeGreaterThan(0);
    // The flights read at noon brings the import: from noon on it taxis to B21 from where it was.
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ imported: true, appearAt }), { imported: true }) });
    for (let step = 0; step < 6; step += 1) {
      expect(haversineM(point(demoEstimate(store, at(-5 + step))), point(before[step])), `${step - 5} s`).toBeLessThan(0.01);
    }
    let previous = demoEstimate(store, at(0));
    for (let seconds = 1; seconds <= 120; seconds += 1) {
      const next = demoEstimate(store, at(seconds));
      expect(haversineM(point(previous), point(next)), `${seconds} s`).toBeLessThan(ktToMs(26) * 1);
      previous = next;
    }
    // It reaches B21 and parks there, with nothing left to wait for.
    const parked = demoEstimate(store, at(900));
    expect(haversineM(point(parked), standOf('B21').center)).toBeLessThan(0.5);
    expect(parked).toMatchObject({ statusKey: null, gsMs: 0 });
    expect(store.trajectoryOf(KEY.demoArrival).meta.anchor).toMatchObject({ kind: 'demo', continuedAtMs: NOON });
    expect(store.followTargets(KEY.demoArrival)).toMatchObject({ stand: standOf('B21').center, apronHold: null });
  });

  it('the continuation lasts: «Terminar demo» mid-taxi and the end of the flight move nothing drawn', { timeout: 30_000 }, () => {
    // Waiting at terminal B's hold since its on-block, two minutes before noon, OCC imports it at noon with B21: it
    // taxis there from the hold at its own speed.
    const store = createMotionStore();
    const appearAt = at(-600);
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ appearAt })) });
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ imported: true, appearAt }), { imported: true }) });
    expect(demoEstimate(store, at(30)).gsMs).toBeGreaterThan(1);
    const drawnAt = tMs => store.estimatesAt(tMs).find(item => [KEY.demoArrival, KEY.demoDeparture].includes(item.flightKey));
    // Half a minute later, mid-taxi, «Terminar demo» brings its off-block to then; at its take-off the worker ends it.
    const finishing = createDemoBlock({ imported: true, offBlockAfterMin: 2.5, appearAt });
    expect(parseInstant(finishing.offBlockAt)).toBe(at(30));
    const takeoffAt = parseInstant(finishing.takeoffAt);
    for (const [readAt, block] of [[at(30), finishing], [takeoffAt, { ...finishing, state: 'Finished', phase: 'Departed' }]]) {
      const moments = [-20, -5, 0, 5, 20].map(seconds => readAt + seconds * 1_000);
      const before = moments.map(drawnAt);
      store.ingest({ picture: DISABLED, flights: demoOnly(block, {
        imported: true, overrides: { serverTime: new Date(readAt).toISOString() } }) });
      moments.forEach((tMs, index) => {
        expect(haversineM(point(drawnAt(tMs)), point(before[index])), `${(tMs - readAt) / 1_000} s`).toBeLessThan(0.01);
      });
      expect(store.trajectoryOf(KEY.demoArrival).meta.anchor).toMatchObject({ kind: 'demo', continuedAtMs: NOON });
    }
    // It reaches B21 after that off-block, so it pushes back at once and still lifts off at the server's takeoffAt.
    const trajectory = store.trajectoryOf(KEY.demoArrival);
    const parkedAt = trajectory.legs.find(leg => leg.phase === 'parked').t0Ms;
    expect(parkedAt).toBeGreaterThan(at(30));
    expect(haversineM(point(drawnAt(parkedAt)), standOf('B21').center)).toBeLessThan(0.5);
    expect(sampleTrajectory(trajectory, parkedAt + 5_000).phase).toBe('pushback');
    expect(Math.abs(trajectory.legs.find(leg => leg.phase === 'climb').t0Ms - takeoffAt)).toBeLessThan(1_000);
  });

  it('a cancelled demo fades out where it is, cancelled by the provider', () => {
    // On approach at noon (touchdown 64 s later); the provider cancels it at noon and the map reads it 3 s later.
    const store = createMotionStore();
    const appearAt = at(-200);
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ appearAt })) });
    const drawn = [1, 2, 4].map(seconds => demoEstimate(store, at(seconds)));
    const cancelled = createDemoFlights(createDemoBlock({ appearAt, cancelAtMs: at(0) }));
    store.ingest({ picture: DISABLED, flights: flightsOf({ ...cancelled, flights: cancelled.flights.filter(row => row.isDemo),
      serverTime: trafficInstant(3) }) });
    [1, 2, 4].forEach((seconds, index) => {
      const fading = demoEstimate(store, at(seconds));
      expect(haversineM(point(fading), point(drawn[index])), `${seconds} s`).toBeLessThan(0.01);
      expect(fading.statusKey).toBe('cancelledByProvider');
      expect(fading.onGround).toBe(false);
    });
    // Fading from where it was drawn when the read came (CN-18: before that instant it is drawn as it was).
    expect(demoEstimate(store, at(2)).opacity).toBeCloseTo(1, 6);
    const afterRead = demoEstimate(store, at(4)).opacity;
    expect(afterRead).toBeGreaterThan(0.5);
    expect(afterRead).toBeLessThan(1);
    expect(es(STATUS_MESSAGES.cancelledByProvider)).toBe('Cancelado por el proveedor (demo)');
    // Gone once the fade is over; while it fades, it animates.
    expect(store.isAnimating(at(4))).toBe(true);
    expect(demoEstimate(store, at(8))).toBeUndefined();
    expect(demoEstimate(store, at(600))).toBeUndefined();
  });

  it('a demo flight the reads stop listing fades out where it is: cancelled before its touchdown, plainly after it', { timeout: 30_000 }, () => {
    // Nobody imported it: «Cancelar vuelo» dismisses the pair at once, so the read 3 s after noon no longer lists it.
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ appearAt: at(-200) })) });
    const seconds = [1, 3, 5, 7];
    const drawn = seconds.map(second => demoEstimate(store, at(second)));
    const gone = noFlights(3);
    store.ingest({ picture: DISABLED, flights: gone });
    seconds.forEach((second, index) => {
      const fading = demoEstimate(store, at(second));
      expect(haversineM(point(fading), point(drawn[index])), `${second} s`).toBeLessThan(0.01);
      expect(fading.onGround, `${second} s`).toBe(false);
    });
    // From that read on it fades out over 8 s, cancelled by the provider; before it, it is as it was drawn.
    expect(demoEstimate(store, at(1))).toMatchObject({ opacity: 1, statusKey: null });
    expect(demoEstimate(store, at(3))).toMatchObject({ opacity: 1, statusKey: 'cancelledByProvider' });
    expect(demoEstimate(store, at(7)).opacity).toBeCloseTo(0.5, 6);
    expect(demoEstimate(store, at(11))).toBeUndefined();
    expect(store.isAnimating(at(5))).toBe(true);
    expect(store.nextChangeAt(at(5))).toBe(at(11));
    // The situation still draws it, from its last row read as cancelled: the selection and its data block name it.
    const situation = situationOf(store, { picture: DISABLED, flights: gone }, at(5));
    const aircraft = situation.byId.get(`f:${KEY.demoArrival}`);
    expect(aircraft).toMatchObject({ quality: 'estimated', isDemo: true, flightNumber: 'ZZ9001', statusKey: 'cancelledByProvider' });
    expect(aircraft.opacity).toBeCloseTo(0.75, 6);
    const target = selectionTarget({ kind: 'flight', id: KEY.demoArrival }, situation);
    expect(target.flight).toMatchObject({ flightKey: KEY.demoArrival, phase: 'cancelled', demo: { state: 'Cancelled', phase: 'Gone' } });
    expect(target.aircraft.id).toBe(aircraft.id);
    expect(store.trajectoryForRoute(target.flight)).toBeNull();
    // The next read after its fade forgets it, and so does the situation.
    store.ingest({ picture: toPictureModel(createAirPicture({ status: 'Disabled', serverTime: trafficInstant(12) })), flights: gone });
    expect(store.estimatesAt(at(12))).toEqual([]);
    expect(situationOf(store, { picture: DISABLED, flights: gone }, at(12)).flights).toEqual([]);

    // Taxiing to its apron hold after its touchdown, «Terminar demo» dismisses a flight nobody imported as well: it fades
    // out where it is, saying nothing new, its rows as they were.
    const landed = createMotionStore();
    landed.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ appearAt: at(-400) })) });
    const taxiing = demoEstimate(landed, at(5));
    landed.ingest({ picture: DISABLED, flights: noFlights(3) });
    const ending = demoEstimate(landed, at(5));
    expect(haversineM(point(ending), point(taxiing))).toBeLessThan(0.01);
    expect(ending).toMatchObject({ onGround: true, statusKey: null });
    expect(ending.opacity).toBeCloseTo(0.75, 6);
    expect(situationOf(landed, { picture: DISABLED, flights: noFlights(3) }, at(5)).flights)
      .toEqual([expect.objectContaining({ flightKey: KEY.demoArrival, phase: 'landed', demo: expect.objectContaining({ state: 'Active' }) })]);

    // Imported, its rows are never dismissed: one the reads stop listing (OCC cancelled its turnaround) fades out with no
    // provider's cancellation.
    const unlisted = createMotionStore();
    unlisted.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ imported: true, appearAt: at(-200) }),
      { imported: true }) });
    unlisted.ingest({ picture: DISABLED, flights: noFlights(3) });
    expect(demoEstimate(unlisted, at(5))).toMatchObject({ statusKey: null, onGround: false });
    expect(demoEstimate(unlisted, at(5)).opacity).toBeCloseTo(0.75, 6);

    // The worker dismisses a flight nobody imported at its vanishAt (here 2 s before noon): its own fade goes on.
    const block = createDemoBlock({ appearAt: at(-(8 + 60 + 15) * 60 - 2) });
    expect(parseInstant(block.vanishAt)).toBe(at(-2));
    const vanishing = createMotionStore();
    vanishing.ingest({ picture: DISABLED, flights: demoOnly(block) });
    const last = demoEstimate(vanishing, at(4), KEY.demoDeparture);
    vanishing.ingest({ picture: DISABLED, flights: noFlights(3) });
    const after = demoEstimate(vanishing, at(4), KEY.demoDeparture);
    expect(haversineM(point(after), point(last))).toBeLessThan(0.01);
    expect([after.opacity, after.statusKey]).toEqual([last.opacity, last.statusKey]);
    expect(after.opacity).toBeCloseTo(0.25, 6);
    expect(demoEstimate(vanishing, at(6), KEY.demoDeparture)).toBeUndefined();

    // A read of another station is no newer read of this one: nothing of it is kept.
    const elsewhere = createMotionStore();
    elsewhere.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ appearAt: at(-200) })) });
    elsewhere.ingest({ picture: DISABLED, flights: noFlights(3, { stationId: '5a000000-0000-4000-8000-000000000002' }) });
    expect(elsewhere.estimatesAt(at(4))).toEqual([]);
  });

  it('an AVIAM flight without a fix is estimated only per Decision F-1', () => {
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: flightsOf(createMapFlights()) });
    // Approaching, parked at its stand, en route, leaving after its push-back, and the demo flight: drawn. The
    // departures waiting for a push-back (ZZ162, ZZ301) and the demo's own departure (its arrival has the aircraft) are not.
    expect(store.estimatesAt(at(0)).map(item => item.flightKey).sort())
      .toEqual([KEY.arrival, KEY.demoArrival, KEY.parkedArrival, KEY.noFix, KEY.departed].sort());
    const parked = store.estimatesAt(at(0)).find(item => item.flightKey === KEY.parkedArrival);
    expect(haversineM(point(parked), standOf('A2').center)).toBeLessThan(0.5);
    // Merely scheduled, cancelled or diverted: not drawn (only a route, when chosen).
    for (const phase of ['scheduled', 'cancelled', 'diverted', 'unknown']) {
      const flights = createMapFlights();
      const changed = { ...flights, flights: flights.flights.map(row => (row.flightKey === KEY.noFix ? { ...row, phase } : row)) };
      const other = createMotionStore();
      other.ingest({ picture: DISABLED, flights: flightsOf(changed) });
      expect(other.estimatesAt(at(0)).map(item => item.flightKey), phase).not.toContain(KEY.noFix);
    }
    // With its live fix ZZ161 is the fix's, never an estimate.
    const live = createMotionStore();
    live.ingest({ picture: LIVE, flights: flightsOf(createMapFlights()) });
    expect(live.estimatesAt(at(0)).map(item => item.flightKey)).not.toContain(KEY.arrival);
    // The situation draws each of them as estimated, with the store's next change as its own.
    const read = { picture: DISABLED, flights: flightsOf(createMapFlights()) };
    const situation = situationOf(store, read);
    expect(situation.aircraft.filter(item => item.quality === 'estimated')).toHaveLength(5);
    expect(situation.changesAt).toBe(store.nextChangeAt(NOON));
  });

  it('an imported departure never leaves its stand by estimate: only PUSHBACK or a live fix', () => {
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: flightsOf(createMapFlights()) });
    // ZZ301 was due at 11:40; at 11:45, without a push-back, ZZ300's aircraft is still parked at A2.
    const late = store.estimatesAt(at(45 * 60));
    expect(late.map(item => item.flightKey)).toContain(KEY.parkedArrival);
    expect(late.map(item => item.flightKey)).not.toContain(KEY.parkedDeparture);
    const parked = late.find(item => item.flightKey === KEY.parkedArrival);
    expect(haversineM(point(parked), standOf('A2').center)).toBeLessThan(0.5);
    expect(parked.gsMs).toBe(0);
    // The tablet records PUSHBACK at 11:41: the departure takes the aircraft at the stand and pushes back.
    const pushbackAt = trafficInstant(41 * 60);
    const base = createMapFlights({ serverTime: trafficInstant(41 * 60 + 5) });
    const pushed = { ...base, flights: base.flights.map(row => (row.visitKey === `t:${'5d000000-0000-4000-8000-000000000300'}`
      ? { ...row, milestones: [...row.milestones, { code: 'PUSHBACK', actualAt: pushbackAt }] } : row)) };
    store.ingest({ picture: DISABLED, flights: flightsOf(pushed) });
    const leaving = store.estimatesAt(at(41 * 60 + 20));
    expect(leaving.map(item => item.flightKey)).toContain(KEY.parkedDeparture);
    expect(leaving.map(item => item.flightKey)).not.toContain(KEY.parkedArrival);
    const departure = leaving.find(item => item.flightKey === KEY.parkedDeparture);
    expect(departure.gsMs).toBeGreaterThan(0);
    expect(haversineM(point(departure), standOf('A2').center)).toBeLessThan(80);
    // A live fix of the departure draws it instead, with no estimate at all for the visit.
    const fixed = createMotionStore();
    const picture = createAirPicture();
    const onStand = { ...picture.aircraft[2], matchedFlightKey: KEY.parkedDeparture, matchedBy: 'Registration' };
    fixed.ingest({ picture: toPictureModel({ ...picture, aircraft: [onStand] }), flights: flightsOf(createMapFlights()) });
    expect(fixed.estimatesAt(at(0)).map(item => item.flightKey)).not.toContain(KEY.parkedArrival);
    expect(fixed.estimatesAt(at(0)).map(item => item.flightKey)).not.toContain(KEY.parkedDeparture);
  });

  it('a stopped fix starts nothing: the aircraft stays at its stand as its fix ages, and a departure leaves with its PUSHBACK', { timeout: 30_000 }, () => {
    // ZZ300/ZZ301's aircraft, parked at A2 with its transponder on (0 kt, 8 s before noon), matched by its registration;
    // then the provider stops and the Stale picture keeps that fix.
    const base = createAirPicture();
    const parked = base.aircraft[2];
    const fixAt = parseInstant(parked.positionAt);
    const staleFor = key => toPictureModel({ ...base, status: 'Stale', reason: 'provider_error',
      aircraft: [{ ...parked, matchedFlightKey: key, matchedBy: 'Registration' }] });
    const response = createMapFlights();
    const notImported = flightsOf({ ...response, flights: response.flights.map(row => (row.flightKey === KEY.parkedDeparture
      ? { ...row, imported: false, stand: null } : row)) });
    const cases = [
      ['the imported departure without PUSHBACK', KEY.parkedDeparture, flightsOf(createMapFlights())],
      ['a departure nobody imported, only scheduled', KEY.parkedDeparture, notImported],
      ['the arrival parked there', KEY.parkedArrival, flightsOf(createMapFlights())],
    ];
    for (const [label, key, flights] of cases) {
      const { build, calls } = spied();
      const store = createMotionStore({ build });
      const read = { picture: staleFor(key), flights };
      store.ingest(read);
      const item = situationOf(store, read).byId.get(`f:${key}`);
      expect(item, label).toMatchObject({ quality: 'stale', hex: HEX.groundInOwnedStand });
      // Played back D late (10 December 2026): its first fix came 8 s late, so it is drawn 8 + 10.6 s behind.
      const delayMs = NOON - store.drawnInstantOfHex(HEX.groundInOwnedStand, NOON);
      expect(delayMs, label).toBe(18_600);
      // CN-31: from the end of its 20 s on the ground it is held where it was reported, still, for as long as that fix
      // stays: a real position carried on, never an estimate. Its ages are those of the instant drawn.
      for (const seconds of [30, 300, 1_200]) {
        const drawn = store.sampleOne(item.id, fixAt + seconds * 1_000 + delayMs, item);
        expect(haversineM(point(drawn), standOf('A2').center), `${label}, ${seconds} s`).toBeLessThan(0.5);
        // The arrival has its BLOCK_ON on A2: that is the real state, said as such (CN-31).
        expect(drawn, `${label}, ${seconds} s`).toMatchObject({
          gsMs: 0, onGround: true, mode: 'estimate', quality: key === KEY.parkedArrival ? 'reported' : 'stale',
          statusKey: 'noSignal', opacity: 1, parkedStand: 'A2', standMismatch: null,
        });
      }
      store.sample([item], fixAt + 1_200_000 + delayMs);
      expect(store.isAnimating(fixAt + 1_200_000 + delayMs), label).toBe(false);
      // Rebuilt from that fix once when it is stopped in its own stand (CN-31: a flight without a stand is never
      // rebuilt on the ground); it never taxis away.
      const rebuilt = flights === notImported ? [] : ['fix'];
      expect([...calls.arrival, ...calls.departure].filter(kind => kind === 'fix'), label).toEqual(rebuilt);
    }
    // The waiting departure's route is still its way out from A2, from its schedule.
    const store = createMotionStore();
    const flights = flightsOf(createMapFlights());
    const read = { picture: staleFor(KEY.parkedDeparture), flights };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`f:${KEY.parkedDeparture}`);
    store.sampleOne(item.id, at(30), item);
    const route = store.trajectoryForRoute(flights.byKey.get(KEY.parkedDeparture));
    expect(route).toMatchObject({ kind: 'departure', meta: { standCode: 'A2' } });
    expect(route.legs.some(leg => leg.part === 'taxiOut')).toBe(true);
    expect(haversineM(point(sampleTrajectory(route, route.startMs)), standOf('A2').center)).toBeLessThan(1);
    // The tablet records the PUSHBACK at 12:05 and the flights say so 5 s later, the fix still stale: it pushes back from
    // A2 then, from where it is drawn, and not from a taxi begun at the old fix.
    const later = createMapFlights({ serverTime: trafficInstant(305) });
    const pushed = flightsOf({ ...later, flights: later.flights.map(row => (row.visitKey === `t:${'5d000000-0000-4000-8000-000000000300'}`
      ? { ...row, milestones: [...row.milestones, { code: 'PUSHBACK', actualAt: trafficInstant(300) }] } : row)) });
    const waiting = store.sampleOne(item.id, at(305), item);
    store.ingest({ picture: read.picture, flights: pushed });
    expect(haversineM(point(store.sampleOne(item.id, at(305), item)), point(waiting))).toBeLessThan(0.01);
    const leaving = store.sampleOne(item.id, at(330), item);
    expect(leaving).toMatchObject({ phase: 'pushback', quality: 'estimated' });
    expect(leaving.gsMs).toBeGreaterThan(0);
    expect(haversineM(point(leaving), standOf('A2').center)).toBeLessThan(80);
    expect(store.trajectoryOf(KEY.parkedDeparture).startMs).toBe(at(300));
    // Matched to the arrival, the stopped fix holds the aircraft only until that PUSHBACK: then it has left, and the
    // arrival's fix places it nowhere.
    const arrival = createMotionStore();
    const arrivalRead = { picture: staleFor(KEY.parkedArrival), flights };
    arrival.ingest(arrivalRead);
    const parkedItem = situationOf(arrival, arrivalRead).byId.get(`f:${KEY.parkedArrival}`);
    expect(haversineM(point(arrival.sampleOne(parkedItem.id, at(30), parkedItem)), standOf('A2').center)).toBeLessThan(0.5);
    arrival.ingest({ picture: arrivalRead.picture, flights: pushed });
    // Once the instant drawn passes that PUSHBACK (D after it).
    const arrivalDelayMs = NOON - arrival.drawnInstantOfHex(HEX.groundInOwnedStand, NOON);
    expect(arrival.sampleOne(parkedItem.id, at(306) + arrivalDelayMs, parkedItem)).toBeNull();
  });

  it('trajectoryForRoute gives the planned trajectory, else one from the schedule for the route alone', () => {
    const { build, calls } = spied();
    const store = createMotionStore({ build });
    const flights = flightsOf(createMapFlights());
    store.ingest({ picture: DISABLED, flights });
    const rowOf = key => flights.byKey.get(key);
    // A flight the store draws: the very trajectory it plans (the demo visit, ZZ300 parked).
    expect(store.trajectoryForRoute(rowOf(KEY.demoArrival))).toBe(store.trajectoryOf(KEY.demoArrival));
    expect(store.trajectoryForRoute(rowOf(KEY.parkedArrival))).toBe(store.trajectoryOf(KEY.parkedArrival));
    // ZZ161 approaching without ADS-B and without a confirmed landing (12 December 2026): the store draws it in the air
    // only, fading out at its touchdown, while its route still runs on to its stand A5.
    const drawn161 = store.trajectoryOf(KEY.arrival);
    expect(drawn161.meta).toMatchObject({ landing: 'unconfirmed', statusKey: 'landingUnconfirmed', standCode: 'A5' });
    expect(drawn161.legs.every(leg => leg.onGround !== true)).toBe(true);
    const route161 = store.trajectoryForRoute(rowOf(KEY.arrival));
    expect(route161.meta).toMatchObject({ landing: 'confirmed', standCode: 'A5' });
    expect(route161.legs.at(-1).phase).toBe('parked');
    expect(store.trajectoryForRoute(rowOf(KEY.arrival))).toBe(route161);
    // ZZ162 waits for its push-back, so F-1 does not draw it: its way out from A5 at its scheduled off-block, built
    // once for the route and never as an estimate.
    const departures = calls.departure.length;
    const zz162 = store.trajectoryForRoute(rowOf(KEY.departure));
    expect(zz162).toMatchObject({ kind: 'departure', startMs: at(75 * 60), meta: { standCode: 'A5', departureRunwayIdent: '08' } });
    expect(haversineM(point(sampleTrajectory(zz162, at(75 * 60))), standOf('A5').center)).toBeLessThan(1);
    expect(store.trajectoryForRoute(rowOf(KEY.departure))).toBe(zz162);
    expect(calls.departure.length).toBe(departures + 1);
    expect(store.estimatesAt(at(0)).map(item => item.flightKey)).not.toContain(KEY.departure);
    // An arrival merely scheduled: from its origin, Miami, to its stand B30, by its schedule (on its stand at 11:48).
    const base = createMapFlights();
    const scheduled = flightsOf({ ...base, flights: base.flights.map(row => (row.flightKey === KEY.noFix
      ? { ...row, phase: 'scheduled', providerStatus: 'Expected' } : row)) });
    const later = createMotionStore();
    later.ingest({ picture: DISABLED, flights: scheduled });
    expect(later.estimatesAt(at(0)).map(item => item.flightKey)).not.toContain(KEY.noFix);
    expect(later.trajectoryOf(KEY.noFix)).toBeNull();
    const zz500 = later.trajectoryForRoute(scheduled.byKey.get(KEY.noFix));
    expect(zz500).toMatchObject({ kind: 'arrival', meta: { standCode: 'B30', runwayIdent: '08' } });
    expect(haversineM(point(sampleTrajectory(zz500, zz500.startMs)), [-80.2906, 25.7932])).toBeLessThan(1);
    expect(haversineM(point(sampleTrajectory(zz500, at(48 * 60))), standOf('B30').center)).toBeLessThan(1);
    // Nothing for a cancelled or diverted flight, nor for a row without a key.
    for (const phase of ['cancelled', 'diverted']) {
      expect(later.trajectoryForRoute({ ...scheduled.byKey.get(KEY.noFix), phase }), phase).toBeNull();
      expect(store.trajectoryForRoute({ ...rowOf(KEY.arrival), phase }), phase).toBeNull();
    }
    expect(store.trajectoryForRoute(null)).toBeNull();
    expect(store.trajectoryForRoute({ flightKey: null })).toBeNull();
  });

  it('a live fix goes live, coast and estimate as it ages and is rebuilt from the fix once', () => {
    const { build, calls } = spied();
    const store = createMotionStore({ build });
    const read = { picture: LIVE, flights: flightsOf(createMapFlights()) };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`f:${KEY.arrival}`);
    // ZZ161's fix is 4 s old at noon: live by dead reckoning, then coasting on its plan, saying it has no signal. Played
    // back (10 December 2026) 4 + 3.6 s late: at 5 s it is drawn where the fix carries it 1.4 s on.
    const fix = LIVE.aircraft.find(aircraft => aircraft.hex === HEX.arrival);
    const live = store.sampleOne(item.id, at(5), item);
    expect(live).toMatchObject({ mode: 'live', quality: 'live', statusKey: null, timeScale: 1, opacity: 1, delayS: 7.6,
      drawnAt: at(5) - 7_600, ahead: true });
    expect(haversineM(point(live), destinationPoint(point(fix), fix.trackDeg, fix.gsMs * 1.4))).toBeLessThan(0.5);
    const coast = store.sampleOne(item.id, at(20), item);
    expect(coast).toMatchObject({ mode: 'coast', quality: 'live', statusKey: 'noSignal' });
    expect(calls.arrival.filter(kind => kind === 'fix')).toEqual([]);
    // Past the coast it is rebuilt from its last fix, once, and drawn as an estimate.
    const estimate = store.sampleOne(item.id, at(70), item);
    expect(estimate).toMatchObject({ mode: 'estimate', quality: 'estimated' });
    expect(calls.arrival.filter(kind => kind === 'fix')).toEqual(['fix']);
    store.sampleOne(item.id, at(80), item);
    store.sample([item], at(90));
    expect(calls.arrival.filter(kind => kind === 'fix')).toEqual(['fix']);
    // The merged aircraft keeps everything the situation knows of it.
    expect(estimate).toMatchObject({ id: item.id, kind: 'aviam', flightKey: KEY.arrival, flightNumber: 'ZZ161', hex: HEX.arrival });
  });

  it('a fix the picture gave before the flights is the flight\'s as soon as they come, live and not estimated', () => {
    const store = createMotionStore();
    const fix = LIVE.aircraft.find(aircraft => aircraft.hex === HEX.arrival);
    // The air picture answers first (the two reads go out together): ZZ161's fix is other traffic for now.
    store.ingest({ picture: LIVE, flights: null });
    expect(store.sampleOne(`h:${HEX.arrival}`, at(5))).toMatchObject({ mode: 'live' });
    // Then the map flights, with the same picture: the flight takes that fix at once, not at the next picture, so it is
    // drawn where its aircraft is and not along its planned approach.
    const read = { picture: LIVE, flights: flightsOf(createMapFlights()) };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`f:${KEY.arrival}`);
    expect(item).toMatchObject({ quality: 'live', hex: HEX.arrival });
    const live = store.sampleOne(item.id, at(5), item);
    expect(live).toMatchObject({ mode: 'live', quality: 'live', delayS: 7.6 });
    expect(haversineM(point(live), destinationPoint(point(fix), fix.trackDeg, fix.gsMs * (live.drawnAt - fix.positionAt) / 1_000)))
      .toBeLessThan(0.5);
    // The same fix again, with new flights, changes nothing.
    store.ingest({ picture: LIVE, flights: flightsOf(createMapFlights()) });
    expect(store.sampleOne(item.id, at(5), item)).toEqual(live);
  });

  it('other traffic dead-reckons and is dropped at 120 s', () => {
    const store = createMotionStore();
    const read = { picture: LIVE, flights: flightsOf(createMapFlights()) };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`h:${HEX.overflight}`);
    const fix = LIVE.aircraft.find(aircraft => aircraft.hex === HEX.overflight);
    // Its fix is 6 s old at noon, so it is played back 9.6 s late (10 December 2026): its ages are those of the instant
    // drawn, D after the render clock's. 54 s (+ D) later it has coasted 60 s straight on along its track.
    const delayMs = NOON - store.drawnInstantOfHex(HEX.overflight, NOON);
    expect(delayMs).toBe(9_600);
    const coasted = store.sampleOne(item.id, at(54) + delayMs, item);
    expect(coasted).toMatchObject({ mode: 'coast', statusKey: 'noSignal', opacity: 1 });
    expect(coasted.ageS).toBeCloseTo(60 + delayMs / 1_000, 9);
    expect(haversineM(point(coasted), destinationPoint(point(fix), fix.trackDeg, fix.gsMs * 60))).toBeLessThan(1);
    // Then it fades out, still going straight, and is gone 120 s after its fix.
    const fading = store.sampleOne(item.id, at(84) + delayMs, item);
    expect(fading.mode).toBe('estimate');
    expect(fading.opacity).toBeCloseTo(0.5, 6);
    expect(fading.quality).toBe('live');
    expect(store.sampleOne(item.id, at(114) + delayMs, item)).toBeNull();
    expect(store.sample([item], at(200))).toEqual([null]);
    // An aircraft the store does not know is drawn as the situation gave it.
    const stranger = { ...item, id: 'h:abcdef' };
    expect(store.sample([stranger], at(0))).toEqual([stranger]);
    expect(FORGET_AFTER_MS).toBe(600_000);
  });

  it('one aircraft per visit: the departure takes over at the off-block', { timeout: 30_000 }, () => {
    // Imported on B21, parked since 30 s before noon, its push-back 30 s after noon.
    const block = createDemoBlock({ imported: true, offBlockAfterMin: 1, appearAt: at(-510) });
    const offBlock = parseInstant(block.offBlockAt);
    expect(offBlock).toBe(at(30));
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: demoOnly(block, { imported: true }) });
    const keys = tMs => store.estimatesAt(tMs).map(item => item.flightKey);
    expect(keys(at(29))).toEqual([KEY.demoArrival]);
    expect(keys(at(31))).toEqual([KEY.demoDeparture]);
    const parked = demoEstimate(store, offBlock - 1);
    const leaving = demoEstimate(store, offBlock + 1, KEY.demoDeparture);
    expect(haversineM(point(parked), point(leaving))).toBeLessThan(0.01);
    expect(haversineM(point(parked), standOf('B21').center)).toBeLessThan(0.5);
    // The situation changes then: one of its next instants is the off-block.
    expect(store.nextChangeAt(at(0))).toBe(offBlock);
  });

  it('carries the time scale of the part the aircraft is in', { timeout: 30_000 }, () => {
    // Two minutes to the stand leave 30 s in the air: the air part is compressed, the ground part runs in real time.
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: demoOnly(createDemoBlock({ minutes: 2, appearAt: at(-10) })) });
    const trajectory = store.trajectoryOf(KEY.demoArrival);
    const airScale = trajectory.meta.parts.air.timeScale;
    expect(airScale).toBeGreaterThan(1);
    expect(trajectory.scaledParts).toContain('air');
    expect(demoEstimate(store, at(0)).timeScale).toBe(airScale);
    const taxiing = demoEstimate(store, at(60));
    expect(taxiing.onGround).toBe(true);
    expect(taxiing.timeScale).toBe(trajectory.meta.parts.taxiIn.timeScale);
  });

  it('trackConfigFor widens the limits for a slow feed', () => {
    const slow = toPictureModel(createAirPicture({ refreshAfterSeconds: 30 }));
    const store = createMotionStore();
    const read = { picture: slow, flights: flightsOf(createMapFlights()) };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`h:${HEX.overflight}`);
    // Its ages are those of the instant drawn, D (9.6 s) behind the render clock's.
    const delayMs = NOON - store.drawnInstantOfHex(HEX.overflight, NOON);
    // 40 s after its fix: still live with a 30 s feed (1.5 × 30 = 45 s), coasting with the usual 10 s one.
    expect(store.sampleOne(item.id, at(34) + delayMs, item).mode).toBe('live');
    const usual = createMotionStore();
    usual.ingest({ picture: LIVE, flights: read.flights });
    expect(usual.sampleOne(item.id, at(34) + delayMs, item).mode).toBe('coast');
    // It fades out from 90 s and is gone at 150 s.
    expect(store.sampleOne(item.id, at(114) + delayMs, item).opacity).toBeCloseTo(0.5, 6);
    expect(store.sampleOne(item.id, at(144) + delayMs, item)).toBeNull();
  });

  it('nextChangeAt names the next touchdown, on-block or vanish', { timeout: 30_000 }, () => {
    const block = createDemoBlock({ imported: true, offBlockAfterMin: 20, appearAt: at(-60) });
    const instants = ['touchdownAt', 'onBlockAt', 'offBlockAt', 'vanishAt'].map(key => parseInstant(block[key]));
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: demoOnly(block, { imported: true }) });
    // From noon: the touchdown, then the on-block, the off-block and the start of the fade.
    let from = NOON;
    const seen = [];
    for (let step = 0; step < 4; step += 1) {
      const next = store.nextChangeAt(from);
      seen.push(next);
      from = next;
    }
    expect(seen.map((instant, index) => Math.abs(instant - instants[index]) < 1_000)).toEqual([true, true, true, true]);
    // The take-off is not one: the aircraft is already drawn as the departure. After the fade, it is gone for good.
    const end = store.trajectoryOf(KEY.demoArrival).endMs;
    expect(store.nextChangeAt(instants[3])).toBe(end);
    expect(store.nextChangeAt(end)).toBeNull();
    // An ELEVANT flight's live fix adds the instant it loses its signal (ZZ161's, 4 s old at noon), then its coast, at
    // the instant drawn: played back 7.6 s late (10 December 2026), each comes D later.
    const [zz161] = createAirPicture().aircraft;
    const base = createMapFlights();
    const live = createMotionStore();
    live.ingest({ picture: toPictureModel(createAirPicture({ aircraft: [zz161] })),
      flights: flightsOf({ ...base, flights: base.flights.filter(row => row.flightKey === KEY.arrival) }) });
    const delayMs = NOON - live.drawnInstantOfHex(HEX.arrival, NOON);
    expect(delayMs).toBe(7_600);
    expect(live.nextChangeAt(NOON)).toBe(at(-4) + 15_000 + delayMs + 1);
    expect(live.nextChangeAt(at(-4) + 15_000 + delayMs + 1)).toBe(at(-4) + 60_000 + delayMs + 1);
    // Without playback, at the render clock's.
    const legacy = createMotionStore({ playback: null });
    legacy.ingest({ picture: toPictureModel(createAirPicture({ aircraft: [zz161] })),
      flights: flightsOf({ ...base, flights: base.flights.filter(row => row.flightKey === KEY.arrival) }) });
    expect(legacy.nextChangeAt(NOON)).toBe(at(-4) + 15_000 + 1);
    expect(legacy.nextChangeAt(at(-4) + 15_000 + 1)).toBe(at(-4) + 60_000 + 1);
    // Other traffic adds none: its frames carry it on and fade it out without a new situation.
    const other = createMotionStore();
    other.ingest({ picture: toPictureModel(createAirPicture({ aircraft: [createAirPicture().aircraft[1]] })),
      flights: flightsOf({ ...base, flights: [] }) });
    expect(other.nextChangeAt(NOON)).toBeNull();
  });

  // 9 December 2026: half an hour to its stand, the demo stops where the lead-in begins, then taxis on to the stand.
  // Nothing else woke the map's frames when it moved on, so with nothing else moving in sight it stood there until the
  // next read (the on-block, half a minute later), then jumped onto the stand.
  it('nextChangeAt names the end of a wait the aircraft moves on from', { timeout: 30_000 }, () => {
    const block = createDemoBlock({ minutes: 30, imported: true, offBlockAfterMin: 20, appearAt: at(-60) });
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: demoOnly(block, { imported: true }) });
    const { legs } = store.trajectoryOf(KEY.demoArrival);
    const index = legs.findIndex(leg => leg.kind === 'wait' && leg.phase === 'taxiIn');
    const wait = legs[index];
    expect(wait.durationMs).toBeGreaterThan(20_000);
    expect(legs[index + 1].kind).toBe('move');
    expect(wait.t1Ms).toBeLessThan(parseInstant(block.onBlockAt) - 20_000);
    // Waiting, the next change is the moment it moves on, not its on-block.
    expect(store.nextChangeAt(wait.t0Ms + 1_000)).toBe(wait.t1Ms);
    expect(store.nextChangeAt(wait.t1Ms)).toBe(parseInstant(block.onBlockAt));
    // Parked until the off-block, its push-back is the change it already was.
    const parked = legs.find(leg => leg.phase === 'parked');
    expect(store.nextChangeAt(parked.t0Ms + 1_000)).toBe(parseInstant(block.offBlockAt));
  });

  it('landed flights without a stand the map knows are not piled up at the apron hold for good', { timeout: 30_000 }, () => {
    // 2026-11-23 at PUJ: WN782, TS398, WS3006 and DA3852, «est.» and «GND», all drawn on one spot between A7/A8 and AN5
    // (terminal A's apron hold, ah-a). Each landed hours before with a runway time and has no stand the layout knows:
    // proposals nobody imported, an imported flight OCC gave no stand, and one whose stand is not on the plan.
    const landed = (number, minutesAgo, fields = {}) => ({
      flightKey: `p:landed-${number}`, visitKey: `p:landed-${number}`, legId: null, turnaroundId: null,
      direction: 'Arrival', flightNumber: number, callsign: null,
      airline: { id: 'a', name: 'Prueba', iataCode: 'ZZ', icaoCode: 'ZZZ' },
      counterpart: { iataCode: 'MIA', icaoCode: 'KMIA', name: 'Miami', latitude: 25.7932, longitude: -80.2906 },
      scheduledAt: trafficInstant(-minutesAgo * 60 - 600), estimatedAt: null, actualAt: trafficInstant(-minutesAgo * 60),
      actualKind: 'Runway', phase: 'landed', providerStatus: 'Arrived',
      aircraft: { registration: null, typeIcaoCode: 'B38M', model: '737 MAX 8', sizeCategory: 'Narrowbody' },
      imported: false, turnaround: null, stand: null, suggestedStandCode: null, milestones: [], isDemo: false, demo: null,
      ...fields,
    });
    const rows = [
      landed('WN782', 180),
      landed('TS398', 95),
      landed('WS3006', 60, { imported: true, turnaroundId: 't-3006', legId: 'l-3006' }),
      landed('DA3852', 45, { imported: true, turnaroundId: 't-3852', legId: 'l-3852', stand: { id: 's', code: 'E2E-X-1', terminalCode: 'A' } }),
    ];
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: noFlights(0, { flights: rows }) });
    // None of them is drawn at noon, at the hold or anywhere else: nothing says where they are.
    expect(store.estimatesAt(at(0)).map(item => item.flightKey)).toEqual([]);
    // A flight that just landed without a stand still taxis to the hold and waits there for one, for a while.
    const fresh = createMotionStore();
    fresh.ingest({ picture: DISABLED, flights: noFlights(0, { flights: [landed('ZZ1', 1)] }) });
    const taxiing = fresh.estimatesAt(at(0)).find(item => item.flightKey === 'p:landed-ZZ1');
    expect(taxiing).toMatchObject({ onGround: true });
    const wait = fresh.trajectoryOf('p:landed-ZZ1').legs.at(-1);
    expect(wait.phase).toBe('holding');
    const holding = fresh.estimatesAt(wait.t0Ms + 60_000).find(item => item.flightKey === 'p:landed-ZZ1');
    expect(holding).toMatchObject({ statusKey: 'awaitingStandNotImported', gsMs: 0 });
    expect(MDPC_LAYOUT.apronHolds.some(hold => haversineM(point(holding), hold.p) < 0.5)).toBe(true);
    // It is gone once it would have had time to reach a stand, and nextChangeAt says when.
    const end = fresh.trajectoryOf('p:landed-ZZ1').endMs;
    expect(Number.isFinite(end)).toBe(true);
    expect(fresh.estimatesAt(end + 1_000)).toEqual([]);
  });

  it('a demo imported with the database code «A01» continues from the hold to the plan\'s A1', { timeout: 30_000 }, () => {
    // 2026-11-23: «Disparar vuelo demo» for A01 in 3 minutes. Nobody imported it before its on-block, so it waited at
    // terminal A's hold (ADR-0043: «Esperando posición · sin importar»); OCC then imports it with the stand the server
    // stores as «A01» (terminal «A»). From that read on it taxis to the plan's A1 and parks there.
    const appearAt = at(-300);
    const block = createDemoBlock({ appearAt, minutes: 3 });
    const store = createMotionStore();
    store.ingest({ picture: DISABLED, flights: demoOnly(block, { standCode: 'A01' }) });
    const waiting = demoEstimate(store, at(0));
    expect(waiting).toMatchObject({ statusKey: 'awaitingStandNotImported', gsMs: 0 });
    expect(haversineM(point(waiting), holdOf('ah-a').p)).toBeLessThan(0.5);
    store.ingest({
      picture: DISABLED,
      flights: demoOnly(createDemoBlock({ appearAt, minutes: 3, imported: true }), { imported: true, standCode: 'A01' }),
    });
    expect(haversineM(point(demoEstimate(store, at(0))), point(waiting))).toBeLessThan(0.01);
    const parked = demoEstimate(store, at(600));
    expect(haversineM(point(parked), standOf('A1').center)).toBeLessThan(0.5);
    expect(parked).toMatchObject({ statusKey: null, gsMs: 0 });
  });
});

describe('smooth motion of the reads (CN-18)', () => {
  const overflight = () => createAirPicture().aircraft.find(item => item.hex === HEX.overflight);
  const ID = `h:${HEX.overflight}`;
  // The overflight answered at `serverS`, its fix `fixS` after noon `distanceM` on from where the fixtures have it.
  function pictureAt(serverS, fixS, { distanceM = 0, speedKt = 460 } = {}) {
    const base = overflight();
    const [longitude, latitude] = destinationPoint([base.longitude, base.latitude], base.trackDegrees, distanceM);
    return toPictureModel(createAirPicture({ serverTime: trafficInstant(serverS), aircraft: [{ ...base, longitude, latitude,
      groundSpeedKnots: speedKt, positionAt: trafficInstant(fixS) }] }));
  }

  it('a read that reaches the map 3 s late blends from where the aircraft is drawn: no jump over 2 px', () => {
    let renderNow = at(0);
    const store = createMotionStore({ clock: { now: () => renderNow } });
    const flights = flightsOf(createMapFlights());
    store.ingest({ picture: pictureAt(0, -6), flights });
    // The next fix says it is faster than its first: 470 kt, ahead of where 460 kt carry it.
    const second = pictureAt(10, 4, { distanceM: ktToMs(470) * 10, speedKt: 470 });
    const mpp16 = 2.25;
    let previous = store.sampleOne(ID, renderNow);
    let worst = 0;
    for (renderNow = at(0) + 16; renderNow <= at(25); renderNow += 16) {
      // Answered at 10 s, ingested at 13 s.
      if (renderNow >= at(13) && store.dataAt() !== at(10)) store.ingest({ picture: second, flights });
      const drawn = store.sampleOne(ID, renderNow);
      const expected = (drawn.gsMs ?? 0) * 0.016;
      worst = Math.max(worst, Math.abs(haversineM(point(previous), point(drawn)) - expected));
      previous = drawn;
    }
    expect(worst / mpp16).toBeLessThan(2);
  });

  it('with no render clock a read is handed over at the instant the server answered', () => {
    // Without playback: the fix carried on to that instant.
    const store = createMotionStore({ playback: null });
    store.ingest({ picture: pictureAt(0, -6), flights: flightsOf(createMapFlights()) });
    const drawn = store.sampleOne(ID, at(0));
    expect(drawn.lon).toBeCloseTo(destinationPoint([overflight().longitude, overflight().latitude],
      overflight().trackDegrees, ktToMs(460) * 6)[0], 6);
    expect(drawn).toMatchObject({ delayS: 0, drawnAt: at(0) });
    // Played back: the fix came 6 s late at that instant, so D is 6 + 3.6 s.
    const played = createMotionStore();
    played.ingest({ picture: pictureAt(0, -6), flights: flightsOf(createMapFlights()) });
    expect(played.sampleOne(ID, at(0))).toMatchObject({ delayS: 9.6, drawnAt: at(0) - 9_600 });
  });

  it('turns the heading a frame draws no faster than an aircraft does, and only in sample', () => {
    let renderNow = at(0);
    const store = createMotionStore({ clock: { now: () => renderNow } });
    const flights = flightsOf(createMapFlights());
    store.ingest({ picture: pictureAt(0, -1), flights });
    const item = { id: ID, kind: 'other' };
    const first = store.sample([item], renderNow)[0];
    // A fix 40° to the right, a second later: the blend turns it, the frames at 3°/s at most.
    const base = overflight();
    renderNow = at(1);
    store.ingest({ picture: toPictureModel(createAirPicture({ serverTime: trafficInstant(1), aircraft: [{ ...base,
      trackDegrees: base.trackDegrees + 40, positionAt: trafficInstant(0.5) }] })), flights });
    let last = store.sample([item], renderNow)[0].trackDeg;
    expect(Math.abs(((last - first.trackDeg + 540) % 360) - 180)).toBeLessThanOrEqual(3 + 1e-6);
    for (renderNow = at(1) + 100; renderNow <= at(4); renderNow += 100) {
      const drawn = store.sample([item], renderNow)[0];
      const turn = Math.abs(((drawn.trackDeg - last + 540) % 360) - 180);
      expect(turn).toBeLessThanOrEqual(0.3 + 1e-6);
      last = drawn.trackDeg;
    }
  });

  it('a fix the ELEVANT flight claims goes on as other traffic had it, without starting over', () => {
    let renderNow = at(0);
    const store = createMotionStore({ clock: { now: () => renderNow } });
    const base = overflight();
    const flights = flightsOf(createMapFlights());
    store.ingest({ picture: pictureAt(0, -6), flights });
    renderNow = at(5);
    const otherTrack = store.sampleOne(ID, renderNow);
    // The provider matched it to ZZ161 now: the same aircraft, its fix claimed by the flight.
    const claimedPicture = toPictureModel(createAirPicture({ serverTime: trafficInstant(5), aircraft: [{
      ...base, positionAt: trafficInstant(-6), matchedFlightKey: KEY.arrival, matchedBy: 'Registration' }] }));
    store.ingest({ picture: claimedPicture, flights });
    const claimed = store.sampleOne(`f:${KEY.arrival}`, renderNow);
    expect(claimed).not.toBeNull();
    expect(haversineM(point(claimed), point(otherTrack))).toBeLessThan(1);
    expect(claimed.opacity).toBe(1);
    // Played back (10 December 2026) it keeps the history and the delay other traffic had: the same instant drawn.
    expect(claimed).toMatchObject({ delayS: otherTrack.delayS, drawnAt: otherTrack.drawnAt });
    expect(claimed.delayS).toBeGreaterThan(0);
    expect(store.drawnInstantOfHex(HEX.overflight, renderNow)).toBe(otherTrack.drawnAt);
  });

  it('with defer, a rebuild from an aged fix waits for it instead of running inside the sample', () => {
    const queued = [];
    const { build, calls } = spied();
    const store = createMotionStore({ build, defer: callback => queued.push(callback) });
    const read = { picture: LIVE, flights: flightsOf(createMapFlights()) };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`f:${KEY.arrival}`);
    // Past its coast the frame draws it carried on, and the rebuild waits.
    expect(store.sampleOne(item.id, at(70), item)).not.toBeNull();
    expect(calls.arrival.filter(kind => kind === 'fix')).toEqual([]);
    expect(queued).toHaveLength(1);
    store.sampleOne(item.id, at(71), item);
    expect(queued).toHaveLength(1);
    queued.shift()();
    expect(calls.arrival.filter(kind => kind === 'fix')).toEqual(['fix']);
    expect(store.sampleOne(item.id, at(72), item)).toMatchObject({ mode: 'estimate', quality: 'estimated' });
    expect(queued).toHaveLength(0);
  });
});

describe('playback of the real traffic in the store (10 December 2026)', () => {
  // A ground aircraft of other traffic at `where` (`[lng, lat]`), its fix `fixS` after noon, `speedKt` on `trackDeg`.
  const groundAircraft = (fixS, { hex = 'a0b001', where, speedKt = 0, trackDeg = 90 }) => ({
    hex, callsign: `ZZZ${hex.slice(-3)}`, registration: null, typeIcaoCode: 'A320', category: 'A3', latitude: where[1],
    longitude: where[0], altitudeFeet: null, onGround: true, groundSpeedKnots: speedKt, trackDegrees: trackDeg,
    verticalRateFeetPerMinute: null, squawk: null, positionAt: trafficInstant(fixS), matchedFlightKey: null, matchedBy: null,
    trail: [],
  });
  const pictureOf = (serverS, aircraft) => toPictureModel(createAirPicture({ serverTime: trafficInstant(serverS), aircraft }));
  const TAXIWAY = [-68.3700, 18.5700];

  it('a demo flight and a flight drawn from its plan stay in real time (D = 0)', { timeout: 30_000 }, () => {
    const store = createMotionStore();
    const flights = demoOnly(createDemoBlock({ appearAt: at(-400) }));
    store.ingest({ picture: DISABLED, flights });
    const item = situationOf(store, { picture: DISABLED, flights }).byId.get(`f:${KEY.demoArrival}`);
    const [sampled] = store.sample([item], at(0));
    expect(sampled).toMatchObject({ delayS: 0, drawnAt: at(0), ahead: false });
    expect(haversineM(point(sampled), point(demoEstimate(store, at(0))))).toBeLessThan(0.01);
    // An address the store does not know is drawn at the render clock's instant.
    expect(store.drawnInstantOfHex('ffffff', at(0))).toBe(at(0));
    expect(store.drawnInstantOfHex(null, at(0))).toBe(at(0));
  });

  it('without playback every aircraft is drawn at the render clock\'s instant', () => {
    const store = createMotionStore({ playback: null });
    const read = { picture: LIVE, flights: flightsOf(createMapFlights()) };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`f:${KEY.arrival}`);
    expect(store.sampleOne(item.id, at(5), item)).toMatchObject({ delayS: 0, drawnAt: at(5), ahead: true });
    expect(store.drawnInstantOfHex(HEX.arrival, at(5))).toBe(at(5));
  });

  it('a stopped aircraft about to set off keeps the frames going, and wakes the situation when it does', () => {
    let renderNow = at(0);
    const store = createMotionStore({ clock: { now: () => renderNow } });
    const flights = noFlights(0);
    const ID = 'h:a0b001';
    // Still on the taxiway, a fix every 2 s reaching the map 2.5 s late: nothing moves.
    for (const fixS of [0, 2, 4, 6]) {
      renderNow = at(fixS + 2.5);
      store.ingest({ picture: pictureOf(fixS + 2.5, [groundAircraft(fixS, { where: TAXIWAY })]), flights });
    }
    const item = { id: ID, kind: 'other' };
    const [still] = store.sample([item], renderNow);
    expect(still.gsMs).toBe(0);
    expect(store.isAnimating(renderNow)).toBe(false);
    expect(store.nextChangeAt(renderNow)).toBeNull();
    // Then a fix 3 m on at 5 kt: the instant drawn is still on the stop, yet the frames go on (it is about to move).
    renderNow = at(10.5);
    store.ingest({ picture: pictureOf(10.5, [groundAircraft(8, { where: destinationPoint(TAXIWAY, 90, 3), speedKt: 5 })]),
      flights });
    const [waiting] = store.sample([item], renderNow);
    expect(waiting.drawnAt).toBeLessThan(at(6));
    expect(waiting.gsMs).toBe(0);
    expect(haversineM(point(waiting), TAXIWAY)).toBeLessThan(0.01);
    expect(store.isAnimating(renderNow)).toBe(true);
    // The situation changes when the instant drawn leaves the last still fix (6 s after noon): it sets off then.
    const startsAt = store.nextChangeAt(renderNow);
    expect(store.drawnInstantOfHex('a0b001', startsAt)).toBeCloseTo(at(6), 0);
    const [rolling] = store.sample([item], startsAt + 1_000);
    expect(haversineM(point(rolling), TAXIWAY)).toBeGreaterThan(0.01);
    expect(store.nextChangeAt(startsAt + 1_000)).toBeNull();
  });

  it('the aircraft read at the airfield\'s pace are drawn equally late (the class floor)', () => {
    let renderNow = at(0);
    const pair = createMotionStore({ clock: { now: () => renderNow } });
    const alone = createMotionStore({ clock: { now: () => renderNow } });
    const flights = noFlights(0);
    const quick = (fixS, serverS) => groundAircraft(fixS, { hex: 'a0b001', speedKt: 10,
      where: destinationPoint(TAXIWAY, 90, ktToMs(10) * (fixS + 40)) });
    const slow = fixS => groundAircraft(fixS, { hex: 'a0b002', speedKt: 10,
      where: destinationPoint(destinationPoint(TAXIWAY, 0, 300), 90, ktToMs(10) * (fixS + 40)) });
    // A read every 2 s: one aircraft's fix 1.5 s old, the other's 4.5 s old.
    for (let serverS = 2; serverS <= 60; serverS += 2) {
      renderNow = at(serverS);
      pair.ingest({ picture: pictureOf(serverS, [quick(serverS - 1.5), slow(serverS - 4.5)]), flights });
      alone.ingest({ picture: pictureOf(serverS, [quick(serverS - 1.5)]), flights });
    }
    const delayOf = (store, hex) => (renderNow - store.drawnInstantOfHex(hex, renderNow)) / 1_000;
    // Alone the quicker one asks 2 s + 1.5 s + the margin; beside the other it is drawn at the class floor, the 75th
    // percentile of what both ask (4.1 s and 7.1 s), so the two keep the same pace on the airfield.
    expect(delayOf(alone, 'a0b001')).toBeCloseTo(4.1, 6);
    expect(delayOf(pair, 'a0b002')).toBeCloseTo(7.1, 6);
    expect(delayOf(pair, 'a0b001')).toBeCloseTo(6.35, 6);
  });

  it('an aircraft that left the picture, or went silent, delays nobody (the class floor)', () => {
    const taxiing = (hex, northM) => fixS => groundAircraft(fixS, { hex, speedKt: 10,
      where: destinationPoint(destinationPoint(TAXIWAY, 0, northM), 90, ktToMs(10) * (fixS + 40)) });
    const [one, two, third] = [taxiing('a0b001', 0), taxiing('a0b002', 300), taxiing('a0b003', 600)];
    // Reads every 2 s of fixes 3 s old. The third has no signal from 29 s to 43 s, reports twice more and then either
    // leaves the picture (`silent` false) or stays in it with that last fix.
    for (const silent of [false, true]) {
      let renderNow = at(0);
      const store = createMotionStore({ clock: { now: () => renderNow } });
      const flights = noFlights(0);
      const delayOf = hex => (renderNow - store.drawnInstantOfHex(hex, renderNow)) / 1_000;
      for (let serverS = 2; serverS <= 160; serverS += 2) {
        renderNow = at(serverS);
        const fixS = serverS - 3;
        const gone = fixS > 46;
        const last = third(gone ? 46 : (fixS > 30 && fixS < 43 ? 29 : fixS));
        store.ingest({ picture: pictureOf(serverS, [one(fixS), two(fixS), ...(gone && !silent ? [] : [last])]), flights });
      }
      // Its 14 s of silence asked for 14 + 3 s and the margin; its neighbours keep their own 2 + 3 s and the margin.
      expect(delayOf('a0b003'), `silent ${silent}`).toBeCloseTo(17.6, 6);
      expect(delayOf('a0b001'), `silent ${silent}`).toBeCloseTo(5.6, 6);
      expect(delayOf('a0b002'), `silent ${silent}`).toBeCloseTo(5.6, 6);
    }
  });

  it('«Pausar movimiento» changes no delay: resumed, an aircraft is as late as before and never past its data', () => {
    let serverMs = at(0);
    let pausedAtMs = null;
    const clock = { now: () => pausedAtMs ?? serverMs, isPaused: () => pausedAtMs !== null };
    const store = createMotionStore({ clock });
    const flights = noFlights(0);
    const item = { id: 'h:a0b001', kind: 'other' };
    const fixAt = fixS => groundAircraft(fixS, { speedKt: 14,
      where: destinationPoint(TAXIWAY, 90, ktToMs(14) * (fixS + 40)) });
    let before = null;
    let nextRead = 2;
    for (let seconds = 0; seconds <= 160; seconds += 0.25) {
      serverMs = at(seconds);
      if (seconds === 40) {
        [before] = store.sample([item], serverMs);
        pausedAtMs = serverMs;
      }
      if (seconds === 100) pausedAtMs = null;
      if (seconds >= nextRead) {
        store.ingest({ picture: pictureOf(seconds, [fixAt(seconds - 4)]), flights });
        nextRead += 2;
      }
      if (seconds < 100) continue;
      const [drawn] = store.sample([item], clock.now());
      expect(drawn.delayS, `${seconds} s`).toBe(before.delayS);
      expect(drawn.ahead, `${seconds} s`).toBe(false);
    }
    expect(before.delayS).toBeCloseTo(6.6, 6);
  });

  describe('an aircraft whose flight changes (11 December 2026)', () => {
    // Recorded on the VPS: an arrival leaves the matcher's window two hours after it landed, with its aircraft taxiing
    // out for the next flight. Its aircraft started over (it jumped onto its newest fix and waited there for 11 s) and
    // the flight stayed drawn where it lost it: the same aircraft twice.
    const [base] = createMapFlights().flights;
    const row = overrides => ({ ...base, stand: null, suggestedStandCode: null, imported: false, turnaround: null,
      turnaroundId: null, legId: null, milestones: [], ...overrides });
    const LANDED = 'p:0193a6f2-0000-7000-8000-00000000a501';
    const NEXT = 'p:0193a6f2-0000-7000-8000-00000000a502';
    const OTHER = 'p:0193a6f2-0000-7000-8000-00000000a503';
    const landed = row({ flightKey: LANDED, visitKey: LANDED, flightNumber: 'ZZ501', direction: 'Arrival', phase: 'landed',
      scheduledAt: trafficInstant(-7_200), estimatedAt: null, actualAt: trafficInstant(-7_200), actualKind: 'Runway' });
    const departure = (key, number) => row({ flightKey: key, visitKey: key, flightNumber: number, direction: 'Departure',
      phase: 'scheduled', scheduledAt: trafficInstant(-1_200), estimatedAt: null, actualAt: null, actualKind: null });
    const flights = flightsOf({ ...createMapFlights(), flights: [landed, departure(NEXT, 'ZZ502'), departure(OTHER, 'ZZ503')] });
    // Two aircraft taxiing at 14 kt 400 m apart, a fix every 2 s reaching the map 3 s late.
    const taxiing = (hex, northM) => (fixS, matchedFlightKey) => ({ ...groundAircraft(fixS, { hex, speedKt: 14,
      where: destinationPoint(destinationPoint(TAXIWAY, 0, northM), 90, ktToMs(14) * fixS) }), matchedFlightKey,
    matchedBy: matchedFlightKey === null ? null : 'Registration' });
    const one = taxiing('a0b001', 0);
    const two = taxiing('a0b002', 400);
    /** The store fed every 2 s up to `untilS`, with what `aircraftAt(fixS)` lists; `renderNow()` is its clock. */
    const fed = (read = flights) => {
      let renderNow = at(0);
      const store = createMotionStore({ clock: { now: () => renderNow } });
      const feed = (fromS, untilS, aircraftAt) => {
        let picture = null;
        for (let serverS = fromS; serverS <= untilS; serverS += 2) {
          renderNow = at(serverS);
          picture = pictureOf(serverS, aircraftAt(serverS - 3));
          store.ingest({ picture, flights: read });
        }
        return picture;
      };
      return { store, feed, now: () => renderNow };
    };
    const truthOf = (northM, drawnAt) => destinationPoint(destinationPoint(TAXIWAY, 0, northM), 90,
      ktToMs(14) * ((drawnAt - at(0)) / 1_000));
    const moving = (store, id, fromMs) => {
      for (let tMs = fromMs + 50; tMs <= fromMs + 1_900; tMs += 50) {
        const [before, after] = [store.sampleOne(id, tMs - 50), store.sampleOne(id, tMs)];
        const stepM = haversineM(point(before), point(after));
        expect(stepM, `${tMs - fromMs} ms`).toBeGreaterThan(0.2);
        expect(stepM, `${tMs - fromMs} ms`).toBeLessThan(0.6);
      }
    };

    it('goes on as other traffic where it was drawn, and the flight is not drawn where it lost it', () => {
      const { store, feed, now } = fed();
      feed(2, 40, fixS => [one(fixS, LANDED)]);
      const before = store.sampleOne(`f:${LANDED}`, now());
      const heading = store.sample([{ id: `f:${LANDED}`, kind: 'aviam', flightKey: LANDED }], now())[0].trackDeg;
      // The next read gives it no flight.
      const picture = feed(42, 42, fixS => [one(fixS, null)]);
      const after = store.sampleOne('h:a0b001', now());
      expect(store.aircraftOfFlight(LANDED)).toBe('h:a0b001');
      expect(after.delayS).toBe(before.delayS);
      expect(after.ahead).toBe(false);
      expect(after.opacity).toBe(1);
      expect(haversineM(point(after), truthOf(0, after.drawnAt))).toBeLessThan(0.5);
      expect(store.sample([{ id: 'h:a0b001', kind: 'other' }], now())[0].trackDeg).toBeCloseTo(heading, 2);
      moving(store, 'h:a0b001', now());
      // One aircraft, not two: the flight has none any more.
      const situation = situationOf(store, { picture, flights }, now());
      expect(situation.aircraft.map(item => item.id)).toEqual(['h:a0b001']);
      expect(store.sampleOne(`f:${LANDED}`, now())).toBeNull();
      // Back on its flight a while later, it goes on from there too.
      feed(44, 60, fixS => [one(fixS, null)]);
      const lost = store.sampleOne('h:a0b001', now());
      feed(62, 62, fixS => [one(fixS, LANDED)]);
      const found = store.sampleOne(`f:${LANDED}`, now());
      expect(store.aircraftOfFlight(LANDED)).toBeNull();
      expect(found.delayS).toBe(lost.delayS);
      expect(haversineM(point(found), truthOf(0, found.drawnAt))).toBeLessThan(0.5);
      moving(store, `f:${LANDED}`, now());
    });

    it('goes on as its next flight, and leaves the one it landed as', () => {
      const { store, feed, now } = fed();
      feed(2, 40, fixS => [one(fixS, LANDED)]);
      const before = store.sampleOne(`f:${LANDED}`, now());
      const picture = feed(42, 42, fixS => [one(fixS, NEXT)]);
      const after = store.sampleOne(`f:${NEXT}`, now());
      expect(store.aircraftOfFlight(LANDED)).toBe(`f:${NEXT}`);
      expect(after.delayS).toBe(before.delayS);
      expect(haversineM(point(after), truthOf(0, after.drawnAt))).toBeLessThan(0.5);
      moving(store, `f:${NEXT}`, now());
      expect(situationOf(store, { picture, flights }, now()).aircraft.map(item => item.id)).toEqual([`f:${NEXT}`]);
    });

    it('parked at its stand, it stays drawn as its flight there, and its transponder stays hidden in that stand', () => {
      // A turnaround longer than two hours: the arrival leaves the matcher's window with its aircraft still on A2. The
      // stand hides other traffic on it (situationModel.js: ownedStandCodes), so the flight goes on drawing it.
      let renderNow = at(0);
      const store = createMotionStore({ clock: { now: () => renderNow } });
      const parkedFlights = flightsOf(createMapFlights());
      const onA2 = (fixS, matchedFlightKey) => ({ ...groundAircraft(fixS, { hex: 'a0b003', where: standOf('A2').center }),
        matchedFlightKey, matchedBy: matchedFlightKey === null ? null : 'Registration' });
      let read = null;
      let drawn = null;
      for (let serverS = 2; serverS <= 90; serverS += 2) {
        renderNow = at(serverS);
        read = { picture: pictureOf(serverS, [onA2(serverS - 3, serverS <= 30 ? KEY.parkedArrival : null)]),
          flights: parkedFlights };
        store.ingest(read);
        // Across the read that drops its match and the rebuild once its fix aged: no fade, no step.
        for (let tMs = at(serverS); serverS >= 20 && tMs < at(serverS + 2); tMs += 250) {
          const sampled = store.sampleOne(`f:${KEY.parkedArrival}`, tMs);
          expect(sampled?.opacity, `${tMs - at(0)} ms`).toBe(1);
          if (drawn !== null) expect(haversineM(point(drawn), point(sampled)), `${tMs - at(0)} ms`).toBeLessThan(0.05);
          drawn = sampled;
        }
      }
      const shown = situationOf(store, read, renderNow).aircraft.filter(item => item.hiddenInStand !== true);
      expect(shown.map(item => item.id)).toContain(`f:${KEY.parkedArrival}`);
      expect(shown.map(item => item.id)).not.toContain('h:a0b003');
      expect(haversineM(point(store.sampleOne(`f:${KEY.parkedArrival}`, renderNow)), standOf('A2').center))
        .toBeLessThan(0.5);
    });

    it('a flight that has not happened stays drawn when the server withdraws its match', () => {
      // A matcher that flaps: the aircraft goes on as other traffic, but nothing says the flight is elsewhere.
      const INBOUND = 'p:0193a6f2-0000-7000-8000-00000000a504';
      const inbound = row({ flightKey: INBOUND, visitKey: INBOUND, flightNumber: 'ZZ504', direction: 'Arrival',
        phase: 'approaching', scheduledAt: trafficInstant(600), estimatedAt: trafficInstant(600), actualAt: null,
        actualKind: null });
      const { store, feed, now } = fed(flightsOf({ ...createMapFlights(), flights: [inbound] }));
      feed(2, 40, fixS => [one(fixS, INBOUND)]);
      feed(42, 42, fixS => [one(fixS, null)]);
      expect(store.estimatesAt(now()).map(item => item.flightKey)).toEqual([INBOUND]);
    });

    describe('the departure of the visit whose arrival lost its aircraft', () => {
      // An imported visit with its PUSHBACK recorded: the arrival's aircraft taxis out, and the next read gives it no
      // flight. The departure was never matched; it is the same aircraft unless the legs name different registrations.
      const legsOf = registration => {
        const rows = createMapFlights().flights;
        const arrival = rows.find(item => item.flightKey === KEY.parkedArrival);
        const departure = rows.find(item => item.flightKey === KEY.parkedDeparture);
        return flightsOf({ ...createMapFlights(), flights: [arrival, {
          ...departure, aircraft: { ...departure.aircraft, registration },
          milestones: [...departure.milestones, { code: 'PUSHBACK', actualAt: trafficInstant(-60) }],
        }] });
      };
      const drawnAfterTheDrop = read => {
        const { store, feed, now } = fed(read);
        feed(2, 40, fixS => [one(fixS, KEY.parkedArrival)]);
        const picture = feed(42, 42, fixS => [one(fixS, null)]);
        return situationOf(store, { picture, flights: read }, now()).aircraft.map(item => item.id).sort();
      };

      it('is not drawn by its plan while that aircraft goes on as other traffic', () => {
        expect(drawnAfterTheDrop(legsOf('ZZ-TST9'))).toEqual(['h:a0b001']);
      });

      it('is drawn by its plan when it flies another aircraft (a tail swap)', () => {
        expect(drawnAfterTheDrop(legsOf('ZZ-TST1'))).toEqual([`f:${KEY.parkedDeparture}`, 'h:a0b001'].sort());
      });
    });

    it('two aircraft that exchange their flights in one read keep their own movement', () => {
      const { store, feed, now } = fed();
      feed(2, 40, fixS => [one(fixS, NEXT), two(fixS, OTHER)]);
      const epoch = store.sampleOne(`f:${NEXT}`, now()).trailEpoch;
      feed(42, 42, fixS => [one(fixS, OTHER), two(fixS, NEXT)]);
      const [first, second] = [store.sampleOne(`f:${OTHER}`, now()), store.sampleOne(`f:${NEXT}`, now())];
      expect(haversineM(point(first), truthOf(0, first.drawnAt))).toBeLessThan(0.5);
      expect(haversineM(point(second), truthOf(400, second.drawnAt))).toBeLessThan(0.5);
      moving(store, `f:${OTHER}`, now());
      moving(store, `f:${NEXT}`, now());
      // The flight is drawn 400 m away now: another part of the trail, so the layer does not slide it across.
      expect(store.sampleOne(`f:${NEXT}`, now()).trailEpoch).toBeGreaterThan(epoch);
    });
  });

  it('a rebuild from an aged fix waits for the instant drawn to leave the coast, and blends from where it was', () => {
    const { build, calls } = spied();
    const store = createMotionStore({ build });
    const read = { picture: LIVE, flights: flightsOf(createMapFlights()) };
    store.ingest(read);
    const item = situationOf(store, read).byId.get(`f:${KEY.arrival}`);
    // ZZ161's fix is 4 s old at noon and played back 7.6 s late: its coast ends at 56 s + 7.6 s.
    const endMs = at(-4) + 60_000 + 7_600;
    const coasting = store.sampleOne(item.id, endMs - 100, item);
    expect(coasting).toMatchObject({ mode: 'coast' });
    expect(calls.arrival.filter(kind => kind === 'fix')).toEqual([]);
    const rebuilt = store.sampleOne(item.id, endMs + 100, item);
    expect(calls.arrival.filter(kind => kind === 'fix')).toEqual(['fix']);
    expect(rebuilt).toMatchObject({ mode: 'estimate', quality: 'estimated' });
    // The blend to the new plan starts where the coast ended: 0.2 s on, never a jump.
    expect(haversineM(point(rebuilt), point(coasting))).toBeLessThan(rebuilt.gsMs * 0.2 + 5);
  });
});
