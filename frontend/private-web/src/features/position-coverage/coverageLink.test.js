import { describe, expect, it } from 'vitest';
import { COVERAGE_PATH, coverageHref, isCalendarDate, readCoverageLink } from './coverageLink';

const AGENT = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';

describe('coverageLink', () => {
  it('writes only what the screen can use, in a fixed order', () => {
    expect(coverageHref()).toBe(COVERAGE_PATH);
    expect(coverageHref({ date: '2026-12-10' })).toBe('/admin-occ/position-coverage?date=2026-12-10');
    expect(coverageHref({ date: '2026-12-10', terminal: ' fbo ', agentId: AGENT }))
      .toBe(`/admin-occ/position-coverage?date=2026-12-10&terminal=FBO&agent=${AGENT}`);
    // A day that is not one, a terminal code master data would refuse and an id that is not one are left out.
    expect(coverageHref({ date: '2026-02-30', terminal: 'A B', agentId: 'ag 1' })).toBe(COVERAGE_PATH);
    expect(coverageHref({ date: null, terminal: null, agentId: undefined })).toBe(COVERAGE_PATH);
    expect(coverageHref({ terminal: 'B' })).toBe('/admin-occ/position-coverage?terminal=B');
  });

  it('reads the date, the terminal and the agent of a link, and nothing it cannot use', () => {
    const params = query => new URLSearchParams(query);
    expect(readCoverageLink(params(`date=2026-12-10&terminal=b&agent=${AGENT}`)))
      .toEqual({ date: '2026-12-10', terminal: 'B', agentId: AGENT });
    expect(readCoverageLink(params('date=10/12/2026&terminal=-A&agent=')))
      .toEqual({ date: '', terminal: '', agentId: '' });
    expect(readCoverageLink(params(''))).toEqual({ date: '', terminal: '', agentId: '' });
    // useSearchParams may answer null outside the App Router.
    expect(readCoverageLink(null)).toEqual({ date: '', terminal: '', agentId: '' });
  });

  it('knows a calendar day', () => {
    expect(isCalendarDate('2026-12-10')).toBe(true);
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2026-02-29')).toBe(false);
    expect(isCalendarDate('0000-01-01')).toBe(false);
    expect(isCalendarDate('2026-12-10T00:00')).toBe(false);
    expect(isCalendarDate(20261210)).toBe(false);
  });
});
