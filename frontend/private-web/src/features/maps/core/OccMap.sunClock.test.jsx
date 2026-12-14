import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { serverClock } from '../../../services/serverClock';
import { createMapStands } from '../testing/mapFixtures';
import { createMotionStore } from '../traffic/motionStore';
import { dayPhase, sunPosition } from '../traffic/solar';
import { createRenderClock } from './frameLoop';
import { occSky } from './mapSky';
import OccMap from './OccMap';

// D14 (12 December 2026): the clock of the map's sun, the one its sky is tinted by and its 3D aircraft are lit by, is
// the motion's render clock when the traffic moves, else the map lab's fixed instant (`frozenAt`), else the server's
// time. The engine looked for the fixed instant where the map never kept it, so a map without the motion's clock (a
// ramp of stands, as the lab's night scene) followed the server's time even when the lab fixed another instant, and the
// lab's pictures changed with the time of day the suite ran.

// The options the map gives its 3D controller (the controller itself unchanged): `getNow`, the instant the sun lights
// the models at, and `originLngLat`, where it stands.
const controller = vi.hoisted(() => ({ options: null }));
vi.mock('./aircraft3d', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, createAircraft3dController: options => {
    controller.options = options;
    return actual.createAircraft3dController(options);
  } };
});
vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/positions-map?stationId=s-1';
const STANDS = createMapStands();
// Instants of 12 December 2026 over Punta Cana (UTC−4): 12:00 (the sun at +48°), 18:10 (the civil twilight, the sun at
// −3.4°) and 23:00 of the night before (−69°).
const NOON = Date.parse('2026-12-12T16:00:00Z');
const DUSK = Date.parse('2026-12-12T22:10:00Z');
const NIGHT = Date.parse('2026-12-12T03:00:00Z');

// The browser's time stands at `ms` (only Date: React and Testing Library keep their timers) and the server's clock has
// no sample, so the server's time is `ms`.
function realClockAt(ms) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(ms));
  serverClock.reset();
}

// Traffic whose motion draws on a render clock that reads `ms` (no aircraft: only its clock matters here).
function movingTraffic(ms) {
  const motion = createMotionStore({ clock: createRenderClock({ clock: { now: () => ms } }) });
  return { aircraft: [], trails: null, route: null, source: null, motion };
}

// The ramp in 3D with its stands (and `traffic` when given), once its style loaded: its sky, the instant its 3D
// aircraft are lit at and the part of the day of that light (the sun at the ARP, as the 3D layer reads it).
function rampIn3d(props = {}) {
  render(<OccMap defaultView="ramp" pitchMode="3d" stands={STANDS} {...props} />);
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  const { getNow, originLngLat } = controller.options;
  const litAt = getNow();
  return { sky: map.getSky(), litAt, light: dayPhase(sunPosition(litAt, originLngLat).elevationDeg) };
}

beforeEach(() => {
  controller.options = null;
  fake.state.reset();
  window.localStorage.clear();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  serverClock.reset();
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('OccMap\'s sun clock (D14)', () => {
  it.each([
    ['night', NIGHT, NOON],
    ['day', NOON, NIGHT],
  ])('without the motion\'s clock, tints the sky and lights the 3D aircraft at the lab\'s fixed instant: %s',
    (phase, fixedAt, realAt) => {
      realClockAt(realAt);
      const { sky, litAt, light } = rampIn3d({ frozenAt: fixedAt });
      expect(sky).toEqual(occSky('dark', { phase }));
      expect(litAt).toBe(fixedAt);
      expect(light).toBe(phase);
    });

  it('with the motion\'s clock, follows it, whatever the lab\'s fixed instant and the server\'s time say', () => {
    realClockAt(NOON);
    const { sky, litAt, light } = rampIn3d({ frozenAt: NIGHT, traffic: movingTraffic(DUSK) });
    expect(sky).toEqual(occSky('dark', { phase: 'twilight' }));
    expect(litAt).toBe(DUSK);
    expect(light).toBe('twilight');
  });

  it.each([
    ['day', NOON],
    ['night', NIGHT],
  ])('without a fixed instant or the motion\'s clock, follows the server\'s time: %s', (phase, realAt) => {
    realClockAt(realAt);
    const { sky, litAt, light } = rampIn3d();
    expect(sky).toEqual(occSky('dark', { phase }));
    expect(litAt).toBe(realAt);
    expect(light).toBe(phase);
  });
});
