import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OCC_MAP_IDLE, OccMapContext } from '../core/OccMapContext';
import MapLayersMenu from './MapLayersMenu';
import MapLegend from './MapLegend';

// PERF-FLUIDEZ (2026-11-29): the legend and the layers menu render only when what they read of the map's context
// changes. Their panels call useTranslation once per render: that is what is counted.
const renders = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../i18n/LanguageScope', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    useTranslation: (...args) => {
      renders.count += 1;
      return actual.useTranslation(...args);
    },
  };
});

afterEach(() => {
  cleanup();
  renders.count = 0;
});

const TRAFFIC = Object.freeze({ kinds: Object.freeze(['other']), tags: Object.freeze([]), trails: Object.freeze([]),
  route: Object.freeze([]) });
const LAYERS = Object.freeze({ keys: Object.freeze(['traffic.trails']), values: Object.freeze({ 'traffic.trails': true }),
  notes: Object.freeze({}) });
const BASE = Object.freeze({
  ...OCC_MAP_IDLE, engineStatus: 'ready', trafficOnScreen: TRAFFIC, layers: LAYERS,
  setLayer: () => {}, setLayersMenuOpen: () => {}, registerLayersMenu: () => () => {},
});

function renderIn(value, element) {
  const view = render(<OccMapContext.Provider value={value}>{element}</OccMapContext.Provider>);
  return { ...view, again: next => view.rerender(<OccMapContext.Provider value={next}>{element}</OccMapContext.Provider>) };
}

describe('the map rail renders only on what it shows (PERF-FLUIDEZ)', () => {
  it('the legend skips a context change it does not read, and follows one it does', () => {
    const { again } = renderIn(BASE, <MapLegend defaultOpen />);
    expect(screen.getByTestId('map-legend')).toBeInTheDocument();
    const first = renders.count;
    // The motion, the tooltip, the runway in use: nothing the legend lists.
    again({ ...BASE, motion: { available: true, paused: false }, runwayInUse: { arrival: '08' }, basemapStatus: 'ok' });
    expect(renders.count).toBe(first);
    again({ ...BASE, trafficOnScreen: { ...TRAFFIC, kinds: ['other', 'otherGround'] } });
    expect(renders.count).toBeGreaterThan(first);
  });

  it('the layers menu skips a context change it does not read, and follows one it does', () => {
    const { again } = renderIn(BASE, <MapLayersMenu />);
    expect(screen.getByTestId('map-layers-menu')).toBeInTheDocument();
    const first = renders.count;
    again({ ...BASE, trafficOnScreen: { ...TRAFFIC, kinds: [] }, activeView: 'region', basemapStatus: 'ok' });
    expect(renders.count).toBe(first);
    again({ ...BASE, layersMenuOpen: true });
    expect(renders.count).toBeGreaterThan(first);
    expect(screen.getByTestId('map-layers-menu').querySelector('[role="group"]').hidden).toBe(false);
  });
});
