import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { mapOccupancyToRampPositions } from '../../positions-map/positionsMapMappers';
import StandDetailFacts from './StandDetailFacts';

afterEach(() => cleanup());

const board = (requiredPermits, extra = {}) => ({
  asOf: '2026-11-16T18:00:00Z',
  positions: [{ standId: 's-a5', code: 'A5', terminalCode: 'A', status: 'available', turnarounds: [], latitude: null,
    longitude: null, hasBoardingBridge: false, isRemote: false, maxAircraftSize: null, cancelledBy: null,
    narrowbodyOnly: false, coveredBy: [], ...(requiredPermits ? { requiredPermits } : {}), ...extra }],
});
const position = data => mapOccupancyToRampPositions([{ id: 'A5', terminal: 'A', lat: 18.56, lon: -68.36 }], data)[0];

// ADR-0045: the characteristics of a stand say which permits it requires.
it('says «Exige: …» with the permits the positions board names', () => {
  render(<StandDetailFacts position={position(board(['Carnet de zona restringida']))} />);
  expect(screen.getByTestId('stand-characteristics')).toHaveTextContent('Exige: Carnet de zona restringida');
});

it('says nothing of permits for a stand that requires none or an older board', () => {
  render(<StandDetailFacts position={position(board(null))} />);
  expect(screen.getByTestId('stand-characteristics')).not.toHaveTextContent('Exige');
});

// QA of 2026-11-28 (POS-12): the largest aircraft in words, never the raw value of the board.
it('says the largest aircraft as «fuselaje estrecho» or «wide-body», never «Narrowbody»', () => {
  const narrow = render(<StandDetailFacts position={position(board(null, { maxAircraftSize: 'Narrowbody' }))} />);
  const size = () => screen.getByTestId('stand-characteristics');
  expect(size()).toHaveTextContent('Avión máximo: fuselaje estrecho');
  expect(size()).not.toHaveTextContent('Narrowbody');
  narrow.unmount();
  act(() => resetLanguageForTests('en'));
  try {
    render(<LanguageScope><StandDetailFacts position={position(board(null, { maxAircraftSize: 'Widebody' }))} /></LanguageScope>);
    expect(within(size()).getByText(/Largest aircraft: wide-body/)).toBeInTheDocument();
  } finally {
    act(() => resetLanguageForTests('es'));
  }
});
