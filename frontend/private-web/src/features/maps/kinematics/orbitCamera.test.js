import { describe, expect, it } from 'vitest';
import { destinationPoint, initialBearing } from '../airport/geo.js';
import {
  CLOSE_CHASE, CLOSE_UP_ZOOM, ORBIT, ORBIT_AIR_CHASE_PITCH, ORBIT_AIR_PITCH, ORBIT_VIEWS, ORBIT_VIEW_NAMES, PUJ_TOWER,
  airPitchFloor, airPitchLift, closeChaseZoom, closestOrbitZoom, createOrbit, orbitAdvance, orbitAuto, orbitDistanceM,
  orbitDrag, orbitLift, orbitRotate, orbitTarget, orbitTilt, orbitWheel, orbitZoom, stepOrbitCamera, withAirPitchFloor,
  wrap360,
} from './orbitCamera.js';

// «Seguir en 3D» (CN-30): the orbit of the camera round the followed aircraft.
const angle = (a, b) => Math.abs(((b - a + 540) % 360) - 180);
const AIRCRAFT = Object.freeze({ lon: -68.37, lat: 18.57, altM: 14.3, onGround: true, trackDeg: 80 });

describe('orbit camera (CN-30)', () => {
  it('wraps the bearing through north both ways', () => {
    expect(wrap360(370)).toBe(10);
    expect(wrap360(-10)).toBe(350);
    let orbit = createOrbit('orbit', { trackDeg: 350 });
    orbit = orbitRotate(orbit, 20);
    expect(orbit.bearingDeg).toBeCloseTo(10, 9);
    orbit = orbitRotate(orbit, -30);
    expect(orbit.bearingDeg).toBeCloseTo(340, 9);
    // Twenty-four steps of 15°: a full turn, where it started.
    let turned = createOrbit('chase');
    for (let step = 0; step < 24; step += 1) turned = orbitRotate(turned, ORBIT.rotateStepDeg);
    expect(turned.offsetDeg).toBeCloseTo(0, 9);
    // MapLibre's bearing stays in (−180, 180].
    const target = orbitTarget(orbitRotate(createOrbit('chase'), 200), AIRCRAFT);
    expect(target.bearing).toBeGreaterThan(-180);
    expect(target.bearing).toBeLessThanOrEqual(180);
  });

  it('clamps the tilt to 0–85° and the zoom to its limits', () => {
    let orbit = createOrbit('chase');
    orbit = orbitTilt(orbit, 100);
    expect(orbit.pitch).toBe(ORBIT.maxPitch);
    orbit = orbitTilt(orbit, -200);
    expect(orbit.pitch).toBe(ORBIT.minPitch);
    expect(orbitZoom(orbit, 10).zoom).toBe(ORBIT.maxZoom);
    expect(orbitZoom(orbit, -10).zoom).toBe(ORBIT.minZoom);
    expect(orbitWheel(createOrbit('chase'), -100).zoom).toBeGreaterThan(ORBIT_VIEWS.chase.zoom);
    // A drag up tilts towards the horizon; to the right it turns the camera round the aircraft.
    const dragged = orbitDrag(createOrbit('orbit'), 100, -40);
    expect(dragged.pitch).toBeGreaterThan(ORBIT_VIEWS.orbit.pitch);
    expect(angle(dragged.bearingDeg, createOrbit('orbit').bearingDeg)).toBeCloseTo(100 * ORBIT.dragDegPerPx, 6);
  });

  it('keeps a relative offset with the aircraft as it turns, and an absolute bearing in «Órbita libre»', () => {
    const left = orbitRotate(createOrbit('chase'), 90);
    const absolute = createOrbit('orbit', { trackDeg: 80 });
    for (const trackDeg of [80, 120, 200, 300, 10]) {
      const aircraft = { ...AIRCRAFT, trackDeg };
      // On its left whatever its heading.
      expect(angle(orbitTarget(left, aircraft).bearing, trackDeg + 90)).toBeLessThan(1e-9);
      // Where the person put it, whatever the aircraft does.
      expect(angle(orbitTarget(absolute, aircraft).bearing, 80)).toBeLessThan(1e-9);
    }
    // Chase is behind it, looking along its track; the side view 90° to its left.
    expect(angle(orbitTarget(createOrbit('chase'), AIRCRAFT).bearing, 80)).toBeLessThan(1e-9);
    expect(angle(orbitTarget(createOrbit('side'), AIRCRAFT).bearing, 170)).toBeLessThan(1e-9);
  });

  it('looks from the tower at the aircraft, and pivots on the aircraft at its height above the field', () => {
    const tower = createOrbit('tower');
    const out = { ...AIRCRAFT, ...Object.fromEntries([['lon', destinationPoint(PUJ_TOWER.point, 200, 1500)[0]],
      ['lat', destinationPoint(PUJ_TOWER.point, 200, 1500)[1]]]) };
    const target = orbitTarget(tower, out, { fieldElevationM: 14.3 });
    expect(angle(target.bearing, initialBearing(PUJ_TOWER.point, [out.lon, out.lat]))).toBeLessThan(1e-6);
    expect(target.pitch).toBeGreaterThanOrEqual(20);
    expect(target.pitch).toBeLessThanOrEqual(ORBIT_VIEWS.tower.pitch);
    // On the ground the pivot is on the ground; in the air at its height above the field.
    expect(target.elevation).toBe(0);
    const flying = orbitTarget(createOrbit('chase'), { ...AIRCRAFT, onGround: false, altM: 314.3 }, { fieldElevationM: 14.3 });
    expect(flying.elevation).toBeCloseTo(300, 9);
    expect(orbitTarget(createOrbit('chase'), { ...AIRCRAFT, onGround: false, altM: 5 }, { fieldElevationM: 14.3 }).elevation).toBe(0);
    // Turning from the tower view orbits freely from there.
    expect(orbitRotate(tower, 15)).toMatchObject({ mode: 'absolute', view: 'orbit' });
  });

  it('eases the camera without overshoot, the short way, and holds and auto-turns by the time', () => {
    const target = orbitTarget(createOrbit('chase'), { ...AIRCRAFT, trackDeg: 10 });
    let camera = { center: target.center, zoom: 15, pitch: 30, bearing: -170 };
    let previousGap = angle(camera.bearing, target.bearing);
    for (let frame = 0; frame < 120; frame += 1) {
      camera = stepOrbitCamera(camera, target, 1 / 60);
      const gap = angle(camera.bearing, target.bearing);
      expect(gap).toBeLessThanOrEqual(previousGap + 1e-9);
      expect(camera.zoom).toBeLessThanOrEqual(target.zoom + 1e-9);
      previousGap = gap;
    }
    expect(previousGap).toBeLessThan(0.5);
    // Two half steps land where one step does.
    const start = { center: target.center, zoom: 15, pitch: 30, bearing: 0 };
    const one = stepOrbitCamera(start, target, 0.1);
    const two = stepOrbitCamera(stepOrbitCamera(start, target, 0.05), target, 0.05);
    expect(two.zoom).toBeCloseTo(one.zoom, 9);
    // Held «girar a la derecha» for a second: 45°; auto-turn: 8° a second.
    expect(orbitAdvance(createOrbit('orbit'), 0.25, { rotate: 1 }).bearingDeg).toBeCloseTo(createOrbit('orbit').bearingDeg + 45 / 4, 9);
    expect(orbitAdvance(orbitAuto(createOrbit('orbit'), true), 0.25).bearingDeg).toBeCloseTo(2, 9);
    expect(orbitAdvance(createOrbit('orbit'), 0.25, { tilt: 1 }).pitch).toBeCloseTo(ORBIT_VIEWS.orbit.pitch + 7.5, 9);
  });
});

describe('«Muy cerca» and the ultra zoom (M4)', () => {
  // The metres from MapLibre's camera to the pivot at `zoom` (1.5 heights of the map, 512 px tiles).
  const cameraDistanceM = (zoom, { latDeg = AIRCRAFT.lat, heightPx = 800 } = {}) =>
    (1.5 * heightPx * (40_075_016.686 / 512) * Math.cos((latDeg * Math.PI) / 180)) / 2 ** zoom;

  it('reaches zoom 22 and offers «Muy cerca» right after «Persecución»', () => {
    expect(ORBIT.maxZoom).toBe(22);
    expect(CLOSE_UP_ZOOM).toBe(19.5);
    expect(ORBIT_VIEW_NAMES).toEqual(['chase', 'close', 'side', 'top', 'tower', 'orbit']);
    expect(Object.keys(ORBIT_VIEWS).sort()).toEqual([...ORBIT_VIEW_NAMES].sort());
    expect(orbitZoom(createOrbit('close'), 10).zoom).toBe(22);
    // Close behind the tail and a little above it, on the aircraft's track.
    const close = createOrbit('close', { trackDeg: 80 });
    expect(close).toMatchObject({ view: 'close', mode: 'relative', offsetDeg: 0 });
    expect(close.pitch).toBeGreaterThan(ORBIT_VIEWS.chase.pitch);
    expect(close.zoom).toBeGreaterThan(CLOSE_UP_ZOOM);
    expect(angle(orbitTarget(close, AIRCRAFT).bearing, 80)).toBeLessThan(1e-9);
  });

  it("stands 25–40 m behind the tail by the type's length, within the orbit's zoom", () => {
    const behindTailM = (lengthM, options = {}) => {
      const zoom = closeChaseZoom({ lengthM, latDeg: AIRCRAFT.lat, viewportHeightPx: options.heightPx ?? 800 });
      return cameraDistanceM(zoom, options) - lengthM / 2;
    };
    // An A320 (37.6 m): 0.7 lengths, about 26 m; a B747 (70.7 m) is held at 40 m; a light aircraft (8 m) at 25 m.
    expect(behindTailM(37.6)).toBeCloseTo(37.6 * CLOSE_CHASE.behindTailFactor, 6);
    expect(behindTailM(70.7)).toBeCloseTo(CLOSE_CHASE.maxBehindTailM, 6);
    expect(behindTailM(8.3)).toBeCloseTo(CLOSE_CHASE.minBehindTailM, 6);
    // The same distance on a taller map.
    expect(behindTailM(37.6, { heightPx: 1200 })).toBeCloseTo(37.6 * CLOSE_CHASE.behindTailFactor, 6);
    // A longer aircraft: a wider view; unknown length and screen: the 38 m airliner on 800 px, the view's own zoom.
    expect(closeChaseZoom({ lengthM: 70.7, latDeg: AIRCRAFT.lat })).toBeLessThan(closeChaseZoom({ lengthM: 37.6,
      latDeg: AIRCRAFT.lat }));
    expect(closeChaseZoom({ latDeg: AIRCRAFT.lat })).toBeCloseTo(ORBIT_VIEWS.close.zoom, 1);
    expect(closeChaseZoom({ lengthM: -1, latDeg: Number.NaN, viewportHeightPx: 0 }))
      .toBe(closeChaseZoom({ latDeg: 0 }));
    // Never past the orbit's limits.
    expect(closeChaseZoom({ lengthM: 0.01, viewportHeightPx: 4000 })).toBe(ORBIT.maxZoom);
    expect(closeChaseZoom({ lengthM: 1e7 })).toBe(ORBIT.minZoom);
  });

  it('closestOrbitZoom keeps the camera out of the model, nearer than «Muy cerca» and within 22 (M4)', () => {
    const clearanceM = (lengthM, heightPx = 800) => cameraDistanceM(closestOrbitZoom({ lengthM, latDeg: AIRCRAFT.lat,
      viewportHeightPx: heightPx }), { heightPx }) - lengthM / 2;
    for (const lengthM of [27.2, 37.6, 56.7, 70.7]) {
      expect(clearanceM(lengthM), String(lengthM)).toBeCloseTo(CLOSE_CHASE.clearanceM, 6);
      const sizing = { lengthM, latDeg: AIRCRAFT.lat };
      expect(closestOrbitZoom(sizing)).toBeGreaterThan(closeChaseZoom(sizing));
      expect(closestOrbitZoom(sizing)).toBeLessThanOrEqual(ORBIT.maxZoom);
    }
    // A short map would put MapLibre's camera inside an A320 at zoom 22; a tall one lets it nearer in zoom.
    expect(closestOrbitZoom({ lengthM: 37.6, latDeg: AIRCRAFT.lat, viewportHeightPx: 500 })).toBeLessThan(22);
    expect(closestOrbitZoom({ lengthM: 37.6, latDeg: AIRCRAFT.lat, viewportHeightPx: 1200 }))
      .toBeGreaterThan(closestOrbitZoom({ lengthM: 37.6, latDeg: AIRCRAFT.lat }));
    // A light aircraft is far enough at the map's own limit.
    expect(closestOrbitZoom({ lengthM: 8.3, latDeg: AIRCRAFT.lat })).toBe(ORBIT.maxZoom);
    expect(closestOrbitZoom({})).toBe(closestOrbitZoom({ lengthM: CLOSE_CHASE.lengthM }));
  });

  it("createOrbit takes a given zoom within the limits, and keeps the view's own without one", () => {
    expect(createOrbit('close', { zoom: 21.3 }).zoom).toBe(21.3);
    expect(createOrbit('close', { zoom: 30 }).zoom).toBe(ORBIT.maxZoom);
    expect(createOrbit('close', { zoom: 3 }).zoom).toBe(ORBIT.minZoom);
    expect(createOrbit('close', { zoom: Number.NaN }).zoom).toBe(ORBIT_VIEWS.close.zoom);
    expect(createOrbit('chase').zoom).toBe(ORBIT_VIEWS.chase.zoom);
  });
  it('tilts «Persecución», «Lateral» and «Muy cerca» to the horizon in the air, by the height (QA-CAMARA-CRUCERO)', () => {
    // On the ground, up to 300 m and for the other views: the presets as they are.
    for (const view of ORBIT_VIEW_NAMES) {
      expect(airPitchLift(view, 0), view).toBe(0);
      expect(airPitchLift(view, ORBIT_AIR_CHASE_PITCH.fromM), view).toBe(0);
    }
    for (const view of ['top', 'tower', 'orbit', 'nowhere']) expect(airPitchLift(view, 10_000), view).toBe(0);
    expect(airPitchLift('chase', Number.NaN)).toBe(0);
    // From 1500 m the whole tilt, in proportion between, never past it.
    for (const view of ['chase', 'side', 'close']) {
      const full = ORBIT_AIR_CHASE_PITCH.views[view] - ORBIT_VIEWS[view].pitch;
      expect(full, view).toBeGreaterThan(0);
      expect(airPitchLift(view, ORBIT_AIR_CHASE_PITCH.fullM), view).toBeCloseTo(full, 9);
      expect(airPitchLift(view, 10_363), view).toBeCloseTo(full, 9);
      expect(airPitchLift(view, (ORBIT_AIR_CHASE_PITCH.fromM + ORBIT_AIR_CHASE_PITCH.fullM) / 2), view).toBeCloseTo(full / 2, 9);
    }
    // At FL340 over the sea: 82°, 84° and 80°, so MapLibre's horizon (0.85 · tan(90° − pitch) camera distances of 1.5
    // map heights above the centre) sits in the upper third of the map, under its top tenth's panels.
    const cruise = { ...AIRCRAFT, onGround: false, altM: 10_363 };
    const horizonFromTop = pitch => 0.5 - 0.85 * 1.5 * Math.tan(((90 - pitch) * Math.PI) / 180);
    for (const [view, pitch] of [['chase', 82], ['side', 84], ['close', 80]]) {
      const target = orbitTarget(createOrbit(view), cruise);
      expect(target.pitch, view).toBeCloseTo(pitch, 9);
      expect(horizonFromTop(target.pitch), view).toBeGreaterThan(0.25);
      expect(horizonFromTop(target.pitch), view).toBeLessThan(0.4);
    }
    expect(horizonFromTop(ORBIT_VIEWS.chase.pitch)).toBeLessThan(0.1);
    // The same aircraft taxiing, parked or just off the runway: the presets.
    expect(orbitTarget(createOrbit('chase'), { ...cruise, onGround: true }).pitch).toBe(ORBIT_VIEWS.chase.pitch);
    expect(orbitTarget(createOrbit('chase'), { ...cruise, altM: 200 }).pitch).toBe(ORBIT_VIEWS.chase.pitch);
    expect(orbitTarget(createOrbit('close'), cruise, { heightM: 120 }).pitch).toBe(ORBIT_VIEWS.close.pitch);
    // «Desde arriba» and the tower keep theirs at cruise; a turned chase still lifts; a tilt of the person moves with
    // it, within 85°.
    expect(orbitTarget(createOrbit('top'), cruise).pitch).toBe(0);
    expect(orbitTarget(createOrbit('orbit'), cruise).pitch).toBe(ORBIT_VIEWS.orbit.pitch);
    expect(orbitTarget(orbitRotate(createOrbit('chase'), 45), cruise).pitch).toBeCloseTo(82, 9);
    expect(orbitTarget(orbitTilt(createOrbit('chase'), -20), cruise).pitch).toBeCloseTo(62, 9);
    expect(orbitTarget(orbitTilt(createOrbit('side'), 10), cruise).pitch).toBe(ORBIT.maxPitch);
  });

  it('clamps the tilt of the person to what they see in the air, so a tilt back moves the camera at once', () => {
    const cruise = { ...AIRCRAFT, onGround: false, altM: 10_363 };
    // «Persecución» at FL340: 82° seen, the orbit's own 72° plus the 10° the target hands back to it.
    let orbit = createOrbit('chase');
    const first = orbitTarget(orbit, cruise);
    expect(first.liftDeg).toBeCloseTo(10, 9);
    orbit = orbitLift(orbit, first.liftDeg);
    expect(orbitLift(orbit, first.liftDeg)).toBe(orbit);
    // Up twice: 85° seen, the orbit's own tilt stops at 75°; down once: 75° seen, not stuck at 85°.
    orbit = orbitTilt(orbitTilt(orbit, ORBIT.tiltStepDeg), ORBIT.tiltStepDeg);
    expect(orbit.pitch).toBeCloseTo(ORBIT.maxPitch - 10, 9);
    expect(orbitTarget(orbit, cruise).pitch).toBe(ORBIT.maxPitch);
    orbit = orbitTilt(orbit, -ORBIT.tiltStepDeg);
    expect(orbitTarget(orbit, cruise).pitch).toBeCloseTo(75, 9);
    expect(orbitTarget(orbit, cruise).pitch).toBeLessThan(ORBIT.maxPitch);
    // A held tilt stops at the same top; a lift that grew after the tilt starts the next tilt back from what is seen.
    const held = orbitAdvance(orbitLift(createOrbit('side'), 6), 0.25, { tilt: 1 });
    expect(held.pitch).toBeLessThanOrEqual(ORBIT.maxPitch - 6 + 1e-9);
    const grown = orbitLift(Object.freeze({ ...createOrbit('chase'), pitch: 85 }), 10);
    expect(orbitTarget(orbitTilt(grown, -ORBIT.tiltStepDeg), cruise).pitch).toBeCloseTo(75, 9);
    // On the ground (no lift) the tilt keeps its 0–85°.
    expect(orbitTarget(createOrbit('chase'), AIRCRAFT).liftDeg).toBe(0);
    expect(orbitTilt(orbitLift(createOrbit('chase'), 0), 30).pitch).toBe(ORBIT.maxPitch);
  });
});

describe('the orbit in the air keeps MapLibre on its variable tile zoom (SEG-01)', () => {
  // MapLibre 6.16 gives every tile the centre's zoom at a pitch at or under 78.5° − fov / 2 (fov 36.87°), at most 60°.
  const MAX_CONSTANT_ZOOM_PITCH = Math.min(60, 78.5 - 36.87 / 2);
  const FL340_M = 34_000 * 0.3048 - 14;
  const CRUISE = Object.freeze({ lon: -68.9, lat: 18.6, altM: 34_000 * 0.3048, onGround: false, trackDeg: 260 });
  const sizing = Object.freeze({ latDeg: CRUISE.lat, viewportHeightPx: 1080 });

  it("orbitDistanceM is MapLibre's 1.5 map heights from the pivot, halved by each zoom level", () => {
    expect(orbitDistanceM({ zoom: 17.8, latDeg: CRUISE.lat })).toBeCloseTo(
      (1.5 * 800 * (40_075_016.686 / 512) * Math.cos((CRUISE.lat * Math.PI) / 180)) / 2 ** 17.8, 6);
    expect(orbitDistanceM({ zoom: 18.8, latDeg: CRUISE.lat, viewportHeightPx: 800 }))
      .toBeCloseTo(orbitDistanceM({ zoom: 17.8, latDeg: CRUISE.lat }) / 2, 6);
    expect(orbitDistanceM({ zoom: Number.NaN })).toBeNull();
  });

  it("every view at FL340 tilts above the pitch where MapLibre covers the ground at the aircraft's zoom", () => {
    expect(ORBIT_AIR_PITCH.minPitch).toBeGreaterThan(MAX_CONSTANT_ZOOM_PITCH);
    for (const view of ORBIT_VIEW_NAMES) {
      for (const viewportHeightPx of [500, 800, 1080, 1440]) {
        const orbit = createOrbit(view, { trackDeg: CRUISE.trackDeg });
        const camera = withAirPitchFloor(orbitTarget(orbit, CRUISE, { fieldElevationM: 14 }),
          { latDeg: CRUISE.lat, viewportHeightPx });
        expect(camera.elevation, view).toBeCloseTo(FL340_M, 0);
        expect(camera.pitch, `${view} on a map ${viewportHeightPx} px high`).toBeGreaterThan(MAX_CONSTANT_ZOOM_PITCH);
      }
    }
    // «Desde arriba» (pitch 0) and «Inclinar hacia el suelo» twice from «Persecución» (72 to 52), as the QA did.
    const top = orbitTarget(createOrbit('top'), CRUISE, { fieldElevationM: 14 });
    expect(top.pitch).toBe(0);
    expect(withAirPitchFloor(top, sizing).pitch).toBe(ORBIT_AIR_PITCH.minPitch);
    const tilted = orbitTilt(orbitTilt(createOrbit('chase'), -10), -10);
    expect(withAirPitchFloor(orbitTarget(tilted, CRUISE, { fieldElevationM: 14 }), sizing).pitch)
      .toBeCloseTo(ORBIT_AIR_PITCH.minPitch, 9);
    // Integration of QA-CAMARA-CRUCERO and SEG-01 (2026-11-29): the pitch in the air is the greater of the chase
    // camera's lift (ORBIT_AIR_CHASE_PITCH) and the floor. «Persecución» keeps its 82°; three steps down (72 − 30 + 10 =
    // 52°) stop at the floor's 62°.
    const lifted = orbitTarget(createOrbit('chase'), CRUISE, { fieldElevationM: 14 });
    expect(withAirPitchFloor(lifted, sizing).pitch).toBeCloseTo(ORBIT_AIR_CHASE_PITCH.views.chase, 9);
    const lower = orbitTilt(orbitTilt(orbitTilt(createOrbit('chase'), -10), -10), -10);
    expect(orbitTarget(lower, CRUISE, { fieldElevationM: 14 }).pitch).toBeCloseTo(52, 9);
    expect(withAirPitchFloor(orbitTarget(lower, CRUISE, { fieldElevationM: 14 }), sizing).pitch)
      .toBe(ORBIT_AIR_PITCH.minPitch);
  });

  it("changes nothing on the ground and near it, and rises in a line with the height over the camera's distance", () => {
    const atZoom = (heightM, zoom = 17.8) => airPitchFloor({ heightM, zoom, ...sizing });
    const distanceM = orbitDistanceM({ zoom: 17.8, ...sizing });
    expect(atZoom(0)).toBe(0);
    expect(atZoom(Number.NaN)).toBe(0);
    expect(atZoom(-5)).toBe(0);
    expect(atZoom(distanceM * ORBIT_AIR_PITCH.fromRatio)).toBe(0);
    expect(atZoom(distanceM * 3)).toBeCloseTo(ORBIT_AIR_PITCH.minPitch / 2, 6);
    expect(atZoom(distanceM * ORBIT_AIR_PITCH.fullRatio)).toBeCloseTo(ORBIT_AIR_PITCH.minPitch, 6);
    expect(atZoom(FL340_M)).toBe(ORBIT_AIR_PITCH.minPitch);
    // Farther out the camera is (a lower zoom), the higher the pivot may be before the floor applies.
    expect(atZoom(1_000, 15)).toBe(0);
    // The views on the ground stay as they were: the same object back.
    const ground = orbitTarget(createOrbit('top'), AIRCRAFT);
    expect(withAirPitchFloor(ground, sizing)).toBe(ground);
    const chase = orbitTarget(createOrbit('chase'), CRUISE, { fieldElevationM: 14 });
    expect(withAirPitchFloor(chase, sizing)).toBe(chase);
    expect(withAirPitchFloor(null, sizing)).toBeNull();
  });
});
