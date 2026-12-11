// Rules of a shift's local hours, shared by the screens that program or adjust shifts (10 de diciembre de 2026): the
// weekly schedule of Gestión Humana and «Programar / Ajustar turno del día» of Planificación. Each rule is one the
// server applies, so a screen says what is wrong in the field before sending; the server stays the authority.
// - The start and the end differ, an end at or before the start finishes the next day, and a shift lasts at most
//   16 hours: EfHumanResourcesShiftWriteStore.Valid when a shift is recorded, ShiftAdjustmentRules.Check when it is
//   adjusted, OccShiftCoveragePolicy.CoversInterval when it must cover a flight.
// - One agent's shifts never overlap. The server takes one shift per agent and day (shift_day_taken) but does not
//   compare a night shift with the next day's shift; the screens do, so the same agent is never booked twice at once.
// Hours are the station's local clocks («HH:mm» or «HH:mm:ss») and dates ISO days («yyyy-mm-dd»). A shift is measured
// in local wall-clock minutes, as Valid measures it; AVIAM's zone (America/Santo_Domingo) has no daylight saving, so a
// local minute is an elapsed one. No function here reads the browser's time zone.

export const MINUTES_PER_DAY = 24 * 60;

/** Longest shift the server takes (ShiftAdjustmentRules.MaxDuration), in minutes. */
export const MAX_SHIFT_MINUTES = 16 * 60;

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Minutes since midnight of a local clock («HH:mm» or «HH:mm:ss»), or null when it is not one. */
export function clockMinutes(value) {
  const match = typeof value === 'string' ? CLOCK.exec(value) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The «HH:mm» clock of a count of minutes, whatever day it falls on. */
export function clockText(minutes) {
  const value = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

/** Minutes from the local start to the end; an end at or before the start finishes the next day. Null if incomplete. */
export function shiftDurationMinutes(startsAtLocal, endsAtLocal) {
  const start = clockMinutes(startsAtLocal);
  const end = clockMinutes(endsAtLocal);
  if (start === null || end === null) return null;
  return end > start ? end - start : end - start + MINUTES_PER_DAY;
}

/** The complete, distinct hours finish the next day (an end at 00:00 included): the shift crosses midnight. */
export function shiftEndsNextDay(startsAtLocal, endsAtLocal) {
  const start = clockMinutes(startsAtLocal);
  const end = clockMinutes(endsAtLocal);
  return start !== null && end !== null && end < start;
}

/**
 * The rule the hours break, as the server would refuse them, or null: `{ code: 'same_time' }` when the start and the
 * end coincide, `{ code: 'too_long', minutes }` when the shift would last more than 16 hours. Incomplete hours break
 * nothing yet: the form asks for them as missing. For screens with their own message files (es/en).
 */
export function shiftHoursProblem(startsAtLocal, endsAtLocal) {
  const minutes = shiftDurationMinutes(startsAtLocal, endsAtLocal);
  if (minutes === null) return null;
  if (minutes === MINUTES_PER_DAY) return { code: 'same_time' };
  return minutes > MAX_SHIFT_MINUTES ? { code: 'too_long', minutes } : null;
}

/**
 * How a shift's local hours cover a window of local minutes counted from the start of the shift's work date (a
 * flight's planned operation, `from` to `until`; past 1440 is the next day), as OccShiftCoveragePolicy.CoversInterval
 * decides it: the shift starts at or before `from` and ends at or after `until`. Null when the hours or the window are
 * incomplete, the window is empty, or the hours break a rule (shiftHoursProblem says which). Otherwise
 * `{ covers, startsLate, endsEarly, start, end }`, with the shift's own minutes from the start of its work date (an end
 * on the next day is past 1440).
 */
export function shiftWindowCoverage(startsAtLocal, endsAtLocal, from, until) {
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) return null;
  const start = clockMinutes(startsAtLocal);
  const minutes = shiftDurationMinutes(startsAtLocal, endsAtLocal);
  if (start === null || minutes === null || shiftHoursProblem(startsAtLocal, endsAtLocal)) return null;
  const end = start + minutes;
  const startsLate = start > from;
  const endsEarly = end < until;
  return { covers: !startsLate && !endsEarly, startsLate, endsEarly, start, end };
}

/** «17 h», «16 h 30 min» or «45 min». */
export function formatShiftDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return `${hours} h${rest ? ` ${rest} min` : ''}`;
}

/** Why the hours are refused like the server would refuse them (equal times, more than 16 hours), or ''. */
export function shiftDurationProblem(startsAtLocal, endsAtLocal) {
  const problem = shiftHoursProblem(startsAtLocal, endsAtLocal);
  if (!problem) return '';
  if (problem.code === 'same_time') return 'El inicio y el fin no pueden coincidir.';
  return `El turno dura como máximo 16 horas; así duraría ${formatShiftDuration(problem.minutes)}.`;
}

/** The note of valid hours that cross midnight («Termina al día siguiente a las 08:00…»), or ''. */
export function shiftEndNote(startsAtLocal, endsAtLocal) {
  if (!shiftEndsNextDay(startsAtLocal, endsAtLocal) || shiftHoursProblem(startsAtLocal, endsAtLocal)) return '';
  return `Termina al día siguiente a las ${clockText(clockMinutes(endsAtLocal))}, hora local de la estación.`;
}

/** Days from 1970-01-01 to an ISO date, or null when it is not a real date. Calendar arithmetic, no time zone. */
function dayNumber(date) {
  const match = typeof date === 'string' ? DATE.exec(date) : null;
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  // 2099-02-30 would roll over into March: it is not a date.
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
  return time / MS_PER_DAY;
}

/** The ISO date of a count of days from 1970-01-01. */
const dateOfDay = day => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);

/**
 * A shift (`{ workDate, startsAtLocal, endsAtLocal }`) as a span of local minutes counted from 1970-01-01 00:00: the
 * start of its work date plus its hours, the end on the next day when it is at or before the start. Null when the date
 * or the hours are incomplete or the start and the end coincide (no shift to place).
 */
export function shiftSpan(shift) {
  const day = dayNumber(shift?.workDate);
  const start = clockMinutes(shift?.startsAtLocal);
  const minutes = shiftDurationMinutes(shift?.startsAtLocal, shift?.endsAtLocal);
  if (day === null || start === null || minutes === null || minutes === MINUTES_PER_DAY) return null;
  const from = day * MINUTES_PER_DAY + start;
  return { start: from, end: from + minutes };
}

/** The local date and clock of a minute of a span: `{ date: 'yyyy-mm-dd', time: 'HH:mm' }`. */
export function spanMoment(minute) {
  const day = Math.floor(minute / MINUTES_PER_DAY);
  return { date: dateOfDay(day), time: clockText(minute - day * MINUTES_PER_DAY) };
}

/**
 * The shifts in `others` that `shift` overlaps, in time order, each as `{ shift, start, end, before }`: the other
 * shift, the span both would take, and whether the other one starts before `shift` (then the start of `shift` falls in
 * it; otherwise its end does). The caller passes the same agent's shifts. `shift` itself is skipped by identity or by
 * `id` (the shift being adjusted), and so is any shift without a complete date and hours. A shift that ends exactly when
 * the other starts does not overlap it. A shift lasts at most 16 hours, so only the previous and the next day can meet
 * it: the night shift of the day before, or the next day's shift when this one crosses midnight.
 */
export function shiftOverlaps(shift, others) {
  const span = shiftSpan(shift);
  if (!span || !Array.isArray(others)) return [];
  const found = [];
  for (const other of others) {
    if (!other || other === shift || (shift.id != null && other.id === shift.id)) continue;
    const otherSpan = shiftSpan(other);
    if (!otherSpan) continue;
    const start = Math.max(span.start, otherSpan.start);
    const end = Math.min(span.end, otherSpan.end);
    if (start < end) found.push({ shift: other, start, end, before: otherSpan.start < span.start });
  }
  return found.sort((first, second) => first.start - second.start);
}

/**
 * Whether an overlap of a shift's new hours was already there with its current ones: `current` are the `shiftOverlaps` of
 * the shift as it is, and the same neighbour already took, at least, the whole stretch. Such an overlap is not made by
 * the adjustment, which must not be refused for it: the server has no overlap rule, and the neighbour may be a past
 * shift nobody can adjust.
 */
export function isEarlierOverlap(overlap, current) {
  return current.some(item => item.shift === overlap.shift && item.start <= overlap.start && overlap.end <= item.end);
}

const DAY_LABEL = new Intl.DateTimeFormat('es-DO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** «lun, 5 ene» of an ISO date, as the weekly schedule heads its days; '' when it is not a date. */
export function shiftDayLabel(date) {
  const day = dayNumber(date);
  return day === null ? '' : DAY_LABEL.format(new Date(day * MS_PER_DAY));
}

/** «07:00–16:00» of a shift's local hours. */
export const shiftHoursText = shift =>
  `${clockText(clockMinutes(shift.startsAtLocal) ?? 0)}–${clockText(clockMinutes(shift.endsAtLocal) ?? 0)}`;

/**
 * Why an overlap (one item of `shiftOverlaps`) cannot stand, naming the other shift and the hours both would take:
 * «Se solapa con el turno del lun, 5 ene (23:00–08:00): los dos coincidirían de 07:00 a 08:00 del mar, 6 ene.»
 * It addresses no one, so a screen of either register adds what to do.
 */
export function shiftOverlapProblem(overlap) {
  const from = spanMoment(overlap.start);
  const until = spanMoment(overlap.end);
  const hours = from.date === until.date
    ? `de ${from.time} a ${until.time} del ${shiftDayLabel(from.date)}`
    : `de ${from.time} del ${shiftDayLabel(from.date)} a ${until.time} del ${shiftDayLabel(until.date)}`;
  return `Se solapa con el turno del ${shiftDayLabel(overlap.shift.workDate)} (${shiftHoursText(overlap.shift)}): ` +
    `los dos coincidirían ${hours}.`;
}
