import { formatBusinessDateTime } from '../../../services/businessDay';
import { formatShiftDuration } from '../../schedules/shiftRules';

/**
 * How «Nuevo vuelo» and «Editar vuelo» word the rules of flightFormRules.js (10 de diciembre de 2026): the error under
 * each field and the reasons beside a button that waits, in the planning messages (`flightForm`) of the screen's
 * language. `t` is the planning translator.
 */

const NUMBER_ERRORS = Object.freeze({
  missing: 'flightForm.numberMissing',
  characters: 'flightForm.numberCharacters',
  short: 'flightForm.numberShort',
  long: 'flightForm.numberLong',
});

/** A list of names as a sentence writes it in the screen's language («a, b y c»). */
export function listText(items, locale) {
  try {
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/**
 * The error under a flight number: a character the server refuses, or a number too long, at once; a number missing
 * or too short only once the field was left (`touched`), so typing its first letter raises nothing.
 */
export function flightNumberError(t, problem, touched) {
  if (!problem) return '';
  return problem === 'characters' || problem === 'long' || touched ? t(NUMBER_ERRORS[problem]) : '';
}

/** The error under the arrival: a malformed time at once, a missing one once the field was left. */
export function arrivalTimeError(t, schedule, touched) {
  if (schedule.arrival === 'invalid') return t('flightForm.timeInvalid');
  return schedule.arrival === 'missing' && touched ? t('flightForm.timeMissing') : '';
}

/**
 * The error under the departure: missing (once the field was left), malformed, at or before the arrival (with the
 * arrival's local date and time) or more than 24 hours after it (with the time on the ground).
 */
export function departureTimeError(t, schedule, { touched, timeZone, locale }) {
  switch (schedule.departure) {
    case 'missing': return touched ? t('flightForm.timeMissing') : '';
    case 'invalid': return t('flightForm.timeInvalid');
    case 'notAfter':
      return t('flightForm.departureNotAfter', { arrival: formatBusinessDateTime(schedule.arrivalAt, { timeZone, locale }) });
    case 'tooLong': return t('flightForm.departureTooLong', { duration: formatShiftDuration(schedule.minutes) });
    default: return '';
  }
}

/** The error under the reason, once the field was left: missing, or shorter than the 5 characters the server wants. */
export function reasonError(t, reason, touched) {
  const text = reason.trim();
  if (!touched || text.length >= 5) return '';
  return text ? t('flightForm.reasonShort', { count: text.length }) : t('flightForm.reasonMissing');
}

/** «Falta indicar …» with the fields (`flightForm.fields` keys) still empty; nothing when none is. */
export function missingReason(t, locale, fields) {
  const names = fields.filter(Boolean).map(field => t(`flightForm.fields.${field}`));
  return names.length ? t('flightForm.missing', { fields: listText(names, locale) }) : '';
}

/** Why the numbers and the times keep the button waiting, naming each field (a missing one is in `missingReason`). */
export function flightRuleReasons(t, { arrivalNumber, departureNumber, schedule }) {
  const field = name => t(`flightForm.fields.${name}`);
  return [
    arrivalNumber && arrivalNumber !== 'missing' && t('flightForm.fixNumber', { field: field('arrivalFlight') }),
    departureNumber && departureNumber !== 'missing' && t('flightForm.fixNumber', { field: field('departureFlight') }),
    schedule.arrival === 'invalid' && t('flightForm.fixTime', { field: field('arrivalScheduled') }),
    schedule.departure === 'invalid' && t('flightForm.fixTime', { field: field('departureScheduled') }),
    schedule.departure === 'notAfter' && t('flightForm.fixNotAfter'),
    schedule.departure === 'tooLong' && t('flightForm.fixTooLong'),
  ];
}

/**
 * The airports a leg can come from or go to, as the options of an exact list: «MIA · Miami», found by its IATA or ICAO
 * code or its name. The station's own airport is never one (the server refuses it). `keep` adds airports the list must
 * offer even when the catalog does not list them (a flight's current ones), with `keepHint`.
 */
export function airportOptions(airports, stationIata = null, keep = [], keepHint = '') {
  const options = (airports ?? []).filter(airport => airport.iataCode !== stationIata).map(airport => ({
    value: airport.iataCode, label: `${airport.iataCode} · ${airport.name}`, keywords: [airport.icaoCode].filter(Boolean),
  }));
  for (const airport of keep) {
    if (!airport?.iataCode || options.some(option => option.value === airport.iataCode)) continue;
    options.push({
      value: airport.iataCode, label: airport.name ? `${airport.iataCode} · ${airport.name}` : airport.iataCode,
      hint: keepHint || undefined, keywords: [airport.icaoCode].filter(Boolean),
    });
  }
  return options;
}
