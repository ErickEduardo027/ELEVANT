import { describe, expect, it } from 'vitest';
import {
  MAX_GROUND_MINUTES, flightNumberProblem, normalizeFlightNumber, normalizeIata, sameMinute, scheduleProblems,
} from './flightFormRules';

const ZONE = 'America/Santo_Domingo'; // UTC−4 all year

describe('flightFormRules: what the server refuses in a flight (FlightIdentity, OccTurnaroundRules)', () => {
  it('writes a flight number and an airport as the server compares them', () => {
    expect(normalizeFlightNumber(' ev 311 ')).toBe('EV311');
    expect(normalizeFlightNumber(null)).toBe('');
    expect(normalizeIata(' mia ')).toBe('MIA');
  });

  it('takes 2 to 16 letters and digits once the spaces are gone, and names what is wrong otherwise', () => {
    expect(flightNumberProblem('EV 311')).toBeNull();
    expect(flightNumberProblem('ev311')).toBeNull();
    expect(flightNumberProblem('B6')).toBeNull();
    expect(flightNumberProblem('A'.repeat(16))).toBeNull();
    expect(flightNumberProblem('')).toBe('missing');
    expect(flightNumberProblem('   ')).toBe('missing');
    expect(flightNumberProblem('EV-311')).toBe('characters');
    expect(flightNumberProblem('EV/311')).toBe('characters');
    expect(flightNumberProblem('ÑA311')).toBe('characters');
    // Upper-cased first, «ß» would read as «SS»; the server keeps it and refuses it, and so does this rule.
    expect(flightNumberProblem('Eß311')).toBe('characters');
    expect(flightNumberProblem('E')).toBe('short');
    expect(flightNumberProblem('A'.repeat(17))).toBe('long');
    expect(flightNumberProblem('AB CD EF GH IJ KL MN OP Q')).toBe('long');
    expect(flightNumberProblem('AB CD EF GH IJ KL MN')).toBeNull();
  });

  it('sends the local times in UTC and accepts a departure after the arrival, up to exactly 24 hours later', () => {
    expect(scheduleProblems({ arrival: '2026-11-05T13:00', departure: '2026-11-05T14:30', timeZone: ZONE })).toEqual({
      arrival: null, departure: null, arrivalAt: '2026-11-05T17:00:00.000Z', departureAt: '2026-11-05T18:30:00.000Z',
      arrivalDate: '2026-11-05', minutes: 90,
    });
    const day = scheduleProblems({ arrival: '2026-11-05T13:00', departure: '2026-11-06T13:00', timeZone: ZONE });
    expect([day.departure, day.minutes]).toEqual([null, MAX_GROUND_MINUTES]);
  });

  it('refuses a departure at or before the arrival, and more than 24 hours later', () => {
    expect(scheduleProblems({ arrival: '2026-11-05T13:00', departure: '2026-11-05T12:00', timeZone: ZONE }))
      .toMatchObject({ arrival: null, departure: 'notAfter', minutes: -60 });
    expect(scheduleProblems({ arrival: '2026-11-05T13:00', departure: '2026-11-05T13:00', timeZone: ZONE }).departure)
      .toBe('notAfter');
    expect(scheduleProblems({ arrival: '2026-11-05T13:00', departure: '2026-11-06T13:01', timeZone: ZONE }))
      .toMatchObject({ departure: 'tooLong', minutes: 24 * 60 + 1 });
  });

  it('names a missing or malformed time and leaves the order unjudged without both', () => {
    expect(scheduleProblems({ arrival: '', departure: '', timeZone: ZONE }))
      .toMatchObject({ arrival: 'missing', departure: 'missing', arrivalAt: null, departureAt: null, minutes: null });
    expect(scheduleProblems({ arrival: '2026-11-05', departure: 'mañana', timeZone: ZONE }))
      .toMatchObject({ arrival: 'invalid', departure: 'invalid' });
    expect(scheduleProblems({ arrival: '', departure: '2026-11-05T12:00', timeZone: ZONE }))
      .toMatchObject({ arrival: 'missing', departure: null, minutes: null });
  });

  it('wants the arrival of a new flight on its operational date, counted in the station\'s day, not in UTC', () => {
    // 21:00 in Punta Cana is 01:00 UTC of the next day: still the 26th at the station.
    expect(scheduleProblems({ arrival: '2026-09-26T21:00', departure: '2026-09-26T23:00', timeZone: ZONE,
      operationDate: '2026-09-26' })).toMatchObject({ arrival: null, arrivalDate: '2026-09-26',
      arrivalAt: '2026-09-27T01:00:00.000Z' });
    expect(scheduleProblems({ arrival: '2026-09-27T00:30', departure: '2026-09-27T02:00', timeZone: ZONE,
      operationDate: '2026-09-26' })).toMatchObject({ arrival: 'otherDay', arrivalDate: '2026-09-27', departure: null });
    // Without an operational date (a flight being edited) a new day is not a problem: the flight moves to it.
    expect(scheduleProblems({ arrival: '2026-09-27T00:30', departure: '2026-09-27T02:00', timeZone: ZONE }).arrival)
      .toBeNull();
  });

  it('counts a flight across midnight and a month by the local wall clock', () => {
    expect(scheduleProblems({ arrival: '2026-10-31T22:00', departure: '2026-11-01T01:30', timeZone: ZONE,
      operationDate: '2026-10-31' })).toMatchObject({ arrival: null, departure: null, minutes: 210 });
  });

  it('compares two instants to the minute, as a datetime-local field writes them', () => {
    expect(sameMinute('2026-11-05T17:00:00.000Z', '2026-11-05T17:00:45Z')).toBe(true);
    expect(sameMinute('2026-11-05T17:00:00.000Z', '2026-11-05T17:01:00Z')).toBe(false);
    expect(sameMinute(null, '2026-11-05T17:00:00Z')).toBe(false);
  });
});
