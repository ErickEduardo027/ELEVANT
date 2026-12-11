import { act, cleanup, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { haversineM } from '../airport/geo';
import {
  createAirPicture, createMapFlights, TRAFFIC_FLIGHT_KEY as KEY, TRAFFIC_HEX, TRAFFIC_NOON,
} from '../testing/trafficFixtures';
import { buildSituation, toFlightsModel, toPictureModel } from '../traffic/situationModel';
import Follow3dPanel from '../ui/Follow3dPanel';
import { MODE_3D_STORAGE_KEY } from './aircraft3d';
import { createRenderClock } from './frameLoop';
import OccMap from './OccMap';
import { useOccMap } from './OccMapContext';

vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

// D11 (11 December 2026): «Seguir» and «Seguir en 3D» on ZZ161, an ELEVANT arrival whose aircraft (ZZZ161, f0a001) the
// matcher stops giving it while the aircraft goes on in the picture as other traffic (traffic/motionStore.js:
// goesOnElsewhere, aircraftOfFlight). The selection of the flight then names nothing the map draws: the map hands it
// over to the aircraft, once, keeps following without a new camera, and says so.

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/dashboard?stationId=s-1';
const NOON = Date.parse(TRAFFIC_NOON);
const HEX = TRAFFIC_HEX.arrival;
const FLIGHT = { kind: 'flight', id: KEY.arrival };
const query = () => new URLSearchParams(window.location.search);
const cameraMoves = map => map.cameraCalls.filter(call => call.method === 'flyTo' || call.method === 'easeTo');

function controlledFrames() {
  const frames = new Map();
  let next = 1;
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    const handle = next++;
    frames.set(handle, callback);
    return handle;
  });
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(handle => { frames.delete(handle); });
  return {
    run: () => {
      const due = [...frames.values()];
      frames.clear();
      act(() => due.forEach(callback => callback(0)));
    },
  };
}

// A motion that moves every aircraft east at some 74 m/s from where the read put it, whatever its id, and names the
// aircraft a flight goes on under as the test says (`goesOn`): the rename alone, without the store's own rules.
function fakeMotion(server) {
  const clock = createRenderClock({ clock: server });
  const goesOn = new Map();
  const moved = (item, tMs) => (item ? { ...item, lon: item.lon + ((tMs - NOON) / 1_000) * 7e-4 } : item);
  const motion = {
    clock,
    sample: (list, tMs) => list.map(item => moved(item, tMs)),
    sampleAhead: (list, tMs) => list.map(item => moved(item, tMs)),
    sampleOne: (id, tMs, item) => moved(item ?? null, tMs),
    isAnimating: () => true,
    nextChangeAt: () => null,
    dataAt: () => NOON,
    subscribe: () => () => {},
    followTargets: () => ({ airport: null, threshold: null, stand: null, apronHold: null }),
    aircraftOfFlight: key => goesOn.get(key) ?? null,
    drawnInstantOfHex: (hex, tMs) => tMs,
    runway: () => null,
  };
  return { motion, goesOn };
}

// The traffic of the lab's live picture, with the arrival's fix matched to ZZ161 or (`matched: false`) to nothing.
function trafficOf(motion, { matched = true } = {}) {
  const live = createAirPicture();
  const picture = matched ? live : { ...live, aircraft: live.aircraft.map(item => (item.hex === HEX
    ? { ...item, matchedFlightKey: null, matchedBy: null } : item)) };
  const flights = toFlightsModel(createMapFlights());
  const situation = buildSituation({ picture: toPictureModel(picture), flights, nowMs: NOON });
  return { aircraft: situation.aircraft, trails: { type: 'FeatureCollection', features: [] }, route: null, source: null,
    motion, flights: flights.flights };
}

function Probe() {
  const { follow } = useOccMap();
  return (
    <>
      <pre data-testid="probe">{JSON.stringify({ following: follow.following, three: follow.three?.on ?? false,
        view: follow.three?.view ?? null })}</pre>
      <button type="button" onClick={() => follow.toggle()}>follow2d</button>
      <button type="button" onClick={() => follow.three.start()}>follow3d</button>
    </>
  );
}
const probe = () => JSON.parse(screen.getByTestId('probe').textContent);

// The page: it keeps the selection the map chooses (onSelect), as the OCC screens do through the URL.
function Page({ traffic, onSelect }) {
  const [selection, setSelection] = useState(FLIGHT);
  const choose = next => {
    onSelect(next);
    setSelection(next);
  };
  return (
    <LanguageScope>
      <OccMap defaultView="airfield" basemap={false} traffic={traffic} selection={selection} onSelect={choose}>
        <Probe />
        <Follow3dPanel flights={traffic.flights} />
      </OccMap>
    </LanguageScope>
  );
}

function renderPage() {
  const frames = controlledFrames();
  const server = { at: NOON, now() { return this.at; } };
  const { motion, goesOn } = fakeMotion(server);
  const onSelect = vi.fn();
  const view = render(<Page traffic={trafficOf(motion)} onSelect={onSelect} />);
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  frames.run();
  const seconds = (count, step = 100) => {
    for (let ms = 0; ms < count * 1_000; ms += step) {
      server.at += step;
      frames.run();
    }
  };
  // The read that gives the aircraft no flight: the motion names the id it goes on under. Then a second of frames, and
  // the task the frame ends with: the map hands over after the write that saw it (a microtask), never inside it.
  const rename = async (goesOnAs = `h:${HEX}`) => {
    if (goesOnAs !== null) goesOn.set(KEY.arrival, goesOnAs);
    view.rerender(<Page traffic={trafficOf(motion, { matched: false })} onSelect={onSelect} />);
    seconds(1);
    await act(async () => {});
  };
  const drawnAt = id => {
    const feature = map.getSource('occ-traffic').data.features.find(item => item.properties.id === id);
    return feature?.geometry.coordinates ?? null;
  };
  return { map, server, seconds, rename, onSelect, drawnAt };
}

beforeEach(() => {
  fake.state.reset();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(MODE_3D_STORAGE_KEY);
  resetLanguageForTests('es');
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OccMap «Seguir» when the followed flight loses its aircraft (D11)', () => {
  it('2D: hands the selection over to its aircraft once, keeps following it without a new camera, and says so', async () => {
    const { map, seconds, rename, onSelect, drawnAt } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(3);
    expect(probe().following).toBe(true);
    expect(drawnAt(`f:${KEY.arrival}`)).not.toBeNull();
    const moves = cameraMoves(map).length;
    await rename();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'aircraft', id: HEX });
    expect(probe().following).toBe(true);
    expect(query().get('follow')).toBe('1');
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('ZZ161 ya no tiene avión emparejado: sigues a su avión, ahora ZZZ161.');
    expect(screen.queryByText(/Dejaste de seguir/)).not.toBeInTheDocument();
    // The camera goes on after the aircraft, now other traffic, with no new flight to it.
    const before = map.getCenter().toArray();
    seconds(3);
    const after = map.getCenter().toArray();
    expect(haversineM(before, after)).toBeGreaterThan(100);
    expect(haversineM(after, drawnAt(`h:${HEX}`))).toBeLessThan(haversineM(before, drawnAt(`h:${HEX}`)) + 1);
    expect(cameraMoves(map).length).toBe(moves);
    // Once: the frames after it hand nothing over again.
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('3D: hands the selection over and the orbit goes on in its view, its panel naming the aircraft', async () => {
    const { map, seconds, rename, onSelect, drawnAt } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow3d' }).click(); });
    seconds(3);
    expect(probe()).toEqual({ following: true, three: true, view: 'chase' });
    const moves = cameraMoves(map).length;
    await rename();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'aircraft', id: HEX });
    // Never ended, never flown back: the same 3D, in the same view.
    expect(probe()).toEqual({ following: true, three: true, view: 'chase' });
    expect(screen.getByText(/^ZZ161 ya no tiene avión emparejado/)).toHaveAttribute('role', 'status');
    expect(screen.queryByText(/Dejaste de seguir/)).not.toBeInTheDocument();
    const before = map.getCenter().toArray();
    seconds(2);
    const panel = screen.getByTestId('follow-3d-panel');
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('Seguimiento en 3D de ZZZ161');
    const after = map.getCenter().toArray();
    expect(haversineM(before, after)).toBeGreaterThan(50);
    expect(haversineM(after, drawnAt(`h:${HEX}`))).toBeLessThan(50);
    expect(cameraMoves(map).length).toBe(moves);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('says it in English too', async () => {
    resetLanguageForTests('en');
    const { seconds, rename } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(1);
    await rename();
    expect(screen.getByRole('status'))
      .toHaveTextContent('ZZ161 no longer has a matched aircraft: you are following its aircraft, now ZZZ161.');
  });

  it('hands nothing over while it is not following, nor without an aircraft the flight goes on as', async () => {
    const idle = renderPage();
    idle.seconds(1);
    await idle.rename();
    idle.seconds(1);
    expect(idle.onSelect).not.toHaveBeenCalled();
    cleanup();
    // Following, but the motion names no aircraft for it: the map waits for the flight, as before (SEG-07).
    const { seconds, rename, onSelect } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(1);
    await rename(null);
    seconds(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(probe().following).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('El vuelo elegido no tiene posición en el mapa');
  });
});
