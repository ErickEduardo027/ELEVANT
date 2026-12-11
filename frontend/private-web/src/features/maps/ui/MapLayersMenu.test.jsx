import { ElevantApiError } from '@elevant/api-client';
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GPUInitializationError, sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import {
  LAYER_PREFERENCES_TIMING, readMapLayerPreferences, resetMapLayerPreferencesForTests,
} from '../core/mapLayerPreferences';
import OccMap from '../core/OccMap';
import { OCC_MAP_IDLE, OccMapContext } from '../core/OccMapContext';
import { WEATHER_SCREENS } from '../core/weatherChoice';
import {
  createAirPicture, createEstimates, createMapFlights, TRAFFIC_HEX as HEX, TRAFFIC_NOON,
} from '../testing/trafficFixtures';
import { buildSituation, toFlightsModel, toPictureModel } from '../traffic/situationModel';
import MapDock from './MapDock';
import MapLayersMenu from './MapLayersMenu';
import MapLegend from './MapLegend';
import { createSimulatedSatelliteImagery } from '../useSatelliteImagery';

vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

// A map without a screen of its own keeps its layers under «mapa», in memory until the page closes
// (core/mapLayerPreferences.js): what it chose, on or off, whatever the view.
const keptOnMapa = () => readMapLayerPreferences('mapa').chosen;

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/flight-monitoring?stationId=s-1';

// The synthetic traffic of the lab's noon, as useMapSituation gives it to the map.
function noonTraffic() {
  const situation = buildSituation({ picture: toPictureModel(createAirPicture()), flights: toFlightsModel(createMapFlights()),
    nowMs: Date.parse(TRAFFIC_NOON), estimates: createEstimates() });
  return { aircraft: situation.aircraft, trails: null, route: null, source: null };
}

function renderMap({ selection = null, onSelect = vi.fn(), traffic = noonTraffic(), menu = true, memory } = {}) {
  const view = render(
    <OccMap defaultView="region" traffic={traffic} selection={selection} onSelect={onSelect} weatherMemory={memory}>
      <MapDock>
        {menu && <MapLayersMenu />}
        <MapLegend />
      </MapDock>
    </OccMap>,
  );
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  return { ...view, map, onSelect };
}

const press = (target, key, init = {}) => {
  const event = createEvent.keyDown(target, { key, ...init });
  fireEvent(target, event);
  return event;
};
const layersButton = () => within(screen.getByTestId('map-layers-menu')).getByRole('button', { name: 'Capas' });
const trafficGroup = () => screen.queryByRole('group', { name: 'Tráfico' });
const checkbox = name => within(trafficGroup()).getByRole('checkbox', { name });
const visibilityOf = (map, id) => map.getLayoutProperty(id, 'visibility');
// What the legend lists, open or folded: opening the layers menu folds it (CN-32, they fly out in the same place).
const legendTraffic = () => within(screen.getByRole('list', { name: 'Leyenda', hidden: true }))
  .getAllByRole('listitem', { hidden: true }).map(item => item.getAttribute('data-legend-traffic')).filter(Boolean);

beforeEach(() => {
  fake.state.reset();
  window.localStorage.clear();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
  resetMapLayerPreferencesForTests();
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('MapLayersMenu', () => {
  it('L opens and closes the menu from the map', () => {
    const { map } = renderMap();
    const canvas = map.getCanvas();
    expect(layersButton()).toHaveAttribute('aria-expanded', 'false');
    expect(layersButton()).toHaveAttribute('aria-keyshortcuts', 'L');
    expect(trafficGroup()).toBeNull();

    const open = press(canvas, 'l');
    expect(open.defaultPrevented).toBe(true);
    expect(layersButton()).toHaveAttribute('aria-expanded', 'true');
    // The Tráfico group of design E7, in its order, with its defaults; Vuelos de AVIAM is always on.
    const boxes = within(trafficGroup()).getAllByRole('checkbox');
    expect(boxes.map(box => box.labels[0].textContent)).toEqual(['Vuelos de AVIAM', 'Otro tráfico',
      'Etiquetas de todo el tráfico', 'Estelas de todo el tráfico', 'Ruta del vuelo elegido']);
    expect(boxes.map(box => box.checked)).toEqual([true, true, false, false, true]);
    expect(checkbox('Vuelos de AVIAM')).toBeDisabled();
    expect(checkbox('Vuelos de AVIAM')).toHaveAccessibleDescription('Siempre visible');
    expect(screen.getByRole('group', { name: 'Capas del mapa' })).toContainElement(trafficGroup());

    // The same key closes it, in any case; with Ctrl it is the browser's.
    expect(press(canvas, 'L').defaultPrevented).toBe(true);
    expect(trafficGroup()).toBeNull();
    expect(press(canvas, 'l', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(layersButton()).toHaveAttribute('aria-expanded', 'false');
    cleanup();

    // A map that shows no menu leaves L alone.
    const plain = renderMap({ menu: false });
    expect(press(plain.map.getCanvas(), 'l').defaultPrevented).toBe(false);
    cleanup();
    // A map without traffic still has the references of PR M8 to offer: L opens their group alone.
    const empty = render(<OccMap defaultView="region"><MapDock><MapLayersMenu /></MapDock></OccMap>);
    const bare = fake.state.liveMaps().at(-1);
    act(() => fake.state.emit(bare, 'style.load'));
    expect(press(bare.getCanvas(), 'l').defaultPrevented).toBe(true);
    expect(screen.getByRole('group', { name: 'Referencias' })).toBeInTheDocument();
    expect(trafficGroup()).toBeNull();
    empty.unmount();

    // A map that cannot draw shows its fallback list, without the menu.
    fake.state.reset({ constructorError: new GPUInitializationError() });
    render(<OccMap defaultView="region" traffic={noonTraffic()}><MapDock><MapLayersMenu /></MapDock></OccMap>);
    return screen.findByRole('alert').then(() => {
      expect(screen.queryByTestId('map-layers-menu')).not.toBeInTheDocument();
    });
  });

  it('one Esc closes only the menu', async () => {
    const user = userEvent.setup();
    const { map, onSelect } = renderMap({ selection: { kind: 'aircraft', id: HEX.overflight } });
    const canvas = map.getCanvas();

    // Opened from the map: the first Esc closes the menu, marked as used; the second clears the selection.
    press(canvas, 'l');
    const first = press(canvas, 'Escape');
    expect(first.defaultPrevented).toBe(true);
    expect(trafficGroup()).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    expect(press(canvas, 'Escape').defaultPrevented).toBe(true);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);

    // Opened with its button, Esc on one of its checkboxes closes it and gives the focus back to the button.
    await user.click(layersButton());
    expect(layersButton()).toHaveAttribute('aria-expanded', 'true');
    const box = checkbox('Otro tráfico');
    box.focus();
    const inside = press(box, 'Escape');
    expect(inside.defaultPrevented).toBe(true);
    expect(trafficGroup()).toBeNull();
    expect(layersButton()).toHaveFocus();
    expect(onSelect).toHaveBeenCalledTimes(1);
    // And on its own button.
    await user.click(layersButton());
    expect(press(layersButton(), 'Escape').defaultPrevented).toBe(true);
    expect(trafficGroup()).toBeNull();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('turning Otro tráfico off hides its layers and survives a remount', async () => {
    const user = userEvent.setup();
    const first = renderMap();
    expect(legendTraffic()).toContain('other');
    await user.click(layersButton());
    // Vuelos de AVIAM cannot be turned off.
    await user.click(checkbox('Vuelos de AVIAM'));
    expect(checkbox('Vuelos de AVIAM')).toBeChecked();
    expect(keptOnMapa()).toEqual({});

    await user.click(checkbox('Otro tráfico'));
    expect(checkbox('Otro tráfico')).not.toBeChecked();
    for (const id of ['occ-traffic-other', 'occ-traffic-other-ground', 'occ-traffic-tags-other', 'occ-trails-other']) {
      expect(visibilityOf(first.map, id), id).toBe('none');
    }
    expect(visibilityOf(first.map, 'occ-traffic-aviam')).toBe('visible');
    // The choice is the screen's, whatever the view, and the legend no longer lists what the map no longer shows.
    expect(keptOnMapa()).toEqual({ 'traffic.other': false });
    expect(legendTraffic()).not.toContain('other');
    first.unmount();

    // A new map of this page starts with the choice: the box unchecked and the layers hidden from its first frame.
    const second = renderMap();
    expect(visibilityOf(second.map, 'occ-traffic-other')).toBe('none');
    await user.click(layersButton());
    expect(checkbox('Otro tráfico')).not.toBeChecked();
    // Labels for all the traffic need the other traffic on: they show once both are.
    await user.click(checkbox('Etiquetas de todo el tráfico'));
    expect(visibilityOf(second.map, 'occ-traffic-tags-other')).toBe('none');
    await user.click(checkbox('Otro tráfico'));
    expect(visibilityOf(second.map, 'occ-traffic-other')).toBe('visible');
    expect(visibilityOf(second.map, 'occ-traffic-tags-other')).toBe('visible');
    // Back to the default, the choice stays as chosen (CN-64): a later default never undoes it.
    expect(keptOnMapa()).toEqual({ 'traffic.other': true, 'traffic.labels': true });
    // The route of the chosen flight hides with its key: its four layers (PR M6), observed, estimated, still to fly and
    // its marked points.
    await user.click(checkbox('Ruta del vuelo elegido'));
    expect(['occ-route-flown', 'occ-route-flown-estimated', 'occ-route-remaining', 'occ-route-marks']
      .map(id => visibilityOf(second.map, id))).toEqual(['none', 'none', 'none', 'none']);
  });

  it('lists the Referencias group after Tráfico, only with its layers in the style, and its keys work', async () => {
    const user = userEvent.setup();
    const { map } = renderMap();
    await user.click(layersButton());
    // Below Tráfico, the five keys of design E7 with the defaults of the Región view.
    const groups = within(screen.getByRole('group', { name: 'Capas del mapa' })).getAllByRole('group');
    expect(groups.map(group => group.querySelector('legend').textContent))
      .toEqual(['Tráfico', 'Referencias']);
    const references = screen.getByRole('group', { name: 'Referencias' });
    const boxes = within(references).getAllByRole('checkbox');
    expect(boxes.map(box => box.labels[0].textContent)).toEqual(['Aeropuertos de la región', 'Anillos de distancia',
      'Ejes de pista', 'Radioayudas', 'Día y noche']);
    expect(boxes.map(box => box.checked)).toEqual([true, true, false, false, true]);
    expect(boxes.some(box => box.disabled)).toBe(false);
    // Turning the rings off hides their layers and keeps the choice; turning the centrelines on shows theirs.
    expect(visibilityOf(map, 'occ-reference-rings-region')).toBe('visible');
    await user.click(within(references).getByRole('checkbox', { name: 'Anillos de distancia' }));
    for (const id of ['occ-reference-rings-region', 'occ-reference-ring-labels-region', 'occ-reference-rings-approach']) {
      expect(visibilityOf(map, id), id).toBe('none');
    }
    await user.click(within(references).getByRole('checkbox', { name: 'Ejes de pista' }));
    expect(visibilityOf(map, 'occ-reference-centrelines')).toBe('visible');
    expect(keptOnMapa()).toEqual({ rings: false, centrelines: true });
    // The mark of PUJ is no key of the menu: it always shows.
    expect(visibilityOf(map, 'occ-reference-arp')).not.toBe('none');
    cleanup();

    // A map whose style has no reference layers (the menu reads the keys the map offers) shows no Referencias group.
    render(
      <OccMapContext.Provider value={{ ...OCC_MAP_IDLE, engineStatus: 'ready', layersMenuOpen: true,
        layers: { keys: ['traffic.aviam', 'traffic.other'], values: { 'traffic.aviam': true, 'traffic.other': true } } }}>
        <MapLayersMenu />
      </OccMapContext.Provider>,
    );
    expect(screen.getByRole('group', { name: 'Tráfico' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Referencias' })).not.toBeInTheDocument();
  });

  it('lists the Meteorología group after Referencias on a map with weather, and says why a key on shows nothing', async () => {
    const user = userEvent.setup();
    // The weather of PR M8, synthetic: the aerodrome weather without a METAR; GIBS simulated, the clouds without a time.
    const service = createSimulatedSatelliteImagery({ goes: null, imerg: { time: '2026-11-13T14:30:00Z' } });
    const weather = { status: 'success', apiStatus: 'Unavailable', data: null };
    render(
      <OccMap defaultView="region" weather={weather} satelliteService={service}>
        <MapDock><MapLayersMenu /></MapDock>
      </OccMap>,
    );
    const map = fake.state.liveMaps().at(-1);
    act(() => fake.state.emit(map, 'style.load'));
    await user.click(layersButton());
    const groups = within(screen.getByRole('group', { name: 'Capas del mapa' })).getAllByRole('group');
    expect(groups.map(group => group.querySelector('legend').textContent)).toEqual(['Referencias', 'Meteorología']);
    const meteorology = screen.getByRole('group', { name: 'Meteorología' });
    const boxes = within(meteorology).getAllByRole('checkbox');
    // The keys of design E7 in Región, all off: the weather opens off in every view (CLIMA-OPCIONAL, 29 November 2026).
    expect(boxes.map(box => box.labels[0].textContent)).toEqual(['Nubes por satélite', 'Lluvia estimada', 'Viento en pista']);
    expect(boxes.map(box => box.checked)).toEqual([false, false, false]);
    expect(boxes.map(box => box.getAttribute('aria-describedby'))).toEqual([null, null, null]);
    // Turned on: GIBS is read; an image without a time says so, the other says the time of its image, and is shown.
    await user.click(within(meteorology).getByRole('checkbox', { name: 'Nubes por satélite' }));
    await user.click(within(meteorology).getByRole('checkbox', { name: 'Lluvia estimada' }));
    await act(() => new Promise(resolve => { setTimeout(resolve, 0); }));
    expect(within(meteorology).getByRole('checkbox', { name: 'Nubes por satélite' }))
      .toHaveAccessibleDescription('No hay imagen en este momento.');
    expect(within(meteorology).getByRole('checkbox', { name: 'Lluvia estimada' })).toHaveAccessibleDescription('Imagen de las 10:30');
    expect(visibilityOf(map, 'occ-weather-goes-image')).toBe('none');
    // Drawn once MapLibre has taken its tiles (TRB-04, 2026-11-29).
    act(() => fake.state.emit(map, 'sourcedata', { sourceId: 'occ-weather-imerg', sourceDataType: 'content' }));
    expect(visibilityOf(map, 'occ-weather-imerg-image')).toBe('visible');
    // The wind on, with an aerodrome weather that has none: the menu says the state of that weather.
    await user.click(within(meteorology).getByRole('checkbox', { name: 'Viento en pista' }));
    expect(within(meteorology).getByRole('checkbox', { name: 'Viento en pista' }))
      .toHaveAccessibleDescription('No hay clima del aeródromo en este momento.');
    // The weather keys are choices of the screen as any other (10 December 2026): the lab's «mapa» keeps them in
    // memory until the page closes, and nothing goes to the browser's storage.
    expect(keptOnMapa()).toEqual({ 'weather.goes': true, 'weather.imerg': true, 'weather.wind': true });
    expect(window.localStorage.length).toBe(0);
    cleanup();

    // A map without weather offers no Meteorología group.
    render(<OccMap defaultView="region"><MapDock><MapLayersMenu /></MapDock></OccMap>);
    act(() => fake.state.emit(fake.state.liveMaps().at(-1), 'style.load'));
    await user.click(layersButton());
    expect(screen.queryByRole('group', { name: 'Meteorología' })).not.toBeInTheDocument();
  });

  it('speaks English inside a translated scope', async () => {
    act(() => resetLanguageForTests('en'));
    render(
      <LanguageScope>
        <OccMap defaultView="region" traffic={noonTraffic()}><MapDock><MapLayersMenu /></MapDock></OccMap>
      </LanguageScope>,
    );
    const button = within(screen.getByTestId('map-layers-menu')).getByRole('button', { name: 'Layers' });
    await userEvent.click(button);
    const group = screen.getByRole('group', { name: 'Traffic' });
    expect(within(group).getAllByRole('checkbox').map(box => box.labels[0].textContent)).toEqual(['AVIAM flights',
      'Other traffic', 'Labels for all traffic', 'Trails for all traffic', 'Route of the selected flight']);
    expect(within(group).getByRole('checkbox', { name: 'AVIAM flights' })).toHaveAccessibleDescription('Always shown');
  });
});

// Capas en la cuenta (Erick, 10 December 2026): on a screen the account keeps, the menu says where the next click goes,
// how the choices are kept and where each value comes from, and «Restablecer» empties the scope in use after asking
// (ui/LayerScopeField.jsx, core/mapLayerPreferences.js).
describe('MapLayersMenu on a screen the account keeps (10 December 2026)', () => {
  const MONITOREO = WEATHER_SCREENS.monitoring;
  const ACCOUNT = '2b7c4e1a-9d3f-4c5b-8e6a-1f2d3c4b5a69';
  const capas = () => screen.getByRole('group', { name: 'Capas del mapa' });
  const scopeField = () => within(capas()).getByRole('group', { name: 'Guardar cambios en' });
  const radio = name => within(scopeField()).getByRole('radio', { name });
  const statusLine = () => within(capas()).getByRole('status');
  const box = name => within(capas()).getByRole('checkbox', { name });
  const resetButton = () => within(capas()).getByRole('button', { name: /^Restablecer (esta|todas)/ });
  const question = () => within(capas()).queryByRole('group', { name: /^¿Restablecer/ });

  it('opens with «Guardar cambios en» and the line of how they are kept, and says where each value comes from', async () => {
    const user = userEvent.setup();
    renderMap({ memory: MONITOREO });
    await user.click(layersButton());
    // The field first, then the groups of keys.
    const groups = within(capas()).getAllByRole('group');
    expect(groups.map(group => group.querySelector('legend').textContent))
      .toEqual(['Guardar cambios en', 'Tráfico', 'Referencias']);
    expect(within(scopeField()).getAllByRole('radio').map(input => input.checked)).toEqual([true, false]);
    // No session with an account in this test: the choices last while the page is open, and the line says so.
    expect(statusLine()).toHaveTextContent('Solo mientras esta página esté abierta');
    // Nobody chose anything: every value is the view's; Vuelos de AVIAM is always on, from nobody's choice.
    expect(box('Otro tráfico')).toHaveAccessibleDescription('Por omisión');
    expect(box('Anillos de distancia')).toHaveAccessibleDescription('Por omisión');
    expect(box('Vuelos de AVIAM')).toHaveAccessibleDescription('Siempre visible');
    expect(box('Vuelos de AVIAM')).toBeDisabled();

    // «Solo esta pantalla»: this screen's own.
    await user.click(box('Otro tráfico'));
    expect(box('Otro tráfico')).not.toBeChecked();
    expect(box('Otro tráfico')).toHaveAccessibleDescription('Esta pantalla');
    // «Todas las pantallas»: every screen's, Panorama's too.
    await user.click(radio('Todas las pantallas'));
    await user.click(box('Anillos de distancia'));
    expect(box('Anillos de distancia')).toHaveAccessibleDescription('General');
    expect(readMapLayerPreferences(MONITOREO).origins).toEqual({ 'traffic.other': 'screen', rings: 'general' });
    expect(readMapLayerPreferences(WEATHER_SCREENS.console).chosen).toEqual({ rings: false });
    // A choice for every screen takes the key out of each screen's own.
    await user.click(box('Otro tráfico'));
    expect(box('Otro tráfico')).toBeChecked();
    expect(box('Otro tráfico')).toHaveAccessibleDescription('General');
    expect(readMapLayerPreferences(MONITOREO).origins).toEqual({ 'traffic.other': 'general', rings: 'general' });
    // The locked key never gets an origin, nor changes.
    await user.click(box('Vuelos de AVIAM'));
    expect(box('Vuelos de AVIAM')).toBeChecked();
    expect(box('Vuelos de AVIAM')).toHaveAccessibleDescription('Siempre visible');
  });

  it('«Restablecer» names the scope in use, asks in line and empties only that scope', async () => {
    const user = userEvent.setup();
    renderMap({ memory: MONITOREO });
    await user.click(layersButton());
    // Nothing chosen: in its place, dimmed but focusable, and it says why.
    expect(resetButton()).toHaveTextContent('Restablecer esta pantalla');
    expect(resetButton()).toHaveAttribute('aria-disabled', 'true');
    expect(resetButton()).toHaveAccessibleDescription('Esta pantalla no tiene elecciones propias.');

    // The rings off for every screen, the other traffic off for this one.
    await user.click(radio('Todas las pantallas'));
    expect(resetButton()).toHaveTextContent('Restablecer todas las pantallas');
    await user.click(box('Anillos de distancia'));
    await user.click(radio('Solo esta pantalla'));
    await user.click(box('Otro tráfico'));
    expect(resetButton()).not.toHaveAttribute('aria-disabled');

    // This screen: the question names it; «Cancelar» keeps everything.
    await user.click(resetButton());
    expect(question()).toHaveAccessibleName('¿Restablecer esta pantalla? Se borran sus elecciones propias y vuelven '
      + 'las generales o las de la vista.');
    await user.click(within(question()).getByRole('button', { name: 'Cancelar' }));
    expect(question()).toBeNull();
    expect(box('Otro tráfico')).not.toBeChecked();
    // Confirmed, its own choices go and the general one stays.
    await user.click(resetButton());
    await user.click(within(question()).getByRole('button', { name: 'Restablecer' }));
    expect(box('Otro tráfico')).toBeChecked();
    expect(box('Otro tráfico')).toHaveAccessibleDescription('Por omisión');
    expect(box('Anillos de distancia')).not.toBeChecked();
    expect(box('Anillos de distancia')).toHaveAccessibleDescription('General');
    expect(resetButton()).toHaveFocus();
    expect(resetButton()).toHaveAttribute('aria-disabled', 'true');

    // Every screen: every choice goes, the general ones too.
    await user.click(radio('Todas las pantallas'));
    await user.click(resetButton());
    expect(question()).toHaveAccessibleName(/^¿Restablecer todas las pantallas\?/);
    await user.click(within(question()).getByRole('button', { name: 'Restablecer' }));
    expect(box('Anillos de distancia')).toBeChecked();
    expect(box('Anillos de distancia')).toHaveAccessibleDescription('Por omisión');
    expect(readMapLayerPreferences(WEATHER_SCREENS.console).chosen).toEqual({});
    expect(resetButton()).toHaveAccessibleDescription('No tienes capas elegidas: cada vista muestra las suyas.');
  });

  it('L and Esc work as before with the field and the question on screen', async () => {
    const user = userEvent.setup();
    const { map, onSelect } = renderMap({ memory: MONITOREO, selection: { kind: 'aircraft', id: HEX.overflight } });
    const canvas = map.getCanvas();
    press(canvas, 'l');
    // Esc on a radio closes the menu, used, and gives the focus back to its button; the selection stays.
    radio('Todas las pantallas').focus();
    expect(press(radio('Todas las pantallas'), 'Escape').defaultPrevented).toBe(true);
    expect(trafficGroup()).toBeNull();
    expect(layersButton()).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();

    // With the question open, Esc closes the menu and the question goes with it: nothing is reset.
    await user.click(layersButton());
    await user.click(box('Otro tráfico'));
    await user.click(resetButton());
    const cancel = within(question()).getByRole('button', { name: 'Cancelar' });
    expect(cancel).toHaveFocus();
    expect(press(cancel, 'Escape').defaultPrevented).toBe(true);
    expect(trafficGroup()).toBeNull();
    expect(layersButton()).toHaveFocus();
    await user.click(layersButton());
    expect(question()).toBeNull();
    expect(box('Otro tráfico')).not.toBeChecked();
    // L on the map still closes it, and the next Esc clears the selection.
    expect(press(canvas, 'l').defaultPrevented).toBe(true);
    expect(trafficGroup()).toBeNull();
    expect(press(canvas, 'Escape').defaultPrevented).toBe(true);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('the line follows the account: reading, saving, saved; an older API keeps them in this browser and says why',
    async () => {
      const user = userEvent.setup();
      // The account answers when the test says so.
      let answerRead = () => {};
      let answerSave = () => {};
      const server = {
        read: vi.fn(() => new Promise(resolve => {
          answerRead = () => resolve({ version: null, updatedAt: null, doc: { general: {}, screens: {} } });
        })),
        save: vi.fn(({ command }) => new Promise(resolve => {
          answerSave = () => resolve({ version: 'AAAAAAAAB9E=', updatedAt: '2026-12-10T12:00:00.000Z',
            doc: { general: { ...command.general }, screens: structuredClone(command.screens) } });
        })),
      };
      resetMapLayerPreferencesForTests({ adapter: server, storage: window.localStorage, readAccountId: () => ACCOUNT,
        events: window, timing: { ...LAYER_PREFERENCES_TIMING, debounceMs: 0 } });
      renderMap({ memory: MONITOREO });
      await user.click(layersButton());
      expect(statusLine()).toHaveTextContent('Leyendo tu cuenta…');
      await act(async () => answerRead());
      expect(statusLine()).toHaveTextContent('Lo que elijas se guarda en tu cuenta');
      await user.click(box('Otro tráfico'));
      await waitFor(() => expect(server.save).toHaveBeenCalledTimes(1));
      expect(statusLine()).toHaveTextContent('Guardando…');
      await act(async () => answerSave());
      expect(statusLine()).toHaveTextContent('Guardado en tu cuenta');
      expect(server.save.mock.calls.map(([call]) => call.command)).toEqual([{ expectedVersion: null, general: {},
        screens: { monitoreo: { 'traffic.other': false } } }]);
      // No amber mark while all is well.
      expect(statusLine().querySelector('.bg-occ-warn')).toBeNull();
      cleanup();

      // An API from before the layers were kept (404): the browser's copy still applies, only here, and the line says
      // why.
      const older = { read: vi.fn(async () => {
        throw new ElevantApiError({ kind: 'http', status: 404, title: 'Not Found' });
      }), save: vi.fn() };
      resetMapLayerPreferencesForTests({ adapter: older, storage: window.localStorage, readAccountId: () => ACCOUNT,
        events: window });
      window.localStorage.setItem(`elevant-occ-map-layers:v3:${ACCOUNT}`, JSON.stringify({ version: 'AAAAAAAAB9E=',
        updatedAt: '2026-12-10T12:00:00.000Z', doc: { general: {}, screens: { monitoreo: { 'traffic.other': false } } },
        ops: [], migratedAt: 1, readAt: 1, answeredAt: 1 }));
      renderMap({ memory: MONITOREO });
      await user.click(layersButton());
      await waitFor(() => expect(statusLine()).toHaveTextContent('Solo en este navegador'));
      expect(statusLine()).toHaveTextContent('El servidor todavía no guarda las capas en la cuenta.');
      expect(statusLine().querySelector('.bg-occ-warn')).not.toBeNull();
      expect(box('Otro tráfico')).not.toBeChecked();
      expect(box('Otro tráfico')).toHaveAccessibleDescription('Esta pantalla');
      expect(older.save).not.toHaveBeenCalled();
    });
});
