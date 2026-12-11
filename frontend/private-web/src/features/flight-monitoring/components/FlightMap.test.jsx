import { StrictMode } from 'react';
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GPUInitializationError, SERVED_WORKER_URL, sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { PUJ_ARP, RD_BOUNDS, WORLD_CAMERA, boundsCenter, presetTargets, worldCameraZoom } from '../../maps/core/cameraPresets';
import { liveEngineCount } from '../../maps/core/mapEngine';
import { STAND_REFERENCE } from '../../maps/stands/standReference';
import { OPENFREEMAP_TILEJSON, globeProjection, globeSky } from '../../maps/style/occStyle';
import { referenceFeatures } from '../../maps/style/referenceLayers';
import { administratorAccess, DepartmentAccessProvider } from '../../access/DepartmentAccessContext';
import { DepartmentPermissionCodes } from '../../access/testAccess';
import { createOccShellValue, OccShellTestProvider } from '../../admin-occ/shell/testing/occShellFixtures';
import {
  createMapFlights, TRAFFIC_FLIGHT_KEY, TRAFFIC_HEX, TRAFFIC_NOON, TRAFFIC_STATION_ID,
} from '../../maps/testing/trafficFixtures';
import FlightMap from './FlightMap';

vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);
// Inside the OCC shell the map reads the station of the session and the map service; both are synthetic here: the
// session holds the station of the traffic fixtures, and the service answers their scenario without the network.
vi.mock('../../auth/AuthContext', () => ({
  useAuth: () => ({ session: { stationScopes: [{ stationId: '5a000000-0000-4000-8000-000000000001', stationCode: 'PUJ' }] } }),
}));
// The reads of the synthetic service a test makes fail (a 503) from then on, and how many failed.
const failing = vi.hoisted(() => ({ airPicture: false, mapFlights: false, failed: { airPicture: 0, mapFlights: 0 } }));
// A counterpart a test gives the first map flight (an airport of the region the references emphasise), or null.
const variant = vi.hoisted(() => ({ counterpart: null }));
vi.mock('../../../services/occMapService', async () => {
  const actual = await vi.importActual('../../../services/occMapService');
  const { createTrafficScenario } = await import('../../maps/testing/trafficFixtures');
  const simulated = actual.createSimulatedOccMapAdapter({ scenario: createTrafficScenario() });
  const failable = read => async input => {
    if (!failing[read]) return simulated[read === 'airPicture' ? 'getAirPicture' : 'getMapFlights'](input);
    failing.failed[read] += 1;
    throw Object.assign(new Error('The synthetic service is unavailable.'), { status: 503 });
  };
  const getMapFlights = async input => {
    const answer = await failable('mapFlights')(input);
    if (variant.counterpart === null) return answer;
    return { ...answer, flights: answer.flights.map((row, index) => (index === 0 ? { ...row, counterpart: variant.counterpart } : row)) };
  };
  return { ...actual, occMapService: { ...simulated, getAirPicture: failable('airPicture'), getMapFlights } };
});
// The aerodrome weather of the station (PR M8), synthetic as well: a live METAR with the wind of 100° at 13 kt, through
// the simulated adapter, which never touches the network.
vi.mock('../../../services/weatherService', async () => {
  const actual = await vi.importActual('../../../services/weatherService');
  const { createWeatherScenario } = await import('../../maps/testing/weatherFixtures');
  return { ...actual, weatherService: actual.createSimulatedWeatherAdapter({ scenario: createWeatherScenario() }) };
});

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/flight-monitoring?stationId=s-1';
const VIEWPORT_PX = 1440;
const TARGETS = presetTargets({ stands: STAND_REFERENCE });
// The zoom at which the fake map fits the width of `bounds` into `width` pixels.
const fitWidth = (bounds, width = VIEWPORT_PX) => Math.log2((width * 360) / (512 * (bounds[1][0] - bounds[0][0])));

// Synthetic flights of Monitoreo: invented numbers; the first is about 19 NM from PUJ, the second about 110 NM.
function flight(overrides) {
  return { id: 1, flightNumber: 'ZZ101', status: 'approaching', heading: 90, latitude: 18.78, longitude: -68.12, ...overrides };
}
const FAR = { latitude: 19.5, longitude: -69.9 };

function renderFlights(props = {}, { strict = false } = {}) {
  const element = next => {
    const map = <FlightMap flights={[]} selectedFlightId={null} onSelectFlight={() => {}} theme="light" {...next} />;
    return strict ? <StrictMode>{map}</StrictMode> : map;
  };
  let current = props;
  const view = render(element(current));
  return {
    ...view,
    map: fake.state.liveMaps().at(-1) ?? null,
    rerender: next => {
      current = { ...current, ...next };
      view.rerender(element(current));
    },
  };
}

const loadStyle = map => act(() => fake.state.emit(map, 'style.load'));

beforeEach(() => {
  fake.state.reset();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
  window.history.replaceState({}, '', '/');
});

describe('FlightMap', () => {
  it('keeps the page and says the map is unavailable when the map cannot start (no WebGL2); reset and centre buttons are absent', async () => {
    fake.state.reset({ constructorError: new GPUInitializationError() });
    const onSelectFlight = vi.fn();
    const { unmount } = renderFlights({ flights: [flight({ id: 1 }), flight({ id: 2, flightNumber: 'ZZ202' })], onSelectFlight });
    const alert = await screen.findByRole('alert');
    expect(fake.state.maps).toHaveLength(0);
    expect(alert).toHaveTextContent('El mapa no está disponible en este navegador');
    expect(alert).toHaveTextContent('La lista de vuelos sigue funcionando. Para ver el mapa, usa un navegador con la aceleración gráfica activada.');
    expect(screen.getByTestId('flight-map-container')).toBeInTheDocument();
    expect(screen.queryByLabelText('Restablecer vista')).toBeNull();
    expect(screen.queryByLabelText('Centrar PUJ')).toBeNull();
    // The flights stay at hand in the list, with the page's own ids.
    const list = within(alert).getByRole('group', { name: 'Vuelos del mapa' });
    await userEvent.click(within(list).getByRole('button', { name: 'ZZ202' }));
    expect(onSelectFlight).toHaveBeenCalledExactlyOnceWith(2);
    unmount();

    act(() => resetLanguageForTests('en'));
    render(<LanguageScope><FlightMap flights={[flight({ id: 1 })]} selectedFlightId={1} onSelectFlight={() => {}} /></LanguageScope>);
    const english = await screen.findByRole('alert');
    expect(english).toHaveTextContent('The map is not available in this browser');
    expect(within(english).getByRole('button', { name: 'ZZ101' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('mounts one map on the NOC style (no demotiles) with the worker URL set and opens on the Dominican Republic', () => {
    const { map } = renderFlights();
    expect(fake.state.liveMaps()).toEqual([map]);
    expect(fake.state.workerUrl).toBe(SERVED_WORKER_URL);
    const { style } = map.options;
    expect(style.sources.openmaptiles.url).toBe(OPENFREEMAP_TILEJSON);
    expect(JSON.stringify(style)).not.toMatch(/demotiles/);
    expect(style.sources['occ-flights']).toMatchObject({ type: 'geojson', promoteId: 'id' });
    // Monitoreo draws no stands; PUJ is its reference point, not a DOM marker.
    expect(style.sources['occ-stands']).toBeUndefined();
    expect(style.sources['occ-reference']).toBeDefined();
    // M8: the globe with its atmosphere, in the dark theme the map follows (its `theme` prop is ignored), and a zoom
    // out to 1.
    // The globe blends into Mercator (perf lane of 2026-11-28): the style starts from the fallback blend.
    expect(style.projection).toEqual(globeProjection());
    expect(style.sky).toEqual(globeSky('dark'));
    expect(map.options.minZoom).toBe(1);
    expect(map.options.maxZoom).toBe(19.5);
    // It opens on the Dominican Republic and Puerto Rico, which the selector reads as Región.
    expect(map.getZoom()).toBeCloseTo(fitWidth(RD_BOUNDS), 6);
    expect(map.getCenter().lng).toBeCloseTo(boundsCenter(RD_BOUNDS)[0], 9);
    expect(map.getCenter().lat).toBeCloseTo(boundsCenter(RD_BOUNDS)[1], 9);
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-view', 'region');
    // Once fitted, the globe is all Mercator from just under Región (perf lane of 2026-11-28): this view is drawn flat.
    loadStyle(map);
    const [, , , globeZoom, , mercatorZoom] = map.getProjection().type;
    expect(map.getProjection()).toEqual(globeProjection({ globe: globeZoom, mercator: mercatorZoom }));
    expect(globeZoom).toBeGreaterThan(WORLD_CAMERA.zoom);
    expect(map.getZoom()).toBeGreaterThanOrEqual(mercatorZoom);
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-projection', 'mercator');
    expect(screen.getByTestId('flight-map-container').querySelectorAll('.maplibregl-canvas')).toHaveLength(1);
    expect(document.querySelector('.maplibregl-marker')).toBeNull();
    loadStyle(map);
    // PUJ is its reference point, first among the references of PR M8 (without weather or traffic, the usual 08).
    const references = map.getSource('occ-reference').data;
    expect(references.features[0].properties).toEqual({ kind: 'arp', label: 'PUJ' });
    expect(references).toEqual(referenceFeatures());
    expect(within(screen.getByTestId('map-preset-switcher')).getByRole('button', { name: /Región/ }))
      .toHaveAttribute('aria-pressed', 'true');
    // With no flight on screen the legend explains only the world base of the globe (M8), drawn from afar.
    expect(within(screen.getByTestId('map-legend')).getAllByRole('listitem', { hidden: true }).map(item => item.textContent))
      .toEqual(['Luces de las ciudadesNASA Black Marble (2016), desde lejos']);
    expect(map.options.style.sources['occ-world-base'].tiles[0]).toContain('/VIIRS_Black_Marble/default/2016-01-01/');
  });

  it('offers «0 Mundo» first on its selector: the key and the button fly to the globe, and view=world stays in the URL (M8)', async () => {
    const user = userEvent.setup();
    const { map } = renderFlights();
    loadStyle(map);
    const switcher = screen.getByTestId('map-preset-switcher');
    const buttons = within(switcher).getAllByRole('button');
    expect(buttons.map(button => button.getAttribute('aria-keyshortcuts'))).toEqual(['0', '1', '2', '3', '4']);
    expect(buttons[0]).toHaveAccessibleName('Mundo');
    expect(buttons[0]).toHaveAttribute('title', 'Mundo (0)');
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'false');

    fireEvent.keyDown(screen.getByTestId('occ-map'), { key: '0' });
    // At the zoom that keeps its centre in the room the map has (QA of 29 November 2026: «0 Mundo» at 1920).
    const canvas = map.getCanvas();
    const room = { viewport: { width: canvas.clientWidth, height: canvas.clientHeight }, padding: map.padding };
    expect(map.getZoom()).toBeCloseTo(worldCameraZoom(WORLD_CAMERA.zoom, room), 6);
    expect(map.getZoom()).toBeGreaterThanOrEqual(WORLD_CAMERA.zoom);
    expect(map.getCenter().lng).toBeCloseTo(WORLD_CAMERA.center[0], 9);
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-view', 'world');
    expect(within(switcher).getByRole('button', { name: 'Mundo' })).toHaveAttribute('aria-pressed', 'true');
    expect(new URLSearchParams(window.location.search).get('view')).toBe('world');

    await user.click(within(switcher).getByRole('button', { name: /Región/ }));
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-view', 'region');
    await user.click(within(switcher).getByRole('button', { name: 'Mundo' }));
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-view', 'world');
  });

  it('shows its legend, the only «Leyenda» of the map, while a flight is on screen', () => {
    const { map } = renderFlights({ flights: [flight({ id: 1 }), flight({ id: 2, latitude: null, longitude: null })] });
    loadStyle(map);
    // The region view holds the flight about 19 NM from PUJ: the legend explains its aircraft.
    const legend = screen.getByTestId('map-legend');
    expect(screen.getAllByRole('button', { name: 'Leyenda' })).toEqual([within(legend).getByRole('button', { name: 'Leyenda' })]);
    // It opens folded (CN-32): its rail button says so, and its list is there to open.
    expect(within(legend).getByRole('button', { name: 'Leyenda' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(legend).getAllByRole('listitem', { hidden: true }).map(item => item.textContent))
      .toEqual(['Luces de las ciudadesNASA Black Marble (2016), desde lejos', 'VueloApunta según su rumbo; al norte si no se conoce']);
    // Away from the flight (and closer than the world base) there is nothing to explain; the legend comes back with it.
    act(() => map.jumpTo({ center: [-70.55, 19.45], zoom: 12 }));
    expect(screen.queryByTestId('map-legend')).not.toBeInTheDocument();
    act(() => map.jumpTo({ center: [-68.12, 18.78], zoom: 12 }));
    expect(screen.getByTestId('map-legend')).toBeInTheDocument();
  });

  it('says the base map did not load without naming stands it does not draw, and keeps its flights', () => {
    const { map } = renderFlights({ flights: [flight({ id: 1 })] });
    loadStyle(map);
    act(() => fake.state.emit(map, 'error', { sourceId: 'openmaptiles', error: new Error('Failed to fetch') }));
    // Monitoreo opens on the region and draws no stand: the notice speaks of the ELEVANT data, not of stands.
    const root = screen.getByTestId('occ-map');
    expect(root).toHaveAttribute('data-occ-view', 'region');
    expect(root).toHaveAttribute('data-occ-basemap', 'degraded');
    expect(map.options.style.sources['occ-stands']).toBeUndefined();
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('No se pudo cargar el mapa base; reintentando… Los datos de ELEVANT siguen en el mapa.');
    expect(notice.textContent).not.toMatch(/posici/i);
    // It is a notice, not a fallback: the flight is still drawn and its legend still explains it.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(map.getSource('occ-flights').data.features).toHaveLength(1);
    expect(within(screen.getByTestId('map-legend')).getAllByRole('listitem', { hidden: true }).map(item => item.textContent))
      .toEqual(['Luces de las ciudadesNASA Black Marble (2016), desde lejos', 'VueloApunta según su rumbo; al norte si no se conoce']);
    cleanup();

    act(() => resetLanguageForTests('en'));
    render(<LanguageScope><FlightMap flights={[flight({ id: 1 })]} selectedFlightId={null} onSelectFlight={() => {}} /></LanguageScope>);
    const english = fake.state.liveMaps().at(-1);
    loadStyle(english);
    act(() => fake.state.emit(english, 'error', { sourceId: 'openmaptiles', error: new Error('Failed to fetch') }));
    expect(screen.getByRole('status')).toHaveTextContent('The base map could not be loaded; retrying… ELEVANT data is still on the map.');
  });

  it('opens on approach when the linked flight is within 40 NM', () => {
    let view = renderFlights({ flights: [flight({ id: 7 })], selectedFlightId: 7 });
    expect(view.map.getZoom()).toBeCloseTo(fitWidth(TARGETS.approach.bounds), 6);
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-view', 'approach');
    // The view frames the flight: the map does not fly to it as it opens.
    expect(view.map.getCenter().lng).toBeCloseTo(PUJ_ARP[0], 9);
    expect(view.map.cameraCalls.filter(call => call.method !== 'setPadding').map(call => call.method)).toEqual(['jumpTo']);
    view.unmount();

    // A linked flight farther out, or none with a position, opens on the Dominican Republic (M8).
    view = renderFlights({ flights: [flight({ id: 7, ...FAR })], selectedFlightId: 7 });
    expect(view.map.getZoom()).toBeCloseTo(fitWidth(RD_BOUNDS), 6);
    view.unmount();
    view = renderFlights({ flights: [flight({ id: 7, latitude: null, longitude: null })], selectedFlightId: 7 });
    expect(view.map.getZoom()).toBeCloseTo(fitWidth(RD_BOUNDS), 6);
  });

  it('flights with a position reach the flight source in one setData instead of markers, and a symbol click selects the flight', () => {
    const onSelectFlight = vi.fn();
    const flights = [flight({ id: 1 }), flight({ id: 2, ...FAR, heading: null }), flight({ id: 3, latitude: null, longitude: null })];
    const { map, rerender } = renderFlights({ flights, onSelectFlight });
    loadStyle(map);
    const source = map.getSource('occ-flights');
    expect(source.setDataCalls).toHaveLength(1);
    expect(source.data.features.map(feature => [feature.properties, feature.geometry.coordinates])).toEqual([
      [{ id: '1', heading: 90 }, [-68.12, 18.78]],
      [{ id: '2', heading: 0 }, [-69.9, 19.5]],
    ]);
    const ids = map.layerIds();
    expect(ids.slice(ids.indexOf('slot-traffic') + 1, ids.indexOf('slot-selection'))).toEqual(['occ-flights']);
    expect(document.querySelector('.maplibregl-marker')).toBeNull();

    // A flight that moved is one more write on the same map; the same flights read again write nothing.
    rerender({ flights: [flight({ id: 1, latitude: 18.8, longitude: -68.1 }), flights[1], flights[2]] });
    expect(source.setDataCalls).toHaveLength(2);
    expect(source.data.features[0].geometry.coordinates).toEqual([-68.1, 18.8]);
    rerender({ flights: [flight({ id: 1, latitude: 18.8, longitude: -68.1 }), { ...flights[1] }, { ...flights[2] }] });
    expect(source.setDataCalls).toHaveLength(2);
    expect(fake.state.maps).toEqual([map]);

    // A click on a symbol selects that flight with the page's own id.
    fake.state.setRenderedFeatures(map, (_geometry, options) => (options.layers.includes('occ-flights')
      ? [{ id: '2', source: 'occ-flights', layer: { id: 'occ-flights' }, properties: { id: '2', heading: 0 } }]
      : []));
    act(() => fake.state.emit(map, 'click', { point: { x: 10, y: 10 }, lngLat: { lng: -69.9, lat: 19.5 } }));
    expect(onSelectFlight).toHaveBeenCalledExactlyOnceWith(2);
    // Esc on the map clears a selection.
    rerender({ selectedFlightId: 2 });
    const escape = createEvent.keyDown(map.getCanvas(), { key: 'Escape' });
    fireEvent(map.getCanvas(), escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(onSelectFlight).toHaveBeenLastCalledWith(null);
  });

  it('flies to a newly selected flight once it has a position, keeping the zoom', () => {
    const flights = [flight({ id: 1 }), flight({ id: 2, ...FAR }), flight({ id: 3, latitude: null, longitude: null })];
    const { map, rerender } = renderFlights({ flights });
    loadStyle(map);
    const zoom = map.getZoom();
    rerender({ selectedFlightId: 2 });
    expect(map.getCenter().toArray()).toEqual([FAR.longitude, FAR.latitude]);
    expect(map.getZoom()).toBeCloseTo(zoom, 9);
    // Its selection ring is drawn where it is.
    expect(map.getSource('occ-selection').data.features[0].geometry.coordinates).toEqual([FAR.longitude, FAR.latitude]);

    // A flight without a position moves nothing until one arrives.
    const calls = map.cameraCalls.length;
    rerender({ selectedFlightId: 3 });
    expect(map.cameraCalls).toHaveLength(calls);
    rerender({ flights: [flights[0], flights[1], flight({ id: 3, latitude: 18.9, longitude: -68.6 })] });
    expect(map.getCenter().toArray()).toEqual([-68.6, 18.9]);
    // A later re-read of the same flights does not fly again.
    const after = map.cameraCalls.length;
    rerender({ flights: [flights[0], flights[1], flight({ id: 3, latitude: 18.9, longitude: -68.6 })] });
    expect(map.cameraCalls).toHaveLength(after);
  });

  it('no setStyle on theme change', () => {
    const { map, rerender } = renderFlights({ flights: [flight({ id: 1 })], theme: 'light' });
    loadStyle(map);
    rerender({ theme: 'dark' });
    rerender({ theme: 'light' });
    expect(map.styleCalls).toEqual([]);
    expect(map.calls.filter(call => call.method === 'setStyle')).toEqual([]);
    expect(fake.state.maps).toEqual([map]);
  });

  it('«Centrar PUJ» flies to the approach view and «Restablecer vista» fits the flights and PUJ', async () => {
    const user = userEvent.setup();
    const { map, rerender } = renderFlights({ flights: [flight({ id: 1 }), flight({ id: 2, ...FAR })] });
    loadStyle(map);
    await user.click(screen.getByRole('button', { name: 'Centrar PUJ' }));
    expect(map.getZoom()).toBeCloseTo(fitWidth(TARGETS.approach.bounds), 6);
    expect(map.getCenter().lng).toBeCloseTo(PUJ_ARP[0], 9);
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-view', 'approach');

    // PUJ and both flights, with 60 px to spare on every side and the key of the map cleared at the bottom (MON-02).
    const fit = vi.spyOn(map, 'cameraForBounds');
    await user.click(screen.getByRole('button', { name: 'Restablecer vista' }));
    expect(fit).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ absolutePadding: true,
      padding: { top: 60, right: 60, bottom: 160, left: 60 } }));
    expect(map.getZoom()).toBeCloseTo(fitWidth([[FAR.longitude, 0], [-68.12, 0]], VIEWPORT_PX - 120), 6);
    expect(map.getCenter().lng).toBeCloseTo((FAR.longitude - 68.12) / 2, 9);
    expect(map.getCenter().lat).toBeCloseTo((PUJ_ARP[1] + FAR.latitude) / 2, 9);
    expect(map.getPitch()).toBe(0);

    // With an empty board it goes back to the Dominican Republic it opened on (M8), even while the traffic draws AVIAM
    // aircraft far away (QA of 2026-11-28, MON-02: not a framing from Canada to the Caribbean).
    rerender({ flights: [], framePoints: [[-79.6, 43.7], [-73.8, 40.6]] });
    await user.click(screen.getByRole('button', { name: 'Restablecer vista' }));
    expect(map.getZoom()).toBeCloseTo(fitWidth(RD_BOUNDS), 6);
    expect(map.getCenter().lng).toBeCloseTo(boundsCenter(RD_BOUNDS)[0], 9);
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-view', 'region');
    // Both buttons only fly: the URL keeps no view.
    expect(window.location.search).toBe('?stationId=s-1');
    expect(screen.getByRole('button', { name: 'Restablecer vista' })).toHaveAttribute('title', 'Restablecer vista');
  });

  it('leaves exactly one live map after a StrictMode double mount', async () => {
    const user = userEvent.setup();
    const before = liveEngineCount();
    const { unmount } = renderFlights({ flights: [flight({ id: 1 })] }, { strict: true });
    expect(fake.state.maps).toHaveLength(2);
    const [first, map] = fake.state.maps;
    expect(fake.state.liveMaps()).toEqual([map]);
    expect(liveEngineCount()).toBe(before + 1);
    expect(screen.getByTestId('flight-map-container').querySelectorAll('.maplibregl-canvas')).toHaveLength(1);
    // The map that stayed is the one that answers: it has the flights and its buttons move it.
    loadStyle(map);
    expect(map.getSource('occ-flights').data.features).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Centrar PUJ' }));
    expect(map.getZoom()).toBeCloseTo(fitWidth(TARGETS.approach.bounds), 6);
    expect(first.cameraCalls.filter(call => call.method !== 'setPadding' && call.method !== 'jumpTo')).toEqual([]);
    unmount();
    expect(fake.state.liveMaps()).toEqual([]);
    expect(liveEngineCount()).toBe(before);
  });

  it("fills the page's stage and floats the page's panels inside it, framed by the insets the page measures (M1)", () => {
    const panel = <section aria-label="Panel de prueba" data-testid="test-panel" />;
    const { map } = renderFlights({ flights: [flight({ id: 1 })], panels: panel,
      insets: { top: 0, right: 480, bottom: 0, left: 404 } });
    loadStyle(map);
    const root = screen.getByTestId('occ-map');
    // The map fills its box with no frame of its own (CN-32's rounded work-map slab is gone).
    expect(root.className).not.toContain('rounded-md');
    // The panels float inside the map, so the rail's menus open over them.
    expect(root).toContainElement(screen.getByTestId('test-panel'));
    // The insets reach OccMap: its variables place the controls and the key of the map.
    expect(root.style.getPropertyValue('--occ-map-inset-left')).toBe('404px');
    expect(root.style.getPropertyValue('--occ-map-inset-right')).toBe('480px');
  });
});
describe('FlightMap inside the OCC shell (live traffic, PR M5)', () => {
  const ACCESS = administratorAccess('operations', DepartmentPermissionCodes.operations);
  // The page's flights of the visit ZZ161 (ids are leg ids, as the planning snapshot gives them), and one more.
  const [arrivalRow, departureRow] = createMapFlights().flights;
  const pageFlight = (row, extra = {}) => ({ id: row.legId, flightNumber: row.flightNumber, latitude: null, longitude: null,
    heading: null, ...extra });
  const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  // `shell` (createOccShellValue) lets a test announce `occ_planning` and read the shell's list of sources.
  function renderLive(props = {}, { shell } = {}) {
    const element = next => (
      <DepartmentAccessProvider initialAccess={ACCESS} load={vi.fn().mockResolvedValue(ACCESS)} observe={false}>
        <OccShellTestProvider value={shell}>
          <FlightMap flights={[pageFlight(arrivalRow), pageFlight(departureRow)]} selectedFlightId={null}
            onSelectFlight={() => {}} theme="dark" {...next} />
        </OccShellTestProvider>
      </DepartmentAccessProvider>
    );
    const view = render(element(props));
    return { ...view, map: fake.state.liveMaps().at(-1), rerender: next => view.rerender(element({ ...props, ...next })) };
  }
  const drawnIds = map => map.getSource('occ-traffic').updateDataCalls.flatMap(diff => diff.add.map(feature => feature.properties.id));
  const airTrafficSource = shell => shell.sourceStore.getSnapshot().find(item => item.id === 'airTraffic') ?? null;
  const trafficChip = () => within(screen.getByTestId('map-source-status')).queryByRole('status', { name: 'Estado del tráfico' });
  const flightsNotice = () => screen.queryByRole('status', { name: 'Estado de los vuelos de AVIAM' });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(Date.parse(TRAFFIC_NOON));
    Object.assign(failing, { airPicture: false, mapFlights: false, failed: { airPicture: 0, mapFlights: 0 } });
    variant.counterpart = null;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('draws the live traffic of the station, says nothing more while all is well and credits its source', async () => {
    const { map } = renderLive();
    expect(map.options.style.sources['occ-traffic']).toMatchObject({ type: 'geojson', promoteId: 'id' });
    loadStyle(map);
    await flush();
    const drawn = map.getSource('occ-traffic').updateDataCalls.flatMap(diff => diff.add.map(feature => feature.properties.id));
    expect(drawn).toContain(`f:${TRAFFIC_FLIGHT_KEY.arrival}`);
    expect(drawn).toContain(`h:${TRAFFIC_HEX.overflight}`);
    // The credit of the aircraft data, once, as a link over the map (not in its attribution); no chip while the picture
    // is Live.
    const status = screen.getByTestId('map-source-status');
    expect(within(status).getByRole('link', { name: 'Red ADS-B de prueba' })).toHaveAttribute('href', 'https://example.org/adsb');
    expect(within(status).queryByRole('status')).not.toBeInTheDocument();
    const attribution = map.controls.find(entry => entry.control instanceof fake.module.AttributionControl).control;
    expect(attribution.options.customAttribution).not.toContain('Datos de aeronaves');
    // The legend explains the traffic on screen.
    expect(within(screen.getByTestId('map-legend')).getAllByRole('listitem', { hidden: true })[0])
      .toHaveTextContent('Vuelo de AVIAM que llega');
  });

  it('passes the weather and the map flights to the map', async () => {
    // The centrelines with the runway in use and the airports of the region, on the source of what comes from OurAirports.
    const features = map => map.getSource('occ-reference-ourairports').data.features;
    const runwayOf = map => features(map).filter(item => item.properties.kind === 'centrelineLabel')
      .map(item => item.properties.label);
    // The synthetic picture has ZZ161 live on final for 08: the recent live arrivals decide the runway first.
    const first = renderLive();
    loadStyle(first.map);
    await flush();
    expect(runwayOf(first.map)).toEqual(['Pista 08 (según las llegadas)']);
    first.unmount();

    // Without the air picture, the live METAR's wind (100° at 13 kt) sets it: 08, estimated from the wind.
    failing.airPicture = true;
    // And one of today's flights comes from Santo Domingo (invented), an airport of the region.
    variant.counterpart = { iataCode: 'SDQ', icaoCode: 'MDSD', name: 'Las Américas', latitude: 18.4297, longitude: -69.6689 };
    const { map } = renderLive();
    loadStyle(map);
    await flush();
    expect(runwayOf(map)).toEqual(['Pista 08 (estimada por el viento)']);
    expect(features(map).filter(item => item.properties.kind === 'centreline' && item.properties.inUse)
      .map(item => [item.properties.ident, item.properties.source])).toEqual([['08', 'wind']]);
    // The map flights name the counterparts: Santo Domingo is emphasised, the other airports of the region are not; on
    // the globe (M8) the world's airports of today's other flights are too, and every Dominican airport is marked rd.
    const airports = features(map).filter(item => item.properties.kind === 'airport');
    expect(airports.filter(item => item.properties.counterpart && !item.properties.world).map(item => item.properties.label))
      .toEqual(['MDSD/SDQ']);
    expect(airports.filter(item => item.properties.rd).map(item => item.properties.icao)).toEqual(
      expect.arrayContaining(['MDPC', 'MDSD', 'MDST', 'MDLR', 'MDPP', 'MDCY', 'MDJB', 'MDBH', 'MDCR', 'MDSI']));
    // The reference sources are written when what they draw changes, not on every read of the traffic or the flights.
    const writesOf = () => ['occ-reference', 'occ-reference-ourairports'].map(id => map.getSource(id).setDataCalls.length);
    const writes = writesOf();
    await flush(30_000);
    expect(writesOf()).toEqual(writes);
  });

  it('keeps the traffic chip on the air picture when the AVIAM flights fail, and says that apart', async () => {
    const shell = createOccShellValue();
    failing.mapFlights = true;
    const { map } = renderLive({}, { shell });
    loadStyle(map);
    await flush();
    expect(failing.failed.mapFlights).toBe(1);
    // The picture is Live: its aircraft are drawn, as other traffic while no flight names them, with their credit.
    expect(drawnIds(map)).toContain(`h:${TRAFFIC_HEX.arrival}`);
    const status = screen.getByTestId('map-source-status');
    expect(within(status).getByRole('link', { name: 'Red ADS-B de prueba' })).toBeInTheDocument();
    // No chip says that the traffic is down or late: the chip and the shell's list of sources agree that it is live.
    expect(trafficChip()).not.toBeInTheDocument();
    expect(status).not.toHaveTextContent(/No hay tráfico en vivo|Tráfico con retraso/);
    expect(airTrafficSource(shell)).toMatchObject({ state: 'ok' });
    // The AVIAM flights say it on their own, and «Reintentar» reads them again.
    const notice = flightsNotice();
    expect(notice).toHaveTextContent('No se pudieron cargar los vuelos de AVIAM.');
    failing.mapFlights = false;
    fireEvent.click(within(notice).getByRole('button', { name: 'Reintentar' }));
    await flush();
    expect(flightsNotice()).not.toBeInTheDocument();
    expect(drawnIds(map)).toContain(`f:${TRAFFIC_FLIGHT_KEY.arrival}`);
    expect(trafficChip()).not.toBeInTheDocument();
  });

  it('says nothing of the traffic when a refresh of the AVIAM flights fails', async () => {
    const shell = createOccShellValue();
    const { map } = renderLive({}, { shell });
    loadStyle(map);
    await flush();
    failing.mapFlights = true;
    act(() => shell.announce(['occ_planning']));
    await flush(3_000);
    expect(failing.failed.mapFlights).toBe(1);
    // The map keeps the flights of its last read and the traffic stays live: no chip and no notice.
    expect(within(screen.getByTestId('map-source-status')).queryByRole('status')).not.toBeInTheDocument();
    expect(drawnIds(map)).toContain(`f:${TRAFFIC_FLIGHT_KEY.arrival}`);
    expect(airTrafficSource(shell)).toMatchObject({ state: 'ok' });
  });

  it('ages the picture on the server clock after a refresh of it fails', async () => {
    const shell = createOccShellValue();
    const { map } = renderLive({}, { shell });
    loadStyle(map);
    await flush();
    expect(trafficChip()).not.toBeInTheDocument();
    // The next picture, 10 s later, fails. The one on screen was 2 s old when the server answered it at noon.
    failing.airPicture = true;
    await flush(10_000);
    expect(failing.failed.airPicture).toBe(1);
    expect(airTrafficSource(shell)).toMatchObject({ state: 'delayed' });
    expect(trafficChip()).toHaveTextContent('Tráfico con retraso: último dato hace 12 s.');
    // It keeps counting with the server's clock between two reads, never from the instant of the last answer.
    await flush(5_000);
    expect(trafficChip()).toHaveTextContent('Tráfico con retraso: último dato hace 17 s.');
    await flush(20_000);
    expect(failing.failed.airPicture).toBe(2);
    expect(trafficChip()).toHaveTextContent('Tráfico con retraso: último dato hace 37 s.');
    // The picture answers again: the chip goes.
    failing.airPicture = false;
    await flush(40_000);
    expect(trafficChip()).not.toBeInTheDocument();
    expect(airTrafficSource(shell)).toMatchObject({ state: 'ok' });
  });

  it('draws a flight the traffic shows once, as traffic, and selects the page\'s flight from its aircraft', async () => {
    const onSelectFlight = vi.fn();
    // ZZ161 has a position of its own on the page, but the traffic already draws its aircraft: it is not drawn twice.
    const { map } = renderLive({ onSelectFlight,
      flights: [pageFlight(arrivalRow, { latitude: 18.9, longitude: -68.6, heading: 90 }), pageFlight(departureRow, { latitude: 19, longitude: -68.5 })] });
    loadStyle(map);
    await flush();
    expect(map.getSource('occ-flights').data.features.map(feature => feature.properties.id)).toEqual([departureRow.legId]);

    // A click on the ELEVANT aircraft selects the page's flight by its leg.
    const click = feature => {
      fake.state.setRenderedFeatures(map, (_geometry, options) => (options.layers.includes(feature.layer.id) ? [feature] : []));
      return act(async () => { fake.state.emit(map, 'click', { point: { x: 100, y: 100 }, lngLat: { lng: -68.5, lat: 18.5 } }); });
    };
    await click({ layer: { id: 'occ-traffic-aviam' }, properties: { id: `f:${TRAFFIC_FLIGHT_KEY.arrival}`, flightKey: TRAFFIC_FLIGHT_KEY.arrival } });
    expect(onSelectFlight).toHaveBeenLastCalledWith(arrivalRow.legId);
    // The demo arrival has no row on the page: it is selected by its key.
    await click({ layer: { id: 'occ-traffic-aviam' }, properties: { id: `f:${TRAFFIC_FLIGHT_KEY.demoArrival}`, flightKey: TRAFFIC_FLIGHT_KEY.demoArrival } });
    expect(onSelectFlight).toHaveBeenLastCalledWith(TRAFFIC_FLIGHT_KEY.demoArrival);
    // Other traffic is selected by its address in the URL, and the page's flight is let go.
    await click({ layer: { id: 'occ-traffic-other' }, properties: { id: `h:${TRAFFIC_HEX.overflight}`, hex: TRAFFIC_HEX.overflight } });
    expect(onSelectFlight).toHaveBeenLastCalledWith(null);
    expect(new URLSearchParams(window.location.search).get('hex')).toBe(TRAFFIC_HEX.overflight);
    expect(new URLSearchParams(window.location.search).get('stationId')).toBe('s-1');
  });

  it('M8: draws the great circles of every AVIAM flight, leaves the chosen one to its route and dims what the board filters out', async () => {
    const { map, rerender } = renderLive();
    // One thin line in the reference slot, part of the style from the start (no setStyle).
    expect(map.options.style.sources['occ-flight-routes']).toMatchObject({ type: 'geojson' });
    expect(map.options.style.layers.find(layer => layer.id === 'occ-flight-routes-line'))
      .toMatchObject({ type: 'line', source: 'occ-flight-routes', metadata: { 'occ:group': 'traffic.routes' } });
    loadStyle(map);
    await flush();
    const routes = () => map.getSource('occ-flight-routes').setDataCalls.at(-1)?.features ?? [];
    const keys = createMapFlights().flights.map(row => row.flightKey);
    expect(routes().map(feature => feature.id).sort()).toEqual([...keys].sort());
    expect(routes().every(feature => feature.properties.outside === false)).toBe(true);
    const arrivalRoute = routes().find(feature => feature.id === TRAFFIC_FLIGHT_KEY.arrival);
    expect(arrivalRoute.properties).toMatchObject({ direction: 'Arrival', code: 'MIA' });
    // An arrival ends at the station.
    const end = arrivalRoute.geometry.coordinates.at(-1);
    expect(end[0]).toBeCloseTo(createMapFlights().stationAirport.longitude, 3);
    // Written again only when what they draw changes, not on every read.
    const writes = map.getSource('occ-flight-routes').setDataCalls.length;
    await flush(30_000);
    expect(map.getSource('occ-flight-routes').setDataCalls).toHaveLength(writes);

    // The chosen flight keeps its own highlighted route: its great circle is left out.
    rerender({ selectedFlightId: arrivalRow.legId });
    await flush();
    expect(routes().map(feature => feature.id)).not.toContain(TRAFFIC_FLIGHT_KEY.arrival);

    // The board's filter keeps the departure: every other route is dimmed, and so is every other AVIAM aircraft but the
    // chosen one.
    rerender({ selectedFlightId: arrivalRow.legId, emphasisedFlightIds: [String(departureRow.legId)] });
    await flush();
    expect(routes().filter(feature => !feature.properties.outside).map(feature => feature.id))
      .toEqual([TRAFFIC_FLIGHT_KEY.departure]);
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.demoArrival}`)).toEqual({ outside: true });
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.departure}`)?.outside).toBeUndefined();
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.arrival}`)?.outside).toBeUndefined();
    expect(within(screen.getByTestId('map-legend')).getByText('Fuera del filtro del tablero')).toBeInTheDocument();

    // No filter: nothing dimmed.
    rerender({ selectedFlightId: arrivalRow.legId, emphasisedFlightIds: null });
    await flush();
    expect(routes().every(feature => feature.properties.outside === false)).toBe(true);
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.demoArrival}`)).toEqual({ outside: false });
  });

  it('M8: keeps the aircraft of a kept visit, whichever leg the air picture draws it under', async () => {
    const { map, rerender } = renderLive();
    loadStyle(map);
    await flush();
    const routes = () => map.getSource('occ-flight-routes').setDataCalls.at(-1)?.features ?? [];
    // The board keeps the departure ZZ162 alone, nothing chosen: the visit's aircraft is drawn under its arrival's key
    // (still inbound), and it is the departure's aircraft too, so it is not dimmed; the departure's route alone is kept.
    rerender({ emphasisedFlightIds: [String(departureRow.legId)] });
    await flush();
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.arrival}`)?.outside).toBeFalsy();
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.demoArrival}`)).toEqual({ outside: true });
    expect(routes().filter(feature => !feature.properties.outside).map(feature => feature.id))
      .toEqual([TRAFFIC_FLIGHT_KEY.departure]);
    // The board keeps the arrival ZZ161 alone: its aircraft stays too.
    rerender({ emphasisedFlightIds: [String(arrivalRow.legId)] });
    await flush();
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.arrival}`)?.outside).toBeFalsy();
    expect(map.featureStateOf('occ-traffic', `f:${TRAFFIC_FLIGHT_KEY.demoArrival}`)).toEqual({ outside: true });
    expect(routes().filter(feature => !feature.properties.outside).map(feature => feature.id))
      .toEqual([TRAFFIC_FLIGHT_KEY.arrival]);
  });

  it('shows the chosen flight drawn by the traffic in cyan, by the page\'s leg id', async () => {
    const { map, rerender } = renderLive();
    loadStyle(map);
    await flush();
    rerender({ selectedFlightId: arrivalRow.legId });
    await flush();
    const last = map.getSource('occ-traffic').updateDataCalls.at(-1);
    expect(last.update).toEqual(expect.arrayContaining([{ id: `f:${TRAFFIC_FLIGHT_KEY.arrival}`, addOrUpdateProperties:
      expect.arrayContaining([{ key: 'selected', value: true }]) }]));
  });

  it('is the plain map outside the OCC shell, without live traffic', () => {
    const { map } = renderFlights({ flights: [flight({ id: 1 })], selectedFlightId: 1,
      detail: <div role="dialog" aria-label="Detalle del vuelo ZZ101" /> });
    expect(map.options.style.sources['occ-traffic']).toBeUndefined();
    expect(screen.queryByTestId('map-source-status')).not.toBeInTheDocument();
    expect(TRAFFIC_STATION_ID).toBe('5a000000-0000-4000-8000-000000000001');
    // Without the traffic there is no data block, and the layers menu offers the references alone (PR M8): the page's
    // own card of its flight shows instead.
    loadStyle(map);
    expect(screen.queryByTestId('flight-data-block')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('map-layers-menu')).getByRole('button', { name: 'Capas' }));
    expect(screen.getByRole('group', { name: 'Referencias' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Tráfico' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('occ-map')).getByRole('dialog', { name: 'Detalle del vuelo ZZ101' })).toBeInTheDocument();
  });

  it('renders the data block in the inspector of the page when the page gives its slot, so the flight has one card', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    try {
      const { map, rerender } = renderLive({ selectedFlightId: arrivalRow.legId, dataBlockSlot: slot });
      loadStyle(map);
      await flush();
      // In the slot, embedded: a group without its own heading, «Cerrar» or links; the map holds no card.
      const block = within(slot).getByRole('group', { name: 'Vuelo ZZ161' });
      expect(block).toHaveAttribute('data-variant', 'embedded');
      expect(block).toHaveTextContent('Llega 11:10 · en 10 min');
      expect(block).not.toHaveClass('occ-map-docked-block');
      expect(within(screen.getByTestId('occ-map')).queryByTestId('flight-data-block')).not.toBeInTheDocument();
      // Through a portal it keeps the map's context: «Seguir» is the map's switch.
      expect(within(block).getByRole('button', { name: 'Seguir' })).toHaveAttribute('aria-pressed', 'false');
      // Without the slot, back on the map at the top left of the area the page's panels leave in sight (M1).
      rerender({ dataBlockSlot: null });
      const docked = within(screen.getByTestId('occ-map')).getByRole('dialog', { name: 'Vuelo ZZ161' });
      // MON-07 (2026-12-01): it drops under the folded header of «Seguir en 3D» when both would meet (occ-map.css).
      expect(docked.style.top).toBe('calc(var(--occ-map-inset-top, 0px) + 12px + var(--occ-map-docked-drop, 0px))');
      expect(docked.style.left).toBe('calc(var(--occ-map-inset-left, 0px) + 12px)');
      // MON-07 (2026-11-29): docked, it gives way to the open panel of «Seguir en 3D» (occ-map.css); in the slot, never.
      expect(docked).toHaveClass('occ-map-docked-block');
      expect(slot).toBeEmptyDOMElement();
    } finally {
      slot.remove();
    }
  });

  it('with follow3dButton (Monitoreo de vuelos) the rail has «Seguir en 3D» right under «Seguir» (M4)', async () => {
    const { map } = renderLive({ selectedFlightId: arrivalRow.legId, follow3dButton: true });
    loadStyle(map);
    await flush();
    const dock = screen.getByTestId('map-preset-switcher').parentElement;
    const rail = within(dock).getAllByRole('button');
    expect(rail.indexOf(within(dock).getByRole('button', { name: 'Seguir en 3D' })))
      .toBe(rail.indexOf(within(dock).getByRole('button', { name: 'Seguir' })) + 1);
    expect(within(dock).getByRole('button', { name: 'Seguir en 3D' })).toBeEnabled();
  });

  it('shows the data block of the selected flight', async () => {
    const onSelectFlight = vi.fn();
    const { map, rerender } = renderLive({ selectedFlightId: arrivalRow.legId, onSelectFlight });
    loadStyle(map);
    await flush();
    // Docked at the top left of the area in sight, named with the flight number, with its route, its time and where its
    // position comes from.
    const block = screen.getByRole('dialog', { name: 'Vuelo ZZ161' });
    expect(block).toBe(screen.getByTestId('flight-data-block'));
    expect(block.style.top).toContain('--occ-map-inset-top');
    expect(block.style.left).toContain('--occ-map-inset-left');
    expect(within(block).getByText('MIA')).toBeInTheDocument();
    expect(block).toHaveTextContent('Llega 11:10 · en 10 min');
    expect(block).toHaveTextContent('Posición A5');
    const sourceLine = () => screen.getByTestId('flight-data-block').querySelector('[data-source-line]');
    // The age of what is seen (10 December 2026): its last fix is 4 s old, and the map plays it back 7.6 s late.
    expect(sourceLine()).toHaveTextContent('En vivo · hace 7 s');
    expect(within(block).getByRole('link', { name: 'Ver escala' }))
      .toHaveAttribute('href', `/admin-occ/planning?stationId=${TRAFFIC_STATION_ID}&flightId=${arrivalRow.legId}`);
    // The map reads the aircraft's track once and draws its route (PR M6): what it flew observed and estimated from
    // Miami, and still to fly along its trajectory to A5, with the touchdown, the runway exit and the stand marked.
    const route = map.getSource('occ-route').data;
    expect(route.features.map(feature => feature.properties.part))
      .toEqual(['flownObserved', 'flownEstimated', 'remaining', 'mark', 'mark', 'mark']);
    expect(route.features.at(-1).properties).toMatchObject({ mark: 'stand', standCode: 'A5' });
    // «Seguir» is the block's first action, and the dock has it beside the view selector.
    expect(within(block).getByRole('button', { name: 'Seguir' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(screen.getByTestId('map-preset-switcher').parentElement).getByRole('button', { name: 'Seguir' }))
      .toHaveAttribute('aria-keyshortcuts', 'S');
    // M4: without the page's opt-in the rail has no «Seguir en 3D»; the block keeps its own.
    expect(within(screen.getByTestId('map-preset-switcher').parentElement)
      .queryByRole('button', { name: 'Seguir en 3D' })).not.toBeInTheDocument();
    // It stays while the aircraft has a fix ahead to reach: its delay is the same two seconds later.
    await flush(2_000);
    expect(sourceLine()).toHaveTextContent('En vivo · hace 7 s');
    // «Cerrar» lets the flight go.
    fireEvent.click(within(screen.getByTestId('flight-data-block')).getByRole('button', { name: 'Cerrar' }));
    expect(onSelectFlight).toHaveBeenLastCalledWith(null);

    // Other traffic chosen by its address: its own block, «Otro tráfico», without a route to anywhere.
    rerender({ selectedFlightId: null });
    act(() => window.history.replaceState({}, '', `${PAGE}&hex=${TRAFFIC_HEX.overflight}`));
    act(() => window.dispatchEvent(new PopStateEvent('popstate')));
    await flush();
    const other = screen.getByRole('dialog', { name: 'Vuelo ZZZ804' });
    expect(within(other).getByText('Otro tráfico')).toBeInTheDocument();
    expect(map.getSource('occ-route').data.features.map(feature => feature.properties.part)).toEqual(['flownObserved']);
    // The layers menu is in the dock.
    expect(within(screen.getByTestId('map-layers-menu')).getByRole('button', { name: 'Capas' })).toBeInTheDocument();
  });

  it('keeps the page\'s card for a flight the map does not know', async () => {
    const card = <div role="dialog" aria-label="Detalle del vuelo ZZ999" />;
    const outside = { id: 'leg-zz999', flightNumber: 'ZZ999', latitude: null, longitude: null, heading: null };
    const { map, rerender } = renderLive({ flights: [pageFlight(arrivalRow), outside], selectedFlightId: outside.id,
      detail: card });
    // Nothing while the map reads, so no card flashes before the map's own.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    loadStyle(map);
    await flush();
    expect(screen.getByRole('dialog', { name: 'Detalle del vuelo ZZ999' })).toBeInTheDocument();
    expect(screen.queryByTestId('flight-data-block')).not.toBeInTheDocument();
    // A flight the map knows has its data block, and the page's card goes.
    rerender({ selectedFlightId: arrivalRow.legId, detail: <div role="dialog" aria-label="Detalle del vuelo ZZ161" /> });
    await flush();
    expect(screen.getAllByRole('dialog').map(dialog => dialog.getAttribute('aria-label'))).toEqual(['Vuelo ZZ161']);
    cleanup();

    // While the map cannot draw, its fallback list covers it: the page's card stays, not the map's data block.
    fake.state.reset({ constructorError: new GPUInitializationError() });
    renderLive({ selectedFlightId: arrivalRow.legId, detail: <div role="dialog" aria-label="Detalle del vuelo ZZ161" /> });
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('El mapa no está disponible en este navegador');
    expect(screen.getAllByRole('dialog').map(dialog => dialog.getAttribute('aria-label'))).toEqual(['Detalle del vuelo ZZ161']);
    expect(screen.queryByTestId('flight-data-block')).not.toBeInTheDocument();
  });
});
