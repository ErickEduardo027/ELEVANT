import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAirPicture, createMapFlights, TRAFFIC_FLIGHT_KEY as KEY, TRAFFIC_NOON } from '../testing/trafficFixtures';
import { createRenderClock } from '../core/frameLoop';
import { createMotionStore } from './motionStore';
import { buildSituation, toFlightsModel, toPictureModel } from './situationModel';
import { TELEMETRY_INTERVAL_MS, createTelemetryStore, telemetryAt, useServerTime, useTelemetry } from './telemetryStore';

const NOON = Date.parse(TRAFFIC_NOON);
const situationAt = nowMs => buildSituation({ picture: toPictureModel(createAirPicture()),
  flights: toFlightsModel(createMapFlights()), nowMs });
const ARRIVAL = `f:${KEY.arrival}`;

let visibility = 'visible';
function setVisibility(state) {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOON);
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
  delete document.visibilityState;
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('telemetry store', () => {
  it('ticks at 4 Hz only while watched and visible', () => {
    const store = createTelemetryStore({ clock: { now: () => Date.now() } });
    expect(TELEMETRY_INTERVAL_MS).toBe(250);
    // Nobody watches: no timer runs.
    vi.advanceTimersByTime(1_000);
    expect(store.isTicking()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(store.isTicking()).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(listener).toHaveBeenCalledTimes(4);
    // One second without watchers, one with them.
    expect(store.getSnapshot().nowMs).toBe(NOON + 2_000);

    // A hidden tab stops it; showing it again ticks at once and every 250 ms after.
    setVisibility('hidden');
    expect(store.isTicking()).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(listener).toHaveBeenCalledTimes(4);
    setVisibility('visible');
    expect(listener).toHaveBeenCalledTimes(5);
    expect(store.getSnapshot().nowMs).toBe(NOON + 7_000);
    vi.advanceTimersByTime(500);
    expect(listener).toHaveBeenCalledTimes(7);

    // A second watcher shares the same timer; the last one to leave stops it, and visibility no longer matters.
    const other = vi.fn();
    const leave = store.subscribe(other);
    vi.advanceTimersByTime(250);
    expect([listener.mock.calls.length, other.mock.calls.length]).toEqual([8, 1]);
    leave();
    unsubscribe();
    expect(store.isTicking()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    setVisibility('hidden');
    setVisibility('visible');
    vi.advanceTimersByTime(1_000);
    expect(listener).toHaveBeenCalledTimes(8);

    // A tab hidden when the first watcher comes waits for it to show.
    setVisibility('hidden');
    const late = vi.fn();
    store.subscribe(late);
    vi.advanceTimersByTime(1_000);
    expect(late).not.toHaveBeenCalled();
    setVisibility('visible');
    vi.advanceTimersByTime(250);
    expect(late).toHaveBeenCalledTimes(2);
  });

  it('gives the telemetry of an aircraft in the units of the screen, the same object while its values hold', () => {
    const store = createTelemetryStore({ clock: { now: () => Date.now() } });
    store.set(situationAt(NOON));
    // ZZ161 on final: 2 600 ft, 150 kt, track 074°, 768 ft/min down, its fix 4 s old, and the instant of that fix.
    const first = store.telemetryOf(ARRIVAL);
    expect(first).toEqual({ altFt: 2_600, gsKt: 150, trackDeg: 74, vrate: -768, ageS: 4, positionAt: NOON - 4_000,
      delayS: null, quality: 'live', onGround: false, mode: null, statusKey: null, timeScale: 1, opacity: 1,
      runwayIdent: null, runwaySource: null, parkedStand: null, standMismatch: null });
    expect(store.telemetryOf(ARRIVAL)).toBe(first);
    // A tick within the same second keeps the object; the next second gives a new one.
    store.subscribe(() => {});
    vi.advanceTimersByTime(250);
    expect(store.telemetryOf(ARRIVAL)).toBe(first);
    vi.advanceTimersByTime(750);
    expect(store.telemetryOf(ARRIVAL)).toEqual({ ...first, ageS: 5 });
    // An aircraft the situation does not hold, or none asked, has no telemetry.
    expect(store.telemetryOf('h:nothing')).toBeNull();
    expect(store.telemetryOf(null)).toBeNull();
    expect(telemetryAt(null, NOON)).toBeNull();
    expect(telemetryAt({ altM: null, gsMs: undefined, trackDeg: -10, positionAt: NOON + 2_000, quality: 'estimated' }, NOON))
      .toEqual({ altFt: null, gsKt: null, trackDeg: 350, vrate: null, ageS: 0, positionAt: NOON + 2_000, delayS: null,
        quality: 'estimated', onGround: false, mode: null, statusKey: null, timeScale: 1, opacity: 1, runwayIdent: null,
        runwaySource: null, parkedStand: null, standMismatch: null });
    // What the motion adds: the hand-off mode, the plan's status, the time scale of its part, the fade and the runway.
    expect(telemetryAt({ positionAt: NOON, quality: 'estimated', mode: 'estimate', statusKey: 'awaitingStand',
      timeScale: 1.02, opacity: 0.4, runwayIdent: '08', runwaySource: 'demo' }, NOON)).toMatchObject({
      mode: 'estimate', statusKey: 'awaitingStand', timeScale: 1.02, opacity: 0.4, runwayIdent: '08', runwaySource: 'demo',
    });
    expect(telemetryAt({ positionAt: NOON, timeScale: 0, opacity: 'x', statusKey: 7 }, NOON))
      .toMatchObject({ timeScale: 1, opacity: 1, statusKey: null });
    // An aircraft without the instant of its position has neither an age nor that instant.
    expect(telemetryAt({ positionAt: null, quality: 'stale' }, NOON)).toMatchObject({ ageS: null, positionAt: null });
  });

  it('reads the moving aircraft through the sampler at 4 Hz', () => {
    // A sampler that moves ZZ161 north 50 m per second of the clock, and loses it after 2 s.
    const sampled = [];
    const sample = (id, tMs, aircraft) => {
      sampled.push([id, tMs - NOON]);
      if (tMs - NOON > 2_000) return null;
      return { ...aircraft, altM: aircraft.altM - (tMs - NOON) / 1_000, mode: tMs - NOON > 1_000 ? 'coast' : 'live' };
    };
    const store = createTelemetryStore({ clock: { now: () => Date.now() }, sample });
    store.set(situationAt(NOON));
    store.subscribe(() => {});
    expect(store.telemetryOf(ARRIVAL)).toMatchObject({ altFt: 2_600, mode: 'live' });
    vi.advanceTimersByTime(1_250);
    expect(store.telemetryOf(ARRIVAL)).toMatchObject({ altFt: 2_596, mode: 'coast', ageS: 5 });
    expect(sampled.at(-1)).toEqual([ARRIVAL, 1_250]);
    // Once a tick has read it, the same tick gives the same object.
    const read = store.telemetryOf(ARRIVAL);
    expect(store.telemetryOf(ARRIVAL)).toBe(read);
    // Drawn nowhere, it has no telemetry; an aircraft the situation does not hold is never asked.
    vi.advanceTimersByTime(1_000);
    expect(store.telemetryOf(ARRIVAL)).toBeNull();
    const asked = sampled.length;
    expect(store.telemetryOf('h:nothing')).toBeNull();
    expect(sampled).toHaveLength(asked);
  });

  it('says how late a real aircraft is played back and the age of what the map draws (10 December 2026)', () => {
    const clock = createRenderClock({ clock: { now: () => Date.now() } });
    const motion = createMotionStore({ clock });
    const picture = toPictureModel(createAirPicture());
    const flights = toFlightsModel(createMapFlights());
    motion.ingest({ picture, flights });
    const store = createTelemetryStore({ clock, sample: (id, tMs, aircraft) => motion.sampleOne(id, tMs, aircraft) });
    store.set(buildSituation({ picture, flights, nowMs: NOON, estimates: motion.estimatesAt(NOON) }));
    store.subscribe(() => {});
    // ZZ161's fix is 4 s old at noon and its first fix plays it back 7.6 s late (its lateness plus 3.6 s): drawn 3.6 s
    // before that fix, 768 ft/min down from 2 600 ft, it reads 2 646 ft, and what the map shows is 7 s old.
    expect(store.telemetryOf(ARRIVAL)).toMatchObject({ altFt: 2_646, ageS: 7, delayS: 7, positionAt: NOON - 4_000,
      quality: 'live', mode: 'live' });
    // Past its fix at the instant drawn it is carried on beyond its data: the age is its fix's again.
    vi.advanceTimersByTime(5_000);
    expect(store.telemetryOf(ARRIVAL)).toMatchObject({ ageS: 9, delayS: 7, mode: 'live' });
    // Its signal is lost 15 s after the fix at the instant drawn, D later: «Sin señal desde hace 24 s», the fix's age.
    vi.advanceTimersByTime(15_000);
    expect(store.telemetryOf(ARRIVAL)).toMatchObject({ ageS: 24, delayS: 7, mode: 'coast' });
    // In real time (no playback, a demo or a flight drawn from its plan) the age is its position's, as before.
    expect(telemetryAt({ positionAt: NOON - 4_000, drawnAt: NOON, delayS: 0, quality: 'live' }, NOON))
      .toMatchObject({ ageS: 4, delayS: 0 });
  });

  it('a paused render clock freezes the telemetry', () => {
    const clock = createRenderClock({ clock: { now: () => Date.now() } });
    const sample = (id, tMs, aircraft) => ({ ...aircraft, gsMs: aircraft.gsMs + (tMs - NOON) / 1_000 });
    const store = createTelemetryStore({ clock, sample });
    store.set(situationAt(NOON));
    store.subscribe(() => {});
    vi.advanceTimersByTime(2_000);
    const before = store.telemetryOf(ARRIVAL);
    expect(before.ageS).toBe(6);
    clock.pause();
    vi.advanceTimersByTime(10_000);
    // The ticks go on, the instant they read does not: the same values, the same object.
    expect(store.getSnapshot().nowMs).toBe(NOON + 2_000);
    expect(store.telemetryOf(ARRIVAL)).toBe(before);
    clock.resume();
    vi.advanceTimersByTime(250);
    expect(store.telemetryOf(ARRIVAL).ageS).toBe(16);
  });

  it('reads through hooks that render only when what they show changes', () => {
    const store = createTelemetryStore({ clock: { now: () => Date.now() } });
    store.set(situationAt(NOON));
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return { telemetry: useTelemetry(store, ARRIVAL), minute: useServerTime(store, 60_000) };
    });
    expect(result.current.telemetry.ageS).toBe(4);
    expect(result.current.minute).toBe(NOON);
    const before = renders;
    // Three ticks inside the same second render nothing; the fourth turns the age.
    act(() => { vi.advanceTimersByTime(750); });
    expect(renders).toBe(before);
    act(() => { vi.advanceTimersByTime(250); });
    expect(result.current.telemetry.ageS).toBe(5);
    expect(renders).toBe(before + 1);
    // Without a store, nothing to show.
    const { result: empty } = renderHook(() => [useTelemetry(null, ARRIVAL), useServerTime(undefined)]);
    expect(empty.current).toEqual([null, null]);
  });
});
