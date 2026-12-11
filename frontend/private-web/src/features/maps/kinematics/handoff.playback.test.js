import { describe, expect, it } from 'vitest';
import { haversineM, toLocal } from '../airport/geo.js';
import { assembleTrajectory } from './estimator.js';
import {
  PLAYBACK, TRACK_CONFIG, createTrack, delayFloorS, drawnInstant, reduceTrack, renderTrack, trackMode,
} from './handoff.js';
import { moveLeg } from './legs.js';
import { angleDiff } from './smoothing.js';
import { ktToMs } from './units.js';

// Playback of the real traffic (10 December 2026, «Reproducción exacta del tráfico real»): a real aircraft is drawn D
// seconds behind the render clock, at τ = t − D, along the fixes it reported. Fixes in the map's units on an explicit
// clock, handed over when the map's clock reaches the instant each one arrived (as the track store ingests a read);
// the truth is the path the aircraft really taxied or flew, so every check compares the drawn aircraft with where it
// really was at the instant drawn (`drawnAt`).
const PLAY = Object.freeze({ ...TRACK_CONFIG, playback: PLAYBACK });
const T0 = Date.parse('2026-12-10T15:00:00Z');
const s = seconds => T0 + seconds * 1000;
const PLANE = toLocal([-68.37, 18.57]);
const lonLat = xy => PLANE.inverse(xy);
const xyOf = state => PLANE.forward([state.lon, state.lat]);
const at = state => [state.lon, state.lat];
const secondsOf = ms => (ms - T0) / 1000;

// A taxi at 14 kt: 150 m east, a right turn of 45 m radius onto south, then south.
const TAXI_MS = ktToMs(14);
const STRAIGHT_M = 150;
const RADIUS_M = 45;
const TURN_M = (RADIUS_M * Math.PI) / 2;
function taxiTruth(seconds) {
  const along = TAXI_MS * seconds;
  if (along <= STRAIGHT_M) return { xy: [along, 0], trackDeg: 90 };
  if (along <= STRAIGHT_M + TURN_M) {
    const turned = (along - STRAIGHT_M) / RADIUS_M;
    return {
      xy: [STRAIGHT_M + RADIUS_M * Math.sin(turned), -RADIUS_M + RADIUS_M * Math.cos(turned)],
      trackDeg: 90 + (turned * 180) / Math.PI,
    };
  }
  return { xy: [STRAIGHT_M + RADIUS_M, -RADIUS_M - (along - STRAIGHT_M - TURN_M)], trackDeg: 180 };
}
const inTurn = seconds => TAXI_MS * seconds > STRAIGHT_M + 1 && TAXI_MS * seconds < STRAIGHT_M + TURN_M - 1;

/** The fix of the taxi at `seconds` (`{ lon, lat, altM, gsMs, trackDeg, vrateMs, onGround, positionAt }`). */
function taxiFix(seconds, extra = {}) {
  const { xy, trackDeg } = taxiTruth(seconds);
  const [lon, lat] = lonLat(xy);
  return { lon, lat, altM: 12, gsMs: TAXI_MS, trackDeg, vrateMs: 0, onGround: true, positionAt: s(seconds), ...extra };
}

// An airborne aircraft of the whole circle: 250 kt at 3 000 m, turning right at 3°/s.
const AIR_MS = ktToMs(250);
function airTruth(seconds) {
  const omega = (3 * Math.PI) / 180;
  const h0 = Math.PI / 2;
  const h = h0 + omega * seconds;
  return {
    xy: [(AIR_MS / omega) * (Math.cos(h0) - Math.cos(h)), (AIR_MS / omega) * (Math.sin(h) - Math.sin(h0))],
    trackDeg: (90 + 3 * seconds) % 360,
  };
}
function airFix(seconds, extra = {}) {
  const { xy, trackDeg } = airTruth(seconds);
  const [lon, lat] = lonLat(xy);
  return { lon, lat, altM: 3_000, gsMs: AIR_MS, trackDeg, vrateMs: 0, onGround: false, positionAt: s(seconds), ...extra };
}

// How late the airfield reads reach the map (s), in a cycle: the lab's scene.
const AIRFIELD_LAGS = Object.freeze([2.3, 3.1, 4.4, 2.8, 3.6]);
const CIRCLE_LAGS = Object.freeze([4.5, 7, 10, 5.5, 8.5]);

/** The fixes of `fixAt` every `everyS` seconds from `fromS` to `toS`, each received `lagOf(index)` seconds late. */
function deliveries(fixAt, { fromS = 0, toS = 60, everyS = 2, lagOf = index => AIRFIELD_LAGS[index % 5] } = {}) {
  const list = [];
  for (let index = 0; fromS + index * everyS <= toS + 1e-9; index += 1) {
    const seconds = fromS + index * everyS;
    list.push({ fix: fixAt(seconds), atMs: s(seconds + lagOf(index)) });
  }
  return list;
}

/**
 * A map's clock from `fromMs` to `toMs` every `stepMs`: each delivery is handed over at the instant it arrived once
 * the clock reaches it, then a tick and a render, as the track store samples a frame. `{ frames: [{ t, drawn, track
 * }], track }`, the frames that draw the aircraft (none before its first fix); `onDeliver(before, after, delivery)`
 * sees each hand-over.
 */
function play(list, {
  fromMs = s(0), toMs = s(70), stepMs = 50, config = PLAY, track = createTrack({ id: 'h:4a1b2c' }), floorS = undefined,
  onDeliver = null,
} = {}) {
  const queue = [...list].sort((a, b) => a.atMs - b.atMs || a.fix.positionAt - b.fix.positionAt);
  let current = track;
  let next = 0;
  const frames = [];
  for (let t = fromMs; t <= toMs; t += stepMs) {
    while (next < queue.length && queue[next].atMs <= t) {
      const before = current;
      current = reduceTrack(current, { type: 'fix', fix: queue[next].fix, atMs: queue[next].atMs, floorS }, config);
      onDeliver?.(before, current, queue[next]);
      next += 1;
    }
    current = reduceTrack(current, { type: 'tick', tMs: t }, config);
    const drawn = renderTrack(current, t, config);
    if (drawn !== null) frames.push({ t, drawn, track: current });
  }
  return { frames, track: current };
}

/** The velocity (m/s, east-north) between two frames, against the instants they draw. */
function velocityBetween(a, b) {
  const [ax, ay] = xyOf(a.drawn);
  const [bx, by] = xyOf(b.drawn);
  const spanS = (b.drawn.drawnAt - a.drawn.drawnAt) / 1000;
  return [(bx - ax) / spanS, (by - ay) / spanS];
}

describe('playback of the real traffic (10 December 2026)', () => {
  it('passes exactly through the fixes of a taxi: within half a metre of where it was, never ahead, never still', () => {
    const { frames } = play(deliveries(taxiFix, { toS: 60 }), { toMs: s(66) });
    let worst = 0;
    let worstTurn = 0;
    let worstHeading = 0;
    let stills = 0;
    let checked = 0;
    let previous = null;
    // Drawn from its first fix on, every frame.
    expect(frames[0].t).toBe(s(2.3));
    expect(frames).toHaveLength((s(66) - s(2.3)) / 50 + 1);
    for (const { t, drawn } of frames) {
      const seconds = secondsOf(drawn.drawnAt);
      // Once warm (its D found) and while there are fixes ahead of τ.
      if (t >= s(20) && seconds <= 60) {
        checked += 1;
        expect(drawn.ahead, `${secondsOf(t)} s`).toBe(false);
        expect(drawn.delayS).toBeGreaterThanOrEqual(4);
        expect(drawn.delayS).toBeLessThanOrEqual(9);
        expect(drawn).toMatchObject({ mode: 'live', quality: 'live', statusKey: null, opacity: 1, onGround: true });
        const truth = taxiTruth(seconds);
        const error = haversineM(at(drawn), lonLat(truth.xy));
        worst = Math.max(worst, error);
        if (inTurn(seconds)) worstTurn = Math.max(worstTurn, error);
        worstHeading = Math.max(worstHeading, Math.abs(angleDiff(drawn.trackDeg, truth.trackDeg)));
        expect(drawn.gsMs).toBeCloseTo(TAXI_MS, 9);
        // 50 ms at 14 kt and at least 0.8 × real time is 29 cm: never a frame that stands still.
        if (previous !== null && haversineM(at(previous), at(drawn)) < 0.2) stills += 1;
      }
      previous = drawn;
    }
    expect(checked).toBeGreaterThan(700);
    expect(worst).toBeLessThan(0.5);
    // On the 45 m turn with a fix every 2 s it is on the arc itself.
    expect(worstTurn).toBeLessThan(0.05);
    expect(worstHeading).toBeLessThan(2);
    expect(stills).toBe(0);
  });

  it('keeps its velocity through every fix (C1): the fix\'s own speed and track on both sides', () => {
    const list = deliveries(taxiFix, { toS: 60 });
    const { frames } = play(list, { toMs: s(66), stepMs: 10 });
    let crossed = 0;
    for (const { fix } of list.filter(item => item.fix.positionAt >= s(22) && item.fix.positionAt <= s(56))) {
      const index = frames.findIndex((frame, i) => i > 0 && frames[i - 1].drawn.drawnAt <= fix.positionAt
        && frame.drawn.drawnAt > fix.positionAt);
      expect(index, `fix at ${secondsOf(fix.positionAt)} s`).toBeGreaterThan(4);
      const heading = (fix.trackDeg * Math.PI) / 180;
      const own = [fix.gsMs * Math.sin(heading), fix.gsMs * Math.cos(heading)];
      const before = velocityBetween(frames[index - 4], frames[index - 1]);
      const after = velocityBetween(frames[index], frames[index + 3]);
      for (const [label, velocity] of [['before', before], ['after', after]]) {
        expect(Math.hypot(velocity[0] - own[0], velocity[1] - own[1]), `${label} ${secondsOf(fix.positionAt)} s`)
          .toBeLessThan(0.1);
      }
      crossed += 1;
    }
    expect(crossed).toBe(18);
  });

  it('τ always moves forward and D changes no faster than its rates, whatever the lateness', () => {
    // Erratic lateness: a few very late reads, then a long calm that lets D come down.
    const lags = [2, 9, 3, 14, 2.5, 6, 2.5, 2.5, 11, 2.5];
    const list = deliveries(taxiFix, { toS: 220, lagOf: index => (index < lags.length ? lags[index] : 2.5) });
    const { frames } = play(list, { toMs: s(240), stepMs: 20 });
    let raised = false;
    let lowered = false;
    for (let index = 1; index < frames.length; index += 1) {
      const [a, b] = [frames[index - 1].drawn, frames[index].drawn];
      const spanS = (frames[index].t - frames[index - 1].t) / 1000;
      expect(b.drawnAt, `${secondsOf(frames[index].t)} s`).toBeGreaterThan(a.drawnAt);
      const slope = (b.delayS - a.delayS) / spanS;
      expect(slope).toBeLessThanOrEqual(PLAYBACK.upRate + 1e-9);
      expect(slope).toBeGreaterThanOrEqual(-PLAYBACK.downRate - 1e-9);
      // Played back at 0.8 to 1.12 × real time (to the precision of an instant in milliseconds since 1970).
      const pace = (b.drawnAt - a.drawnAt) / (frames[index].t - frames[index - 1].t);
      expect(pace).toBeGreaterThanOrEqual(1 - PLAYBACK.upRate - 1e-4);
      expect(pace).toBeLessThanOrEqual(1 + PLAYBACK.downRate + 1e-4);
      expect(b.delayS).toBeGreaterThanOrEqual(PLAYBACK.minDelayS);
      expect(b.delayS).toBeLessThanOrEqual(PLAYBACK.maxDelayS);
      if (slope > 0) raised = true;
      if (slope < 0) lowered = true;
    }
    expect(raised && lowered).toBe(true);
    // After the calm it asks for the 2 s spacing and its 2.5 s lateness only: 4.5 s rounded up, plus the margin.
    expect(frames.at(-1).drawn.delayS).toBeCloseTo(4.5 + PLAYBACK.marginS, 9);
  });

  it('a late fix (τ already past the fix before it) blends in over 1.5 s and raises D', () => {
    const list = deliveries(taxiFix, { toS: 44, lagOf: () => 3 });
    // The fix at 30 s comes 4.6 s late: τ is past the fix at 28 s by then, carried straight on, off the turn.
    const late = list.find(item => item.fix.positionAt === s(30));
    late.atMs = s(34.6);
    let handed = null;
    const { frames } = play(list, {
      toMs: s(50), stepMs: 20, onDeliver: (before, after, item) => { if (item === late) handed = { before, after }; },
    });
    const { before, after } = handed;
    const drawnBefore = renderTrack(before, s(34.6), PLAY);
    expect(drawnBefore).toMatchObject({ ahead: true, delayS: 5.6 });
    expect(drawnBefore.drawnAt).toBeGreaterThan(s(28));
    expect(after.blend).toMatchObject({ startMs: s(34.6), durationMs: 1_500, opacityOnly: false });
    // Its requirement sample, 34.6 − 28 = 6.6 s, rounded up and with the margin.
    expect(after.delay).toMatchObject({ fromS: 5.6, toS: 6.75 + PLAYBACK.marginS, startMs: s(34.6) });
    expect(after.lags.at(-1)).toBeCloseTo(6.6, 9);
    // Nothing moves at the hand-over and τ goes on from where it was.
    const drawnAfter = renderTrack(after, s(34.6), PLAY);
    expect(haversineM(at(drawnAfter), at(drawnBefore))).toBeLessThan(1e-6);
    expect(drawnAfter.drawnAt).toBe(drawnBefore.drawnAt);
    // It blends back onto the turn without a jump, and once the blend is over it is where it was again.
    let longest = 0;
    for (let index = 1; index < frames.length; index += 1) {
      longest = Math.max(longest, haversineM(at(frames[index - 1].drawn), at(frames[index].drawn)));
    }
    expect(longest).toBeLessThan(0.25);
    for (const { t, drawn } of frames.filter(frame => frame.t >= s(36.2) && frame.t <= s(48))) {
      expect(haversineM(at(drawn), lonLat(taxiTruth(secondsOf(drawn.drawnAt)).xy)), `${secondsOf(t)} s`).toBeLessThan(0.5);
      expect(drawn.ahead).toBe(false);
    }
  });

  it('a jump between two consecutive fixes starts a new trail part when τ crosses it, fading in over 1 s of τ', () => {
    // From 20 s on the fixes are 300 m north of the taxi (another position for the same aircraft): a jump.
    const shifted = seconds => {
      const fix = taxiFix(seconds);
      if (seconds < 20) return fix;
      const [x, y] = taxiTruth(seconds).xy;
      const [lon, lat] = lonLat([x, y + 300]);
      return { ...fix, lon, lat };
    };
    const list = deliveries(shifted, { toS: 40, lagOf: () => 3 });
    let atJump = null;
    const { frames } = play(list, {
      toMs: s(44), stepMs: 20,
      onDeliver: (before, after, item) => { if (item.fix.positionAt === s(20)) atJump = { before, after, item }; },
    });
    // It arrives while τ is still before the fix ahead of it: nothing drawn changes, its samples start again.
    const { before, after, item } = atJump;
    expect(drawnInstant(after, item.atMs, PLAY)).toBeLessThan(s(18));
    expect(after.blend).toBeNull();
    expect(after.trailEpoch).toBe(before.trailEpoch);
    expect(after.lags).toEqual([]);
    expect(after.fixes.at(-1)).toMatchObject({ epoch: 1, seg: { kind: 'break' } });
    expect(haversineM(at(renderTrack(after, item.atMs, PLAY)), at(renderTrack(before, item.atMs, PLAY)))).toBeLessThan(1e-6);
    // Until τ reaches 20 s it rolls on from the fix at 18 s (where the taxi really went); from then on it is the new part.
    const crossing = frames.findIndex(frame => frame.drawn.drawnAt >= s(20));
    const last = frames[crossing - 1].drawn;
    const first = frames[crossing].drawn;
    expect(last.trailEpoch).toBe(0);
    expect(haversineM(at(last), lonLat(taxiTruth(secondsOf(last.drawnAt)).xy))).toBeLessThan(0.5);
    expect(first.trailEpoch).toBe(1);
    expect(haversineM(at(first), lonLat(taxiTruth(secondsOf(first.drawnAt)).xy))).toBeGreaterThan(290);
    expect(first.opacity).toBeLessThan(0.1);
    for (const { drawn } of frames.slice(crossing)) {
      const into = secondsOf(drawn.drawnAt) - 20;
      expect(drawn.trailEpoch).toBe(1);
      expect(drawn.opacity).toBeCloseTo(Math.min(1, into), 9);
    }
    for (const { drawn } of frames.slice(0, crossing)) expect(drawn.trailEpoch).toBe(0);
    // In the air the limit is 2 NM (3 704 m) from where the older fix carried on would be.
    const level = (seconds, northM = 0) => {
      const [lon, lat] = lonLat([100 * seconds, northM]);
      return { lon, lat, altM: 900, gsMs: 100, trackDeg: 90, vrateMs: 0, onGround: false, positionAt: s(seconds) };
    };
    const seen = reduceTrack(createTrack({ id: 'h:3c4d5e' }), { type: 'fix', fix: level(0), atMs: s(3) }, PLAY);
    const partTo = northM => reduceTrack(seen, { type: 'fix', fix: level(2, northM), atMs: s(5) }, PLAY).fixes.at(-1);
    expect(partTo(5_000)).toMatchObject({ epoch: 1, seg: { kind: 'break' } });
    expect(partTo(3_000)).toMatchObject({ epoch: 0, seg: { kind: 'curve' } });
    // On the ground, 150 m.
    expect(PLAY.snapGroundM).toBe(150);
  });

  it('a take-off or a landing roll read every 10 to 15 s is one movement, never a jump', () => {
    // Along a runway from `v0` m/s at `accel` m/s²: between two fixes the speed changes by far more than 150 m's worth.
    const rolls = [
      ['a landing roll', 60, -2.5], ['a take-off', 5, 2.2], ['a slower take-off', 5, 1.8], ['a take-off from rest', 0, 2.2],
    ];
    for (const [name, v0, accel] of rolls) {
      for (const gapS of [10, 12, 15]) {
        const along = seconds => v0 * seconds + (accel * seconds * seconds) / 2;
        const fixAt = seconds => {
          const [lon, lat] = lonLat([along(seconds), 0]);
          // The track of a fix at rest is noise.
          const gsMs = v0 + accel * seconds;
          return { lon, lat, altM: 12, gsMs, trackDeg: gsMs > 0 ? 90 : 213, vrateMs: 0, onGround: true, positionAt: s(seconds) };
        };
        // Read with the whole circle, 7 s late: played back late enough to have the next fix in time.
        const { frames, track } = play([0, gapS].map(seconds => ({ fix: fixAt(seconds), atMs: s(seconds + 7) })), {
          toMs: s(gapS + 25),
        });
        expect(track.fixes.at(-1), `${name}, ${gapS} s`).toMatchObject({ epoch: 0, seg: { kind: 'curve' } });
        expect(frames.at(-1).drawn.drawnAt).toBeGreaterThan(s(gapS));
        for (const { drawn } of frames) expect(drawn, `${name}, ${gapS} s`).toMatchObject({ trailEpoch: 0, opacity: 1 });
      }
    }
    // An aircraft 400 m on from where either speed puts it is still a jump, however it speeds up.
    const [lon, lat] = lonLat([900, 0]);
    const seen = reduceTrack(createTrack({ id: 'h:4a1b2c' }), { type: 'fix', fix: taxiFix(0), atMs: s(3) }, PLAY);
    const jumped = reduceTrack(seen, { type: 'fix', fix: { ...taxiFix(12), lon, lat, gsMs: 60 }, atMs: s(15) }, PLAY);
    expect(jumped.fixes.at(-1)).toMatchObject({ epoch: 1, seg: { kind: 'break' } });
  });

  it('a roll whose fixes give no track is one movement too (11 December 2026)', () => {
    // Recorded on the VPS: a take-off read every 10 s by a feed that gives neither track nor heading on the ground.
    // Nothing says which way it goes, only how far, and its speeds explain that: the aircraft does not wait 10 s at
    // one fix to appear 363 m on.
    const roll = [[0, 9, 0, 13.2, true, null], [10, 13, 114, 36.5, true, null], [19.8, 24, 477, 93, true, null],
      [30, 34, 1082, 124.9, false, 90]];
    const { frames, track } = play(roll.map(([seconds, receivedS, along, kt, onGround, trackDeg]) => {
      const [lon, lat] = lonLat([along, 0]);
      return { fix: { lon, lat, altM: 12, gsMs: ktToMs(kt), trackDeg, vrateMs: 0, onGround, positionAt: s(seconds) },
        atMs: s(receivedS) };
    }), { toMs: s(48) });
    expect(track.fixes.every(fix => fix.epoch === 0)).toBe(true);
    const rolling = frames.filter(({ drawn }) => drawn.drawnAt > s(1) && drawn.drawnAt < s(29));
    expect(rolling.length).toBeGreaterThan(100);
    for (let index = 1; index < rolling.length; index += 1) {
      const stepM = haversineM(at(rolling[index - 1].drawn), at(rolling[index].drawn));
      expect(stepM, `a ${secondsOf(rolling[index].drawn.drawnAt)} s`).toBeGreaterThan(0);
      expect(rolling[index].drawn).toMatchObject({ trailEpoch: 0, opacity: 1 });
    }
    // Farther than its speeds explain, it is still a jump.
    const first = reduceTrack(createTrack({ id: 'h:4a1b2c' }), { type: 'fix', atMs: s(3),
      fix: { ...taxiFix(0), gsMs: ktToMs(13.2), trackDeg: null } }, PLAY);
    const [lon, lat] = lonLat([400, 0]);
    const jumped = reduceTrack(first, { type: 'fix', atMs: s(13),
      fix: { ...taxiFix(10), lon, lat, gsMs: ktToMs(20), trackDeg: null } }, PLAY);
    expect(jumped.fixes.at(-1)).toMatchObject({ epoch: 1, seg: { kind: 'break' } });
  });

  it('an aircraft pushed back keeps the heading of its nose, and goes nose first again when it taxies', () => {
    // Stopped with its nose on 260°, pushed back at 2 m/s towards 80° from 10 s to 30 s, stopped, then taxiing on 260° at
    // 5 m/s from 40 s. The feed sends the nose's heading all along.
    const towards = [Math.sin((80 * Math.PI) / 180), Math.cos((80 * Math.PI) / 180)];
    const fixAt = seconds => {
      const pushedM = 2 * Math.min(20, Math.max(0, seconds - 10));
      const taxiedM = 5 * Math.max(0, seconds - 40);
      const [lon, lat] = lonLat(towards.map(axis => axis * (pushedM - taxiedM)));
      const pushed = seconds > 10 && seconds < 30;
      return {
        lon, lat, altM: 12, gsMs: pushed ? 2 : (seconds > 40 ? 5 : 0), trackDeg: 260, vrateMs: 0, onGround: true, positionAt: s(seconds),
      };
    };
    const { frames } = play(deliveries(fixAt, { toS: 60, lagOf: () => 3 }), { toMs: s(63) });
    let pushed = 0;
    for (const { drawn } of frames) {
      expect(Math.abs(angleDiff(260, drawn.trackDeg)), `${secondsOf(drawn.drawnAt)} s`).toBeLessThan(1);
      if (drawn.drawnAt > s(12) && drawn.drawnAt < s(28)) {
        pushed += 1;
        expect(haversineM(at(drawn), lonLat(towards.map(axis => axis * 2 * (secondsOf(drawn.drawnAt) - 10))))).toBeLessThan(0.5);
      }
    }
    expect(pushed).toBeGreaterThan(200);
    // A feed that sends the track of the movement is drawn along it, as any other movement.
    const tracked = play(deliveries(seconds => ({ ...fixAt(seconds), trackDeg: 80 }), { fromS: 12, toS: 28, lagOf: () => 3 }),
      { toMs: s(31) }).frames.filter(frame => frame.drawn.drawnAt >= s(12));
    expect(tracked.length).toBeGreaterThan(50);
    for (const { drawn } of tracked) expect(Math.abs(angleDiff(80, drawn.trackDeg))).toBeLessThan(1);
  });

  it('fixes that come while the render clock is paused change neither D nor what is drawn, and the history stays bounded', () => {
    const pausedAt = s(40);
    const { track: before } = play(deliveries(taxiFix, { toS: 40, lagOf: () => 4 }), { toMs: pausedAt });
    const tauMs = drawnInstant(before, pausedAt, PLAY);
    const still = renderTrack(before, pausedAt, PLAY);
    // An hour of a fix every 2 s handed over at the same instant, the one the clock stands at.
    let track = before;
    const first = secondsOf(before.lastFix.positionAt) + 2;
    for (let seconds = first; seconds <= first + 3_600; seconds += 2) {
      track = reduceTrack(track, {
        type: 'fix', fix: taxiFix(seconds), atMs: pausedAt, floorS: 24, paused: true, arrivedAt: s(seconds + 4),
      }, PLAY);
      expect(track.fixes.length).toBeLessThanOrEqual(PLAYBACK.keepFixes + 2);
      expect(track.delay.toS).toBe(before.delay.toS);
    }
    expect(track.lags).toBe(before.lags);
    expect(drawnInstant(track, pausedAt, PLAY)).toBe(tauMs);
    expect(haversineM(at(renderTrack(track, pausedAt, PLAY)), at(still))).toBeLessThan(1e-6);
    expect(track.lastFix).toBe(track.fixes.at(-1));
    for (let index = 1; index < track.fixes.length; index += 1) {
      expect(track.fixes[index].positionAt).toBeGreaterThan(track.fixes[index - 1].positionAt);
    }
    // Resumed, it is drawn where it was D ago, between two fixes it has.
    const resumedAt = track.lastFix.positionAt + 4_000;
    const resumed = renderTrack(track, resumedAt, PLAY);
    expect(resumed).toMatchObject({ delayS: before.delay.toS, ahead: false, mode: 'live', opacity: 1 });
    expect(haversineM(at(resumed), lonLat(taxiTruth(secondsOf(resumed.drawnAt)).xy))).toBeLessThan(0.5);
    // An aircraft first seen while it is paused takes D from how late the server's answer brought it.
    const seen = reduceTrack(createTrack({ id: 'h:6c7d8e' }), {
      type: 'fix', fix: airFix(90), atMs: pausedAt, paused: true, arrivedAt: s(98),
    }, PLAY);
    expect(seen.delay.toS).toBe(PLAYBACK.airCapS);
    expect(seen.delay.needS).toBeCloseTo(8 + PLAYBACK.firstFarS + PLAYBACK.marginS, 9);
  });

  it('a stopped aircraft stands on one anchor, without the jitter of its fixes, and starts from it', () => {
    // Stopped for 30 s with fixes that wander up to 1.3 m (and tracks that mean nothing), then off east at 5 kt.
    const offMs = ktToMs(5);
    const fixAt = seconds => {
      if (seconds <= 30) {
        const [lon, lat] = lonLat([Math.sin(seconds * 1.7) * 0.9, Math.cos(seconds * 2.3) * 0.9]);
        return { lon, lat, altM: 12, gsMs: 0, trackDeg: (seconds * 37) % 360, vrateMs: 0, onGround: true, positionAt: s(seconds) };
      }
      const [lon, lat] = lonLat([offMs * (seconds - 30), 0]);
      return { lon, lat, altM: 12, gsMs: offMs, trackDeg: 90, vrateMs: 0, onGround: true, positionAt: s(seconds) };
    };
    const list = deliveries(fixAt, { toS: 60, lagOf: () => 3 });
    const anchor = list[0].fix;
    let stoppedHistory = null;
    const { frames } = play(list, {
      toMs: s(66), stepMs: 20, onDeliver: (before, after, item) => { if (item.fix.positionAt === s(30)) stoppedHistory = after.fixes; },
    });
    // Two points however long it waits: where it stopped and the newest still fix.
    expect(stoppedHistory.length).toBeLessThanOrEqual(2);
    for (const { drawn } of frames.filter(frame => frame.drawn.drawnAt <= s(30))) {
      expect(haversineM(at(drawn), at(anchor))).toBeLessThan(1e-6);
    }
    // It starts from rest at the anchor: the first steps are short and it only ever moves on.
    const moving = frames.filter(frame => frame.drawn.drawnAt > s(30));
    let previousM = 0;
    for (const { drawn } of moving) {
      const fromAnchor = haversineM(at(drawn), at(anchor));
      expect(fromAnchor).toBeGreaterThanOrEqual(previousM - 1e-6);
      previousM = fromAnchor;
    }
    expect(haversineM(at(moving[0].drawn), at(anchor))).toBeLessThan(0.01);
    const settled = moving.filter(frame => frame.drawn.drawnAt >= s(34) && frame.drawn.drawnAt <= s(58));
    for (const { drawn } of settled) {
      expect(haversineM(at(drawn), lonLat([offMs * (secondsOf(drawn.drawnAt) - 30), 0]))).toBeLessThan(0.5);
    }
  });

  it('the history keeps the part τ is on and forgets the rest', () => {
    // A taxi seen first 14 s late (D 24 s at once), then a fix every second 1 s late: as D comes down, slowly, τ stays
    // more than PLAYBACK.keepFixes fixes behind the newest for over a minute.
    const list = deliveries(taxiFix, { toS: 120, everyS: 1, lagOf: index => (index === 0 ? 14 : 1) })
      .filter(item => !(item.fix.positionAt > s(0) && item.fix.positionAt < s(14)));
    const windowMs = (PLAYBACK.maxDelayS + PLAYBACK.keepMarginS) * 1000;
    const checks = { deliveries: 0, longest: 0, fromBracket: 0 };
    const onDeliver = (_before, after, item) => {
      checks.deliveries += 1;
      const label = `${secondsOf(item.atMs)} s`;
      const tau = drawnInstant(after, item.atMs, PLAY);
      const fixes = after.fixes;
      expect(Object.isFrozen(fixes)).toBe(true);
      // Every fix ahead of τ is kept, and the one at or just before τ once τ has reached the first.
      const ahead = list.filter(other => other.atMs <= item.atMs && other.fix.positionAt > tau).length;
      expect(fixes.filter(fix => fix.positionAt > tau), label).toHaveLength(ahead);
      const bracket = fixes.findLastIndex(fix => fix.positionAt <= tau);
      expect(bracket >= 0, label).toBe(tau >= s(0));
      // Older ones only from the window, and only while there are PLAYBACK.keepFixes at most.
      for (const fix of fixes.slice(0, Math.max(bracket, 0))) expect(fix.positionAt, label).toBeGreaterThanOrEqual(item.atMs - windowMs);
      if (fixes.length > PLAYBACK.keepFixes) {
        expect(bracket, label).toBe(0);
        checks.fromBracket += 1;
      }
      checks.longest = Math.max(checks.longest, fixes.length);
    };
    const { frames } = play(list, { toMs: s(150), stepMs: 50, onDeliver });
    expect(checks.deliveries).toBe(108);
    // With more than PLAYBACK.keepFixes ahead of τ it keeps all of them, from the one τ is on.
    expect(checks.longest).toBeGreaterThan(PLAYBACK.keepFixes + 4);
    expect(checks.fromBracket).toBeGreaterThan(40);
    // What it keeps draws the whole taxi: continuous and where it was.
    let previous = null;
    for (const { t, drawn } of frames.filter(frame => frame.drawn.drawnAt >= s(0))) {
      if (secondsOf(drawn.drawnAt) > 120) break;
      expect(haversineM(at(drawn), lonLat(taxiTruth(secondsOf(drawn.drawnAt)).xy)), `${secondsOf(t)} s`).toBeLessThan(0.5);
      if (previous !== null) expect(haversineM(at(previous), at(drawn))).toBeLessThan(TAXI_MS * 0.05 * 1.2);
      previous = drawn;
    }
    // Read often and played back soon, it keeps PLAYBACK.keepFixes at most.
    const { track } = play(deliveries(taxiFix, { toS: 60, everyS: 0.5, lagOf: () => 1 }), { toMs: s(62), stepMs: 100 });
    expect(track.fixes.length).toBeLessThanOrEqual(PLAYBACK.keepFixes);
  });

  it('a gap longer than PLAYBACK.maxGapAirS carries the older fix on, eases into the newer and samples nothing across it', () => {
    // Level at 100 m/s and a fix every 5 s 3 s late (D 8.6 s), but none from 30 s to 60 s, while it flew at 110 m/s:
    // the fix at 60 s is 300 m further on than the one at 30 s carried on.
    const xAt = seconds => {
      if (seconds <= 30) return 100 * seconds;
      return seconds <= 60 ? 3_000 + 110 * (seconds - 30) : 6_300 + 100 * (seconds - 60);
    };
    const fixAt = seconds => {
      const [lon, lat] = lonLat([xAt(seconds), 0]);
      return { lon, lat, altM: 900, gsMs: 100, trackDeg: 90, vrateMs: 0, onGround: false, positionAt: s(seconds) };
    };
    const list = deliveries(fixAt, { toS: 90, everyS: 5, lagOf: () => 3 })
      .filter(item => !(item.fix.positionAt > s(30) && item.fix.positionAt < s(60)));
    let across = null;
    const { frames } = play(list, {
      toMs: s(95), stepMs: 50,
      onDeliver: (before, after, item) => { if (item.fix.positionAt === s(60)) across = { before, after }; },
    });
    expect(across.after.lags).toBe(across.before.lags);
    expect(across.after.delay).toEqual(across.before.delay);
    expect(across.after.delay.toS).toBeCloseTo(8.6, 9);
    expect(across.after.fixes.at(-1)).toMatchObject({ epoch: 0, seg: { kind: 'gap' } });
    const carried = drawn => haversineM(at(drawn), lonLat([100 * secondsOf(drawn.drawnAt), 0]));
    const real = drawn => haversineM(at(drawn), lonLat([xAt(secondsOf(drawn.drawnAt)), 0]));
    // Until the fix at 60 s arrives (at 63 s, τ 54.4 s) the one at 30 s is carried on, live for 15 s of τ, then «Sin
    // señal»: every limit comes D later.
    const waiting = frames.filter(frame => frame.t < s(63) && frame.drawn.drawnAt > s(30));
    expect(waiting.length).toBeGreaterThan(400);
    for (const { t, drawn } of waiting) {
      expect(carried(drawn), `${secondsOf(t)} s`).toBeLessThan(0.5);
      const silent = drawn.drawnAt > s(30 + TRACK_CONFIG.liveMaxAgeS);
      expect(drawn, `${secondsOf(t)} s`).toMatchObject(silent
        ? { mode: 'coast', statusKey: 'noSignal', ahead: true } : { mode: 'live', statusKey: null, ahead: true });
    }
    // From then on it is all known and live: carried on until fixBlendS before the newer fix, then eased onto it.
    const blendFromMs = s(60) - TRACK_CONFIG.fixBlendS * 1000;
    let longest = 0;
    let previous = null;
    let eased = 0;
    for (const { t, drawn } of frames.filter(frame => frame.t >= s(63) && frame.drawn.drawnAt <= s(90))) {
      expect(drawn, `${secondsOf(t)} s`).toMatchObject({ mode: 'live', statusKey: null, opacity: 1, trailEpoch: 0 });
      if (drawn.drawnAt <= blendFromMs) expect(carried(drawn), `${secondsOf(t)} s`).toBeLessThan(0.5);
      else if (drawn.drawnAt < s(60)) eased += 1;
      else expect(real(drawn), `${secondsOf(t)} s`).toBeLessThan(0.5);
      if (previous !== null) longest = Math.max(longest, haversineM(at(previous), at(drawn)));
      previous = drawn;
    }
    // Some thirty 50 ms frames over the 1.5 s of τ.
    expect(eased).toBeGreaterThanOrEqual(28);
    // The 300 m are made up in 1.5 s of τ: at most 5 m plus 20 m in a 50 ms frame, never a jump.
    expect(longest).toBeLessThan(26);
  });

  it('a new aircraft\'s short trail seeds its history: drawn where it was, not waiting at its first fix', () => {
    const fix = taxiFix(16);
    const trail = [0, 4, 8, 12].map(seconds => {
      const point = taxiFix(seconds);
      return { at: point.positionAt, lon: point.lon, lat: point.lat, altM: point.altM, onGround: true };
    });
    const seeded = reduceTrack(createTrack({ id: 'h:5d6e7f' }), { type: 'fix', fix: { ...fix, trail }, atMs: s(19) }, PLAY);
    expect(seeded.fixes.map(item => item.positionAt)).toEqual([0, 4, 8, 12, 16].map(s));
    expect(seeded.fixes.slice(0, 4).every(item => item.seeded === true && item.gsMs > 0)).toBe(true);
    expect(seeded.lastFix).toBe(seeded.fixes.at(-1));
    // Its first fix came 3 s late: D is 3 + 3 s, plus the margin, so τ is 12.4 s, between the trail's last point and it.
    const drawn = renderTrack(seeded, s(19), PLAY);
    expect(drawn).toMatchObject({ drawnAt: s(12.4), delayS: 6.6, ahead: false, ageS: 3 });
    expect(haversineM(at(drawn), lonLat(taxiTruth(12.4).xy))).toBeLessThan(0.5);
    // Without its trail it waits at its fix on the ground (nothing is carried back there) until τ reaches it.
    const bare = reduceTrack(createTrack({ id: 'h:5d6e7f' }), { type: 'fix', fix, atMs: s(19) }, PLAY);
    expect(bare.fixes).toHaveLength(1);
    expect(haversineM(at(renderTrack(bare, s(19), PLAY)), at(fix))).toBeLessThan(1e-6);
    // In the air it is carried back along its track.
    const air = airFix(40);
    const flying = reduceTrack(createTrack({ id: 'h:8e9f0a' }), { type: 'fix', fix: air, atMs: s(43) }, PLAY);
    const back = renderTrack(flying, s(43), PLAY);
    expect(back.drawnAt).toBe(s(36.4));
    expect(haversineM(at(back), at(air))).toBeCloseTo(AIR_MS * 3.6, 3);
  });

  it('every limit comes D later: live, coast, no signal and the drop at the instant drawn; the age stays the fix\'s', () => {
    const fix = airFix(0, { turnDegS: 0, trackDeg: 90 });
    const track = reduceTrack(createTrack({ id: 'h:0b1c2d' }), { type: 'fix', fix: { ...fix }, atMs: s(3) }, PLAY);
    const delayS = track.delay.toS;
    expect(delayS).toBeCloseTo(6.6, 9);
    expect(trackMode(track, s(15 + delayS) - 1, PLAY)).toBe('live');
    expect(trackMode(track, s(15 + delayS) + 10, PLAY)).toBe('coast');
    expect(trackMode(track, s(60 + delayS) + 10, PLAY)).toBe('estimate');
    const silent = renderTrack(track, s(30 + delayS), PLAY);
    expect(silent).toMatchObject({ mode: 'coast', statusKey: 'noSignal', ageS: 30 + delayS, ahead: true });
    expect(renderTrack(track, s(10 + delayS), PLAY)).toMatchObject({ mode: 'live', statusKey: null, ageS: 10 + delayS });
    expect(reduceTrack(track, { type: 'tick', tMs: s(120 + delayS) - 1 }, PLAY).dropped).toBe(false);
    expect(reduceTrack(track, { type: 'tick', tMs: s(120 + delayS) }, PLAY).dropped).toBe(true);
    // Without playback the same track is drawn at the render clock's instant.
    expect(drawnInstant(track, s(10), TRACK_CONFIG)).toBe(s(10));
    expect(renderTrack(track, s(10), TRACK_CONFIG)).toMatchObject({ drawnAt: s(10), delayS: 0, ageS: 10, mode: 'live' });
  });

  it('the class floor keeps airfield neighbours equally late; the whole circle is capped in the air, not on the ground', () => {
    const fake = (cls, needS, dropped = false) => ({ dropped, delay: { cls, needS } });
    expect(delayFloorS([])).toBeNull();
    expect(delayFloorS([fake('circle', 20)])).toBeNull();
    // The 75th percentile of the airfield aircraft's own D, the dropped and the circle's left out.
    expect(delayFloorS([fake('airfield', 6), fake('airfield', 7), fake('airfield', 9), fake('circle', 20)])).toBeCloseTo(8, 9);
    expect(delayFloorS(new Map([['a', fake('airfield', 6.6)], ['b', fake('airfield', 30, true)]]).values())).toBe(6.6);
    // A taxi read every 2 s, 3 s late: an airfield aircraft asking for 5.6 s.
    const airfield = list => play(list, { toMs: s(44) });
    const taxi = deliveries(taxiFix, { toS: 40, lagOf: () => 3 });
    expect(airfield(taxi).track.delay).toMatchObject({ cls: 'airfield', needS: 5.6, toS: 5.6 });
    // With its neighbours' floor of 8 s it goes as late as they do; a floor below its own D changes nothing.
    expect(play(taxi, { toMs: s(44), floorS: 8 }).track.delay).toMatchObject({ cls: 'airfield', needS: 5.6, toS: 8 });
    expect(play(taxi, { toMs: s(44), floorS: 4 }).track.delay).toMatchObject({ toS: 5.6 });
    // The whole circle, a fix every 10 s and 4.5 to 10 s late, asks for 20.6 s: 12 s at most in the air, whatever the
    // floor; on the ground as much as it needs.
    const circle = fixAt => deliveries(fixAt, { toS: 200, everyS: 10, lagOf: index => CIRCLE_LAGS[index % 5] });
    const flying = play(circle(airFix), { toMs: s(215), stepMs: 100, floorS: 8 });
    expect(flying.track.delay).toMatchObject({ cls: 'circle', needS: 20.6, toS: PLAYBACK.airCapS });
    const rolling = play(circle(seconds => {
      const [lon, lat] = lonLat([5 * seconds, 0]);
      return { lon, lat, altM: 12, gsMs: 5, trackDeg: 90, vrateMs: 0, onGround: true, positionAt: s(seconds) };
    }), { toMs: s(215), stepMs: 100 });
    expect(rolling.track.delay).toMatchObject({ cls: 'circle', needS: 20.6, toS: 20.6 });
    // Capped, the airborne one runs on beyond its newest fix between two of them, smoothly and close to where it flew.
    let worst = 0;
    let longest = 0;
    let previous = null;
    for (const { t, drawn } of flying.frames.filter(frame => frame.t >= s(60) && frame.drawn.drawnAt <= s(200))) {
      worst = Math.max(worst, haversineM(at(drawn), lonLat(airTruth(secondsOf(drawn.drawnAt)).xy)));
      if (previous !== null) longest = Math.max(longest, haversineM(at(previous.drawn), at(drawn)) / ((t - previous.t) / 1000));
      previous = { t, drawn };
    }
    expect(worst).toBeLessThan(30);
    expect(longest).toBeLessThan(AIR_MS * 1.2);
    expect(flying.frames.some(frame => frame.drawn.ahead)).toBe(true);
  });

  it('a flight drawn from its plan stays in real time; its first fix eases D up from 0, never back', () => {
    // An arrival on its approach drawn from its plan alone: east at 80 m/s and 900 m from 0 s.
    const leg = moveLeg({
      phase: 'approach', path: [lonLat([0, 0]), lonLat([20_000, 0])], v0: 80, v1: 80, alt0: 900, alt1: 900, part: 'air',
    });
    const plan = assembleTrajectory({ kind: 'arrival', parts: [{ startMs: s(0), legs: [leg] }] });
    const planned = reduceTrack(createTrack({ id: 'f:p:7', kind: 'aviam' }), { type: 'plan', trajectory: plan, atMs: s(0) }, PLAY);
    const byPlan = renderTrack(planned, s(10), PLAY);
    expect(byPlan).toMatchObject({ drawnAt: s(10), delayS: 0, ahead: false, quality: 'estimated' });
    const legacy = renderTrack(planned, s(10), TRACK_CONFIG);
    expect(haversineM(at(byPlan), at(legacy))).toBe(0);
    // Its fixes, where the plan has it, every 5 s and 3 s late.
    const fixAt = seconds => {
      const [lon, lat] = lonLat([80 * seconds, 0]);
      return { lon, lat, altM: 900, gsMs: 80, trackDeg: 90, vrateMs: 0, onGround: false, positionAt: s(seconds) };
    };
    let first = null;
    const { frames } = play(deliveries(fixAt, { fromS: 10, toS: 120, everyS: 5, lagOf: () => 3 }), {
      fromMs: s(5), toMs: s(125), stepMs: 20, track: planned,
      onDeliver: (before, after) => { if (before.lastFix === null) first = after; },
    });
    expect(first.delay).toMatchObject({ fromS: 0, startMs: s(13), toS: 6.6 });
    for (let index = 1; index < frames.length; index += 1) {
      const [a, b] = [frames[index - 1], frames[index]];
      expect(b.drawn.drawnAt, `${secondsOf(b.t)} s`).toBeGreaterThan(a.drawn.drawnAt);
      // Never back, never faster than the aircraft flies (nor slower than the ramp lets τ run).
      const metres = haversineM(at(a.drawn), at(b.drawn));
      expect(metres).toBeGreaterThan(80 * 0.02 * (1 - PLAYBACK.upRate) - 1e-6);
      expect(metres).toBeLessThan(80 * 0.02 * 1.05);
      const [ax] = xyOf(a.drawn);
      const [bx] = xyOf(b.drawn);
      expect(bx).toBeGreaterThan(ax);
    }
    expect(frames.find(frame => frame.t === s(12)).drawn.delayS).toBe(0);
    // Then a fix every 5 s, 3 s late: 8 s, plus the margin.
    expect(frames.at(-1).drawn.delayS).toBeCloseTo(8.6, 9);
  });

  it('pure: a render is a function of the track and the instant (what sampleAhead draws is what sample will)', () => {
    const { frames } = play(deliveries(taxiFix, { toS: 60 }), { toMs: s(66), stepMs: 100 });
    for (const { t, track } of frames.filter((_, index) => index % 7 === 0)) {
      expect(Object.isFrozen(track) && Object.isFrozen(track.fixes) && Object.isFrozen(track.lags)).toBe(true);
      expect(Object.isFrozen(track.delay)).toBe(true);
      for (const fix of track.fixes) expect(Object.isFrozen(fix) && (fix.seg === null || Object.isFrozen(fix.seg))).toBe(true);
      const drawn = renderTrack(track, t, PLAY);
      expect(Object.isFrozen(drawn)).toBe(true);
      expect(renderTrack(track, t, PLAY)).toEqual(drawn);
      // Ahead of the clock without a tick (sampleAhead) it draws what the frames will after theirs (sample).
      for (const aheadMs of [100, 1_000, 5_000]) {
        const ticked = reduceTrack(track, { type: 'tick', tMs: t + aheadMs }, PLAY);
        expect(renderTrack(track, t + aheadMs, PLAY)).toEqual(renderTrack(ticked, t + aheadMs, PLAY));
      }
    }
  });
});
