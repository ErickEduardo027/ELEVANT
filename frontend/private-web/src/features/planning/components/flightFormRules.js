import { businessToday, stationLocalToUtc } from '../../../services/businessDay';

/**
 * The rules «Nuevo vuelo» and «Editar vuelo» check in each field before sending (10 de diciembre de 2026), the same
 * ones the server applies: FlightIdentity (the number without spaces in capitals, 2 to 16 letters and digits),
 * OccTurnaroundRules.IsValidSchedule (the departure after the arrival, at most 24 hours later) and, for a new flight,
 * EfManualTurnaroundStore (the operational date is the arrival's local day). The airports need no rule here: both
 * dialogs choose them in an exact list of the station's catalog, which leaves out the station's own airport. Pure:
 * codes only; each screen words them in its own language.
 */

/** The longest turnaround OCC plans: the departure at most a day after the arrival (OccTurnaroundRules.MaxGroundTime). */
export const MAX_GROUND_MINUTES = 24 * 60;
const MINUTE = 60_000;

const withoutSpaces = value => String(value ?? '').replace(/\s+/g, '');

/** «ev 311» and «EV311» are the same flight, as the server writes it. */
export const normalizeFlightNumber = value => withoutSpaces(value).toUpperCase();

/** An airport's IATA code as the server compares it. */
export const normalizeIata = value => String(value ?? '').trim().toUpperCase();

/**
 * What the server would refuse in a flight number: `missing`, `characters` (something other than letters and digits
 * once the spaces are gone), `short` (fewer than 2) or `long` (more than 16); null when it takes it. The letters are
 * judged as typed, the basic Latin ones only: upper-casing first would turn «ß» into «SS», which the server, upper-casing
 * with the invariant culture, keeps and refuses.
 */
export function flightNumberProblem(value) {
  const number = withoutSpaces(value);
  if (!number) return 'missing';
  if (/[^A-Za-z0-9]/.test(number)) return 'characters';
  if (number.length < 2) return 'short';
  if (number.length > 16) return 'long';
  return null;
}

/**
 * The planned window of a turnaround from the two `datetime-local` values typed in the station's local time
 * (`timeZone`, its IANA zone), judged as the server judges it.
 * - `arrival`: `missing`, `invalid`, or `otherDay` when `operationDate` is given (a new flight) and the arrival's
 *   local day is another one.
 * - `departure`: `missing`, `invalid`, `notAfter` (at or before the arrival) or `tooLong` (more than 24 hours later).
 * Also returns the UTC instants (`arrivalAt`, `departureAt`, or null), the arrival's local day (`arrivalDate`) and the
 * minutes on the ground (`minutes`, when both instants exist).
 */
export function scheduleProblems({ arrival, departure, timeZone = null, operationDate = null }) {
  const arrivalAt = arrival ? stationLocalToUtc(arrival, timeZone) : null;
  const departureAt = departure ? stationLocalToUtc(departure, timeZone) : null;
  const result = { arrival: null, departure: null, arrivalAt, departureAt, arrivalDate: null, minutes: null };
  if (!arrival) result.arrival = 'missing';
  else if (!arrivalAt) result.arrival = 'invalid';
  else {
    result.arrivalDate = businessToday(new Date(arrivalAt), timeZone);
    if (operationDate && result.arrivalDate !== operationDate) result.arrival = 'otherDay';
  }
  if (!departure) result.departure = 'missing';
  else if (!departureAt) result.departure = 'invalid';
  if (arrivalAt && departureAt) {
    const span = Date.parse(departureAt) - Date.parse(arrivalAt);
    result.minutes = Math.round(span / MINUTE);
    if (span <= 0) result.departure = 'notAfter';
    else if (span > MAX_GROUND_MINUTES * MINUTE) result.departure = 'tooLong';
  }
  return result;
}

/** The same instant to the minute, as a `datetime-local` field writes it: an unchanged time is not a change. */
export function sameMinute(left, right) {
  const a = Date.parse(left ?? '');
  const b = Date.parse(right ?? '');
  return !Number.isNaN(a) && !Number.isNaN(b) && Math.floor(a / MINUTE) === Math.floor(b / MINUTE);
}
