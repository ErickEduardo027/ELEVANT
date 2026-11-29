// QA-SEGUIR3D (SEG-11, 2026-11-29): the airline's name as the OCC's inspectors write it («JetBlue Airways», «Delta Air
// Lines»), never a raw ICAO designator («DWI») nor the upper case of a master record («DELTA AIRLINES»). The airlines
// seen at Punta Cana are known by their ICAO designator and IATA code; one the table does not know keeps the name its
// row brings, in title case when it comes in capitals, and traffic of an airline the table does not know has no name
// (its callsign already says it). Pure.

/** The airlines seen at Punta Cana: ICAO designator → `{ iata, name }`. */
export const AIRLINE_NAMES = Object.freeze(Object.fromEntries(Object.entries({
  AAL: ['AA', 'American Airlines'],
  AAY: ['G4', 'Allegiant Air'],
  ACA: ['AC', 'Air Canada'],
  AEA: ['UX', 'Air Europa'],
  AFR: ['AF', 'Air France'],
  AMX: ['AM', 'Aeroméxico'],
  AVA: ['AV', 'Avianca'],
  BAW: ['BA', 'British Airways'],
  BWA: ['BW', 'Caribbean Airlines'],
  CFG: ['DE', 'Condor'],
  CMP: ['CM', 'Copa Airlines'],
  DAL: ['DL', 'Delta Air Lines'],
  DLH: ['LH', 'Lufthansa'],
  DWI: ['DM', 'Arajet'],
  EDW: ['WK', 'Edelweiss Air'],
  EVE: ['E9', 'Iberojet'],
  FFT: ['F9', 'Frontier Airlines'],
  IBE: ['IB', 'Iberia'],
  JAF: ['TB', 'TUI fly Belgium'],
  JBU: ['B6', 'JetBlue Airways'],
  KLM: ['KL', 'KLM'],
  MXY: ['MX', 'Breeze Airways'],
  NKS: ['NK', 'Spirit Airlines'],
  NOS: ['NO', 'Neos'],
  ROU: ['RV', 'Air Canada Rouge'],
  RPB: ['P5', 'Wingo'],
  SCX: ['SY', 'Sun Country Airlines'],
  SWA: ['WN', 'Southwest Airlines'],
  SWG: ['WG', 'Sunwing Airlines'],
  TFL: ['OR', 'TUI fly Netherlands'],
  TOM: ['BY', 'TUI Airways'],
  TSC: ['TS', 'Air Transat'],
  UAL: ['UA', 'United Airlines'],
  WJA: ['WS', 'WestJet'],
}).map(([icao, [iata, name]]) => [icao, Object.freeze({ iata, name })])));

const BY_IATA = Object.freeze(Object.fromEntries(Object.values(AIRLINE_NAMES).map(entry => [entry.iata, entry.name])));

const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const code = value => text(value)?.toUpperCase().replace(/\s+/g, '') ?? '';
// An ICAO callsign: three letters, then a digit (DWI512, AAL1234).
const ICAO_CALLSIGN = /^([A-Z]{3})\d/;
// An IATA flight number: two letters or digits (one at least a letter), then a digit (DM512, B6 123).
const IATA_FLIGHT = /^([A-Z][A-Z0-9]|[0-9][A-Z])\d/;
// Words that keep their capitals in a name set in title case.
const ACRONYMS = new Set(['KLM', 'TUI', 'LATAM', 'SAS', 'TAP', 'LOT']);

/** «DELTA AIRLINES» → «Delta Airlines»; a name with any lower-case letter is kept as it is. */
export function titleCaseName(name) {
  const value = text(name);
  if (value === null || value !== value.toUpperCase()) return value;
  return value.toLowerCase().replace(/[\p{L}\p{N}]+/gu, word => (ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase()
    : word.charAt(0).toUpperCase() + word.slice(1)));
}

/**
 * The airline's name to show for an aircraft or a flight row: by its ICAO designator (`icao`, else the prefix of its
 * ICAO `callsign`), else by its IATA code (`iata`, else the prefix of its `flightNumber`), else the row's `name` in
 * title case when it comes in capitals; null when none of them names one (never a bare designator).
 */
export function airlineDisplayName({ name = null, icao = null, iata = null, callsign = null, flightNumber = null } = {}) {
  const designator = code(icao) || (ICAO_CALLSIGN.exec(code(callsign))?.[1] ?? '');
  if (Object.hasOwn(AIRLINE_NAMES, designator)) return AIRLINE_NAMES[designator].name;
  const iataCode = code(iata) || (IATA_FLIGHT.exec(code(flightNumber))?.[1] ?? '');
  if (Object.hasOwn(BY_IATA, iataCode)) return BY_IATA[iataCode];
  return titleCaseName(name);
}
