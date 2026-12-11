import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMON_TIME_ZONES } from '../../services/stationCatalogService';
import { ZONE_GROUPS, resetTimeZoneOptionsForTests, timeZoneOptions, zoneOffset } from './timeZoneOptions';

afterEach(() => { vi.restoreAllMocks(); resetTimeZoneOptionsForTests(); });

describe('timeZoneOptions', () => {
  it('offers the usual zones first, then every IANA zone the browser knows, plus UTC', () => {
    const options = timeZoneOptions();
    expect(options.slice(0, COMMON_TIME_ZONES.length).map(option => option.value)).toEqual([...COMMON_TIME_ZONES]);
    expect(options[0]).toEqual({ value: 'America/Santo_Domingo', label: 'America/Santo_Domingo', hint: 'UTC−4',
      keywords: ['Santo Domingo'], group: ZONE_GROUPS.usual });
    expect(options.find(option => option.value === 'UTC')).toMatchObject({ hint: 'UTC+0', keywords: [],
      group: ZONE_GROUPS.usual });
    const others = options.slice(COMMON_TIME_ZONES.length);
    expect(others.length).toBeGreaterThan(300);
    expect(others.every(option => option.group === ZONE_GROUPS.others)).toBe(true);
    expect(new Set(options.map(option => option.value)).size).toBe(options.length);
    expect(options.find(option => option.value === 'America/Indiana/Knox')?.keywords).toEqual(['Knox']);
    expect(options.find(option => option.value === 'America/Port_of_Spain')?.keywords).toEqual(['Port of Spain']);
    // The same array for every field of the page, so each prepares it once.
    expect(timeZoneOptions('America/Santo_Domingo')).toBe(options);
  });

  it('keeps a saved zone the list lacks, first and under the first heading', () => {
    const options = timeZoneOptions('US/Eastern');
    expect(options[0]).toMatchObject({ value: 'US/Eastern', label: 'US/Eastern', group: ZONE_GROUPS.usual });
    expect(options).toHaveLength(timeZoneOptions().length + 1);
    // One this browser does not know is kept too, without an offset.
    expect(timeZoneOptions('Mars/Olympus_Mons')[0]).toEqual({ value: 'Mars/Olympus_Mons', label: 'Mars/Olympus_Mons',
      keywords: ['Olympus Mons'], group: ZONE_GROUPS.usual });
  });

  it('falls back to the usual zones alone, without headings, when Intl cannot list the zones', () => {
    vi.spyOn(Intl, 'supportedValuesOf').mockImplementation(() => { throw new RangeError('unsupported'); });
    const options = timeZoneOptions();
    expect(options.map(option => option.value)).toEqual([...COMMON_TIME_ZONES]);
    expect(options.some(option => 'group' in option)).toBe(false);
  });

  it('writes the offset now as UTC±h[:mm], and nothing for an unknown zone', () => {
    const july = new Date('2026-07-01T12:00:00Z');
    expect(zoneOffset('America/Santo_Domingo', july)).toBe('UTC−4');
    expect(zoneOffset('America/New_York', july)).toBe('UTC−4');
    expect(zoneOffset('America/New_York', new Date('2026-12-10T12:00:00Z'))).toBe('UTC−5');
    expect(zoneOffset('Asia/Kolkata', july)).toBe('UTC+5:30');
    expect(zoneOffset('UTC', july)).toBe('UTC+0');
    expect(zoneOffset('Mars/Olympus_Mons', july)).toBe('');
  });
});
