import { isOccAirPicture, isOccMapFlights } from '@elevant/api-client';
import { describe, expect, it } from 'vitest';
import { haversineM } from '../airport/geo';
import { PLAYBACK } from '../kinematics/handoff';
import { TRAFFIC_FLIGHT_KEY as KEY, TRAFFIC_NOON, TRAFFIC_STATION_ID } from '../testing/trafficFixtures';
import { createMotionStore } from '../traffic/motionStore';
import { HANDOFF_SCENES, LAB_SCENES, PLAYBACK_BUSY_SCENE, PLAYBACK_SCENE, findLabScene } from './playbackScenes';
import { SCENES, findScene } from './scenes';
import {
  FEED_SCENARIOS, PLAYBACK_AIR, PLAYBACK_BUSY, PLAYBACK_FEED, PLAYBACK_HEX, PLAYBACK_IDS, PLAYBACK_TAXI, feedScenarioAt,
  labTrailStore, labTraffic, playbackTruthAt,
} from './trafficScenes';

// 10 December 2026 («Reproducción exacta del tráfico real», L6): the lab's playback scene, airfield-playback, whose
// truth is known at every instant (playbackTruthAt), and what the motion store draws of its reads, the numbers
// tests/visual/lab/map-lab.playback.spec.mjs gates in Chrome.

const NOON = Date.parse(TRAFFIC_NOON);
const KNOT_MS = 1_852 / 3_600;
const LOOP_S = (4 * (PLAYBACK_TAXI.straightM + (Math.PI * PLAYBACK_TAXI.radiusM) / 2)) / (PLAYBACK_TAXI.speedKt * KNOT_MS);
const pointOf = item => [item.lon ?? item.longitude, item.lat ?? item.latitude];
const turnOf = (from, to) => ((to - from + 540) % 360) - 180;
// The radius of the circle through three points (m), Infinity when they lie on a line.
function circumradius(a, b, c) {
  const [ab, bc, ca] = [haversineM(a, b), haversineM(b, c), haversineM(c, a)];
  const s = (ab + bc + ca) / 2;
  const area = Math.sqrt(Math.max(0, s * (s - ab) * (s - bc) * (s - ca)));
  return area < 1e-9 ? Infinity : (ab * bc * ca) / (4 * area);
}
const readOf = readAtMs => feedScenarioAt(PLAYBACK_SCENE.traffic, readAtMs);
const fixOf = (read, hex) => read.picture.aircraft.find(item => item.hex === hex);

describe('the playback scene of the map lab (airfield-playback)', () => {
  it('follows the scenes of scenes.js, on the airfield view with the taxiing aircraft chosen, read every 2 s', () => {
    expect(LAB_SCENES).toEqual([...SCENES, PLAYBACK_SCENE, PLAYBACK_BUSY_SCENE, ...HANDOFF_SCENES]);
    expect(new Set(LAB_SCENES.map(scene => scene.id)).size).toBe(LAB_SCENES.length);
    expect(findLabScene('airfield-playback')).toBe(PLAYBACK_SCENE);
    expect(findLabScene('ramp-states')).toBe(findScene('ramp-states'));
    expect(findLabScene('nope')).toBeNull();
    // scenes.js does not know it: the lab looks it up after them (MapLab.jsx).
    expect(findScene('airfield-playback')).toBeNull();
    expect(PLAYBACK_SCENE).toMatchObject({ id: 'airfield-playback', view: 'airfield', follow: false,
      selection: { kind: 'aircraft', id: PLAYBACK_HEX.taxi } });
    expect(PLAYBACK_SCENE.stands).toBe(findScene('perf-airfield-feed').stands);
    expect(PLAYBACK_SCENE.traffic).toBe(FEED_SCENARIOS['airfield-playback']);
    expect(PLAYBACK_SCENE.traffic).toMatchObject({ at: TRAFFIC_NOON, playbackScene: true, feed: PLAYBACK_FEED });
    expect(PLAYBACK_SCENE.traffic.truthAt).toBe(playbackTruthAt);
    expect(PLAYBACK_FEED).toEqual({ periodMs: 2_000, lateMs: 300, offsetsMs: [0] });
    expect(Object.isFrozen(PLAYBACK_SCENE)).toBe(true);
  });

  it('every read is a synthetic answer that passes the api-client validators: two real aircraft and the demo pair', () => {
    for (let readAt = NOON; readAt <= NOON + 130_000; readAt += 2_000) {
      const read = readOf(readAt);
      expect(isOccAirPicture(read.picture, TRAFFIC_STATION_ID, 'short'), `picture at ${readAt}`).toBe(true);
      expect(isOccMapFlights(read.flights, TRAFFIC_STATION_ID), `flights at ${readAt}`).toBe(true);
      expect(read).toMatchObject({ at: new Date(readAt).toISOString(), playbackScene: true, feed: PLAYBACK_FEED });
      // Live at the usual pace, as the server answers: the instant of its read of the whole circle (the holding
      // aircraft's fix) as observedAt, and the taxiing aircraft's newer fix one of its airfield reads.
      expect(read.picture).toMatchObject({ status: 'Live', serverTime: new Date(readAt).toISOString(),
        refreshAfterSeconds: 10 });
      expect(read.picture.aircraft.map(item => item.hex)).toEqual([PLAYBACK_HEX.taxi, PLAYBACK_HEX.air]);
      const [taxi, air] = read.picture.aircraft;
      expect(read.picture.observedAt).toBe(air.positionAt);
      expect(read.picture.ageSeconds).toBe(Math.round((readAt - Date.parse(air.positionAt)) / 1_000));
      expect(Date.parse(taxi.positionAt)).toBeGreaterThan(Date.parse(read.picture.observedAt));
      for (const item of read.picture.aircraft) {
        expect(item.registration).toMatch(/^ZZ-/);
        expect(item.matchedFlightKey).toBeNull();
      }
      expect(read.flights.flights.map(row => row.flightKey).sort()).toEqual([KEY.demoArrival, KEY.demoDeparture].sort());
    }
  });

  it('the taxiing aircraft: 14 kt round a loop of 150 m straights and left turns of 45 m radius, on the ground', () => {
    const at = seconds => playbackTruthAt(PLAYBACK_IDS.taxi, NOON + seconds * 1_000);
    expect(at(0)).toMatchObject({ trackDeg: 180, speedKt: 14, onGround: true, altitudeFeet: null, segment: 'straight' });
    expect(haversineM(pointOf(at(0)), PLAYBACK_TAXI.start)).toBeLessThan(0.01);
    // Back where it started, on the same heading, once round the loop (122.6 s), and the same before the lab's noon.
    expect(LOOP_S).toBeCloseTo(122.6, 1);
    expect(haversineM(pointOf(at(LOOP_S)), PLAYBACK_TAXI.start)).toBeLessThan(0.01);
    expect(haversineM(pointOf(at(-LOOP_S + 7)), pointOf(at(7)))).toBeLessThan(0.01);
    let straight = 0;
    let turn = 0;
    for (let seconds = 0; seconds < LOOP_S; seconds += 0.5) {
      const [before, here, after] = [at(seconds - 0.5), at(seconds), at(seconds + 0.5)];
      // 14 kt every step: 3.6 m in half a second, never a jump.
      expect(haversineM(pointOf(before), pointOf(here))).toBeCloseTo(PLAYBACK_TAXI.speedKt * KNOT_MS * 0.5, 2);
      if (before.segment === 'straight' && after.segment === 'straight') {
        straight += 1;
        expect(circumradius(pointOf(before), pointOf(here), pointOf(after))).toBeGreaterThan(5_000);
        expect(Math.abs(turnOf(before.trackDeg, after.trackDeg))).toBeLessThan(1e-6);
      }
      if (before.segment === 'turn' && after.segment === 'turn') {
        turn += 1;
        expect(circumradius(pointOf(before), pointOf(here), pointOf(after))).toBeCloseTo(PLAYBACK_TAXI.radiusM, 0);
        // To the left: the track goes down by the turn rate (v / r, 9.2°/s).
        expect(turnOf(before.trackDeg, after.trackDeg)).toBeCloseTo(-(PLAYBACK_TAXI.speedKt * KNOT_MS) / 45 * (180 / Math.PI), 1);
      }
    }
    // 150 m straight and a quarter of a 45 m circle (70.7 m) a side: about 68 % of the time on the straights.
    expect(straight / (straight + turn)).toBeCloseTo(150 / (150 + (Math.PI * 45) / 2), 1);
    // The four sides head south, east, north and west.
    const sideS = LOOP_S / 4;
    expect([0, 1, 2, 3].map(side => Math.round(at(side * sideS + 1).trackDeg))).toEqual([180, 90, 0, 270]);
  });

  it('each read brings one fix of the taxiing aircraft, as late as the next of its lags, with the 8 before as its trail', () => {
    for (let index = 0; index < 20; index += 1) {
      const readAt = NOON + index * PLAYBACK_FEED.periodMs;
      const fix = fixOf(readOf(readAt), PLAYBACK_HEX.taxi);
      const positionAt = Date.parse(fix.positionAt);
      // How late it reaches the map: the answer arrives lateMs after the read.
      expect((readAt + PLAYBACK_FEED.lateMs - positionAt) / 1_000)
        .toBeCloseTo(PLAYBACK_TAXI.lagsS[index % PLAYBACK_TAXI.lagsS.length], 3);
      const truth = playbackTruthAt(PLAYBACK_IDS.taxi, positionAt);
      expect(haversineM([fix.longitude, fix.latitude], pointOf(truth))).toBeLessThan(0.2);
      expect(fix).toMatchObject({ callsign: 'ZZZ631', typeIcaoCode: 'B738', onGround: true, groundSpeedKnots: 14,
        altitudeFeet: null });
      expect(Math.abs(turnOf(fix.trackDegrees, truth.trackDeg))).toBeLessThan(0.06);
      // The fixes of the 8 reads before (the most a picture carries), oldest first, each where it was then: the newest
      // is the previous read's fix.
      expect(fix.trail).toHaveLength(8);
      const times = fix.trail.map(point => Date.parse(point.at));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      const previous = fixOf(readOf(readAt - PLAYBACK_FEED.periodMs), PLAYBACK_HEX.taxi);
      expect(fix.trail.at(-1).at).toBe(previous.positionAt);
      for (const point of fix.trail) {
        expect(haversineM([point.longitude, point.latitude], pointOf(playbackTruthAt(PLAYBACK_IDS.taxi, Date.parse(point.at)))))
          .toBeLessThan(0.2);
      }
    }
  });

  it('the holding aircraft: 250 kt in a 3°/s right turn at 9 000 ft, a fix every 10 s, 4.5 to 10 s late on reaching the map', () => {
    const radiusM = (PLAYBACK_AIR.speedKt * KNOT_MS) / ((PLAYBACK_AIR.turnDegS * Math.PI) / 180);
    for (let seconds = 0; seconds < 120; seconds += 5) {
      const truth = playbackTruthAt(PLAYBACK_IDS.air, NOON + seconds * 1_000);
      expect(truth).toMatchObject({ speedKt: 250, onGround: false, altitudeFeet: 9_000, segment: 'air' });
      expect(haversineM(pointOf(truth), PLAYBACK_AIR.centre)).toBeCloseTo(radiusM, -1);
      expect(turnOf(PLAYBACK_AIR.headingAtNoon, truth.trackDeg)).toBeCloseTo(((3 * seconds + 180) % 360) - 180, 6);
    }
    // 30 NM north-west of PUJ: outside the airfield view, with the server's read of the whole circle.
    expect(haversineM(PLAYBACK_AIR.centre, [-68.3634, 18.5674]) / 1_852).toBeCloseTo(30, 1);
    const firstSeen = new Map();
    for (let readAt = NOON; readAt <= NOON + 120_000; readAt += PLAYBACK_FEED.periodMs) {
      const fix = fixOf(readOf(readAt), PLAYBACK_HEX.air);
      const positionAt = Date.parse(fix.positionAt);
      expect(Math.abs((positionAt - NOON) % (PLAYBACK_AIR.fixEveryS * 1_000))).toBe(0);
      const lateS = (readAt + PLAYBACK_FEED.lateMs - positionAt) / 1_000;
      expect(lateS).toBeGreaterThanOrEqual(4.5);
      if (!firstSeen.has(positionAt)) firstSeen.set(positionAt, lateS);
      expect(haversineM([fix.longitude, fix.latitude], pointOf(playbackTruthAt(PLAYBACK_IDS.air, positionAt)))).toBeLessThan(0.2);
      expect(fix.trail).toHaveLength(6);
      expect(Date.parse(fix.trail.at(-1).at)).toBe(positionAt - PLAYBACK_AIR.fixEveryS * 1_000);
    }
    // Each fix reaches the map 4.5 to 10 s after its instant, the first read after its lag in the server's picture.
    const lates = [...firstSeen.values()].slice(1);
    expect(lates.length).toBeGreaterThanOrEqual(10);
    for (const lateS of lates) {
      expect(lateS).toBeGreaterThanOrEqual(4.5);
      expect(lateS).toBeLessThanOrEqual(10);
    }
  });

  // The lab's reads (MapLab.jsx: every periodMs on the scene's clock, each answer lateMs later) into the motion store
  // the lab gives a running scene (PLAYBACK), sampled 20 times a second: the numbers the visual suite gates in Chrome,
  // here without a browser.
  it('the motion store plays the reads back through the points reported, a few seconds late, the demo flight in real time', () => {
    let now = NOON;
    const store = createMotionStore({ clock: { now: () => now }, playback: PLAYBACK });
    const selection = { kind: 'aircraft', id: PLAYBACK_HEX.taxi };
    let traffic = labTraffic(PLAYBACK_SCENE.traffic, { selection, allTrails: true, motion: store });
    let nextRead = NOON + PLAYBACK_FEED.periodMs;
    const stats = { taxi: { straight: 0, turn: 0, delay: [Infinity, -Infinity], samples: 0, still: 0, ahead: 0, faded: 0 },
      air: { error: 0, delay: [Infinity, -Infinity], samples: 0 }, demo: { delay: [Infinity, -Infinity], samples: 0 } };
    const range = (bucket, value) => {
      bucket.delay = [Math.min(bucket.delay[0], value), Math.max(bucket.delay[1], value)];
    };
    let lastTaxi = null;
    for (let t = NOON; t < NOON + 35_000; t += 50) {
      if (t >= nextRead + PLAYBACK_FEED.lateMs) {
        now = nextRead + PLAYBACK_FEED.lateMs;
        traffic = labTraffic(feedScenarioAt(PLAYBACK_SCENE.traffic, nextRead), { selection, allTrails: true, motion: store });
        nextRead += PLAYBACK_FEED.periodMs;
      }
      now = t;
      const sampleOf = id => {
        const item = traffic.map.aircraft.find(entry => entry.id === id);
        return item ? store.sampleOne(item.id, t, item) : null;
      };
      const [taxi, air, demo] = [sampleOf(PLAYBACK_IDS.taxi), sampleOf(PLAYBACK_IDS.air), sampleOf(PLAYBACK_IDS.demo)];
      if (t < NOON + 20_000) {
        lastTaxi = taxi;
        continue;
      }
      // ZZZ631: where it was at the instant drawn, never carried on past its newest fix, never still, 14 kt.
      const truth = playbackTruthAt(PLAYBACK_IDS.taxi, taxi.drawnAt);
      const errorM = haversineM(pointOf(taxi), pointOf(truth));
      stats.taxi[truth.segment] = Math.max(stats.taxi[truth.segment], errorM);
      range(stats.taxi, taxi.delayS);
      stats.taxi.samples += 1;
      if (taxi.ahead) stats.taxi.ahead += 1;
      if (taxi.opacity < 0.999) stats.taxi.faded += 1;
      if (lastTaxi !== null && haversineM(pointOf(lastTaxi), pointOf(taxi)) < 0.01) stats.taxi.still += 1;
      expect(Math.abs(taxi.gsMs / KNOT_MS - truth.speedKt), 'its speed against the truth (kt)').toBeLessThanOrEqual(1);
      lastTaxi = taxi;
      // ZZZ250: within 30 m of where it was, at the cap of the whole circle in the air.
      stats.air.error = Math.max(stats.air.error, haversineM(pointOf(air), pointOf(playbackTruthAt(PLAYBACK_IDS.air, air.drawnAt))));
      range(stats.air, air.delayS);
      stats.air.samples += 1;
      // The demo flight in real time.
      range(stats.demo, demo.delayS);
      stats.demo.samples += 1;
    }
    expect(stats.taxi.samples).toBe(300);
    expect(stats.taxi.ahead).toBe(0);
    expect(stats.taxi.faded).toBe(0);
    expect(stats.taxi.still).toBe(0);
    expect(stats.taxi.straight).toBeGreaterThan(0);
    expect(stats.taxi.turn).toBeGreaterThan(0);
    expect(stats.taxi.straight, 'from where it was on the straight (m)').toBeLessThanOrEqual(3);
    expect(stats.taxi.turn, 'from where it was in the turn (m)').toBeLessThanOrEqual(5);
    expect(stats.taxi.delay[0]).toBeGreaterThanOrEqual(4);
    expect(stats.taxi.delay[1]).toBeLessThanOrEqual(9);
    expect(stats.air.error, 'from where it was in the air (m)').toBeLessThanOrEqual(30);
    expect(stats.air.delay[0]).toBeCloseTo(PLAYBACK.airCapS, 1);
    expect(stats.air.delay[1]).toBeCloseTo(PLAYBACK.airCapS, 1);
    expect(stats.demo.samples).toBe(300);
    expect(stats.demo.delay).toEqual([0, 0]);
  });
});

// 10 December 2026 (L6, the open question of its step 2): airfield-playback-busy, the trails of 70 real aircraft played
// back, which tests/visual/lab/map-lab.trails-cost.spec.mjs measures in Chrome.
describe('the busy playback scene of the map lab (airfield-playback-busy)', () => {
  const busyOf = readAtMs => feedScenarioAt(PLAYBACK_BUSY_SCENE.traffic, readAtMs);
  const aircraftCount = PLAYBACK_BUSY.taxiing + PLAYBACK_BUSY.airborne;

  it('opens on the airfield with «Estelas de todo el tráfico» on, nothing chosen, read every 2 s', () => {
    expect(findLabScene('airfield-playback-busy')).toBe(PLAYBACK_BUSY_SCENE);
    expect(PLAYBACK_BUSY_SCENE).toMatchObject({ view: 'airfield', selection: null, follow: false,
      layers: { 'traffic.trails': true } });
    expect(PLAYBACK_BUSY_SCENE.traffic).toBe(FEED_SCENARIOS['airfield-playback-busy']);
    expect(PLAYBACK_BUSY_SCENE.traffic).toMatchObject({ at: TRAFFIC_NOON, playbackScene: true, keepsTrails: true,
      feed: PLAYBACK_FEED });
    expect(aircraftCount).toBe(70);
  });

  it('every read passes the api-client validators: 70 real aircraft, each with its fix and the 8 before', () => {
    let previous = null;
    for (let readAt = NOON - 20_000; readAt <= NOON + 20_000; readAt += 2_000) {
      const read = busyOf(readAt);
      expect(isOccAirPicture(read.picture, TRAFFIC_STATION_ID, 'short'), `picture at ${readAt}`).toBe(true);
      expect(isOccMapFlights(read.flights, TRAFFIC_STATION_ID), `flights at ${readAt}`).toBe(true);
      expect(read.picture.aircraft).toHaveLength(aircraftCount);
      expect(new Set(read.picture.aircraft.map(item => item.hex)).size).toBe(aircraftCount);
      for (const item of read.picture.aircraft) {
        expect(item.trail).toHaveLength(8);
        expect(Date.parse(item.positionAt)).toBeLessThan(readAt);
        expect(Date.parse(item.trail.at(-1).at)).toBeLessThan(Date.parse(item.positionAt));
        // One fix a read: the next read's trail ends at this read's fix.
        const before = previous?.picture.aircraft.find(entry => entry.hex === item.hex);
        if (before) expect(item.trail.at(-1).at).toBe(before.positionAt);
      }
      expect(read.picture.aircraft.filter(item => item.onGround)).toHaveLength(PLAYBACK_BUSY.taxiing);
      previous = read;
    }
  });

  it('keeps the trails of the two minutes before, so each of the 70 is drawn with some 60 points', () => {
    expect(labTrailStore(PLAYBACK_SCENE.traffic, NOON)).toBeNull();
    const store = labTrailStore(PLAYBACK_BUSY_SCENE.traffic, NOON);
    const motion = createMotionStore({ clock: { now: () => NOON }, playback: PLAYBACK });
    const traffic = labTraffic(busyOf(NOON), { selection: null, allTrails: true, motion, trailStore: store });
    const other = traffic.map.trails.features.filter(feature => feature.properties.kind === 'other');
    expect(new Set(other.map(feature => feature.properties.hex)).size).toBe(aircraftCount);
    const points = other.map(feature => feature.geometry.coordinates.length);
    expect(Math.min(...points)).toBeGreaterThanOrEqual(50);
    expect(Math.max(...points)).toBeLessThanOrEqual(61);
    // Without «Estelas de todo el tráfico» in the map's data (`?allTrails=off`), none of theirs.
    const without = labTraffic(busyOf(NOON), { selection: null, allTrails: false, motion, trailStore: store });
    expect(without.map.trails.features.filter(feature => feature.properties.kind === 'other')).toEqual([]);
  });
});
