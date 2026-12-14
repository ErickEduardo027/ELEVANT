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
import { isDrawn } from '../traffic/trafficFeatures';
import { matchFlight } from './mapSelection';
import OccMap from './OccMap';
import { useOccMap } from './OccMapContext';
import { useMapSelection } from './useMapSelection';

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
  // The airport a flight's framing takes in (followCamera), by its key: none unless a test gives one.
  const airports = new Map();
  // The ids the motion no longer draws though the read still lists them (a track it drops: other traffic whose last
  // fix is over two minutes old, kinematics/handoff.js: shouldDrop).
  const hidden = new Set();
  const moved = (item, tMs) => (item ? { ...item, lon: item.lon + ((tMs - NOON) / 1_000) * 7e-4 } : item);
  const motion = {
    clock,
    sample: (list, tMs) => list.map(item => (item && hidden.has(item.id) ? null : moved(item, tMs))),
    sampleAhead: (list, tMs) => list.map(item => moved(item, tMs)),
    sampleOne: (id, tMs, item) => moved(item ?? null, tMs),
    isAnimating: () => true,
    nextChangeAt: () => null,
    dataAt: () => NOON,
    subscribe: () => () => {},
    followTargets: key => ({ airport: airports.get(key) ?? null, threshold: null, stand: null, apronHold: null }),
    aircraftOfFlight: key => goesOn.get(key) ?? null,
    drawnInstantOfHex: (hex, tMs) => tMs,
    runway: () => null,
  };
  return { motion, goesOn, airports, hidden };
}

// The traffic of the lab's live picture, with the arrival's fix matched to ZZ161, to nothing (`matched: false`) or to
// another flight (`matchedTo`, its key: the next flight of another visit its aircraft goes on as).
function trafficOf(motion, { matched = true, matchedTo = null } = {}) {
  const live = createAirPicture();
  const key = matchedTo ?? (matched ? KEY.arrival : null);
  const picture = key === KEY.arrival ? live : { ...live, aircraft: live.aircraft.map(item => (item.hex === HEX
    ? { ...item, matchedFlightKey: key, matchedBy: key === null ? null : 'Registration' } : item)) };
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
// `slow`: a page whose new selection has not landed yet (its URL write, its render still to come).
function Page({ traffic, onSelect, slow = false }) {
  const [selection, setSelection] = useState(FLIGHT);
  const choose = next => {
    onSelect(next);
    if (!slow) setSelection(next);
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

// Monitoreo de vuelos as the map sees it (flight-monitoring: FlightMonitoringPage, FlightMap's LiveFlightMap): the
// selection is the URL's, a flight by the page's id for it (its leg); the map gets the page's own rows (a leg id, no
// flightKey) for the flights the traffic does not draw; a flight key the map chooses names the page's row through its
// leg; an aircraft chosen clears the flight first, and `clear()` also ends the follow.
const pageRowsOf = traffic => traffic.flights.filter(flight => flight.legId)
  .map(flight => ({ id: flight.legId, flightNumber: flight.flightNumber, isDemo: flight.isDemo === true }));
const legOf = key => toFlightsModel(createMapFlights()).flights.find(flight => flight.flightKey === key).legId;

function MonitoringPage({ traffic, onSelect }) {
  const { selection: url, selectFlight, selectAircraft, clear } = useMapSelection();
  const rows = pageRowsOf(traffic);
  const drawnKeys = new Set(traffic.aircraft.filter(item => item.kind === 'aviam' && isDrawn(item))
    .map(item => item.flightKey));
  const drawnFlights = rows.filter(row => !drawnKeys.has(matchFlight(traffic.flights, row.id)?.flightKey));
  const pageRow = url?.kind === 'flight' ? rows.find(row => row.id === url.id) ?? null : null;
  const flightId = pageRow ? pageRow.id : (url?.kind === 'flight' ? url.id : null);
  const selection = flightId !== null ? { kind: 'flight', id: flightId } : (url?.kind === 'aircraft' ? url : null);
  const choose = next => {
    onSelect(next);
    if (next?.kind === 'aircraft') {
      if (url?.kind === 'flight') clear();
      selectAircraft(next.id);
      return;
    }
    if (next === null) {
      if (url?.kind === 'flight') clear();
      return;
    }
    const row = rows.find(item => item.id === next.id)
      ?? rows.find(item => item.id === matchFlight(traffic.flights, next.id)?.legId);
    selectFlight(String(row?.id ?? next.id));
  };
  return (
    <LanguageScope>
      <OccMap defaultView="airfield" basemap={false} traffic={traffic} flights={drawnFlights} selection={selection}
        onSelect={choose}>
        <Probe />
        <Follow3dPanel flights={traffic.flights} />
      </OccMap>
    </LanguageScope>
  );
}

// A page that takes the map's choice later (its URL write, its render still to come): `land` applies it, `other` and
// `none` are the person choosing another aircraft or clearing the selection meanwhile.
const OTHER = TRAFFIC_HEX.overflight;
function DeferredPage({ traffic, onSelect }) {
  const [selection, setSelection] = useState(FLIGHT);
  const [asked, setAsked] = useState(null);
  const choose = next => {
    onSelect(next);
    setAsked(next);
  };
  return (
    <LanguageScope>
      <OccMap defaultView="airfield" basemap={false} traffic={traffic} selection={selection} onSelect={choose}>
        <Probe />
        <Follow3dPanel flights={traffic.flights} />
        <button type="button" onClick={() => setSelection(asked)}>land</button>
        <button type="button" onClick={() => setSelection({ kind: 'aircraft', id: OTHER })}>other</button>
        <button type="button" onClick={() => setSelection(null)}>none</button>
      </OccMap>
    </LanguageScope>
  );
}

function renderPage({ Screen = Page, slow = false } = {}) {
  const frames = controlledFrames();
  const server = { at: NOON, now() { return this.at; } };
  const { motion, goesOn, airports, hidden } = fakeMotion(server);
  const onSelect = vi.fn();
  if (Screen === MonitoringPage) window.history.replaceState({}, '', `${PAGE}&flightId=${legOf(KEY.arrival)}`);
  const view = render(<Screen traffic={trafficOf(motion)} onSelect={onSelect} slow={slow} />);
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
  const rename = async (goesOnAs = `h:${HEX}`, { flight = KEY.arrival } = {}) => {
    if (goesOnAs !== null) goesOn.set(flight, goesOnAs);
    const matchedTo = goesOnAs?.startsWith('f:') ? goesOnAs.slice(2) : null;
    view.rerender(<Screen traffic={trafficOf(motion, { matched: false, matchedTo })} onSelect={onSelect} slow={slow} />);
    seconds(1);
    await act(async () => {});
  };
  const drawnAt = id => {
    const feature = map.getSource('occ-traffic').data.features.find(item => item.properties.id === id);
    return feature?.geometry.coordinates ?? null;
  };
  return { map, server, seconds, rename, onSelect, drawnAt, airports, hidden };
}

const NEXT_ID = `f:${KEY.noFix}`;
// The handoff's notice: a status of the map (the 3D panel has statuses of its own).
const noticeText = () => {
  const notice = screen.getByText(/ya no tiene avión emparejado/);
  expect(notice).toHaveAttribute('role', 'status');
  return notice.textContent;
};

beforeEach(() => {
  fake.state.reset();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(MODE_3D_STORAGE_KEY);
  resetLanguageForTests('es');
  window.history.replaceState({}, '', '/');
  vi.useRealTimers();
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

  it('2D: hands it over to the next flight of another visit its aircraft goes on as, its zoom and tilt kept', async () => {
    const { map, seconds, rename, onSelect, drawnAt, airports } = renderPage();
    // ZZ161's framing takes in the airport some 20 km ahead of it; ZZ500 has nothing to frame it with.
    const [lon, lat] = drawnAt(`f:${KEY.arrival}`);
    airports.set(KEY.arrival, [lon + 0.2, lat]);
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(3);
    const moves = cameraMoves(map).length;
    await rename(NEXT_ID);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'flight', id: KEY.noFix });
    expect(probe().following).toBe(true);
    expect(query().get('follow')).toBe('1');
    expect(noticeText()).toMatch(/^ZZ161 ya no tiene avión emparejado: sigues a su avión, ahora /);
    expect(screen.queryByText(/Dejaste de seguir/)).not.toBeInTheDocument();
    // Review of D11: the new flight may have no stand or threshold to frame with: the camera keeps its zoom and tilt,
    // and only its centre goes on after the aircraft.
    const zoom = map.getZoom();
    const pitch = map.getPitch();
    const before = map.getCenter().toArray();
    seconds(3);
    expect(map.getZoom()).toBeCloseTo(zoom, 6);
    expect(map.getPitch()).toBeCloseTo(pitch, 6);
    expect(haversineM(before, map.getCenter().toArray())).toBeGreaterThan(100);
    expect(drawnAt(NEXT_ID)).not.toBeNull();
    expect(cameraMoves(map).length).toBe(moves);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('3D: hands it over to the next flight and the orbit goes on in its view', async () => {
    const { map, seconds, rename, onSelect, drawnAt } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow3d' }).click(); });
    seconds(3);
    const moves = cameraMoves(map).length;
    await rename(NEXT_ID);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'flight', id: KEY.noFix });
    expect(probe()).toEqual({ following: true, three: true, view: 'chase' });
    expect(noticeText()).toMatch(/^ZZ161 ya no tiene avión emparejado/);
    expect(screen.queryByText(/Dejaste de seguir/)).not.toBeInTheDocument();
    seconds(2);
    expect(haversineM(map.getCenter().toArray(), drawnAt(NEXT_ID))).toBeLessThan(50);
    expect(cameraMoves(map).length).toBe(moves);
  });

  it('keeps the camera on the aircraft while the page has not chosen it yet, and hands it over once', async () => {
    const { map, seconds, rename, onSelect, drawnAt } = renderPage({ slow: true });
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(3);
    await rename();
    expect(onSelect).toHaveBeenCalledTimes(1);
    // The writes until the page's selection lands follow the aircraft the map handed the follow to.
    const before = map.getCenter().toArray();
    seconds(2);
    await act(async () => {});
    const after = map.getCenter().toArray();
    expect(haversineM(before, after)).toBeGreaterThan(50);
    expect(haversineM(after, drawnAt(`h:${HEX}`))).toBeLessThan(haversineM(before, drawnAt(`h:${HEX}`)) + 1);
    expect(screen.queryByText(/Dejaste de seguir|no tiene posición en el mapa/)).not.toBeInTheDocument();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('hands the aircraft back to the flight it left when the matcher gives it back, and keeps following', async () => {
    const { map, seconds, rename, onSelect, drawnAt } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(3);
    const moves = cameraMoves(map).length;
    await rename(NEXT_ID);
    // The next read gives the aircraft back to ZZ161: ZZ500 no longer names it, ZZ161 does again.
    await rename(`f:${KEY.arrival}`, { flight: KEY.noFix });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'flight', id: KEY.arrival });
    expect(probe().following).toBe(true);
    expect(screen.queryByText(/Dejaste de seguir/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no tiene posición en el mapa/)).not.toBeInTheDocument();
    const before = map.getCenter().toArray();
    seconds(2);
    expect(haversineM(before, map.getCenter().toArray())).toBeGreaterThan(50);
    expect(drawnAt(`f:${KEY.arrival}`)).not.toBeNull();
    expect(cameraMoves(map).length).toBe(moves);
  });

  describe('on Monitoreo de vuelos (a flight by its leg, the page rows, `clear()` ending the follow)', () => {
    it('2D: hands the flight over to its aircraft as other traffic and the follow stays written', async () => {
      const { map, seconds, rename, onSelect } = renderPage({ Screen: MonitoringPage });
      act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
      seconds(3);
      expect(probe().following).toBe(true);
      const moves = cameraMoves(map).length;
      await rename();
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith({ kind: 'aircraft', id: HEX });
      expect(query().get('hex')).toBe(HEX);
      expect(query().get('flightId')).toBeNull();
      expect(query().get('follow')).toBe('1');
      expect(probe().following).toBe(true);
      expect(noticeText()).toBe('ZZ161 ya no tiene avión emparejado: sigues a su avión, ahora ZZZ161.');
      expect(screen.queryByText(/Dejaste de seguir/)).not.toBeInTheDocument();
      const before = map.getCenter().toArray();
      seconds(3);
      expect(haversineM(before, map.getCenter().toArray())).toBeGreaterThan(100);
      expect(cameraMoves(map).length).toBe(moves);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('3D: hands it over to the next flight, which the page selects by its leg, and the orbit goes on', async () => {
      const { map, seconds, rename, onSelect, drawnAt } = renderPage({ Screen: MonitoringPage });
      act(() => { screen.getByRole('button', { name: 'follow3d' }).click(); });
      seconds(3);
      expect(probe()).toEqual({ following: true, three: true, view: 'chase' });
      const moves = cameraMoves(map).length;
      await rename(NEXT_ID);
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith({ kind: 'flight', id: KEY.noFix });
      expect(query().get('flightId')).toBe(legOf(KEY.noFix));
      expect(query().get('follow')).toBe('1');
      expect(probe()).toEqual({ following: true, three: true, view: 'chase' });
      expect(noticeText()).toMatch(/^ZZ161 ya no tiene avión emparejado/);
      expect(screen.queryByText(/Dejaste de seguir/)).not.toBeInTheDocument();
      seconds(2);
      expect(haversineM(map.getCenter().toArray(), drawnAt(NEXT_ID))).toBeLessThan(50);
      expect(cameraMoves(map).length).toBe(moves);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });

  // Round 2 (12 December 2026): what the person does while the page has not taken the handoff yet wins, and a page that
  // never takes it does not leave the map on an aircraft it did not choose.
  describe('while the page has not taken the handoff', () => {
    const click = name => act(() => { screen.getByRole('button', { name }).click(); });
    const advance = ms => act(() => { vi.advanceTimersByTime(ms); });

    it('a page that ignores it gets its selection back: the hold ends and the follow waits for the flight, once', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { map, seconds, rename, onSelect } = renderPage({ slow: true });
      click('follow2d');
      seconds(3);
      await rename();
      expect(onSelect).toHaveBeenCalledTimes(1);
      // Not told: the page did not take it.
      expect(screen.queryByText(/ya no tiene avión emparejado/)).not.toBeInTheDocument();
      expect(screen.queryByText(/no tiene posición en el mapa/)).not.toBeInTheDocument();
      advance(2_100);
      seconds(1);
      const before = map.getCenter().toArray();
      seconds(3);
      await act(async () => {});
      // The camera no longer goes after the aircraft the page did not choose; the flight waits, as before (SEG-07).
      expect(haversineM(before, map.getCenter().toArray())).toBeLessThan(1);
      expect(probe().following).toBe(true);
      expect(screen.getByText('El vuelo elegido no tiene posición en el mapa: se seguirá en cuanto la tenga.'))
        .toHaveAttribute('role', 'status');
      expect(screen.queryByText(/ya no tiene avión emparejado|Dejaste de seguir/)).not.toBeInTheDocument();
      // Never again from that flight: no loop.
      advance(5_000);
      seconds(2);
      await act(async () => {});
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('«Seguir» pressed off before it lands ends the follow, and the late selection never turns it on again', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { seconds, rename, onSelect } = renderPage({ Screen: DeferredPage });
      click('follow2d');
      seconds(3);
      await rename();
      expect(onSelect).toHaveBeenCalledTimes(1);
      click('follow2d');
      expect(probe().following).toBe(false);
      click('land');
      seconds(2);
      advance(2_100);
      seconds(1);
      await act(async () => {});
      expect(probe().following).toBe(false);
      expect(query().get('follow')).not.toBe('1');
      expect(screen.queryByText(/ya no tiene avión emparejado|Dejaste de seguir/)).not.toBeInTheDocument();
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('«Dejar de seguir» of «Seguir en 3D» before it lands ends the 3D, and the late selection never starts it again', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { seconds, rename, onSelect } = renderPage({ Screen: DeferredPage });
      click('follow3d');
      seconds(3);
      expect(probe().three).toBe(true);
      await rename();
      act(() => { within(screen.getByTestId('follow-3d-panel')).getByRole('button', { name: 'Dejar de seguir' }).click(); });
      click('land');
      seconds(2);
      advance(2_100);
      seconds(1);
      await act(async () => {});
      expect(probe()).toMatchObject({ following: false, three: false });
      expect(query().get('follow')).not.toBe('1');
      expect(screen.queryByText(/ya no tiene avión emparejado/)).not.toBeInTheDocument();
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('another aircraft chosen before it lands is followed, and the hold never takes the camera back', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { map, seconds, rename, onSelect, drawnAt } = renderPage({ Screen: DeferredPage });
      click('follow2d');
      seconds(3);
      await rename();
      click('other');
      seconds(2);
      advance(2_100);
      seconds(3);
      await act(async () => {});
      expect(probe().following).toBe(true);
      expect(haversineM(map.getCenter().toArray(), drawnAt(`h:${OTHER}`)))
        .toBeLessThan(haversineM(map.getCenter().toArray(), drawnAt(`h:${HEX}`)));
      expect(screen.queryByText(/ya no tiene avión emparejado|no tiene posición en el mapa/)).not.toBeInTheDocument();
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('a selection cleared before it lands ends the follow, with nothing handed over afterwards', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { seconds, rename, onSelect } = renderPage({ Screen: DeferredPage });
      click('follow2d');
      seconds(3);
      await rename();
      click('none');
      seconds(2);
      advance(2_100);
      seconds(1);
      await act(async () => {});
      expect(probe().following).toBe(false);
      expect(query().get('follow')).not.toBe('1');
      expect(screen.queryByText(/ya no tiene avión emparejado/)).not.toBeInTheDocument();
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });

  // Round 2 (12 December 2026, map-lab.follow-fluency-handoff.spec.mjs): in Chrome, the render that brought the read
  // without ZZ161 showed «El vuelo elegido no tiene posición en el mapa…» for a moment, before the write handed the
  // follow over: a notice that was never true, since the map was about to follow its aircraft.
  for (const [mode, goesOnAs] of [['follow2d', `h:${HEX}`], ['follow3d', `h:${HEX}`], ['follow2d', NEXT_ID]]) {
    it(`${mode} to ${goesOnAs}: never says the flight waits for a position at the rename, not even for a render`, async () => {
      const { seconds, rename, onSelect } = renderPage();
      act(() => { screen.getByRole('button', { name: mode }).click(); });
      seconds(3);
      const shown = [];
      const observer = new MutationObserver(records => {
        for (const record of records) {
          for (const node of [...record.addedNodes, record.target]) {
            if (/no tiene posición en el mapa/.test(node.textContent ?? '')) shown.push(node.textContent);
          }
        }
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      await rename(goesOnAs);
      seconds(3);
      await act(async () => {});
      observer.disconnect();
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(shown).toEqual([]);
      expect(screen.queryByText(/no tiene posición en el mapa/)).not.toBeInTheDocument();
      expect(screen.getByText(/ya no tiene avión emparejado/)).toHaveAttribute('role', 'status');
    });
  }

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

  // Round 2, review (12 December 2026): the render decided that the read hands the follow over from the read's own
  // aircraft, the write from the aircraft the motion draws. A read that still lists the aircraft the flight goes on as
  // while the motion no longer draws it (a track it dropped) hid «no tiene posición» with nothing handed over: «Seguir»
  // on, the camera still and nothing said, for as long as the read kept it.
  it('says the flight waits for a position when the aircraft it goes on as is in the read but the motion does not draw it', async () => {
    const { seconds, rename, onSelect, hidden } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(3);
    hidden.add(`h:${HEX}`);
    await rename();
    seconds(2);
    await act(async () => {});
    expect(onSelect).not.toHaveBeenCalled();
    expect(probe().following).toBe(true);
    expect(screen.getByText('El vuelo elegido no tiene posición en el mapa: se seguirá en cuanto la tenga.'))
      .toHaveAttribute('role', 'status');
    expect(screen.queryByText(/ya no tiene avión emparejado/)).not.toBeInTheDocument();
    // The motion draws it again: the follow goes on with it, once, and the waiting notice goes.
    hidden.clear();
    seconds(1);
    await act(async () => {});
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'aircraft', id: HEX });
    expect(screen.queryByText(/no tiene posición en el mapa/)).not.toBeInTheDocument();
  });

  // Round 2, review: only a follow that had the selection's aircraft drawn hands it over (ADR-0043). A selection the map
  // drew while nothing was followed, followed again once its aircraft goes on elsewhere (a page writing follow=1, as
  // «Ver y seguir» of the NOC console does), waits for it like a reload of the same URL.
  it('a follow written again after «Dejar de seguir» waits for the flight, and hands nothing over', async () => {
    const { seconds, rename, onSelect } = renderPage();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(2);
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(1);
    expect(probe().following).toBe(false);
    await rename();
    seconds(1);
    const url = new URL(window.location.href);
    url.searchParams.set('follow', '1');
    act(() => { window.history.replaceState(null, '', `${url.pathname}${url.search}`); });
    seconds(2);
    await act(async () => {});
    expect(onSelect).not.toHaveBeenCalled();
    expect(query().get('follow')).toBe('1');
    expect(screen.getByText('El vuelo elegido no tiene posición en el mapa: se seguirá en cuanto la tenga.'))
      .toHaveAttribute('role', 'status');
    expect(screen.queryByText(/ya no tiene avión emparejado/)).not.toBeInTheDocument();
  });
});
