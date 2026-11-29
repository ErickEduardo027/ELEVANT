import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { loadRecentMetars, toWeatherReading } from '../../../services/weatherService';
import { createAerodromeWeather, WEATHER_NOON, weatherInstant } from '../../maps/testing/weatherFixtures';
import { MAP_IMAGE_SHAPES } from '../../maps/style/mapImages';
import { windFeatures } from '../../maps/traffic/weatherLayers';
import { resetPanelFoldsForTests } from '../../occ-ui/occPanelMemory';
import { WindArrow } from './WeatherObservation';
import WeatherPanel from './WeatherPanel';
import WeatherPill from './WeatherPill';

// The six hours of reports of the detail, answered here: the pill never goes to the network in a test.
vi.mock('../../../services/weatherService', async importOriginal => ({
  ...(await importOriginal()),
  loadRecentMetars: vi.fn(() => Promise.resolve([])),
}));

afterEach(() => {
  cleanup();
  resetLanguageForTests();
  resetPanelFoldsForTests();
  vi.useRealTimers();
});

/** useMdpcWeather's view of an answer written for now (the pill counts ages from the device's clock). */
function viewOf(options = {}, status) {
  const now = Date.now();
  const reading = toWeatherReading(createAerodromeWeather({ serverTime: new Date(now).toISOString(), ...options }),
    { receivedAt: now });
  return {
    status: status ?? (reading.observation ? 'success' : 'empty'),
    data: reading.observation, apiStatus: reading.apiStatus, taf: reading.taf, source: reading.source,
    fetchedAt: reading.receivedAt, refreshing: false, refreshFailed: false, refresh: vi.fn(),
  };
}

const minutesAgo = minutes => new Date(Date.now() - minutes * 60_000).toISOString();

function renderPill(weather) {
  render(<LanguageScope><WeatherPill weather={weather} /></LanguageScope>);
  return screen.getByRole('button');
}

describe('WeatherPill (M7 fixes)', () => {
  it('says every state without an observation instead of «Consultando…» for ever', () => {
    expect(renderPill({ status: 'loading', data: null })).toHaveTextContent('Consultando la observación de MDPC…');
    cleanup();
    expect(renderPill(viewOf({ status: 'Disabled' }))).toHaveTextContent('El clima de MDPC no está activado en este entorno.');
    cleanup();
    expect(renderPill(viewOf({ status: 'Unavailable' }))).toHaveTextContent('Sin METAR de MDPC en este momento.');
    cleanup();
    expect(renderPill({ status: 'unauthorized', data: null })).toHaveTextContent('Tu acceso no incluye el clima de MDPC.');
    cleanup();
    expect(renderPill({ status: 'error', data: null })).toHaveTextContent('La observación meteorológica no está disponible.');
  });

  it('counts a Stale METAR as stale at any age, and a Live one only past 90 minutes', () => {
    expect(renderPill(viewOf({ status: 'Stale', observedAt: minutesAgo(20) }))).toHaveTextContent('Desactualizado');
    cleanup();
    const live = renderPill(viewOf({ status: 'Live', observedAt: minutesAgo(80) }));
    expect(live).toHaveTextContent('hace 80 min');
    expect(live).not.toHaveTextContent('Desactualizado');
    cleanup();
    expect(renderPill(viewOf({ status: 'Live', observedAt: minutesAgo(95) }))).toHaveTextContent('Desactualizado');
  });

  it('opens a detail without a second map, crediting NOAA AWC and keeping the last reports', async () => {
    fireEvent.click(renderPill(viewOf({ status: 'Stale', observedAt: minutesAgo(20) })));
    const dialog = await screen.findByRole('dialog', { name: 'Meteorología · Punta Cana (MDPC)' });
    expect(dialog.querySelector('.maplibregl-map, canvas')).toBeNull();
    expect(screen.queryByText('Capa meteorológica')).toBeNull();
    const credit = screen.getByRole('link', { name: 'METAR MDPC de NOAA Aviation Weather Center (no oficial, sin garantía).' });
    expect(credit).toHaveAttribute('href', 'https://aviationweather.gov');
    expect(screen.queryByText(/IEM|Iowa|Mesonet/u)).toBeNull();
    expect(screen.getByText(/más de 90 minutos/u)).toBeInTheDocument();
    expect(await screen.findByText('No hay reportes recientes.')).toBeInTheDocument();
    expect(loadRecentMetars).toHaveBeenCalledWith(expect.objectContaining({ hours: 6 }));
  });

  it('credits NOAA AWC also when the answer has no METAR', async () => {
    fireEvent.click(renderPill(viewOf({ status: 'Unavailable', observedAt: weatherInstant(0) })));
    await screen.findByRole('dialog');
    expect(screen.getAllByText('Sin METAR de MDPC en este momento.').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /NOAA Aviation Weather Center/u })).toBeInTheDocument();
  });

  // PAN-06 (2026-11-29): the pill's arrow pointed into the wind, opposite to the map's runway wind. Both now point where
  // the wind blows to: an arrow drawn pointing up, turned by the direction + 180°, and the pill's tooltip says so.
  it('points its wind arrow where the wind blows to, the same turn as the runway-wind arrow of the map, and says so', () => {
    const button = renderPill(viewOf({ wind: { directionDeg: 90, speedKt: 12 } }));
    const arrow = button.querySelector('[data-wind-rotate]');
    expect(arrow).toHaveAttribute('title', 'La flecha apunta hacia donde sopla el viento');
    expect(arrow.getAttribute('data-wind-rotate')).toBe('270');
    expect(arrow.querySelector('svg').style.transform).toBe('rotate(270deg)');
    cleanup();
    // The same path direction as the map's image: both draw their head at the top, before any turn.
    render(<WindArrow directionDeg={0} />);
    const path = document.querySelector('svg path').getAttribute('d');
    // Pointing up: the shaft runs from the bottom (y 21) to the top (y 5), where the head is.
    expect(path).toMatch(/^M12 21V5M6 11l6-6 6 6$/u);
    expect(MAP_IMAGE_SHAPES['wind-arrow'].ops[1].fill).toMatch(/^M12 3\.5/u);
    // And the map turns a wind from 090° by the same 270°.
    const weather = viewOf({ wind: { directionDeg: 90, speedKt: 12 } });
    expect(windFeatures({ reading: weather, runway: '08' }).features[0].properties.rotate).toBe(270);
  });

  it('counts the age with the server clock of the console, so the pill and «Meteorología PUJ» agree (PAN-11)', () => {
    const noon = Date.parse(WEATHER_NOON);
    // The device runs 47 minutes ahead of the server: the old pill said «hace 57 min» beside the panel's «hace 10 min».
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(noon + 47 * 60_000);
    const reading = toWeatherReading(createAerodromeWeather(), { receivedAt: noon });
    const weather = { status: 'success', data: reading.observation, apiStatus: reading.apiStatus, taf: reading.taf,
      source: reading.source, fetchedAt: reading.receivedAt, refreshing: false, refreshFailed: false, refresh: vi.fn() };
    render(
      <LanguageScope>
        <WeatherPill weather={weather} nowMs={noon} />
        <WeatherPanel weather={weather} nowMs={noon} />
      </LanguageScope>,
    );
    const pill = screen.getByRole('button', { name: /Viento/u });
    expect(pill).toHaveTextContent('hace 10 min');
    const panel = screen.getByRole('region', { name: 'Meteorología PUJ' });
    expect(panel).toHaveTextContent('hace 10 min');
    expect(pill).not.toHaveTextContent('hace 57 min');
    cleanup();
    // Without a server clock it counts from the device's.
    render(<LanguageScope><WeatherPill weather={weather} /></LanguageScope>);
    expect(screen.getByRole('button')).toHaveTextContent('hace 57 min');
  });
});
