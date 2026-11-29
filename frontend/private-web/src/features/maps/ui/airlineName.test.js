import { describe, expect, it } from 'vitest';
import { AIRLINE_NAMES, airlineDisplayName, titleCaseName } from './airlineName';

// SEG-11 (QA-SEGUIR3D, 2026-11-29): the airline's name as the OCC's inspectors write it.
describe('airlineDisplayName (SEG-11)', () => {
  it('names an airline by its ICAO designator, its callsign, its IATA code or its flight number', () => {
    expect(airlineDisplayName({ icao: 'JBU' })).toBe('JetBlue Airways');
    expect(airlineDisplayName({ callsign: 'DWI512' })).toBe('Arajet');
    expect(airlineDisplayName({ iata: 'UA' })).toBe('United Airlines');
    expect(airlineDisplayName({ flightNumber: 'B6 123' })).toBe('JetBlue Airways');
    // The table's name wins over a master record in capitals.
    expect(airlineDisplayName({ name: 'AMERICAN AIRLINES', icao: 'AAL', iata: 'AA' })).toBe('American Airlines');
  });

  it('keeps a name it does not know, in title case when it comes in capitals, and never shows a bare designator', () => {
    expect(airlineDisplayName({ name: 'Zeta Air de prueba', icao: 'ZZZ' })).toBe('Zeta Air de prueba');
    expect(airlineDisplayName({ name: 'SKY HIGH AVIATION', icao: 'SKH' })).toBe('Sky High Aviation');
    expect(airlineDisplayName({ callsign: 'KSZ810' })).toBeNull();
    expect(airlineDisplayName({})).toBeNull();
  });

  it('sets capitals in title case and keeps the acronyms', () => {
    expect(titleCaseName('DELTA AIRLINES')).toBe('Delta Airlines');
    expect(titleCaseName('TUI FLY')).toBe('TUI Fly');
    expect(titleCaseName('jetBlue')).toBe('jetBlue');
    expect(titleCaseName('  ')).toBeNull();
  });

  it('holds a three-letter ICAO designator and a two-character IATA code for every airline', () => {
    for (const [icao, entry] of Object.entries(AIRLINE_NAMES)) {
      expect(icao).toMatch(/^[A-Z]{3}$/);
      expect(entry.iata).toMatch(/^[A-Z0-9]{2}$/);
      expect(entry.name.trim()).toBe(entry.name);
      // Never a name set in capitals, but for an acronym (KLM).
      if (entry.name.length > 3) expect(entry.name).not.toBe(entry.name.toUpperCase());
    }
  });
});
