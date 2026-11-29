import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests, setLanguage } from '../../../i18n/languageStore';
import { readSource } from '../../../styles/occSourceScan';
import OccMap from '../core/OccMap';
import { createMapStands } from '../testing/mapFixtures';
import MapDock from './MapDock';

vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

// TRA-02 (QA of 2026-11-28): the keyboard reached the control rail only after the canvas and every panel over the map.
// The map now offers «Ir a los controles del mapa» first, and the screens put the rail first among the map's children.
const fake = sharedFakeMapLibre();
const STANDS = createMapStands();

beforeEach(() => fake.state.reset());

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
});

function renderMap(children) {
  return render(
    <LanguageScope>
      <div className="relative h-96"><OccMap stands={STANDS} testId="dock-map">{children}</OccMap></div>
    </LanguageScope>,
  );
}

it('offers «Ir a los controles del mapa» before the canvas, which takes the focus to the first control of the rail', () => {
  renderMap(
    <>
      <MapDock>
        <button type="button" disabled>Inactivo</button>
        <button type="button">Vista</button>
        <button type="button">Capas</button>
      </MapDock>
      <button type="button">Panel</button>
    </>,
  );
  const skip = screen.getByRole('button', { name: 'Ir a los controles del mapa' });
  const host = screen.getByTestId('dock-map');
  // First in the map, before the canvas's host: the first stop of the keyboard.
  expect(skip.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(skip.closest('.occ-map').querySelector('button')).toBe(skip);
  // Hidden until it has the focus, then a slab over the map.
  expect(skip.className).toMatch(/(^| )sr-only( |$)/);
  expect(skip.className).toContain('focus:not-sr-only');
  expect(skip.className).toContain('focus:bg-occ-panel-raised');

  skip.focus();
  fireEvent.click(skip);
  // The disabled control is skipped: the focus lands on the first one that takes it.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Vista' }));
});

it('says it in the screen language', () => {
  act(() => setLanguage('en'));
  renderMap(<MapDock><button type="button">View</button></MapDock>);
  expect(screen.getByRole('button', { name: 'Go to the map controls' })).toBeTruthy();
});

it('offers nothing when the map has no rail, and stops offering it when the rail leaves', () => {
  const { rerender } = renderMap(<MapDock><button type="button">Vista</button></MapDock>);
  expect(screen.getByRole('button', { name: 'Ir a los controles del mapa' })).toBeTruthy();
  rerender(
    <LanguageScope>
      <div className="relative h-96"><OccMap stands={STANDS} testId="dock-map" /></div>
    </LanguageScope>,
  );
  expect(screen.queryByRole('button', { name: 'Ir a los controles del mapa' })).toBeNull();
});

it('renders nothing and registers nothing outside an OccMap', () => {
  const { container } = render(<MapDock><button type="button">Vista</button></MapDock>);
  expect(container.querySelector('.occ-map-dock')).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Ir a los controles del mapa' })).toBeNull();
});

it('puts the rail first among the map children of the three OCC map screens', () => {
  const screens = [
    ['src/features/dashboard/noc/ConsolePage.jsx', ['<ConsoleOverlay', '{pill}']],
    ['src/features/flight-monitoring/components/FlightMap.jsx', ['{panels}', '{children}']],
    ['src/features/positions-map/components/PositionMap.jsx', ['{children}']],
  ];
  for (const [file, laterChildren] of screens) {
    const source = readSource(file);
    const dock = source.indexOf('<MapDock>');
    expect(dock, file).toBeGreaterThan(-1);
    for (const child of laterChildren) {
      expect(source.indexOf(child, source.indexOf('</MapDock>')), `${file}: ${child}`).toBeGreaterThan(dock);
      expect(source.lastIndexOf(child, dock), `${file}: ${child} before the rail`).toBe(-1);
    }
  }
});
