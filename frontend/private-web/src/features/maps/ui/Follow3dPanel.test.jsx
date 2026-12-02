import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { OCC_MAP_IDLE, OccMapContext } from '../core/OccMapContext';
import Follow3dPanel, { panelRoomOf } from './Follow3dPanel';

// QA-SEGUIR3D (2026-11-29): what the panel of «Seguir en 3D» says of its aircraft, over a map context of its own whose
// `follow.three.subject` hands it the aircraft the map draws.
const KT = 1 / 1.943844;
const FT = 0.3048;
const PARKED = Object.freeze({
  id: 'h:abc123', kind: 'other', hex: 'abc123', lon: -68.3655, lat: 18.5701, altM: 0, gsMs: 0, vrateMs: 0, trackDeg: 80,
  onGround: true, phase: 'parked', quality: 'live', typeIcao: 'B38M', callsign: 'DWI512', flightNumber: null,
});
const ESTIMATED = Object.freeze({
  id: 'h:c0ffee', kind: 'other', hex: 'c0ffee', lon: -70.1, lat: 21.4, altM: 36_000 * FT, gsMs: 450 * KT, vrateMs: 0,
  trackDeg: 160, onGround: false, phase: 'enroute', quality: 'estimated', typeIcao: 'B38M', callsign: 'WJA2448',
  flightNumber: 'WS2448',
});

function renderPanel(item, { language = 'es', setPanel, view3d, flights = null } = {}) {
  act(() => resetLanguageForTests(language));
  const subject = { item };
  const store = { subscribe: () => () => {}, get: () => subject };
  const value = { ...OCC_MAP_IDLE, engineStatus: 'ready', ...(view3d ? { view3d: { ...OCC_MAP_IDLE.view3d, ...view3d } } : {}),
    follow: { available: true, following: true, canFollow: false, toggle: vi.fn(),
      three: { on: true, view: 'chase', auto: false, subject: store, stop: vi.fn(), setView: vi.fn(), rotate: vi.fn(),
        tilt: vi.fn(), zoom: vi.fn(), hold: vi.fn(), reset: vi.fn(), setAuto: vi.fn(), setPanel } } };
  return render(
    <LanguageScope>
      <div className="occ-map"><OccMapContext.Provider value={value}><Follow3dPanel flights={flights} /></OccMapContext.Provider></div>
    </LanguageScope>,
  );
}

const tile = name => screen.getByText(name, { selector: 'dt span' }).closest('div');

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
});

describe('Follow3dPanel (QA-SEGUIR3D)', () => {
  it('ANTICONGELAMIENTO-3D: says the watchdog lowered the 3D quality, with «Restaurar», in ES and EN', () => {
    const restoreQuality = vi.fn();
    renderPanel(PARKED, { view3d: { qualityReduced: true, restoreQuality } });
    const notice = screen.getByText('Calidad 3D reducida para mantener la fluidez.').closest('[role="status"]');
    expect(notice).toHaveAttribute('data-follow-3d-quality', 'reduced');
    act(() => { within(notice).getByRole('button', { name: 'Restaurar' }).click(); });
    expect(restoreQuality).toHaveBeenCalledOnce();
    cleanup();
    renderPanel(PARKED, { language: 'en', view3d: { qualityReduced: true, restoreQuality } });
    expect(screen.getByText('3D quality lowered to keep it fluid.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    cleanup();
    // At full quality, or in the light profile of a modest GPU it starts in, nothing is said.
    renderPanel(PARKED, { view3d: { qualityReduced: false, restoreQuality } });
    expect(screen.queryByText('Calidad 3D reducida para mantener la fluidez.')).toBeNull();
  });

  it('SEG-09: says «On ground» whole in EN, a word reading set smaller and never cut', () => {
    renderPanel(PARKED, { language: 'en' });
    const altitude = within(tile('Altitude')).getByText('On ground');
    expect(altitude).not.toHaveClass('truncate');
    expect(altitude.parentElement).toHaveClass('text-sm');
    expect(altitude.parentElement).not.toHaveClass('text-lg');
    // A number keeps its large reading.
    expect(within(tile('Speed')).getByText('0').parentElement).toHaveClass('text-lg');
  });

  it('SEG-11: names the airline of other traffic as the inspector does, never by its ICAO designator', () => {
    renderPanel(PARKED);
    const airline = screen.getByText('Aerolínea').closest('div');
    expect(airline).toHaveTextContent('Arajet');
    expect(airline).not.toHaveTextContent('DWI');
  });

  it('MON-13: an estimated position marks its readings «est.» in dashed tiles and says where it comes from', () => {
    renderPanel(ESTIMATED);
    expect(screen.getByText('Posición estimada: calculada con el horario, no con señal del avión.')).toBeInTheDocument();
    for (const name of ['Altitud', 'Velocidad', 'Vertical', 'Rumbo']) {
      expect(tile(name)).toHaveAttribute('data-estimated', 'true');
      expect(tile(name)).toHaveClass('border-dashed');
      expect(within(tile(name)).getByText('est.')).toHaveAttribute('data-occ-tag', 'estimated');
    }
    expect(screen.getByText('A Punta Cana').closest('div')).toHaveTextContent(/NM · llega en \d+ min\s*est\./);
    expect(screen.getByText('Aerolínea').closest('div')).toHaveTextContent('WestJet');
  });

  it('MON-13: an arrival with its own estimate tells that time once, never a count from distance and speed', () => {
    const row = { flightKey: 'p:9', direction: 'Arrival', flightNumber: 'WS2448', scheduledAt: '2026-11-29T15:00:00Z',
      estimatedAt: '2026-11-29T15:26:00Z', actualAt: null, imported: true };
    renderPanel({ ...ESTIMATED, flightKey: 'p:9', positionAt: Date.parse('2026-11-29T14:30:00Z') }, { flights: [row] });
    const distance = screen.getByText('A Punta Cana').closest('div');
    expect(distance).not.toHaveTextContent(/llega en/);
    expect(distance.querySelector('[data-follow-arrival="flight"]')).toHaveTextContent(/^· llegada est\. \d{2}:\d{2}$/);
    const at = distance.querySelector('[data-follow-arrival="flight"]').textContent.match(/\d{2}:\d{2}/)[0];
    // The same time as «Est.» in the times line of the operation: one arrival, not two.
    expect(screen.getByText(/^Prog\./)).toHaveTextContent(`Est. ${at}`);
    cleanup();
    // Without the flight's estimate the panel counts from the distance and the speed.
    renderPanel({ ...ESTIMATED, flightKey: 'p:9' }, { flights: [{ ...row, estimatedAt: null }] });
    expect(screen.getByText('A Punta Cana').closest('div')).toHaveTextContent(/NM · llega en \d+ min/);
    expect(document.querySelector('[data-follow-arrival]')).toBeNull();
  });

  it('MON-13: a live position has no «est.» and no dashed tile', () => {
    renderPanel({ ...ESTIMATED, quality: 'live' });
    expect(screen.queryByText('est.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Posición estimada/)).not.toBeInTheDocument();
    expect(tile('Altitud')).not.toHaveAttribute('data-estimated');
    expect(tile('Altitud')).not.toHaveClass('border-dashed');
  });

  it('SEG-03: open, it tells the map where it sits from the right and bottom edges of the map; folded, its header (MON-07); gone, nothing', () => {
    const MAP = { left: 100, top: 50, right: 1540, bottom: 950, width: 1440, height: 900 };
    const PANEL = { left: 1108, top: 62, right: 1428, bottom: 938, width: 320, height: 876 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      if (this.classList?.contains('occ-map')) return MAP;
      if (this.dataset?.testid === 'follow-3d-panel') return PANEL;
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    });
    const setPanel = vi.fn();
    const view = renderPanel(PARKED, { setPanel });
    expect(setPanel).toHaveBeenLastCalledWith({ fromRight: 432, fromBottom: 888, width: 320, height: 876 });
    act(() => { screen.getByRole('button', { name: 'Plegar el panel' }).click(); });
    expect(setPanel).toHaveBeenLastCalledWith({ fromRight: 432, fromBottom: 888, width: 320, height: 876, folded: true });
    act(() => { screen.getByRole('button', { name: 'Desplegar el panel' }).click(); });
    expect(setPanel).toHaveBeenLastCalledWith({ fromRight: 432, fromBottom: 888, width: 320, height: 876 });
    view.unmount();
    expect(setPanel).toHaveBeenLastCalledWith(null);
    vi.restoreAllMocks();
  });

  it('SEG-03: panelRoomOf answers null outside a map or without a size', () => {
    expect(panelRoomOf(null)).toBeNull();
    expect(panelRoomOf(document.createElement('aside'))).toBeNull();
  });

  it('MON-16: names its reset «Restablecer cámara», «Reset camera» in EN', () => {
    renderPanel(PARKED);
    expect(screen.getByRole('button', { name: 'Restablecer cámara' })).toBeInTheDocument();
    cleanup();
    renderPanel(PARKED, { language: 'en' });
    expect(screen.getByRole('button', { name: 'Reset camera' })).toBeInTheDocument();
  });
});
