import { describe, expect, it } from 'vitest';
import {
  ATTITUDE, DRIVERS, DRIVERS_REST, G, bankFor, createAttitudeTracker, driverTargets, driversMoving, gearDown,
  heightAboveField, lightsFor, partsAt, phaseLightsFor, shownDrivers, targetAttitude,
} from './attitude';

// The attitude of a 3D aircraft from real data (CN-30): height over the field, pitch, bank, gear and lights, eased.
const FIELD_M = 14.3;
const KT = 0.514444;
const FPM = 0.00508;

describe('attitude of a 3D aircraft (CN-30)', () => {
  it('stands on the runway on the ground and never sinks below the field', () => {
    expect(heightAboveField({ altM: 300, onGround: true, fieldElevationM: FIELD_M })).toBe(0);
    expect(heightAboveField({ altM: FIELD_M - 20, onGround: false, fieldElevationM: FIELD_M })).toBe(0);
    expect(heightAboveField({ altM: FIELD_M + 150, onGround: false, fieldElevationM: FIELD_M })).toBeCloseTo(150, 6);
    expect(heightAboveField({ altM: null, onGround: false })).toBeNull();
    expect(heightAboveField({ altM: null, onGround: true })).toBe(0);
  });

  it('banks as a coordinated turn, within ±30°, and not on the ground or slow', () => {
    // A standard rate turn (3 °/s) at 250 kt: atan(v·ω/g) ≈ 35°, held at 30°; at 140 kt about 20.8°.
    expect(bankFor(250 * KT, 3)).toBe(ATTITUDE.maxBankDeg);
    const v = 140 * KT;
    expect(bankFor(v, 3)).toBeCloseTo((Math.atan((v * 3 * Math.PI) / 180 / G) * 180) / Math.PI, 6);
    expect(bankFor(v, 3)).toBeCloseTo(20.8, 0);
    expect(bankFor(v, -1.5)).toBeLessThan(0);
    expect(bankFor(20, 5)).toBe(0);
    expect(targetAttitude({ onGround: true, gsMs: 10, turnDegS: 10 }).bankDeg).toBe(0);
  });

  it('pitches for each phase: approach slightly nose up, climb 8–15°, a flare and a rotation', () => {
    // Approach on the 3° glide path at 140 kt (about 740 ft/min down): nose 1–4° up.
    const approach = targetAttitude({ heightM: 400, gsMs: 140 * KT, vrateMs: -740 * FPM });
    expect(approach.pitchDeg).toBeGreaterThan(1);
    expect(approach.pitchDeg).toBeLessThan(4);
    // Initial climb at 160 kt and 2 500 ft/min: 10–15°.
    const climb = targetAttitude({ heightM: 600, gsMs: 160 * KT, vrateMs: 2500 * FPM });
    expect(climb.pitchDeg).toBeGreaterThan(8);
    expect(climb.pitchDeg).toBeLessThan(15);
    // Cruise level: a little nose up.
    const cruise = targetAttitude({ heightM: 10_000, gsMs: 460 * KT, vrateMs: 0 });
    expect(cruise.pitchDeg).toBeCloseTo(ATTITUDE.bodyAngleDeg.cruise, 6);
    // The flare, a few metres over the runway: more nose up than on the approach.
    const flare = targetAttitude({ heightM: 4, gsMs: 135 * KT, vrateMs: -300 * FPM });
    expect(flare.pitchDeg).toBeGreaterThan(approach.pitchDeg + 2);
    // The take-off roll rotates from 60 m/s, up to 8.5°; a landing roll stays level.
    expect(targetAttitude({ onGround: true, gsMs: 50, phase: 'takeoff' }).pitchDeg).toBe(0);
    expect(targetAttitude({ onGround: true, gsMs: 66, phase: 'takeoff' }).pitchDeg).toBeCloseTo(4.25, 6);
    expect(targetAttitude({ onGround: true, gsMs: 80, accelMs2: 2 }).pitchDeg).toBe(ATTITUDE.rotateDeg);
    expect(targetAttitude({ onGround: true, gsMs: 70, accelMs2: -2 }).pitchDeg).toBe(0);
    // Never beyond its limits.
    expect(targetAttitude({ heightM: 3000, gsMs: 100, vrateMs: 60 }).pitchDeg).toBe(ATTITUDE.maxPitchDeg);
    expect(targetAttitude({ heightM: 3000, gsMs: 100, vrateMs: -60 }).pitchDeg).toBe(ATTITUDE.minPitchDeg);
  });

  it('shows the gear on the ground and on an approach below 2 000 ft, and retracts it after the lift-off', () => {
    expect(gearDown({ onGround: true })).toBe(true);
    expect(gearDown({ heightM: 500, vrateMs: -4 })).toBe(true);
    expect(gearDown({ heightM: 700, vrateMs: -4 })).toBe(false);
    expect(gearDown({ heightM: 15, vrateMs: 10, phase: 'takeoff' })).toBe(true);
    expect(gearDown({ heightM: 40, vrateMs: 10 })).toBe(false);
    expect(gearDown({ heightM: 300, vrateMs: 0, phase: 'climb' })).toBe(false);
    expect(gearDown({ heightM: null })).toBe(false);
  });

  it('turns off the beacon of a parked aircraft and the strobes on the ground at low speed', () => {
    expect(lightsFor({ onGround: true, gsMs: 0, onStand: true })).toEqual({ nav: true, beacon: false, strobes: false });
    expect(lightsFor({ onGround: true, gsMs: 8 })).toEqual({ nav: true, beacon: true, strobes: false });
    expect(lightsFor({ onGround: true, gsMs: 60 })).toMatchObject({ strobes: true });
    expect(lightsFor({ onGround: false, gsMs: 80 })).toEqual({ nav: true, beacon: true, strobes: true });
  });

  it('eases pitch and bank over time and reads the turn from the track when the motion gives none', () => {
    const tracker = createAttitudeTracker();
    const base = { altM: FIELD_M + 600, gsMs: 75, vrateMs: 0, onGround: false };
    const first = tracker.update('a', { ...base, trackDeg: 90 }, { nowMs: 0, fieldElevationM: FIELD_M });
    expect(first.bankDeg).toBe(0);
    // Turning right at 3 °/s: the bank grows toward the coordinated one, without jumping to it.
    let last = first;
    for (let step = 1; step <= 40; step += 1) {
      last = tracker.update('a', { ...base, trackDeg: 90 + 0.3 * step }, { nowMs: step * 100, fieldElevationM: FIELD_M });
      if (step === 1) expect(last.bankDeg).toBeLessThan(bankFor(75, 3) / 2);
    }
    expect(last.turnDegS).toBeGreaterThan(2);
    expect(last.bankDeg).toBeGreaterThan(0.6 * bankFor(75, 3));
    // A turn the motion gives (CN-18's turn rate) is taken as it is.
    const given = tracker.update('b', { ...base, trackDeg: 0, turnDegS: -2 }, { nowMs: 0, fieldElevationM: FIELD_M });
    expect(given.turnDegS).toBe(-2);
    expect(given.bankDeg).toBeLessThan(0);
    tracker.retain(new Set(['a']));
    expect(tracker.size()).toBe(1);
  });

  it('eases a jump of height out over half a second and lands on the runway, never under it', () => {
    const tracker = createAttitudeTracker();
    tracker.update('a', { altM: FIELD_M + 12, gsMs: 70, vrateMs: -2, onGround: false, trackDeg: 74 },
      { nowMs: 0, fieldElevationM: FIELD_M });
    // The touchdown is read: the wheels come down to the runway over a few tenths of a second.
    const touch = tracker.update('a', { altM: FIELD_M + 12, gsMs: 68, vrateMs: 0, onGround: true, trackDeg: 74 },
      { nowMs: 100, fieldElevationM: FIELD_M });
    expect(touch.heightM).toBeGreaterThan(0);
    expect(touch.heightM).toBeLessThan(12);
    let settled = touch;
    for (let step = 2; step <= 30; step += 1) {
      settled = tracker.update('a', { altM: FIELD_M + 12, gsMs: 60, vrateMs: 0, onGround: true, trackDeg: 74 },
        { nowMs: step * 100, fieldElevationM: FIELD_M });
      expect(settled.heightM).toBeGreaterThanOrEqual(0);
    }
    expect(settled.heightM).toBe(0);
    expect(settled.gearDown).toBe(true);
    // A steady descent predicts itself: the height shown is the aircraft's.
    const steady = createAttitudeTracker();
    for (let step = 0; step <= 10; step += 1) {
      const shown = steady.update('s', { altM: FIELD_M + 300 - 4 * step, gsMs: 70, vrateMs: -40, onGround: false },
        { nowMs: step * 100, fieldElevationM: FIELD_M });
      expect(shown.heightM).toBeCloseTo(300 - 4 * step, 1);
    }
    // In the air without an altitude: nothing to stand it on.
    expect(tracker.update('c', { altM: null, onGround: false }, { nowMs: 0 })).toBeNull();
  });
});

// Modelos 3D v2 (PR 4): the drivers of the moving parts, smooth curves over a whole take-off and a whole landing.
describe('the moving parts\' drivers (Modelos 3D v2, PR 4)', () => {
  // A timeline: `at(seconds)` gives the aircraft's state then; the tracker is fed at 2 Hz (the traffic's writes) and
  // the parts are read every frame (60 Hz) with partsAt, as the map does.
  function run(at, seconds, { jet = true, onStand = () => false } = {}) {
    const tracker = createAttitudeTracker();
    const frames = [];
    let drivers = null;
    let lights = null;
    for (let frame = 0; frame <= seconds * 60; frame += 1) {
      const t = frame / 60;
      if (frame % 30 === 0) {
        const answer = tracker.update('x', at(t), { nowMs: t * 1000, fieldElevationM: FIELD_M, onStand: onStand(t), jet });
        drivers = answer.drivers;
        lights = answer.lights;
      }
      frames.push({ t, parts: partsAt(drivers, t * 1000), lights });
    }
    return frames;
  }
  const maxStep = (frames, name) => Math.max(...frames.slice(1).map((f, i) => Math.abs(f.parts[name] - frames[i].parts[name])));
  const when = (frames, test) => frames.find(test)?.t ?? null;

  // Off the stand (0–20 s), taxi (20–80 s), the roll from 80 s at 2 m/s², the lift-off at 70 m/s, the climb at 12 m/s.
  const departure = t => {
    if (t < 20) return { altM: FIELD_M, gsMs: 0, vrateMs: 0, onGround: true, phase: t < 10 ? 'parked' : 'pushback' };
    if (t < 80) return { altM: FIELD_M, gsMs: 8, vrateMs: 0, onGround: true, phase: 'taxiOut' };
    const roll = Math.min(70, 8 + 2 * (t - 80));
    if (roll < 70) return { altM: FIELD_M, gsMs: roll, vrateMs: 0, onGround: true, phase: 'takeoff' };
    const lift = t - 111;
    return { altM: FIELD_M + 12 * lift, gsMs: 75, vrateMs: 12, onGround: false, phase: 'climb' };
  };

  it('a take-off: engines spool up, flaps 0.35 to taxi, the gear up after 25 m in some 9 s, the flaps in after 450 m', () => {
    const frames = run(departure, 170, { onStand: t => t < 10 });
    const start = frames[0].parts;
    expect(start).toEqual({ ...DRIVERS_REST });
    // Spin: starts when the beacon does (off the stand), reaches full in ~8 s, no jump.
    const spinning = when(frames, f => f.parts.spin > 0);
    expect(spinning).toBeGreaterThanOrEqual(10);
    expect(when(frames, f => f.parts.spin === 1) - spinning).toBeGreaterThan(7);
    // Flaps: 0.35 while it taxies to take off (smoothstep of the travel), reached within a few seconds.
    const taxiFlap = frames.find(f => f.t === 75).parts.flap;
    expect(taxiFlap).toBeCloseTo(shownDrivers({ flap: DRIVERS.takeoffFlap }).flap, 6);
    // Gear: down to 25 m (lift-off + ~2 s), then ~9 s of travel.
    const up0 = when(frames, f => f.parts.gear < 1);
    const up1 = when(frames, f => f.parts.gear === 0);
    expect(up0).toBeGreaterThan(111 + 25 / 12 - 0.6);
    expect(up1 - up0).toBeGreaterThan(8);
    expect(up1 - up0).toBeLessThan(10);
    // Flaps in after 450 m (lift-off + 37.5 s).
    expect(when(frames, f => f.t > 100 && f.parts.flap < 0.9 * taxiFlap)).toBeGreaterThan(111 + 450 / 12 - 1);
    expect(frames.at(-1).parts).toMatchObject({ gear: 0, flap: 0, spoiler: 0, reverser: 0, spin: 1 });
    // Smooth: no driver moves more than its rate in a frame (gear 1/9 s → ≤ 1.5 × 1/540 through the smoothstep).
    expect(maxStep(frames, 'gear')).toBeLessThan((1.5 / 9 / 60) + 1e-9);
    expect(maxStep(frames, 'spin')).toBeLessThan((1 / 8 / 60) + 1e-9);
    // Lights by phase: taxi light while it taxies, landing lights on the roll and in the climb, the cabin dimmed.
    expect(frames.find(f => f.t === 50).lights).toMatchObject({ taxi: true, landing: false, logo: true, cabin: true });
    expect(frames.find(f => f.t === 105).lights).toMatchObject({ taxi: false, landing: true, cabin: false });
    expect(frames.find(f => f.t === 5).lights).toMatchObject({ beacon: false, taxi: false, logo: false });
  });

  // Down a 3° approach from 1 800 m at 5 m/s, touchdown at 360 s at 70 m/s, the roll decelerates at 2.5 m/s² to 8 m/s,
  // taxi in, parked from 460 s.
  const arrival = t => {
    if (t < 360) return { altM: FIELD_M + 5 * (360 - t), gsMs: 70, vrateMs: -5, onGround: false, phase: 'approach' };
    const roll = 70 - 2.5 * (t - 360);
    if (roll > 8) return { altM: FIELD_M, gsMs: roll, vrateMs: 0, onGround: true, phase: 'landing' };
    if (t < 460) return { altM: FIELD_M, gsMs: 8, vrateMs: 0, onGround: true, phase: 'taxiIn' };
    return { altM: FIELD_M, gsMs: 0, vrateMs: 0, onGround: true, phase: 'parked' };
  };

  it('a landing: flaps 0.3, 0.6 and 1, the gear down below 610 m, spoilers and reversers on the roll, spool-down', () => {
    const frames = run(arrival, 520, { onStand: t => t >= 460 });
    expect(frames[0].parts).toMatchObject({ gear: 0, flap: 0, spin: 1 });
    // Flap stages by height: 1 500 m at 60 s, 900 m at 180 s, 450 m at 270 s.
    expect(frames.find(f => f.t === 170).parts.flap).toBeCloseTo(shownDrivers({ flap: 0.3 }).flap, 6);
    expect(frames.find(f => f.t === 260).parts.flap).toBeCloseTo(shownDrivers({ flap: 0.6 }).flap, 6);
    expect(frames.find(f => f.t === 350).parts.flap).toBe(1);
    // Gear: from 610 m (238 s), down in ~9 s.
    const down0 = when(frames, f => f.parts.gear > 0);
    expect(down0).toBeGreaterThan(237);
    expect(down0).toBeLessThan(239);
    expect(when(frames, f => f.parts.gear === 1) - down0).toBeGreaterThan(8);
    // Spoilers out at the touchdown, reversers only above 30 m/s (until 376 s), both in again at taxi speed.
    const spoilers = when(frames, f => f.parts.spoiler > 0.5);
    expect(spoilers).toBeGreaterThanOrEqual(360);
    expect(spoilers).toBeLessThan(362);
    expect(frames.find(f => f.t === 365).parts.reverser).toBeGreaterThan(0.9);
    expect(frames.find(f => f.t === 395).parts).toMatchObject({ reverser: 0, spoiler: 0 });
    expect(frames.find(f => f.t === 440).parts.flap).toBe(0);
    // Parked: the engines spool down over ~15 s, never a jump.
    expect(frames.find(f => f.t === 465).parts.spin).toBeGreaterThan(0);
    expect(frames.at(-1).parts).toEqual({ ...DRIVERS_REST });
    expect(maxStep(frames, 'spin')).toBeLessThan((1 / 8 / 60) + 1e-9);
    expect(maxStep(frames, 'flap')).toBeLessThan((1.5 / 12 / 60) + 1e-9);
    // Lights: landing lights below 3 000 m and on the roll, taxi light taxiing in, cabin lit again.
    expect(frames.find(f => f.t === 300).lights).toMatchObject({ landing: true, cabin: false, strobes: true });
    expect(frames.find(f => f.t === 450).lights).toMatchObject({ landing: false, taxi: true, cabin: true });
    expect(frames.at(-1).lights).toMatchObject({ beacon: false, taxi: false, logo: false });
  });

  it('keeps the reversers in on a turboprop, and says when a driver is still moving', () => {
    const frames = run(arrival, 380, { jet: false });
    expect(Math.max(...frames.map(f => f.parts.reverser))).toBe(0);
    expect(driverTargets({ heightM: 0, onGround: true, gsMs: 50, phase: 'landing', jet: true }).reverser).toBe(1);
    const tracker = createAttitudeTracker();
    tracker.update('a', departure(70), { nowMs: 0, fieldElevationM: FIELD_M });
    const lifted = tracker.update('a', departure(120), { nowMs: 1000, fieldElevationM: FIELD_M });
    expect(driversMoving(lifted.drivers, 1000)).toBe(true);
    expect(driversMoving(lifted.drivers, 1000 + 20_000)).toBe(false);
    expect(partsAt(null, 0)).toEqual({ ...DRIVERS_REST });
    expect(phaseLightsFor({ heightM: 10_000, gsMs: 230 })).toEqual({ landing: false, taxi: false, logo: false, cabin: true });
  });
});
