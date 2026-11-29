import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePositionsMapFilters } from './usePositionsMapFilters';

function position(overrides) {
  return { id: 'A1', terminal: 'A', flightNumber: null, aircraftRegistration: null, ...overrides };
}

const POSITIONS = [
  position({ id: 'A1', terminal: 'A' }),
  position({ id: 'B24', terminal: 'B', flightNumber: 'DM161' }),
  position({ id: 'BN8', terminal: 'FBO', flightNumber: 'CM345' }),
];

describe('usePositionsMapFilters', () => {
  it('returns every position when nothing is filtered', () => {
    const { result } = renderHook(() => usePositionsMapFilters(POSITIONS));
    expect(result.current.filteredPositions).toHaveLength(3);
  });

  it('filters by terminal', () => {
    const { result } = renderHook(() => usePositionsMapFilters(POSITIONS));
    act(() => result.current.setTerminalFilter('B'));
    expect(result.current.filteredPositions.map(p => p.id)).toEqual(['B24']);
  });

  it('filters by free-text search across id and flight number', () => {
    const { result } = renderHook(() => usePositionsMapFilters(POSITIONS));
    act(() => result.current.setSearch('dm161'));
    expect(result.current.filteredPositions.map(p => p.id)).toEqual(['B24']);
  });

  it('combines the terminal filter and the search text', () => {
    const { result } = renderHook(() => usePositionsMapFilters(POSITIONS));
    act(() => result.current.setTerminalFilter('FBO'));
    act(() => result.current.setSearch('dm161'));
    expect(result.current.filteredPositions).toHaveLength(0);
  });

  it('lists the stands in natural order of their codes', () => {
    const shuffled = ['A10', 'BN13', 'A3', 'AN1', 'BN6', 'A11', 'B20', 'A1', 'A2'].map(id => position({ id }));
    const { result } = renderHook(() => usePositionsMapFilters(shuffled));
    expect(result.current.filteredPositions.map(p => p.id))
      .toEqual(['A1', 'A2', 'A3', 'A10', 'A11', 'AN1', 'B20', 'BN6', 'BN13']);
  });
});

describe('usePositionsMapFilters terminalPositions (QA of 2026-11-28, POS-04)', () => {
  it('gives the map the stands of the chosen terminal whatever the search says', () => {
    const { result } = renderHook(() => usePositionsMapFilters(POSITIONS));
    act(() => result.current.setSearch('zzz999'));
    expect(result.current.filteredPositions).toHaveLength(0);
    expect(result.current.terminalPositions.map(p => p.id)).toEqual(['A1', 'B24', 'BN8']);
    act(() => result.current.setTerminalFilter('B'));
    expect(result.current.terminalPositions.map(p => p.id)).toEqual(['B24']);
  });
});
