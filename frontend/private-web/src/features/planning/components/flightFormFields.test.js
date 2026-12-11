import { describe, expect, it } from 'vitest';
import {
  airportOptions, arrivalTimeError, departureTimeError, flightNumberError, flightRuleReasons, listText, missingReason,
  reasonError,
} from './flightFormFields';
import { scheduleProblems } from './flightFormRules';

const ZONE = 'America/Santo_Domingo'; // UTC−4 all year
// A translator that writes the key and its values, so each test sees which message a helper chose and with what.
const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);
const times = (arrival, departure, operationDate = null) =>
  scheduleProblems({ arrival, departure, timeZone: ZONE, operationDate });

describe('flightFormFields: how «Nuevo vuelo» and «Editar vuelo» word the rules of each field', () => {
  it('joins names as a sentence of the screen language, and with commas when the locale is unknown', () => {
    expect(listText(['la aerolínea', 'la posición', 'el vuelo de llegada'], 'es-DO'))
      .toBe('la aerolínea, la posición y el vuelo de llegada');
    expect(listText(['the airline', 'the stand'], 'en-US')).toBe('the airline and the stand');
    expect(listText(['a', 'b'], 'not a locale!')).toBe('a, b');
  });

  it('says a refused character or a number too long at once, and a missing or short one once the field was left', () => {
    expect(flightNumberError(t, null, true)).toBe('');
    expect(flightNumberError(t, 'characters', false)).toBe('flightForm.numberCharacters');
    expect(flightNumberError(t, 'long', false)).toBe('flightForm.numberLong');
    expect(flightNumberError(t, 'short', false)).toBe('');
    expect(flightNumberError(t, 'short', true)).toBe('flightForm.numberShort');
    expect(flightNumberError(t, 'missing', false)).toBe('');
    expect(flightNumberError(t, 'missing', true)).toBe('flightForm.numberMissing');
  });

  it('says a malformed arrival at once and a missing one once the field was left', () => {
    expect(arrivalTimeError(t, times('2026-11-05', '2026-11-05T14:00'), false)).toBe('flightForm.timeInvalid');
    expect(arrivalTimeError(t, times('', '2026-11-05T14:00'), false)).toBe('');
    expect(arrivalTimeError(t, times('', '2026-11-05T14:00'), true)).toBe('flightForm.timeMissing');
    expect(arrivalTimeError(t, times('2026-11-05T13:00', '2026-11-05T14:00'), true)).toBe('');
  });

  it('names the arrival a departure must follow, and the time on the ground beyond 24 hours', () => {
    const options = { touched: false, timeZone: ZONE, locale: 'es-DO' };
    expect(departureTimeError(t, times('2026-11-05T13:00', '2026-11-05T12:00'), options))
      .toMatch(/^flightForm\.departureNotAfter \{"arrival":"05\/11\/2026,? 13:00"\}$/);
    expect(departureTimeError(t, times('2026-11-05T13:00', '2026-11-06T14:30'), options))
      .toBe('flightForm.departureTooLong {"duration":"25 h 30 min"}');
    expect(departureTimeError(t, times('2026-11-05T13:00', 'mañana'), options)).toBe('flightForm.timeInvalid');
    expect(departureTimeError(t, times('2026-11-05T13:00', ''), options)).toBe('');
    expect(departureTimeError(t, times('2026-11-05T13:00', ''), { ...options, touched: true })).toBe('flightForm.timeMissing');
    expect(departureTimeError(t, times('2026-11-05T13:00', '2026-11-06T13:00'), options)).toBe('');
  });

  it('asks for the reason once the field was left, with its length when it is too short', () => {
    expect(reasonError(t, '', false)).toBe('');
    expect(reasonError(t, '  ', true)).toBe('flightForm.reasonMissing');
    expect(reasonError(t, ' abc ', true)).toBe('flightForm.reasonShort {"count":3}');
    expect(reasonError(t, 'Retraso', true)).toBe('');
  });

  it('lists the fields still missing by name, and nothing when none is', () => {
    expect(missingReason(t, 'es-DO', [false, null, ''])).toBe('');
    expect(missingReason(t, 'es-DO', ['airline', false, 'stand']))
      .toBe('flightForm.missing {"fields":"flightForm.fields.airline y flightForm.fields.stand"}');
  });

  it('explains each rule that keeps the button waiting, leaving a missing number to the missing list', () => {
    const field = name => `{"field":"flightForm.fields.${name}"}`;
    expect(flightRuleReasons(t, { arrivalNumber: 'missing', departureNumber: null,
      schedule: times('2026-11-05T13:00', '2026-11-05T14:00') }).filter(Boolean)).toEqual([]);
    expect(flightRuleReasons(t, { arrivalNumber: 'characters', departureNumber: 'short',
      schedule: times('2026-11-05', '2026-11-05T12:00') }).filter(Boolean)).toEqual([
      `flightForm.fixNumber ${field('arrivalFlight')}`, `flightForm.fixNumber ${field('departureFlight')}`,
      `flightForm.fixTime ${field('arrivalScheduled')}`,
    ]);
    expect(flightRuleReasons(t, { schedule: times('2026-11-05T13:00', '2026-11-05T13:00') }).filter(Boolean))
      .toEqual(['flightForm.fixNotAfter']);
    expect(flightRuleReasons(t, { schedule: times('2026-11-05T13:00', '2026-11-07T13:00') }).filter(Boolean))
      .toEqual(['flightForm.fixTooLong']);
  });

  it("offers the catalog's airports but the station's own, found by IATA, ICAO or name, and keeps the flight's", () => {
    const MIA = { id: 'mia', iataCode: 'MIA', icaoCode: 'KMIA', name: 'Miami' };
    const PUJ = { id: 'puj', iataCode: 'PUJ', icaoCode: 'MDPC', name: 'Punta Cana' };
    const SDQ = { id: 'sdq', iataCode: 'SDQ', icaoCode: 'MDSD', name: 'Santo Domingo' };
    expect(airportOptions([MIA, PUJ], 'PUJ')).toEqual([{ value: 'MIA', label: 'MIA · Miami', keywords: ['KMIA'] }]);
    // The flight's current airports stay offered when the catalog does not list them, never twice.
    expect(airportOptions([MIA, PUJ], 'PUJ', [MIA, SDQ, { iataCode: 'BOG' }, null], 'El actual del vuelo')).toEqual([
      { value: 'MIA', label: 'MIA · Miami', keywords: ['KMIA'] },
      { value: 'SDQ', label: 'SDQ · Santo Domingo', hint: 'El actual del vuelo', keywords: ['MDSD'] },
      { value: 'BOG', label: 'BOG', hint: 'El actual del vuelo', keywords: [] },
    ]);
    // Without a catalog (not read, or failed) only the flight's own are offered.
    expect(airportOptions(null, null, [MIA]).map(option => option.value)).toEqual(['MIA']);
  });
});
