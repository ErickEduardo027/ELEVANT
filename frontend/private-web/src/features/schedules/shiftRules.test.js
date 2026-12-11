import { describe, expect, it } from 'vitest';
import {
  MAX_SHIFT_MINUTES, clockMinutes, clockText, formatShiftDuration, isEarlierOverlap, shiftDayLabel,
  shiftDurationMinutes,
  shiftDurationProblem, shiftEndNote, shiftEndsNextDay, shiftHoursProblem, shiftHoursText, shiftOverlapProblem,
  shiftOverlaps, shiftSpan, shiftWindowCoverage, spanMoment,
} from './shiftRules';

const shift = (workDate, startsAtLocal, endsAtLocal, extra = {}) => ({ workDate, startsAtLocal, endsAtLocal, ...extra });

describe('local clocks', () => {
  it('reads HH:mm and HH:mm:ss and nothing else', () => {
    expect(clockMinutes('00:00')).toBe(0);
    expect(clockMinutes('07:30')).toBe(450);
    expect(clockMinutes('23:59:00')).toBe(1439);
    expect(clockMinutes('16:00:00.0000000')).toBe(960);
    for (const value of ['24:00', '7:00', '12:60', '', ' 07:00', '07:00 ', null, undefined, 420])
      expect(clockMinutes(value)).toBeNull();
  });

  it('writes the clock of any minute, on whatever day it falls', () => {
    expect(clockText(0)).toBe('00:00');
    expect(clockText(1439)).toBe('23:59');
    expect(clockText(1440)).toBe('00:00');
    expect(clockText(1500)).toBe('01:00');
    expect(clockText(-60)).toBe('23:00');
  });
});

describe('the hours of one shift, like Valid and ShiftAdjustmentRules', () => {
  it('measures a day shift, a night shift, one that ends at midnight and equal times', () => {
    expect(shiftDurationMinutes('07:00', '16:00')).toBe(540);
    expect(shiftDurationMinutes('07:00:00', '16:00:00')).toBe(540);
    expect(shiftDurationMinutes('22:00', '06:00')).toBe(480);
    expect(shiftDurationMinutes('15:00', '00:00')).toBe(540);
    // An end at the start finishes the next day: a whole day, which the server refuses.
    expect(shiftDurationMinutes('08:00', '08:00')).toBe(24 * 60);
    expect(shiftDurationMinutes('', '16:00')).toBeNull();
    expect(shiftDurationMinutes('07:00', 'nope')).toBeNull();
  });

  it('knows when a shift crosses midnight', () => {
    expect(shiftEndsNextDay('23:00', '08:00')).toBe(true);
    expect(shiftEndsNextDay('15:00', '00:00')).toBe(true);
    expect(shiftEndsNextDay('00:00', '08:00')).toBe(false);
    expect(shiftEndsNextDay('07:00', '16:00')).toBe(false);
    expect(shiftEndsNextDay('08:00', '08:00')).toBe(false);
    expect(shiftEndsNextDay('23:00', '')).toBe(false);
  });

  it('refuses equal times and more than 16 hours, and allows exactly 16', () => {
    expect(MAX_SHIFT_MINUTES).toBe(960);
    expect(shiftHoursProblem('08:00', '08:00')).toEqual({ code: 'same_time' });
    expect(shiftHoursProblem('08:00:00', '08:00')).toEqual({ code: 'same_time' });
    expect(shiftHoursProblem('20:00', '13:00')).toEqual({ code: 'too_long', minutes: 1020 });
    expect(shiftHoursProblem('06:00', '22:30')).toEqual({ code: 'too_long', minutes: 990 });
    expect(shiftHoursProblem('00:00', '16:01')).toEqual({ code: 'too_long', minutes: 961 });
    expect(shiftHoursProblem('20:00', '12:00')).toBeNull();
    expect(shiftHoursProblem('06:00', '22:00')).toBeNull();
    expect(shiftHoursProblem('23:00', '08:00')).toBeNull();
    // Incomplete hours break nothing yet: the form asks for them.
    expect(shiftHoursProblem('', '22:30')).toBeNull();
  });

  it('says it in Spanish with the duration it would have', () => {
    expect(shiftDurationProblem('08:00', '08:00')).toBe('El inicio y el fin no pueden coincidir.');
    expect(shiftDurationProblem('20:00', '13:00')).toBe('El turno dura como máximo 16 horas; así duraría 17 h.');
    expect(shiftDurationProblem('06:00', '22:30')).toBe('El turno dura como máximo 16 horas; así duraría 16 h 30 min.');
    expect(shiftDurationProblem('06:00', '22:00')).toBe('');
    expect(shiftDurationProblem('', '22:30')).toBe('');
    expect(formatShiftDuration(45)).toBe('45 min');
    expect(formatShiftDuration(60)).toBe('1 h');
    expect(formatShiftDuration(990)).toBe('16 h 30 min');
  });

  it('notes the end of valid hours that cross midnight, never of refused ones', () => {
    expect(shiftEndNote('23:00', '08:00')).toBe('Termina al día siguiente a las 08:00, hora local de la estación.');
    expect(shiftEndNote('15:00', '00:00')).toBe('Termina al día siguiente a las 00:00, hora local de la estación.');
    expect(shiftEndNote('20:00:00', '12:00:00')).toBe('Termina al día siguiente a las 12:00, hora local de la estación.');
    expect(shiftEndNote('07:00', '16:00')).toBe('');
    expect(shiftEndNote('20:00', '13:00')).toBe('');
    expect(shiftEndNote('08:00', '08:00')).toBe('');
  });
});

describe('a shift that must cover a flight, like OccShiftCoveragePolicy.CoversInterval', () => {
  // The flight's operation in minutes from the start of the shift's work date: 12:15 to 14:30.
  const DAY = [735, 870];

  it('covers when it starts at or before the operation and ends at or after it', () => {
    expect(shiftWindowCoverage('08:00', '14:30', ...DAY)).toEqual({ covers: true, startsLate: false,
      endsEarly: false, start: 480, end: 870 });
    expect(shiftWindowCoverage('12:15:00', '14:30:00', ...DAY)?.covers).toBe(true);
  });

  it('says which end falls short: «el turno termina 13:00; la operación, 14:30»', () => {
    expect(shiftWindowCoverage('07:00', '13:00', ...DAY)).toEqual({ covers: false, startsLate: false,
      endsEarly: true, start: 420, end: 780 });
    expect(shiftWindowCoverage('13:00', '20:00', ...DAY)).toEqual({ covers: false, startsLate: true,
      endsEarly: false, start: 780, end: 1200 });
    expect(shiftWindowCoverage('13:00', '14:00', ...DAY)).toMatchObject({ startsLate: true, endsEarly: true });
  });

  it('places a night shift and a night operation on the next day', () => {
    // 23:15 to 07:30 the next day.
    const night = [1395, 1890];
    expect(shiftWindowCoverage('23:00', '08:00', ...night)).toMatchObject({ covers: true, start: 1380, end: 1920 });
    expect(shiftWindowCoverage('23:00', '07:00', ...night)).toMatchObject({ covers: false, endsEarly: true, end: 1860 });
    // A morning shift of the work date never reaches a night operation.
    expect(shiftWindowCoverage('07:00', '15:00', ...night)).toMatchObject({ covers: false, endsEarly: true });
    // An end at midnight finishes the next day at 00:00.
    expect(shiftWindowCoverage('15:00', '00:00', 1320, 1440)).toMatchObject({ covers: true, end: 1440 });
  });

  it('judges nothing without complete hours, a window, or with hours the server refuses', () => {
    expect(shiftWindowCoverage('', '14:30', ...DAY)).toBeNull();
    expect(shiftWindowCoverage('08:00', '14:30', null, 870)).toBeNull();
    expect(shiftWindowCoverage('08:00', '14:30', 735, undefined)).toBeNull();
    expect(shiftWindowCoverage('08:00', '14:30', 870, 735)).toBeNull();
    expect(shiftWindowCoverage('08:00', '08:00', ...DAY)).toBeNull();
    expect(shiftWindowCoverage('06:00', '22:30', ...DAY)).toBeNull();
  });
});

describe('spans of local minutes', () => {
  it('places a shift on its date and a night shift into the next day, across months, years and leap days', () => {
    const night = shiftSpan(shift('2099-01-05', '23:00', '08:00'));
    expect(night.end - night.start).toBe(540);
    expect(spanMoment(night.start)).toEqual({ date: '2099-01-05', time: '23:00' });
    expect(spanMoment(night.end)).toEqual({ date: '2099-01-06', time: '08:00' });
    expect(spanMoment(shiftSpan(shift('2099-01-31', '23:00', '08:00')).end).date).toBe('2099-02-01');
    expect(spanMoment(shiftSpan(shift('2098-12-31', '22:00', '06:00')).end).date).toBe('2099-01-01');
    expect(spanMoment(shiftSpan(shift('2096-02-28', '23:00', '07:00')).end).date).toBe('2096-02-29');
    expect(spanMoment(shiftSpan(shift('2099-02-28', '23:00', '07:00')).end).date).toBe('2099-03-01');
    const midnight = shiftSpan(shift('2099-01-05', '15:00', '00:00'));
    expect(spanMoment(midnight.end)).toEqual({ date: '2099-01-06', time: '00:00' });
  });

  it('places nothing without a real date, complete hours or distinct times', () => {
    expect(shiftSpan(shift('2099-02-30', '07:00', '16:00'))).toBeNull();
    expect(shiftSpan(shift('05/01/2099', '07:00', '16:00'))).toBeNull();
    expect(shiftSpan(shift('2099-01-05', '', '16:00'))).toBeNull();
    expect(shiftSpan(shift('2099-01-05', '08:00', '08:00'))).toBeNull();
    expect(shiftSpan(null)).toBeNull();
  });
});

describe('overlaps between one agent\'s shifts', () => {
  const mondayNight = shift('2099-01-05', '23:00', '08:00', { id: 'mon' });
  const tuesdayMorning = shift('2099-01-06', '07:00', '16:00', { id: 'tue' });

  it('finds a night shift that runs into the next day\'s shift, seen from either one', () => {
    const fromNight = shiftOverlaps(mondayNight, [tuesdayMorning]);
    expect(fromNight).toHaveLength(1);
    expect(fromNight[0].shift).toBe(tuesdayMorning);
    expect(fromNight[0].before).toBe(false);
    expect(spanMoment(fromNight[0].start)).toEqual({ date: '2099-01-06', time: '07:00' });
    expect(spanMoment(fromNight[0].end)).toEqual({ date: '2099-01-06', time: '08:00' });

    const fromMorning = shiftOverlaps(tuesdayMorning, [mondayNight]);
    expect(fromMorning).toHaveLength(1);
    expect(fromMorning[0].before).toBe(true);
    expect(spanMoment(fromMorning[0].start).time).toBe('07:00');
  });

  it('finds the night shift of the day before that ends after this one starts', () => {
    const sundayNight = shift('2099-01-04', '22:00', '06:00');
    const [overlap] = shiftOverlaps(shift('2099-01-05', '05:00', '14:00'), [sundayNight]);
    expect(overlap.before).toBe(true);
    expect(spanMoment(overlap.start)).toEqual({ date: '2099-01-05', time: '05:00' });
    expect(spanMoment(overlap.end)).toEqual({ date: '2099-01-05', time: '06:00' });
  });

  it('lets shifts touch: one ends exactly when the next starts', () => {
    expect(shiftOverlaps(shift('2099-01-05', '15:00', '00:00'), [shift('2099-01-06', '00:00', '08:00')])).toEqual([]);
    expect(shiftOverlaps(mondayNight, [shift('2099-01-06', '08:00', '17:00')])).toEqual([]);
    expect(shiftOverlaps(shift('2099-01-06', '08:00', '17:00'), [mondayNight])).toEqual([]);
  });

  it('never meets a shift two days away or a day shift of the day before', () => {
    expect(shiftOverlaps(mondayNight, [shift('2099-01-07', '07:00', '16:00')])).toEqual([]);
    expect(shiftOverlaps(tuesdayMorning, [shift('2099-01-05', '07:00', '16:00')])).toEqual([]);
  });

  it('skips the shift being adjusted, by id or identity, and shifts it cannot place', () => {
    const adjusted = { ...tuesdayMorning, startsAtLocal: '06:00', endsAtLocal: '18:00' };
    expect(shiftOverlaps(adjusted, [tuesdayMorning])).toEqual([]);
    expect(shiftOverlaps(tuesdayMorning, [tuesdayMorning])).toEqual([]);
    expect(shiftOverlaps(tuesdayMorning, [null, shift('2099-01-05', '', '08:00'), shift('nope', '23:00', '08:00')]))
      .toEqual([]);
    expect(shiftOverlaps(tuesdayMorning, undefined)).toEqual([]);
    expect(shiftOverlaps(shift('2099-01-06', '07:00', ''), [mondayNight])).toEqual([]);
  });

  it('finds both neighbours of a long shift, in time order', () => {
    const next = shift('2099-01-07', '00:00', '08:00', { id: 'wed' });
    const previous = shift('2099-01-05', '23:00', '10:00', { id: 'mon' });
    // 16 hours from 09:00 to 01:00 the next day: it meets Monday's night and Wednesday's first hour.
    const found = shiftOverlaps(shift('2099-01-06', '09:00', '01:00'), [next, previous]);
    expect(found.map(item => item.shift.id)).toEqual(['mon', 'wed']);
    expect(found.map(item => item.before)).toEqual([true, false]);
    expect(spanMoment(found[1].start)).toEqual({ date: '2099-01-07', time: '00:00' });
    expect(spanMoment(found[1].end)).toEqual({ date: '2099-01-07', time: '01:00' });
  });

  it('names the other shift and the hours both would take, in Spanish', () => {
    expect(shiftDayLabel('2099-01-05')).toBe('lun, 5 ene');
    expect(shiftDayLabel('2099-13-01')).toBe('');
    expect(shiftHoursText(shift('2099-01-05', '23:00:00', '08:00:00'))).toBe('23:00–08:00');
    const [fromNight] = shiftOverlaps(mondayNight, [tuesdayMorning]);
    expect(shiftOverlapProblem(fromNight))
      .toBe('Se solapa con el turno del mar, 6 ene (07:00–16:00): los dos coincidirían de 07:00 a 08:00 del mar, 6 ene.');
    const [fromMorning] = shiftOverlaps(tuesdayMorning, [mondayNight]);
    expect(shiftOverlapProblem(fromMorning))
      .toBe('Se solapa con el turno del lun, 5 ene (23:00–08:00): los dos coincidirían de 07:00 a 08:00 del mar, 6 ene.');
    // An overlap that crosses midnight names both days (two shifts of one day: the server takes one, the rule still answers).
    const [late] = shiftOverlaps(shift('2099-01-05', '20:00', '02:00'), [shift('2099-01-05', '22:00', '04:00')]);
    expect(shiftOverlapProblem(late)).toBe('Se solapa con el turno del lun, 5 ene (22:00–04:00): los dos coincidirían '
      + 'de 22:00 del lun, 5 ene a 02:00 del mar, 6 ene.');
  });
});

describe('isEarlierOverlap', () => {
  it('tells an overlap the shift already had from one the new hours make, lengthen or move', () => {
    const night = shift('2099-01-05', '23:00', '08:00');
    const overlap = start => shiftOverlaps(shift('2099-01-06', start, '16:00'), [night]);
    const current = overlap('06:00');
    expect(isEarlierOverlap(overlap('06:00')[0], current)).toBe(true);
    expect(isEarlierOverlap(overlap('07:00')[0], current)).toBe(true);
    expect(isEarlierOverlap(overlap('05:30')[0], current)).toBe(false);
    expect(isEarlierOverlap(overlap('06:00')[0], overlap('09:00'))).toBe(false);
    // The same stretch with another shift is a new overlap.
    expect(isEarlierOverlap(shiftOverlaps(shift('2099-01-06', '06:00', '16:00'), [{ ...night }])[0], current)).toBe(false);
  });
});
