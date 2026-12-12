import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../tests/fakeMapLibre';
import { administratorAccess, DepartmentAccessProvider } from '../access/DepartmentAccessContext';
import { DepartmentPermissionCodes } from '../access/testAccess';
import { OccShellTestProvider } from '../admin-occ/shell/testing/occShellFixtures';
import { resetLanguageForTests } from '../../i18n/languageStore';
import { haversineM } from '../maps/airport/geo';
import { MODE_3D_STORAGE_KEY } from '../maps/core/aircraft3d';
import { createRenderClock } from '../maps/core/frameLoop';
import {
  createAirPicture, createMapFlights, TRAFFIC_FLIGHT_KEY as KEY, TRAFFIC_HEX, TRAFFIC_NOON,
} from '../maps/testing/trafficFixtures';
import { buildSituation, toFlightsModel, toPictureModel } from '../maps/traffic/situationModel';
import FlightMonitoringPage from './FlightMonitoringPage';

// D11, round 2 (12 December 2026): «Seguir» and «Seguir en 3D» on the REAL Monitoreo de vuelos (FlightMonitoringPage,
// FlightMap's LiveFlightMap, OccMap and the URL selection hooks), not a stub of it. ZZ161, an ELEVANT arrival the page
// selects by its leg, loses its aircraft (ZZZ161, f0a001) to the matcher while the aircraft goes on in the picture as
// other traffic (`h:f0a001`) or as the next flight of another visit (ZZ500, `f:l:<leg 500>`). Only the air picture is
// synthetic here: useMapSituation answers the traffic a test sets, with a motion that moves every aircraft east and
// names the id a flight's aircraft goes on under (traffic/motionStore.js: aircraftOfFlight).

vi.mock('maplibre-gl', async () => (await import('../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);
vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({ session: { stationScopes: [{ stationId: '5a000000-0000-4000-8000-000000000001', stationCode: 'PUJ' }] } }),
}));
vi.mock('../../services/weatherService', async () => {
  const actual = await vi.importActual('../../services/weatherService');
  const { createWeatherScenario } = await import('../maps/testing/weatherFixtures');
  return { ...actual, weatherService: actual.createSimulatedWeatherAdapter({ scenario: createWeatherScenario() }) };
});
// The live situation of the map, as a store the test writes: the page and the map read it as useMapSituation's.
const situation = vi.hoisted(() => {
  const listeners = new Set();
  const store = { live: null };
  return {
    get: () => store.live,
    set: live => {
      store.live = live;
      listeners.forEach(listener => listener());
    },
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
vi.mock('../maps/useMapSituation', async () => {
  const React = await import('react');
  const actual = await vi.importActual('../maps/useMapSituation');
  return { ...actual, useMapSituation: () => React.useSyncExternalStore(situation.subscribe, situation.get) };
});

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/flight-monitoring';
const STATION_ID = '5a000000-0000-4000-8000-000000000001';
const NOON = Date.parse(TRAFFIC_NOON);
const HEX = TRAFFIC_HEX.arrival;
const NEXT_ID = `f:${KEY.noFix}`;
const ACCESS = administratorAccess('operations', DepartmentPermissionCodes.operations);
const query = () => new URLSearchParams(window.location.search);
const cameraMoves = map => map.cameraCalls.filter(call => call.method === 'flyTo' || call.method === 'easeTo');
const mapRows = () => toFlightsModel(createMapFlights()).flights;
const legOf = key => mapRows().find(flight => flight.flightKey === key).legId;

// The page's flights: the planning snapshot's legs of ZZ161 and ZZ500, as flightMonitoringService.js maps them (a leg
// id, no flightKey, no position).
function pageLeg(key, overrides = {}) {
  const row = mapRows().find(flight => flight.flightKey === key);
  return {
    id: row.legId, turnaroundId: row.turnaroundId, direction: 'arrival', flightNumber: row.flightNumber,
    airline: 'Aerolínea de prueba', origin: 'MIA', destination: 'PUJ', registration: row.aircraft?.registration ?? null,
    aircraft: 'B737 MAX 8', status: 'scheduled', scheduledAt: row.scheduledAt, estimatedAt: null, actualAt: null,
    isDemo: false, turnaroundStatus: 'Confirmed', operationStatus: 'Assigned', eta: row.scheduledAt, etd: null,
    actualArrival: null, actualDeparture: null, stand: null, supervisor: null, agents: 0, services: [], heading: null,
    speed: null, altitude: null, latitude: null, longitude: null, ...overrides,
  };
}
const DATA = Object.freeze({ station: { code: 'PUJ', ianaTimeZone: 'America/Santo_Domingo' },
  flights: [pageLeg(KEY.arrival), pageLeg(KEY.noFix)] });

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
// aircraft a flight goes on under as the test says (`goesOn`).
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

// useMapSituation's answer for the lab's live picture, with the arrival's fix matched to ZZ161, to nothing
// (`matched: false`) or to another flight (`matchedTo`, its key).
function liveOf(motion, server, { matched = true, matchedTo = null } = {}) {
  const live = createAirPicture();
  const key = matchedTo ?? (matched ? KEY.arrival : null);
  const picture = key === KEY.arrival ? live : { ...live, aircraft: live.aircraft.map(item => (item.hex === HEX
    ? { ...item, matchedFlightKey: key, matchedBy: key === null ? null : 'Registration' } : item)) };
  const flights = toFlightsModel(createMapFlights());
  const built = buildSituation({ picture: toPictureModel(picture), flights, nowMs: NOON });
  const trails = { type: 'FeatureCollection', features: [] };
  const traffic = Object.freeze({ aircraft: built.aircraft, trails, route: null, routeAt: null, source: null, motion,
    flights: built.flights });
  return { status: 'success', picture: null, flights, situation: built, trails, track: null, target: null, route: null,
    routeAt: null, telemetry: null, clock: { now: () => server.at }, sourceState: null, refreshing: false,
    refreshFailed: false, retry: () => {}, motion, renderClock: motion.clock, traffic };
}

// `renamed`: the page opens (a reload, a link) once the flight's aircraft already goes on as other traffic.
function renderMonitoring({ flightKey = KEY.arrival, follow = false, renamed = false } = {}) {
  window.history.replaceState({}, '', `${PAGE}?stationId=${STATION_ID}&flightId=${legOf(flightKey)}${follow ? '&follow=1' : ''}`);
  const frames = controlledFrames();
  const server = { at: NOON, now() { return this.at; } };
  const { motion, goesOn } = fakeMotion(server);
  if (renamed) goesOn.set(KEY.arrival, `h:${HEX}`);
  act(() => situation.set(liveOf(motion, server, { matched: !renamed })));
  const view = render(
    <DepartmentAccessProvider initialAccess={ACCESS} load={vi.fn().mockResolvedValue(ACCESS)} observe={false}>
      <OccShellTestProvider>
        <FlightMonitoringPage status="success" data={DATA} error={null} connection="connected" lastUpdatedAt={null}
          onRetry={() => {}} stationId={STATION_ID} stationCode="PUJ" clock={server} />
      </OccShellTestProvider>
    </DepartmentAccessProvider>,
  );
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  frames.run();
  const seconds = (count, step = 100) => {
    for (let ms = 0; ms < count * 1_000; ms += step) {
      server.at += step;
      frames.run();
    }
  };
  // The read that gives the aircraft no flight (or another one): the motion names the id it goes on under. Then a
  // second of frames, and the task the frame ends with (the map hands over after the write that saw it).
  // Round 2 (12 December 2026, measured in the map lab): every «no tiene posición» notice any render of the rename
  // showed, even for a moment (`waitedAtRename`).
  const waitedAtRename = [];
  const rename = async (goesOnAs = `h:${HEX}`, { flight = KEY.arrival } = {}) => {
    if (goesOnAs !== null) goesOn.set(flight, goesOnAs);
    const matchedTo = goesOnAs?.startsWith('f:') ? goesOnAs.slice(2) : null;
    const observer = new MutationObserver(records => records.forEach(record => [...record.addedNodes, record.target]
      .forEach(node => {
        if (/no tiene posición en el mapa/.test(node.textContent ?? '')) waitedAtRename.push(node.textContent);
      })));
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    act(() => situation.set(liveOf(motion, server, { matched: false, matchedTo })));
    seconds(1);
    await act(async () => {});
    observer.disconnect();
  };
  const drawnAt = id => {
    const feature = map.getSource('occ-traffic').data.features.find(item => item.properties.id === id);
    return feature?.geometry.coordinates ?? null;
  };
  return { ...view, map, server, seconds, rename, drawnAt, goesOn, waitedAtRename, motion, frames };
}

const rail = () => within(screen.getByTestId('map-preset-switcher').parentElement);
const followButton = () => rail().getByRole('button', { name: 'Seguir' });
const follow3dButton = () => rail().getByRole('button', { name: 'Seguir en 3D' });
const following = () => followButton().getAttribute('aria-pressed') === 'true';
const handoffNotices = () => screen.queryAllByText(/ya no tiene avión emparejado/);
const noticeText = () => {
  const notices = handoffNotices();
  expect(notices).toHaveLength(1);
  expect(notices[0]).toHaveAttribute('role', 'status');
  return notices[0].textContent;
};
const stopped = () => screen.queryByText(/Dejaste de seguir/);
const waiting = () => screen.queryByText('El vuelo elegido no tiene posición en el mapa: se seguirá en cuanto la tenga.');
const pressEscape = target => {
  const event = createEvent.keyDown(target, { key: 'Escape' });
  fireEvent(target, event);
  return event;
};

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  fake.state.reset();
  // A wide screen: the board stays open beside the inspector.
  window.matchMedia = vi.fn().mockImplementation(media => ({
    matches: media === '(min-width: 1536px)', media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
  window.localStorage.removeItem(MODE_3D_STORAGE_KEY);
  act(() => resetLanguageForTests('es'));
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('Monitoreo de vuelos: «Seguir» when the followed flight loses its aircraft (D11)', () => {
  it('2D: the follow goes on with the aircraft as other traffic, the URL keeps follow=1 and says so once', async () => {
    const { map, seconds, rename, drawnAt, waitedAtRename } = renderMonitoring();
    act(() => { followButton().click(); });
    seconds(3);
    expect(following()).toBe(true);
    expect(query().get('follow')).toBe('1');
    const moves = cameraMoves(map).length;
    await rename();
    expect(waitedAtRename, 'never «no tiene posición», not even for a render').toEqual([]);
    expect(query().get('hex')).toBe(HEX);
    expect(query().get('flightId')).toBeNull();
    expect(query().get('follow')).toBe('1');
    expect(query().get('stationId')).toBe(STATION_ID);
    expect(following()).toBe(true);
    expect(noticeText()).toBe('ZZ161 ya no tiene avión emparejado: sigues a su avión, ahora ZZZ161.');
    expect(stopped()).not.toBeInTheDocument();
    expect(waiting()).not.toBeInTheDocument();
    const before = map.getCenter().toArray();
    seconds(3);
    const after = map.getCenter().toArray();
    expect(haversineM(before, after)).toBeGreaterThan(100);
    expect(haversineM(after, drawnAt(`h:${HEX}`))).toBeLessThan(haversineM(before, drawnAt(`h:${HEX}`)) + 1);
    expect(cameraMoves(map).length).toBe(moves);
    expect(handoffNotices()).toHaveLength(1);
    expect(query().get('follow')).toBe('1');
  });

  it('2D: the follow goes on with the aircraft as the next flight, which the page selects by its leg', async () => {
    const { map, seconds, rename, drawnAt, waitedAtRename } = renderMonitoring();
    act(() => { followButton().click(); });
    seconds(3);
    const moves = cameraMoves(map).length;
    const zoom = map.getZoom();
    await rename(NEXT_ID);
    expect(waitedAtRename, 'never «no tiene posición», not even for a render').toEqual([]);
    expect(query().get('flightId')).toBe(legOf(KEY.noFix));
    expect(query().get('hex')).toBeNull();
    expect(query().get('follow')).toBe('1');
    expect(following()).toBe(true);
    expect(noticeText()).toBe('ZZ161 ya no tiene avión emparejado: sigues a su avión, ahora ZZ500.');
    expect(stopped()).not.toBeInTheDocument();
    // The page's inspector is the new flight's.
    expect(screen.getByRole('complementary', { name: 'Detalle del vuelo ZZ500' })).toBeInTheDocument();
    const before = map.getCenter().toArray();
    seconds(3);
    expect(haversineM(before, map.getCenter().toArray())).toBeGreaterThan(100);
    expect(haversineM(map.getCenter().toArray(), drawnAt(NEXT_ID))).toBeLessThan(haversineM(before, drawnAt(NEXT_ID)) + 1);
    expect(map.getZoom()).toBeCloseTo(zoom, 1);
    expect(cameraMoves(map).length).toBe(moves);
    expect(handoffNotices()).toHaveLength(1);
  });

  it('3D: «Seguir en 3D» goes on with the aircraft as other traffic, its orbit and panel kept', async () => {
    const { map, seconds, rename, drawnAt, waitedAtRename } = renderMonitoring();
    act(() => { follow3dButton().click(); });
    seconds(3);
    expect(follow3dButton()).toHaveAttribute('aria-pressed', 'true');
    const moves = cameraMoves(map).length;
    await rename();
    expect(waitedAtRename, 'never «no tiene posición», not even for a render').toEqual([]);
    expect(query().get('hex')).toBe(HEX);
    expect(query().get('follow')).toBe('1');
    expect(follow3dButton()).toHaveAttribute('aria-pressed', 'true');
    expect(following()).toBe(true);
    expect(noticeText()).toMatch(/^ZZ161 ya no tiene avión emparejado/);
    expect(stopped()).not.toBeInTheDocument();
    seconds(2);
    const panel = screen.getByTestId('follow-3d-panel');
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('Seguimiento en 3D de ZZZ161');
    expect(haversineM(map.getCenter().toArray(), drawnAt(`h:${HEX}`))).toBeLessThan(50);
    expect(cameraMoves(map).length).toBe(moves);
  });

  it('3D: «Seguir en 3D» goes on with the aircraft as the next flight', async () => {
    const { map, seconds, rename, drawnAt, waitedAtRename } = renderMonitoring();
    act(() => { follow3dButton().click(); });
    seconds(3);
    const moves = cameraMoves(map).length;
    await rename(NEXT_ID);
    expect(waitedAtRename, 'never «no tiene posición», not even for a render').toEqual([]);
    expect(query().get('flightId')).toBe(legOf(KEY.noFix));
    expect(query().get('follow')).toBe('1');
    expect(follow3dButton()).toHaveAttribute('aria-pressed', 'true');
    expect(noticeText()).toMatch(/^ZZ161 ya no tiene avión emparejado: sigues a su avión, ahora ZZ500\./);
    expect(stopped()).not.toBeInTheDocument();
    seconds(2);
    expect(haversineM(map.getCenter().toArray(), drawnAt(NEXT_ID))).toBeLessThan(50);
    expect(cameraMoves(map).length).toBe(moves);
    expect(handoffNotices()).toHaveLength(1);
  });

  it('a reload of the old leg with follow=1 waits for it with the usual notice, and hands nothing over', async () => {
    const { seconds } = renderMonitoring({ follow: true, renamed: true });
    seconds(3);
    await act(async () => {});
    expect(query().get('flightId')).toBe(legOf(KEY.arrival));
    expect(query().get('hex')).toBeNull();
    expect(query().get('follow')).toBe('1');
    expect(handoffNotices()).toHaveLength(0);
    expect(waiting()).toBeInTheDocument();
  });

  it('choosing the old leg again after the handoff waits for it, and never hands the aircraft over in a loop', async () => {
    const { seconds, rename } = renderMonitoring();
    act(() => { followButton().click(); });
    seconds(3);
    await rename();
    expect(query().get('hex')).toBe(HEX);
    // The person chooses ZZ161 again on the board: it has no aircraft any more.
    act(() => { within(screen.getByRole('region', { name: 'Tablero de vuelos' })).getByText('ZZ161').click(); });
    seconds(2);
    await act(async () => {});
    seconds(1);
    expect(query().get('flightId')).toBe(legOf(KEY.arrival));
    expect(query().get('hex')).toBeNull();
    expect(waiting()).toBeInTheDocument();
    expect(stopped()).not.toBeInTheDocument();
  });

  describe('the person ends or changes what the map follows (races with the handoff)', () => {
    it('«Seguir» pressed again right after the handoff ends the follow and the map never writes it again', async () => {
      const { seconds, rename } = renderMonitoring();
      act(() => { followButton().click(); });
      seconds(3);
      await rename();
      act(() => { followButton().click(); });
      seconds(2);
      await act(async () => {});
      expect(following()).toBe(false);
      expect(query().get('follow')).toBeNull();
      expect(query().get('hex')).toBe(HEX);
    });

    it('Esc ends «Seguir en 3D» after the handoff and the map never starts it again', async () => {
      const { map, seconds, rename } = renderMonitoring();
      act(() => { follow3dButton().click(); });
      seconds(3);
      await rename();
      pressEscape(map.getCanvas());
      seconds(2);
      await act(async () => {});
      expect(follow3dButton()).toHaveAttribute('aria-pressed', 'false');
      expect(query().get('follow')).not.toBe('1');
    });

    it('«Cerrar detalle» clears the selection and the follow, and the map never hands over afterwards', async () => {
      const { seconds, rename } = renderMonitoring();
      act(() => { followButton().click(); });
      seconds(3);
      act(() => { screen.getByRole('button', { name: 'Cerrar detalle' }).click(); });
      expect(query().get('flightId')).toBeNull();
      await rename();
      seconds(2);
      await act(async () => {});
      expect(query().get('hex')).toBeNull();
      expect(query().get('follow')).toBeNull();
      expect(handoffNotices()).toHaveLength(0);
    });

    it('another flight chosen on the board before the aircraft is renamed is never switched away from', async () => {
      const { seconds, rename } = renderMonitoring();
      act(() => { followButton().click(); });
      seconds(3);
      act(() => { within(screen.getByRole('region', { name: 'Tablero de vuelos' })).getByText('ZZ500').click(); });
      await rename();
      seconds(2);
      await act(async () => {});
      expect(query().get('flightId')).toBe(legOf(KEY.noFix));
      expect(query().get('hex')).toBeNull();
      expect(handoffNotices()).toHaveLength(0);
    });

    // Review of round 2: Next renders a shallow history write later, in a transition (useAppSearchParams writes the
    // history at once). A write that decided the handoff between the person's click and its render handed the old
    // flight's aircraft over on top of the click, and the map's own stale URL then replaced it.
    it('another flight chosen on the board while its render is still to come is never switched away from', async () => {
      const { seconds, goesOn, server, motion } = renderMonitoring();
      act(() => { followButton().click(); });
      seconds(3);
      expect(query().get('follow')).toBe('1');
      // The page's renders of a URL write wait, as Next's transition does: the URL changes at once.
      const native = History.prototype.replaceState;
      const unrendered = [];
      vi.spyOn(window.history, 'replaceState').mockImplementation(function replaceState(state, unused, url) {
        native.call(window.history, state, unused, url);
        if (state == null) unrendered.push(url);
      });
      const renderUrl = () => act(() => {
        unrendered.length = 0;
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      goesOn.set(KEY.arrival, `h:${HEX}`);
      // The read without ZZ161, then the write that decides the handoff (its task still to come)…
      act(() => situation.set(liveOf(motion, server, { matched: false })));
      seconds(1);
      // …and, before that task, the person's click on ZZ500: written, not rendered yet.
      act(() => { within(screen.getByRole('region', { name: 'Tablero de vuelos' })).getByText('ZZ500').click(); });
      expect(unrendered).not.toHaveLength(0);
      expect(query().get('flightId')).toBe(legOf(KEY.noFix));
      await act(async () => {});
      renderUrl();
      vi.mocked(window.history.replaceState).mockRestore();
      seconds(2);
      await act(async () => {});
      expect(query().get('flightId')).toBe(legOf(KEY.noFix));
      expect(query().get('hex')).toBeNull();
      expect(handoffNotices()).toHaveLength(0);
    });
  });
});
