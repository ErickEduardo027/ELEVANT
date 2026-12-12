import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { serverClock } from '../../../services/serverClock';
import { OCC_PALETTES } from '../../occ-ui/occPalette';
import { ThemeProvider, useTheme } from '../../shell/useTheme';
import { BASEMAP_THEMES } from '../style/mapTheme';
import { occSky } from './mapSky';
import OccMap from './OccMap';

vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/positions-map?stationId=s-1';

// The sky follows the part of the day over the airfield at the instant of the map's clock (QA-CAMARA-CRUCERO): the
// server's clock, which reads the browser's time until a read gives it a sample. Left to the wall clock, the light sky
// changed its horizon in every civil twilight at Punta Cana, and the Development delivery of 11 December 2026 failed
// at 22:05-22:20Z. These tests fix the clock at instants of that day over Punta Cana (UTC-4): 12:00 (the sun at +48°),
// 06:45 and 18:10 (the civil twilight, the sun at -3.1° and -3.5°) and 02:00 (night).
const NOON = '2026-12-11T16:00:00Z';
const DAWN = '2026-12-11T10:45:00Z';
const DUSK = '2026-12-11T22:10:00Z';
const NIGHT = '2026-12-11T06:00:00Z';

// The browser's time stands at `instant` (only Date: React and Testing Library keep their timers) and the server's
// clock has no sample, so the map's clock reads `instant`.
function clockAt(instant) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
  serverClock.reset();
}

// A map in the 3D views, in the theme stored in the account, once its style loaded.
function render3d(theme) {
  window.localStorage.setItem('elevant-theme', theme);
  render(<ThemeProvider><OccMap pitchMode="3d" /></ThemeProvider>);
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  return map;
}

const backgroundOf = map => map.options.style.layers.find(layer => layer.id === 'base-background').paint['background-color'];
const selectionColourOf = map => JSON.stringify(map.options.style.layers.filter(layer => layer.id.startsWith('occ-selection'))
  .map(layer => layer.paint));

function ThemeButton() {
  const { toggleTheme } = useTheme();
  return <button type="button" onClick={toggleTheme}>tema</button>;
}

beforeEach(() => {
  fake.state.reset();
  window.localStorage.clear();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
  window.history.replaceState({}, '', '/');
});

describe('OccMap and the theme', () => {
  it('is dark outside a ThemeProvider', () => {
    render(<OccMap />);
    expect(backgroundOf(fake.state.liveMaps().at(-1))).toBe(BASEMAP_THEMES.dark.land);
  });

  it('opens in the stored theme and is re-created, never restyled, on the camera it had when the theme changes', () => {
    window.localStorage.setItem('elevant-theme', 'light');
    render(<ThemeProvider><ThemeButton /><OccMap /></ThemeProvider>);
    const light = fake.state.liveMaps().at(-1);
    expect(backgroundOf(light)).toBe(BASEMAP_THEMES.light.land);
    expect(selectionColourOf(light)).toContain(OCC_PALETTES.light['--occ-accent']);
    expect(selectionColourOf(light)).not.toContain(OCC_PALETTES.dark['--occ-accent']);

    act(() => light.jumpTo({ center: [-68.37, 18.56], zoom: 15.25, bearing: 20 }));
    act(() => screen.getByRole('button', { name: 'tema' }).click());

    const live = fake.state.liveMaps();
    expect(live).toHaveLength(1);
    const dark = live[0];
    expect(dark).not.toBe(light);
    expect(light.removed).toBe(true);
    expect(backgroundOf(dark)).toBe(BASEMAP_THEMES.dark.land);
    expect(dark.getZoom()).toBeCloseTo(15.25, 6);
    expect(dark.getCenter().lng).toBeCloseTo(-68.37, 6);
    expect(dark.getBearing()).toBeCloseTo(20, 6);
    // Contracts 2.4: the style is handed over at creation and never swapped.
    for (const map of fake.state.maps) expect(map.styleCalls).toEqual([]);
  });

  it.each(['light', 'dark'])('shows the sky of its theme in the 3D views and none in 2D, without a setStyle (M4): %s', theme => {
    clockAt(NOON);
    window.localStorage.setItem('elevant-theme', theme);
    const element = pitchMode => <ThemeProvider><OccMap pitchMode={pitchMode} /></ThemeProvider>;
    const view = render(element('3d'));
    const map = fake.state.liveMaps().at(-1);
    act(() => fake.state.emit(map, 'style.load'));
    expect(map.getSky()).toEqual(occSky(theme, { phase: 'day' }));
    view.rerender(element('2d'));
    expect(map.getSky()).toBeUndefined();
    view.rerender(element('3d'));
    expect(map.getSky()).toEqual(occSky(theme, { phase: 'day' }));
    expect(map.calls.filter(call => call.method === 'setSky')).toHaveLength(3);
    expect(map.styleCalls).toEqual([]);
  });

  // QA-CAMARA-CRUCERO: the part of the day tints the sky within the palette. In the twilight the horizon of either theme
  // is the raised panel; by day and at night the light horizon is the panel, the dark one a pale haze by day and
  // blue-grey at night.
  it.each([
    ['light', 'day', NOON, '--occ-panel'],
    ['light', 'twilight', DAWN, '--occ-panel-raised'],
    ['light', 'twilight', DUSK, '--occ-panel-raised'],
    ['light', 'night', NIGHT, '--occ-panel'],
    ['dark', 'day', NOON, '--occ-line-strong'],
    ['dark', 'twilight', DUSK, '--occ-panel-raised'],
    ['dark', 'night', NIGHT, '--occ-accent-soft'],
  ])('tints the %s sky by the part of the day over the airfield at the instant of its clock: %s at %s',
    (theme, phase, instant, horizon) => {
      clockAt(instant);
      const map = render3d(theme);
      expect(map.getSky()).toEqual(occSky(theme, { phase }));
      expect(map.getSky()['horizon-color']).toBe(OCC_PALETTES[theme][horizon]);
    });

  it('opens a 2D map without telling MapLibre about a sky (M4)', () => {
    render(<OccMap pitchMode="2d" />);
    const map = fake.state.liveMaps().at(-1);
    act(() => fake.state.emit(map, 'style.load'));
    expect(map.calls.filter(call => call.method === 'setSky')).toEqual([]);
  });
});
