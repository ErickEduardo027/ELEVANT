import { isOccAirPicture, isOccMapFlights } from '@elevant/api-client';
import { describe, expect, it } from 'vitest';
import { haversineM } from '../airport/geo';
import { followHandoff } from '../core/followHandoff';
import { PLAYBACK } from '../kinematics/handoff';
import { TRAFFIC_NOON, TRAFFIC_STATION_ID } from '../testing/trafficFixtures';
import { createMotionStore } from '../traffic/motionStore';
import { isDrawn } from '../traffic/trafficFeatures';
import { HANDOFF_SCENES, LAB_SCENES, findLabScene } from './playbackScenes';
import {
  FEED_SCENARIOS, HANDOFF_HEX, HANDOFF_IDS, HANDOFF_KEYS, HANDOFF_RUN, PLAYBACK_FEED, feedScenarioAt, handoffRunAt,
  handoffTruthAt, labTraffic,
} from './trafficScenes';

// 12 December 2026 (D11, round 2): the lab's handoff scenes, where the followed ZZ641 loses its aircraft (the server
// stops matching it) while the aircraft goes on as other traffic (h:f0f641) or as ZZ652, the next flight of another
// visit; what the motion store draws of their reads, and the selection «Seguir» hands over to: the numbers
// tests/visual/lab/map-lab.follow-fluency-handoff.spec.mjs gates in Chrome.

const NOON = Date.parse(TRAFFIC_NOON);
const KNOT_MS = 1_852 / 3_600;
const RENAME_AT = NOON + HANDOFF_RUN.renameS * 1_000;
const pointOf = item => [item.lon ?? item.longitude, item.lat ?? item.latitude];
const FLIGHT = Object.freeze({ kind: 'flight', id: HANDOFF_KEYS.lost });
const sceneOf = variant => FEED_SCENARIOS[`airfield-follow-handoff-${variant}`];

describe('the handoff scenes of the map lab (D11)', () => {
  it('are listed after the playback scenes, follow ZZ641 from the start, in 2D and tilted in 3D', () => {
    expect(LAB_SCENES.slice(-4)).toEqual(HANDOFF_SCENES);
    expect(HANDOFF_SCENES.map(scene => [scene.id, scene.pitchMode])).toEqual([
      ['airfield-follow-handoff-other', '2d'], ['airfield-follow-handoff-next', '2d'],
      ['airfield-follow3d-handoff-other', '3d'], ['airfield-follow3d-handoff-next', '3d'],
    ]);
    for (const scene of HANDOFF_SCENES) {
      expect(findLabScene(scene.id)).toBe(scene);
      expect(scene).toMatchObject({ view: 'airfield', follow: true, selection: FLIGHT });
      expect(scene.traffic).toBe(sceneOf(scene.id.endsWith('-next') ? 'next' : 'other'));
      expect(scene.traffic).toMatchObject({ at: TRAFFIC_NOON, playbackScene: true, feed: PLAYBACK_FEED });
      expect(scene.traffic.truthAt).toBe(handoffTruthAt);
      expect(Object.isFrozen(scene)).toBe(true);
    }
  });

  it('the aircraft rolls along runway 08 at 14 kt, then accelerates at 2 m/s² up to 120 kt, on the ground', () => {
    const at = seconds => handoffRunAt(NOON + seconds * 1_000);
    expect(at(0)).toMatchObject({ speedKt: 14, onGround: true, segment: 'taxi', alongM: HANDOFF_RUN.startM });
    expect(at(HANDOFF_RUN.rollS).speedKt).toBeCloseTo(14, 6);
    expect(at(HANDOFF_RUN.rollS + 5).speedKt).toBeCloseTo(14 + (10 / KNOT_MS), 3);
    expect(at(HANDOFF_RUN.rollS + 5).segment).toBe('roll');
    expect(at(HANDOFF_RUN.rollS + 60).speedKt).toBeCloseTo(120, 6);
    // Its distance is the integral of its speed: one second at 14 kt, then in the roll.
    expect(haversineM(pointOf(at(1)), pointOf(at(0)))).toBeCloseTo(14 * KNOT_MS, 1);
    const roll = HANDOFF_RUN.rollS + 3;
    expect(at(roll + 1).alongM - at(roll).alongM).toBeCloseTo((at(roll).speedKt + at(roll + 1).speedKt) / 2 * KNOT_MS, 6);
    // The same under its three names, nothing for any other id.
    for (const id of Object.values(HANDOFF_IDS)) expect(handoffTruthAt(id, NOON + 7_000)).toEqual(at(7));
    expect(handoffTruthAt('h:f0f631', NOON)).toBeNull();
    expect(handoffTruthAt(HANDOFF_IDS.other, Number.NaN)).toBeNull();
  });

  for (const variant of ['other', 'next']) {
    it(`${variant}: every read passes the api-client validators, matched to ZZ641 until the fix of ${HANDOFF_RUN.renameS} s`, () => {
      let renamedAt = null;
      for (let readAt = NOON; readAt <= NOON + 70_000; readAt += PLAYBACK_FEED.periodMs) {
        const read = feedScenarioAt(sceneOf(variant), readAt);
        expect(isOccAirPicture(read.picture, TRAFFIC_STATION_ID, 'short'), `picture at ${readAt}`).toBe(true);
        expect(isOccMapFlights(read.flights, TRAFFIC_STATION_ID), `flights at ${readAt}`).toBe(true);
        expect(read).toMatchObject({ at: new Date(readAt).toISOString(), handoff: variant, feed: PLAYBACK_FEED });
        expect(read.flights.flights.map(row => row.flightKey))
          .toEqual(variant === 'next' ? [HANDOFF_KEYS.lost, HANDOFF_KEYS.next] : [HANDOFF_KEYS.lost]);
        const [fix] = read.picture.aircraft;
        expect(fix).toMatchObject({ hex: HANDOFF_HEX, callsign: 'ZZZ641', registration: 'ZZ-TRP4', onGround: true });
        expect(fix.trail).toHaveLength(8);
        const positionAt = Date.parse(fix.positionAt);
        const lateS = (readAt + PLAYBACK_FEED.lateMs - positionAt) / 1_000;
        expect(lateS).toBeGreaterThanOrEqual(2.3);
        expect(lateS).toBeLessThanOrEqual(4.4);
        expect(haversineM([fix.longitude, fix.latitude], pointOf(handoffRunAt(positionAt)))).toBeLessThan(0.2);
        if (positionAt < RENAME_AT) {
          expect(fix).toMatchObject({ matchedFlightKey: HANDOFF_KEYS.lost, matchedBy: 'Registration' });
        } else {
          renamedAt ??= readAt;
          expect(fix).toMatchObject(variant === 'next'
            ? { matchedFlightKey: HANDOFF_KEYS.next, matchedBy: 'Registration' }
            : { matchedFlightKey: null, matchedBy: null });
        }
      }
      // The first read that no longer gives the aircraft to ZZ641: some 42 s into the scene.
      expect((renamedAt - NOON) / 1_000).toBeGreaterThanOrEqual(HANDOFF_RUN.renameS);
      expect((renamedAt - NOON) / 1_000).toBeLessThanOrEqual(HANDOFF_RUN.renameS + 6);
    });

    // The lab's reads (MapLab.jsx) into the motion store a running scene has (PLAYBACK), sampled 20 times a second, with
    // ZZ641 chosen as the scene opens: until the rename the map draws ZZ641; from the read that renames it, its
    // aircraft under its new name, from where it was, and the motion store names it for «Seguir» (aircraftOfFlight).
    it(`${variant}: the map draws ZZ641 until the rename, then its aircraft as ${HANDOFF_IDS[variant]}, from where it was`, () => {
      let now = NOON;
      const store = createMotionStore({ clock: { now: () => now }, playback: PLAYBACK });
      let traffic = labTraffic(sceneOf(variant), { selection: FLIGHT, motion: store });
      let nextRead = NOON + PLAYBACK_FEED.periodMs;
      let renamedAt = null;
      let last = null;
      let maxStepM = 0;
      let maxErrorM = 0;
      for (let t = NOON; t < NOON + 60_000; t += 50) {
        if (t >= nextRead + PLAYBACK_FEED.lateMs) {
          now = nextRead + PLAYBACK_FEED.lateMs;
          traffic = labTraffic(feedScenarioAt(sceneOf(variant), nextRead), { selection: FLIGHT, motion: store });
          nextRead += PLAYBACK_FEED.periodMs;
        }
        now = t;
        const drawn = traffic.map.aircraft.filter(item => isDrawn(item) && !item.hiddenInStand);
        const ids = new Set(drawn.map(item => item.id));
        const handoff = followHandoff({ selection: FLIGHT, drawn, trafficFlights: traffic.situation.flights,
          aircraftOfFlight: key => store.aircraftOfFlight(key) });
        if (renamedAt === null && !ids.has(HANDOFF_IDS.lost)) renamedAt = t;
        if (renamedAt === null) {
          expect(ids.has(HANDOFF_IDS[variant]), `only ZZ641 at ${t - NOON} ms`).toBe(false);
          expect(handoff).toBeNull();
        } else {
          // Never ZZ641 again, its aircraft under its new name, and «Seguir» goes on with it.
          expect(ids.has(HANDOFF_IDS.lost), `ZZ641 drawn again at ${t - NOON} ms`).toBe(false);
          expect(ids.has(HANDOFF_IDS[variant])).toBe(true);
          expect(store.aircraftOfFlight(HANDOFF_KEYS.lost)).toBe(HANDOFF_IDS[variant]);
          expect(handoff?.selection).toEqual(variant === 'next'
            ? { kind: 'flight', id: HANDOFF_KEYS.next } : { kind: 'aircraft', id: HANDOFF_HEX });
          expect(handoff).toMatchObject({ toId: HANDOFF_IDS[variant], fromId: HANDOFF_IDS.lost, flight: 'ZZ641' });
        }
        const id = renamedAt === null ? HANDOFF_IDS.lost : HANDOFF_IDS[variant];
        const item = drawn.find(entry => entry.id === id);
        const sample = item ? store.sampleOne(id, t, item) : null;
        if (t < NOON + 15_000 || sample === null) continue;
        // Where it was at the instant drawn, without a jump across the rename.
        maxErrorM = Math.max(maxErrorM, haversineM(pointOf(sample), pointOf(handoffTruthAt(id, sample.drawnAt))));
        if (last !== null) maxStepM = Math.max(maxStepM, haversineM(pointOf(last), pointOf(sample)));
        last = sample;
      }
      expect((renamedAt - NOON) / 1_000).toBeGreaterThan(HANDOFF_RUN.renameS);
      expect((renamedAt - NOON) / 1_000).toBeLessThan(HANDOFF_RUN.renameS + 7);
      // 50 ms at the fastest the window reaches (some 60 kt) is about 1.5 m.
      expect(maxStepM, 'the largest step between two samples 50 ms apart (m)').toBeLessThan(2);
      expect(maxErrorM, 'from where it was at the instant drawn (m)').toBeLessThan(5);
    });
  }
});
