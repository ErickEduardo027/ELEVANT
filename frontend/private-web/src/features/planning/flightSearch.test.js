import { describe, expect, it } from 'vitest';
import { matchesSearch, searchText } from './flightSearch';

describe('flightSearch (16-dic)', () => {
  it('compares without case or accents', () => {
    expect(searchText('Bávaro ÑU')).toBe('bavaro nu');
    expect(searchText(null)).toBe('');
    expect(searchText(737)).toBe('737');
  });

  it('wants every word of the query in some value, in any order', () => {
    const values = ['CM402', 'Copa Airlines', 'Boeing 737-800', null, 'Tocumen'];
    expect(matchesSearch(values, '')).toBe(true);
    expect(matchesSearch(values, '   ')).toBe(true);
    expect(matchesSearch(values, 'copa 737')).toBe(true);
    expect(matchesSearch(values, '737 COPA')).toBe(true);
    expect(matchesSearch(values, 'tocúmen')).toBe(true);
    expect(matchesSearch(values, 'copa a320')).toBe(false);
  });
});
