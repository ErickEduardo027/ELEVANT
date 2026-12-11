import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { toWeatherReading } from '../../../services/weatherService';
import OccMap from '../core/OccMap';
import { OCC_MAP_IDLE, OccMapContext } from '../core/OccMapContext';
import { readMapLayerPreferences } from '../core/mapLayerPreferences';
import { WEATHER_SCREENS, resetWeatherChoicesForTests } from '../core/weatherChoice';
import {
  createAerodromeWeather, createRadarFrames, createRegionWeather, createSigmets, WEATHER_NOON,
} from '../testing/weatherFixtures';
import { createSimulatedSatelliteImagery } from '../useSatelliteImagery';
import MapDock from './MapDock';
import MapLayersMenu from './MapLayersMenu';
import MapLegend from './MapLegend';
import MapWeatherMenu, { WEATHER_MENU_KEYS } from './MapWeatherMenu';

vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

// CLIMA-OPCIONAL (decision of Erick of 29 November 2026): the «Clima» button of the rail and its short menu, over the
// synthetic weather of the lab's noon and a simulated GIBS; nothing here calls aviationweather.gov or GIBS.

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/console?stationId=s-1';
const SCREEN = WEATHER_SCREENS.console;
const NOON = Date.parse(WEATHER_NOON);

function weatherAt() {
  const reading = toWeatherReading(createAerodromeWeather(), { receivedAt: NOON });
  return { status: reading.observation ? 'success' : 'empty', data: reading.observation, apiStatus: reading.apiStatus,
    taf: reading.taf, source: reading.source };
}
const read = data => ({ status: 'success', data });
const REGION_WEATHER = { region: read(createRegionWeather()), sigmets: read(createSigmets()),
  wind: { status: 'loading', data: null }, radar: read(createRadarFrames()), demo: false };

// No aircraft: the traffic only puts the region's airports in the legend, so it has something to list.
const NO_TRAFFIC = Object.freeze({ aircraft: [], trails: null, route: null, source: null, flights: [] });

function renderMap({ defaultView = 'approach', memory = SCREEN, weather = weatherAt(), wrap = node => node } = {}) {
  const service = createSimulatedSatelliteImagery({ goes: { time: '2026-11-13T14:50:00Z' },
    domains: { geocolor: ['2026-11-13T14:20:00Z'], ir: ['2026-11-13T14:50:00Z'] } });
  const view = render(wrap(
    <OccMap defaultView={defaultView} frozenAt={NOON} weather={weather} regionWeather={REGION_WEATHER}
      satelliteService={service} weatherMemory={memory} traffic={NO_TRAFFIC}>
      <MapDock>
        <MapWeatherMenu />
        <MapLayersMenu />
        <MapLegend />
      </MapDock>
    </OccMap>,
  ));
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  return { ...view, map, service };
}

const menuRoot = () => screen.getByTestId('map-weather-menu');
const weatherButton = (name = /^Clima/) => within(menuRoot()).getByRole('button', { name });
// The panel by the button's aria-controls: a hidden panel has no accessible name to find it by.
const weatherPanel = () => {
  const panel = document.getElementById(within(menuRoot()).getByRole('button').getAttribute('aria-controls'));
  expect(panel).toHaveAttribute('role', 'group');
  return panel;
};
const box = name => within(weatherPanel()).getByRole('checkbox', { name, hidden: true });
const layersButton = () => within(screen.getByTestId('map-layers-menu')).getByRole('button', { name: 'Capas' });
const capasWeather = () => screen.getByRole('group', { name: 'Meteorología', hidden: true });
const press = (target, key, init = {}) => {
  const event = createEvent.keyDown(target, { key, ...init });
  fireEvent(target, event);
  return event;
};
// What the screen keeps (core/mapLayerPreferences.js): its own choices, the weather keys among them.
const kept = () => readMapLayerPreferences(SCREEN).chosen;
const settle = () => act(() => new Promise(resolve => { setTimeout(resolve, 0); }));
// The wind as queryRenderedFeatures answers it while its layer is in the map.
function drawWind(map) {
  fake.state.setRenderedFeatures(map, (_geometry, options) => {
    if (!options.layers.includes('occ-weather-wind') || !map.getLayer('occ-weather-wind')) return [];
    const [airfield] = map.getSource('occ-weather-wind')?.data.features ?? [];
    return airfield ? [{ layer: { id: 'occ-weather-wind' }, properties: airfield.properties }] : [];
  });
}

beforeEach(() => {
  fake.state.reset();
  window.localStorage.clear();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
  resetWeatherChoicesForTests();
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('MapWeatherMenu', () => {
  it('lists the weather the map offers, all off, each with its hint, in the order a person looks for it', () => {
    renderMap({ defaultView: 'region' });
    const button = weatherButton();
    expect(button).toHaveAccessibleName('Clima');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('title', 'Elegir qué clima ver');
    expect(button).toHaveAttribute('aria-controls', weatherPanel().id);
    expect(button.querySelector('[data-weather-on]')).toBeNull();
    expect(weatherPanel()).not.toBeVisible();

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('title', 'Ocultar el menú del clima');
    expect(weatherPanel()).toBeVisible();
    const rows = [...weatherPanel().querySelectorAll('[data-weather-key]')].map(row => row.dataset.weatherKey);
    expect(rows).toEqual(WEATHER_MENU_KEYS);
    const names = within(weatherPanel()).getAllByRole('checkbox').map(input => input.labels[0].textContent);
    expect(names).toEqual(['Bucle de satélite', 'Radar de lluvia', 'Estaciones METAR', 'SIGMET', 'Viento en pista',
      'Nubes por satélite', 'Lluvia estimada']);
    expect(within(weatherPanel()).getAllByRole('checkbox').every(input => input.checked === false)).toBe(true);
    // Each hint, then where its value comes from (10 December 2026): nobody chose any, so the view's default.
    expect(box('Bucle de satélite')).toHaveAccessibleDescription('Nubes de las últimas horas, en movimiento Por omisión');
    expect(box('Radar de lluvia')).toHaveAccessibleDescription('Lluvia reciente en la región Por omisión');
    expect(box('Estaciones METAR'))
      .toHaveAccessibleDescription('Categoría de vuelo y viento de cada aeródromo Por omisión');
    expect(box('SIGMET')).toHaveAccessibleDescription('Fenómenos peligrosos vigentes Por omisión');
    expect(box('Viento en pista').getAttribute('aria-describedby')).not.toBeNull();
    expect(within(weatherPanel()).getByText('Todo apagado: el mapa no lee el clima.')).toBeInTheDocument();
  });

  it('shares the choice with «Capas» → «Meteorología», remembers it for the screen and marks the button', () => {
    renderMap({ defaultView: 'region' });
    fireEvent.click(weatherButton());
    fireEvent.click(box('Radar de lluvia'));
    expect(box('Radar de lluvia')).toBeChecked();
    expect(kept()).toEqual({ 'weather.radar': true });
    expect(readMapLayerPreferences(SCREEN).origins).toEqual({ 'weather.radar': 'screen' });
    // The mark: a small cyan dot, and the words for a screen reader.
    expect(weatherButton()).toHaveAccessibleName('Clima (con clima encendido)');
    expect(weatherButton().querySelector('[data-weather-on]')).toHaveClass('bg-occ-accent', 'rounded-full');
    expect(within(weatherPanel()).queryByText('Todo apagado: el mapa no lee el clima.')).not.toBeInTheDocument();

    // «Capas» opens where «Clima» does: opening it closes «Clima», and its weather checkbox says the same.
    fireEvent.click(layersButton());
    expect(weatherButton()).toHaveAttribute('aria-expanded', 'false');
    expect(layersButton()).toHaveAttribute('aria-expanded', 'true');
    const capas = name => within(capasWeather()).getByRole('checkbox', { name });
    expect(capas('Radar de lluvia')).toBeChecked();
    expect(capas('Estaciones METAR')).not.toBeChecked();
    // Turned off there, it is off here, and the mark goes.
    fireEvent.click(capas('Radar de lluvia'));
    fireEvent.click(weatherButton());
    expect(layersButton()).toHaveAttribute('aria-expanded', 'false');
    expect(box('Radar de lluvia')).not.toBeChecked();
    // Off as chosen: kept off, whatever the view.
    expect(kept()).toEqual({ 'weather.radar': false });
    expect(weatherButton()).toHaveAccessibleName('Clima');

    // The choice is the screen's: a new map of the same screen opens with it.
    fireEvent.click(box('SIGMET'));
    cleanup();
    renderMap({ defaultView: 'region' });
    expect(weatherButton()).toHaveAccessibleName('Clima (con clima encendido)');
    fireEvent.click(weatherButton());
    expect(box('SIGMET')).toBeChecked();
  });

  it('puts in the map only the weather turned on, and the legend lists only what is on', async () => {
    const { map, service } = renderMap();
    drawWind(map);
    const windEntry = () => screen.getByTestId('map-legend').querySelector('[data-legend-reference="wind"]');
    act(() => fake.state.emit(map, 'idle'));
    // Off: nothing of the weather in the map, nothing read, nothing in the legend.
    expect(map.getSource('occ-weather-wind')).toBeUndefined();
    expect(service.calls).toEqual([]);
    expect(windEntry()).toBeNull();

    fireEvent.click(weatherButton());
    fireEvent.click(box('Viento en pista'));
    await settle();
    expect(map.styleCalls).toEqual([]);
    expect(map.getLayer('occ-weather-wind')).toBeDefined();
    act(() => fake.state.emit(map, 'idle'));
    expect(windEntry()).not.toBeNull();
    // Nothing of the satellite is read for the wind.
    expect(service.calls).toEqual([]);

    fireEvent.click(box('Viento en pista'));
    await settle();
    act(() => fake.state.emit(map, 'idle'));
    expect(map.getLayer('occ-weather-wind')).toBeUndefined();
    expect(windEntry()).toBeNull();
  });

  it('opens from the keyboard into its first checkbox, toggles with Space and closes with Esc', async () => {
    const user = userEvent.setup();
    const { map } = renderMap({ defaultView: 'region' });
    weatherButton().focus();
    await user.keyboard('{Enter}');
    expect(weatherButton()).toHaveAttribute('aria-expanded', 'true');
    expect(box('Bucle de satélite')).toHaveFocus();
    await user.keyboard(' ');
    expect(box('Bucle de satélite')).toBeChecked();
    // Esc inside the menu: it closes, used, and the focus goes back to its button.
    const escape = press(box('Bucle de satélite'), 'Escape');
    expect(escape.defaultPrevented).toBe(true);
    expect(weatherButton()).toHaveAttribute('aria-expanded', 'false');
    expect(weatherButton()).toHaveFocus();
    // Opened with the pointer, the focus stays on the button.
    fireEvent.click(weatherButton(), { detail: 1 });
    expect(weatherButton()).toHaveFocus();
    // Esc on the map closes it before anything else.
    const onMap = press(map.getCanvas(), 'Escape');
    expect(onMap.defaultPrevented).toBe(true);
    expect(weatherButton()).toHaveAttribute('aria-expanded', 'false');
    // L opens «Capas» in its place.
    fireEvent.click(weatherButton(), { detail: 1 });
    press(map.getCanvas(), 'l');
    expect(layersButton()).toHaveAttribute('aria-expanded', 'true');
    expect(weatherButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('folds the legend when it opens, and the legend closes it', () => {
    renderMap({ defaultView: 'region' });
    const legendButton = () => within(screen.getByTestId('map-legend')).getByRole('button', { name: 'Leyenda' });
    expect(legendButton()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(weatherButton());
    expect(legendButton()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(legendButton());
    expect(legendButton()).toHaveAttribute('aria-expanded', 'true');
    expect(weatherButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('shares «Guardar cambios en» with «Capas»: one field for both menus, and each key says where it comes from', () => {
    renderMap({ defaultView: 'region' });
    const scopeIn = panel => within(panel).getByRole('group', { name: 'Guardar cambios en', hidden: true });
    const radio = (panel, name) => within(scopeIn(panel)).getByRole('radio', { name, hidden: true });
    const capasPanel = () => screen.getByRole('group', { name: 'Capas del mapa', hidden: true });
    const origin = input => document.getElementById(input.getAttribute('aria-describedby').split(' ')[1]).textContent;
    fireEvent.click(weatherButton());
    // At the top of «Clima», before the keys; the line under it says how the choices are kept (no account here: a
    // session without one keeps them while the page is open).
    expect(radio(weatherPanel(), 'Solo esta pantalla')).toBeChecked();
    expect(within(weatherPanel()).getByRole('status')).toHaveTextContent('Solo mientras esta página esté abierta');
    expect(scopeIn(weatherPanel()).compareDocumentPosition(box('Bucle de satélite')) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();

    // «Todas las pantallas» here is «Todas las pantallas» in «Capas»: the radar goes to every screen.
    fireEvent.click(radio(weatherPanel(), 'Todas las pantallas'));
    fireEvent.click(box('Radar de lluvia'));
    expect(origin(box('Radar de lluvia'))).toBe('General');
    expect(readMapLayerPreferences(SCREEN).origins).toEqual({ 'weather.radar': 'general' });
    expect(readMapLayerPreferences(WEATHER_SCREENS.monitoring).chosen).toEqual({ 'weather.radar': true });
    fireEvent.click(layersButton());
    expect(radio(capasPanel(), 'Todas las pantallas')).toBeChecked();
    const capasRadar = within(capasWeather()).getByRole('checkbox', { name: 'Radar de lluvia' });
    expect(capasRadar).toBeChecked();
    // Its note (the frames of the radar), then where it comes from.
    expect(capasRadar).toHaveAccessibleDescription(/^De las \d\d:\d\d a las \d\d:\d\d General$/);

    // Back to «Solo esta pantalla» in «Capas», and so in «Clima»: the radar off here only.
    fireEvent.click(radio(capasPanel(), 'Solo esta pantalla'));
    fireEvent.click(weatherButton());
    expect(radio(weatherPanel(), 'Solo esta pantalla')).toBeChecked();
    fireEvent.click(box('Radar de lluvia'));
    expect(origin(box('Radar de lluvia'))).toBe('Esta pantalla');
    expect(kept()).toEqual({ 'weather.radar': false });
    expect(readMapLayerPreferences(WEATHER_SCREENS.monitoring).chosen).toEqual({ 'weather.radar': true });
    // «Restablecer» is «Capas»' own: «Clima» lists only the weather.
    expect(within(weatherPanel()).queryByRole('button', { name: /^Restablecer/ })).not.toBeInTheDocument();
  });

  it('on the map lab («mapa») and a page that gives its own layers: no field, no line, no origin', () => {
    renderMap({ defaultView: 'region', memory: null });
    fireEvent.click(weatherButton());
    expect(within(weatherPanel()).queryByRole('group', { name: 'Guardar cambios en' })).not.toBeInTheDocument();
    expect(within(weatherPanel()).queryByRole('status')).not.toBeInTheDocument();
    expect(box('Radar de lluvia')).toHaveAccessibleDescription('Lluvia reciente en la región');
    cleanup();
    const layers = { keys: ['weather.wind'], values: {}, notes: {}, saving: null };
    render(
      <OccMapContext.Provider value={{ ...OCC_MAP_IDLE, engineStatus: 'ready', layers, weatherMenuOpen: true }}>
        <MapWeatherMenu />
      </OccMapContext.Provider>,
    );
    expect(within(weatherPanel()).queryByRole('radio')).not.toBeInTheDocument();
    expect(box('Viento en pista')).toHaveAccessibleDescription('Flecha hacia donde sopla el viento, sobre la pista');
  });

  it('speaks English', () => {
    resetLanguageForTests('en');
    renderMap({ defaultView: 'region', wrap: node => <LanguageScope>{node}</LanguageScope> });
    const button = weatherButton(/^Weather/);
    expect(button).toHaveAttribute('title', 'Choose which weather to show');
    fireEvent.click(button);
    const panel = within(menuRoot()).getByRole('group', { name: 'Map weather' });
    const radar = within(panel).getByRole('checkbox', { name: 'Rain radar' });
    expect(radar).toHaveAccessibleDescription('Recent rain in the region Default');
    expect(within(panel).getByRole('group', { name: 'Save changes to' })).toBeInTheDocument();
    expect(within(panel).getByText('All off: the map reads no weather.')).toBeInTheDocument();
    fireEvent.click(radar);
    expect(button).toHaveAccessibleName('Weather (with weather on)');
  });

  it('shows no button on a map without weather, or one that cannot draw', () => {
    render(<OccMap defaultView="approach"><MapDock><MapWeatherMenu /></MapDock></OccMap>);
    act(() => fake.state.emit(fake.state.liveMaps().at(-1), 'style.load'));
    expect(screen.queryByTestId('map-weather-menu')).not.toBeInTheDocument();
    cleanup();
    const layers = { keys: ['weather.wind'], values: {}, notes: {} };
    render(
      <OccMapContext.Provider value={{ ...OCC_MAP_IDLE, engineStatus: 'unavailable', layers }}>
        <MapWeatherMenu />
      </OccMapContext.Provider>,
    );
    expect(screen.queryByTestId('map-weather-menu')).not.toBeInTheDocument();
    cleanup();
    // A map with the wind alone (Mapa de posiciones) offers the wind alone.
    render(
      <OccMapContext.Provider value={{ ...OCC_MAP_IDLE, engineStatus: 'ready', layers }}>
        <MapWeatherMenu />
      </OccMapContext.Provider>,
    );
    expect(within(weatherPanel()).getAllByRole('checkbox', { hidden: true }).map(input => input.labels[0].textContent))
      .toEqual(['Viento en pista']);
  });
});
