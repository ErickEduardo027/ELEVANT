import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../tests/fakeMapLibre';
import { LanguageScope } from '../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../i18n/languageStore';
import { STAND_REFERENCE } from '../maps/stands/standReference';
import { boardStand, boardVisit, standPoint } from '../maps/testing/mapFixtures';
import { resetPanelFoldsForTests } from '../occ-ui/occPanelMemory';
import PositionsMapPage, { POSITIONS_MAP_LEGEND_FOLDED_QUERY } from './PositionsMapPage';
import { mapOccupancyToRampPositions } from './positionsMapMappers';

// Mapa de posiciones with its real map (PositionMap over OccMap, on the shared fake MapLibre): the page has one
// legend, the map's, with the states of the stands on screen. The other page tests stub the map.
vi.mock('maplibre-gl', async () => (await import('../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);
// The page reads the aerodrome weather of the OCC station (PR M8): a session without the PUJ scope reads none.
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ session: null }) }));

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/positions-map?stationId=s-1';
const UNOFFICIAL = 'No oficialUbicación de referencia interna, sin verificar';

// Synthetic stands of the page at their reference points (invented flight and states); OCC placed all but A5.
function position(id, overrides = {}) {
  const [longitude, latitude] = standPoint(id);
  return {
    id,
    terminal: 'A',
    latitude,
    longitude,
    locationSource: 'occ',
    status: 'available',
    flightId: null,
    flightNumber: null,
    airline: null,
    aircraftRegistration: null,
    aircraftType: null,
    assignedAgent: null,
    estimatedReleaseTime: null,
    updatedAt: '2026-08-06T10:00:00-04:00',
    combinedConfiguration: null,
    linkedPositionId: null,
    ...overrides,
  };
}

const SNAPSHOT = {
  station: { code: 'PUJ' },
  positions: [
    position('A1'),
    position('A5', {
      status: 'occupied', locationSource: 'reference', flightId: 6, flightNumber: 'ZZ187', airline: 'Aerolínea de prueba',
      aircraftType: 'A320',
    }),
    position('A10', { status: 'disabled', combinedConfiguration: '9-Alfa', linkedPositionId: 'A9' }),
  ],
};

function renderPage(data, { english = false } = {}) {
  const page = <PositionsMapPage status="success" data={data} error={null} connection="connected" onRetry={() => {}} />;
  const view = render(english ? <LanguageScope>{page}</LanguageScope> : page);
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  return { ...view, map };
}

const legendItems = () => within(screen.getByTestId('map-legend')).getAllByRole('listitem').map(item => item.textContent);

beforeEach(() => {
  fake.state.reset();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
  window.history.replaceState({}, '', '/');
  resetPanelFoldsForTests();
});

// A screen `width` px wide, for the queries the page and its map ask (only the width queries answer).
function screenWidth(width) {
  const answer = query => {
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    const min = /min-width:\s*([\d.]+)px/.exec(query);
    return (max === null || width <= Number(max[1])) && (min === null || width >= Number(min[1]))
      && (max !== null || min !== null);
  };
  const original = window.matchMedia;
  window.matchMedia = query => ({
    matches: answer(query), media: query, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  });
  return () => {
    if (original === undefined) delete window.matchMedia;
    else window.matchMedia = original;
  };
}
const legendButton = () => screen.getByRole('button', { name: 'Leyenda' });
const legendPanel = () => document.getElementById(legendButton().getAttribute('aria-controls'));

describe('PositionsMapPage with its map', () => {
  it('shows one legend, the map\'s, with the states on screen and no drawing the map does not make', () => {
    renderPage(SNAPSHOT);
    expect(fake.state.liveMaps()).toHaveLength(1);
    // One «Leyenda», inside the map: the page no longer adds its own coloured squares.
    const [button, ...others] = screen.getAllByRole('button', { name: 'Leyenda' });
    expect(others).toEqual([]);
    expect(screen.getByTestId('occ-map')).toContainElement(button);
    expect(legendItems()).toEqual(['Libre', 'Ocupada', 'Inhabilitada', UNOFFICIAL]);
    // The page's drawing of a combined configuration, with a link line the map does not draw, is gone; the
    // cancelled stand reads as «Inhabilitada» and its drawer explains the configuration.
    expect(screen.queryByText('Configuración combinada')).not.toBeInTheDocument();
  });

  it('floats the bar and the band inside the map, so the legend of its control column opens over them (M1)', () => {
    renderPage(SNAPSHOT);
    const occMap = screen.getByTestId('occ-map');
    // OccMap is a stacking context of its own: a panel beside it, not inside it, would cover its menus.
    expect(occMap).toContainElement(screen.getByRole('heading', { level: 1, name: 'Mapa de posiciones' }));
    expect(occMap.querySelector('[data-occ-positions-band]')).not.toBeNull();
    expect(occMap).not.toHaveClass('rounded-md');
    // The legend's button is in the control column (.occ-map-dock), which paints over the panels by its own z-index
    // (occ-map.css) and comes before them, so the keyboard reaches it first (TRA-02, QA of 2026-11-28).
    const legend = screen.getByRole('button', { name: 'Leyenda' });
    expect(legend.closest('.occ-map-dock')).not.toBeNull();
    const bar = occMap.querySelector('[data-occ-positions-toolbar]');
    expect(bar.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('lists the planned and unverified stands of the planning layout, as the page legend did before', () => {
    renderPage({
      station: { code: 'PUJ' },
      source: 'planning',
      positions: [position('A1', { status: 'planned' }), position('A3', { status: 'unverified', locationSource: 'reference' })],
    });
    expect(screen.getAllByRole('button', { name: 'Leyenda' })).toHaveLength(1);
    expect(legendItems()).toEqual(['Planificada', 'Sin verificar', UNOFFICIAL]);
  });

  it('draws each stand as it reads now: a planned flight due within 15 minutes is «Llegando» on the map, «Planificada» on the board', () => {
    const now = Date.now();
    const board = {
      positions: [boardStand('A05', { coveredBy: ['Ana Ruiz'], turnarounds: [boardVisit({ nowMs: now, flight: 'DM301', arrivalInMin: 8 })] })],
      asOf: new Date(now).toISOString(),
    };
    const references = STAND_REFERENCE.map(stand => ({ id: stand.code, terminal: stand.terminal, lat: stand.latitude, lon: stand.longitude }));
    const positions = mapOccupancyToRampPositions(references, board, board.asOf).filter(position => position.id === 'A5');
    const { map } = renderPage({ station: { code: 'PUJ' }, positions });
    // The page's own data keeps the board's status for its list, summary and alerts.
    expect(positions[0]).toMatchObject({ status: 'planned' });
    expect(positions[0]).not.toHaveProperty('displayStatus');
    // The map draws the state of now, and its legend explains it.
    expect(map.getSource('occ-stands').data.features.map(feature => feature.properties.state)).toEqual(['arriving']);
    expect(legendItems()).toEqual(['Llegando', UNOFFICIAL]);
  });

  it('shows the map\'s legend in English', () => {
    act(() => resetLanguageForTests('en'));
    renderPage(SNAPSHOT, { english: true });
    expect(screen.getAllByRole('button', { name: 'Legend' })).toHaveLength(1);
    expect(legendItems()).toEqual(['Free', 'Occupied', 'Disabled', 'UnofficialInternal reference location, not verified']);
    expect(screen.queryByText('Combined configuration')).not.toBeInTheDocument();
  });

  it('opens the legend folded up to 1440 px and open on wider screens (owner decision of 2026-11-28, POS-05)', () => {
    expect(POSITIONS_MAP_LEGEND_FOLDED_QUERY).toBe('(max-width: 1440px)');
    for (const [width, open] of [[1366, false], [1440, false], [1441, true], [1920, true]]) {
      const restore = screenWidth(width);
      try {
        renderPage(SNAPSHOT);
        expect(legendButton(), `${width} px`).toHaveAttribute('aria-expanded', String(open));
        expect(legendPanel().hidden, `${width} px`).toBe(!open);
      } finally {
        cleanup();
        restore();
      }
    }
  });

  it("remembers the person's choice of the legend for the tab, at any width (POS-05)", () => {
    const restore = screenWidth(1366);
    try {
      renderPage(SNAPSHOT);
      expect(legendButton()).toHaveAttribute('aria-expanded', 'false');
      // «Leyenda» opens it, and the page opens with it open again, though 1366 px opens it folded.
      fireEvent.click(legendButton());
      expect(legendButton()).toHaveAttribute('aria-expanded', 'true');
      cleanup();
      renderPage(SNAPSHOT);
      expect(legendButton()).toHaveAttribute('aria-expanded', 'true');
      expect(legendItems()).toEqual(['Libre', 'Ocupada', 'Inhabilitada', UNOFFICIAL]);
    } finally {
      cleanup();
      restore();
    }
    // Folded by the person on a wide screen, it opens folded there too.
    const restoreWide = screenWidth(1920);
    try {
      renderPage(SNAPSHOT);
      expect(legendButton()).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(legendButton());
      cleanup();
      renderPage(SNAPSHOT);
      expect(legendButton()).toHaveAttribute('aria-expanded', 'false');
    } finally {
      restoreWide();
    }
  });

  it('never covers the stand inspector: the open legend steps aside and comes back as it was left (POS-02)', () => {
    const restore = screenWidth(1920);
    try {
      renderPage(SNAPSHOT);
      expect(legendButton()).toHaveAttribute('aria-expanded', 'true');
      // A stand found by the search opens its inspector: the legend leaves it, «Cerrar detalle» included, in sight.
      const input = screen.getByPlaceholderText('Posición, vuelo o matrícula…');
      fireEvent.change(input, { target: { value: 'A5' } });
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      const inspector = screen.getByTestId('position-detail-drawer');
      expect(legendButton()).toHaveAttribute('aria-expanded', 'false');
      expect(legendPanel()).not.toBeVisible();
      // «Leyenda» still opens it meanwhile, left of the inspector (occ-map.css: .occ-map-flyout[data-clear-right]).
      fireEvent.click(legendButton());
      expect(legendPanel()).toBeVisible();
      expect(legendPanel()).toHaveAttribute('data-clear-right', '');
      fireEvent.click(legendButton());
      fireEvent.click(legendButton());
      // The inspector closes: the legend stays as the person left it, open, back in its place beside the rail.
      fireEvent.click(within(inspector).getByRole('button', { name: 'Cerrar detalle' }));
      expect(screen.queryByTestId('position-detail-drawer')).not.toBeInTheDocument();
      expect(legendButton()).toHaveAttribute('aria-expanded', 'true');
      expect(legendPanel()).not.toHaveAttribute('data-clear-right');
    } finally {
      restore();
    }
  });
});
