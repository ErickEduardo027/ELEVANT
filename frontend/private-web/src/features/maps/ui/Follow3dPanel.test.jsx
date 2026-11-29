import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { OCC_MAP_IDLE, OccMapContext } from '../core/OccMapContext';
import Follow3dPanel from './Follow3dPanel';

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

function renderPanel(item, { language = 'es' } = {}) {
  act(() => resetLanguageForTests(language));
  const subject = { item };
  const store = { subscribe: () => () => {}, get: () => subject };
  const value = { ...OCC_MAP_IDLE, engineStatus: 'ready',
    follow: { available: true, following: true, canFollow: false, toggle: vi.fn(),
      three: { on: true, view: 'chase', auto: false, subject: store, stop: vi.fn(), setView: vi.fn(), rotate: vi.fn(),
        tilt: vi.fn(), zoom: vi.fn(), hold: vi.fn(), reset: vi.fn(), setAuto: vi.fn() } } };
  return render(
    <LanguageScope>
      <OccMapContext.Provider value={value}><Follow3dPanel /></OccMapContext.Provider>
    </LanguageScope>,
  );
}

const tile = name => screen.getByText(name, { selector: 'dt span' }).closest('div');

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
});

describe('Follow3dPanel (QA-SEGUIR3D)', () => {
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

  it('MON-13: a live position has no «est.» and no dashed tile', () => {
    renderPanel({ ...ESTIMATED, quality: 'live' });
    expect(screen.queryByText('est.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Posición estimada/)).not.toBeInTheDocument();
    expect(tile('Altitud')).not.toHaveAttribute('data-estimated');
    expect(tile('Altitud')).not.toHaveClass('border-dashed');
  });
});
