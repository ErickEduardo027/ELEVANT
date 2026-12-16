/**
 * The flight data the agent types once (ADR-0031) and every AVIAM form prints: the passengers in and out, the MTOW
 * and the registration, read as ELEVANT validates them (`RampExecutionPolicy.HasValidFlightData`). A value the tablet
 * cannot read exactly is an error on its own field, never another number (S1): «1.5» is not 15, «-5» is not 5 and an
 * empty field is no value, not 0. What the Service Order still lacks only warns (D-S1): 0 passengers is a value, a
 * missing MTOW holds neither the signature nor the hand-off, and the server has no rule for it.
 */
export const PASSENGERS_MIN = 0;
/** More than any cabin holds: an A380 seats 853 at most. */
export const PASSENGERS_MAX = 999;
/**
 * CN-77(a): the MTOW any aircraft the ramp meets can have, without a catalog of MTOW by type: from a light business
 * jet of a charter (a Phenom 300 takes off at about 8,150 kg) to the A380 (575,000 kg). 1,000 kg, as typed for an
 * A320 in run 4, is not one. The tablet holds a new or changed MTOW to it; ELEVANT keeps its wider range (1,000 to
 * 700,000 kg, `RampExecutionPolicy.HasValidFlightData`), so a command saved before is never refused when it is sent
 * again.
 */
export const MTOW_MIN_KG = 5_000;
export const MTOW_MAX_KG = 600_000;
const REGISTRATION = /^[A-Z0-9-]{2,10}$/;

/** The numbers of the flight data that the forms print; the registration is text. */
export type FlightDatum = 'passengersIn' | 'passengersOut' | 'mtowKg';
export type FlightDataField = FlightDatum | 'aircraftRegistration';

/** The card's fields in screen order: the first one with an error takes the focus. */
export const FLIGHT_DATA_FIELDS: readonly FlightDataField[] = [
  'passengersIn', 'passengersOut', 'mtowKg', 'aircraftRegistration',
];
const FLIGHT_DATA: readonly FlightDatum[] = ['passengersIn', 'passengersOut', 'mtowKg'];

export const FLIGHT_DATA_LABELS: Readonly<Record<FlightDataField, string>> = {
  passengersIn: 'Pasajeros que llegan',
  passengersOut: 'Pasajeros que salen',
  mtowKg: 'MTOW (kg)',
  aircraftRegistration: 'Matrícula',
};

const kg = (value: number) => value.toLocaleString('es-DO');

/** What an empty field shows: the range and the unit, or an example of a registration. */
export const FLIGHT_DATA_PLACEHOLDERS: Readonly<Record<FlightDataField, string>> = {
  passengersIn: `${PASSENGERS_MIN} a ${PASSENGERS_MAX}`,
  passengersOut: `${PASSENGERS_MIN} a ${PASSENGERS_MAX}`,
  mtowKg: `${kg(MTOW_MIN_KG)} a ${kg(MTOW_MAX_KG)} kg`,
  aircraftRegistration: 'Como HI1055',
};

/** What the agent typed in each field, as it is on screen. */
export type FlightDataDraft = Readonly<Record<FlightDataField, string>>;
/** The flight data as it travels to ELEVANT: null is no value. */
export type FlightDataValues = Readonly<{
  passengersIn: number | null;
  passengersOut: number | null;
  mtowKg: number | null;
  aircraftRegistration: string | null;
}>;
export type FlightDataErrors = Readonly<Partial<Record<FlightDataField, string>>>;

/** A whole number as typed: `value` is null for an empty field; anything else that is not one is `ok: false`. */
export type WholeNumberReading = Readonly<{ ok: true; value: number | null }> | Readonly<{ ok: false }>;

const PLAIN = /^[0-9]+$/;
/**
 * Thousands with one separator throughout, a comma, a space or a no-break space, in groups of three: «351,500»,
 * «1 000». Never a point, which reads as a decimal in one place and as thousands in another.
 */
const GROUPED = /^[1-9][0-9]{0,2}([, \u00A0\u202F])[0-9]{3}(?:\1[0-9]{3})*$/;

/**
 * Reads a whole number exactly as typed: ASCII digits only, no sign, decimals or exponent, and thousands only as
 * `GROUPED` writes them. It is never NaN, and it never turns what it cannot read into another number.
 */
export function parseWholeNumber(text: string): WholeNumberReading {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!PLAIN.test(trimmed) && !GROUPED.test(trimmed)) return { ok: false };
  const value = Number(trimmed.replace(/[^0-9]/g, ''));
  return Number.isSafeInteger(value) ? { ok: true, value } : { ok: false };
}

const PASSENGERS_NOT_WHOLE = `Escribe un número entero de ${PASSENGERS_MIN} a ${PASSENGERS_MAX}, sin puntos ni decimales.`;
const PASSENGERS_OUT_OF_RANGE = `Debe ser de ${PASSENGERS_MIN} a ${PASSENGERS_MAX} pasajeros.`;
const MTOW_NOT_WHOLE = 'Escribe los kg con un número entero, sin puntos ni decimales.';
const MTOW_OUT_OF_RANGE = `Debe ser de ${kg(MTOW_MIN_KG)} a ${kg(MTOW_MAX_KG)} kg.`;
const REGISTRATION_INVALID = 'Usa de 2 a 10 letras, números o guiones, como HI1055.';
/** An MTOW that is in range once read in tonnes (5 to 600) is almost surely tonnes: the message says it in kg. */
const inTonnes = (value: number) => `¿Toneladas? El MTOW va en kg: ${value} t son ${kg(value * 1_000)} kg.`;

/**
 * Validates what the agent typed, field by field: `values` is what travels (null for a field that is empty or wrong)
 * and `errors` has one message per wrong field, with its range. Nothing is saved while `errors` has one.
 *
 * `savedMtowKg` is the MTOW ELEVANT already holds. Every save sends all the values, so an MTOW saved before CN-77(a)
 * outside today's range (1,000 kg for an A320 in run 4) travels again, unchanged, with a passenger correction: it is
 * taken as it is, as ELEVANT takes it, and only an MTOW the agent changes is held to the range.
 */
export function validateFlightDataDraft(
  draft: FlightDataDraft,
  savedMtowKg?: number | null,
): Readonly<{ values: FlightDataValues; errors: FlightDataErrors }> {
  const errors: Partial<Record<FlightDataField, string>> = {};
  const passengers = (field: 'passengersIn' | 'passengersOut') => {
    const reading = parseWholeNumber(draft[field]);
    if (!reading.ok) {
      errors[field] = PASSENGERS_NOT_WHOLE;
      return null;
    }
    if (reading.value !== null && (reading.value < PASSENGERS_MIN || reading.value > PASSENGERS_MAX)) {
      errors[field] = PASSENGERS_OUT_OF_RANGE;
      return null;
    }
    return reading.value;
  };
  const passengersIn = passengers('passengersIn');
  const passengersOut = passengers('passengersOut');

  let mtowKg: number | null = null;
  const mtow = parseWholeNumber(draft.mtowKg);
  if (!mtow.ok) errors.mtowKg = MTOW_NOT_WHOLE;
  else if (mtow.value !== null && mtow.value === savedMtowKg) mtowKg = mtow.value;
  else if (mtow.value !== null && mtow.value * 1_000 >= MTOW_MIN_KG && mtow.value * 1_000 <= MTOW_MAX_KG)
    errors.mtowKg = inTonnes(mtow.value);
  else if (mtow.value !== null && (mtow.value < MTOW_MIN_KG || mtow.value > MTOW_MAX_KG)) errors.mtowKg = MTOW_OUT_OF_RANGE;
  else mtowKg = mtow.value;

  const registration = draft.aircraftRegistration.trim().toUpperCase();
  const registrationValid = registration === '' || REGISTRATION.test(registration);
  if (!registrationValid) errors.aircraftRegistration = REGISTRATION_INVALID;

  const aircraftRegistration = registration !== '' && registrationValid ? registration : null;
  return { values: { passengersIn, passengersOut, mtowKg, aircraftRegistration }, errors };
}

/**
 * Hallazgo 3 (15-dic): the MTOW the chosen aircraft type offers, or null. It is offered only when the agent would be
 * allowed to type it (5,000 to 600,000 kg), so a prefilled MTOW is never an error of its own field.
 */
export function typeMtowKg(type: Readonly<{ mtowKg?: number | null }> | null | undefined): number | null {
  const value = type?.mtowKg;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= MTOW_MIN_KG && value <= MTOW_MAX_KG
    ? value : null;
}

/** «79 016 kg»: the thousands grouped as the agent may type them back. */
const grouped = (value: number) => value.toLocaleString('es-DO').replace(/[.,\u00A0\u202F]/g, ' ');

/** The hint under a prefilled MTOW: «Del tipo B738: 79 016 kg · puedes corregirlo.» */
export function typeMtowHint(icaoCode: string, mtowKg: number) {
  return `Del tipo ${icaoCode}: ${grouped(mtowKg)} kg · puedes corregirlo.`;
}

/**
 * The MTOW field as the card shows it (hallazgo 3): what the agent typed wins; an empty MTOW, saved or not, takes the
 * chosen type's; otherwise the saved one. `fromType` says whether the shown value is the type's suggestion (the hint
 * shows, and it travels with the next save as if the agent had typed it).
 */
export function mtowFieldValue(typed: string | undefined, savedMtowKg: number | null | undefined,
  typeMtow: number | null): Readonly<{ text: string; fromType: boolean }> {
  if (typed !== undefined) return { text: typed, fromType: false };
  if (savedMtowKg != null) return { text: String(savedMtowKg), fromType: false };
  return typeMtow === null ? { text: '', fromType: false } : { text: String(typeMtow), fromType: true };
}

/** A field ELEVANT refused, or the aircraft type, which is chosen and not typed. */
export type RefusedFlightDataField = FlightDataField | 'aircraftType';

/** The card's order of what a refusal can name. */
export const REFUSED_FLIGHT_DATA_FIELDS: readonly RefusedFlightDataField[] = [...FLIGHT_DATA_FIELDS, 'aircraftType'];

const REFUSED_LABELS: Readonly<Record<RefusedFlightDataField, string>> = {
  ...FLIGHT_DATA_LABELS,
  aircraftType: 'Tipo de avión',
};

/** What each reason of a refused flight data says under its field. */
const REFUSAL_REASONS: Readonly<Record<string, readonly [RefusedFlightDataField, string]>> = {
  passengers_in_invalid: ['passengersIn', `ELEVANT no aceptó este valor: debe ser de ${PASSENGERS_MIN} a ${PASSENGERS_MAX} pasajeros.`],
  passengers_out_invalid: ['passengersOut', `ELEVANT no aceptó este valor: debe ser de ${PASSENGERS_MIN} a ${PASSENGERS_MAX} pasajeros.`],
  mtow_out_of_range: ['mtowKg', `ELEVANT no aceptó este MTOW: escríbelo en kg, de ${kg(MTOW_MIN_KG)} a ${kg(MTOW_MAX_KG)}.`],
  registration_invalid: ['aircraftRegistration', 'ELEVANT no aceptó la matrícula: usa de 2 a 10 letras, números o guiones, como HI1055.'],
  aircraft_type_invalid: ['aircraftType', 'ELEVANT no aceptó el tipo de avión: elígelo de nuevo de la lista.'],
};

/** The refusals whose code alone names the aircraft type (409, 3-B). */
const REFUSAL_CODES: Readonly<Record<string, readonly [RefusedFlightDataField, string]>> = {
  aircraft_type_unavailable: ['aircraftType', 'Este tipo de avión ya no está activo en ELEVANT: elige otro de la lista.'],
  aircraft_type_locked: ['aircraftType', 'El tipo de avión ya no se puede cambiar: la operación ya se entregó a OCC.'],
};

/**
 * Hallazgo 3 (15-dic): the fields of a flight data ELEVANT refused, each with what to correct, from the Problem Details
 * code and its `reasons`. Empty when the refusal names no field (an older server, or another cause): the card then
 * keeps the refusal's own message.
 */
export function refusedFlightDataFields(code: string | undefined,
  reasons: readonly string[] | undefined): Partial<Record<RefusedFlightDataField, string>> {
  const fields: Partial<Record<RefusedFlightDataField, string>> = {};
  const byCode = code ? REFUSAL_CODES[code] : undefined;
  if (byCode) fields[byCode[0]] = byCode[1];
  if (code === 'invalid_ramp_command') {
    for (const reason of reasons ?? []) {
      const named = REFUSAL_REASONS[reason];
      if (named && !fields[named[0]]) fields[named[0]] = named[1];
    }
  }
  return fields;
}

/**
 * Beside the card's button after a save it refused (S1, hallazgo 3), whether the tablet or ELEVANT refused it:
 * «No se guardó: revisa Pasajeros que llegan y MTOW (kg).»
 */
export function refusedFieldsSummary(fields: readonly RefusedFlightDataField[]) {
  return fields.length === 0 ? null : `No se guardó: revisa ${joined(fields.map(field => REFUSED_LABELS[field]))}.`;
}

/** The numbers of the flight data as a form or the card has them; a missing key is no value. */
export type FlightDataNumbers = Readonly<Partial<Record<FlightDatum, number | null>>>;

/**
 * The flight data a form still lacks, in the forms' order (S1): the passengers in, the passengers out and the MTOW.
 * 0 passengers is a value. Null when there is nothing to read, such as a form without its summary: the tablet cannot
 * tell, so nobody is warned about it.
 */
export function missingFlightData(values: FlightDataNumbers | null | undefined): FlightDatum[] | null {
  if (!values) return null;
  return FLIGHT_DATA.filter(datum => values[datum] == null);
}

/** How a sentence names each value; `plural` makes the verb agree: «Faltan los pasajeros…», «Falta el MTOW». */
const WORDS: Readonly<Record<FlightDatum, Readonly<{ bare: string; named: string; plural: boolean }>>> = {
  passengersIn: { bare: 'pasajeros que llegan', named: 'los pasajeros que llegan', plural: true },
  passengersOut: { bare: 'pasajeros que salen', named: 'los pasajeros que salen', plural: true },
  mtowKg: { bare: 'MTOW', named: 'el MTOW', plural: false },
};

/** «a», «a y b», «a, b y c». */
function joined(items: readonly string[]) {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

const readsPlural = (missing: readonly FlightDatum[]) => missing.length > 1 || missing.some(datum => WORDS[datum].plural);

/** Beside the card's button after a save it refused (S1): «No se guardó: revisa Pasajeros que llegan y MTOW (kg).» */
export function refusedFlightDataSummary(fields: readonly FlightDataField[]) {
  return fields.length === 0 ? null : `No se guardó: revisa ${joined(fields.map(field => FLIGHT_DATA_LABELS[field]))}.`;
}

/** The card's line (S1): «Faltan: pasajeros que llegan y MTOW.»; null when nothing is missing. */
export function missingFlightDataLine(missing: readonly FlightDatum[]) {
  if (missing.length === 0) return null;
  return `${readsPlural(missing) ? 'Faltan' : 'Falta'}: ${joined(missing.map(datum => WORDS[datum].bare))}.`;
}

/** Where the Service Order that lacks flight data stands, for its warning. */
export type OrderFlightDataSituation = Readonly<{
  /** The Order has a signature on its current content: saving the data changes it, so it is signed again. */
  signed: boolean;
  /** Flight data saved on the device is still on its way to ELEVANT, where the Order takes it from. */
  queued: boolean;
  /** The data can still be typed on the tablet: the operation is in progress. */
  editable: boolean;
  /** The close of the execution says it: the hand-off does not wait for the data. */
  handoff?: boolean;
}>;

/**
 * The warning of a Service Order that lacks flight data (S1, D-S1), on its row, at the top of its signature sheet and
 * in the close of the execution. It warns and never holds: the Order is signed and handed off without the data when
 * that is what the flight has. Null when nothing is missing.
 */
export function orderFlightDataWarning(missing: readonly FlightDatum[], situation: OrderFlightDataSituation) {
  if (missing.length === 0) return null;
  const plural = readsPlural(missing);
  const lead = `${plural ? 'Faltan' : 'Falta'} ${joined(missing.map(datum => WORDS[datum].named))} en la Orden.`;
  if (!situation.editable) return lead;
  if (situation.queued) {
    return `${lead} Lo que guardaste en «Datos del vuelo» llega a la Orden cuando se envíe a ELEVANT.`;
  }
  if (!situation.signed) {
    return `${lead} ${plural ? 'Escríbelos' : 'Escríbelo'} en «Datos del vuelo» antes de firmar.`;
  }
  const them = plural ? 'los' : 'lo';
  return situation.handoff
    ? `${lead} Puedes entregar sin ${plural ? 'ellos' : 'él'}; si ${them} guardas ahora, hay que volver a firmarla.`
    : `${lead} Si ${them} guardas ahora en «Datos del vuelo», hay que volver a firmarla.`;
}
