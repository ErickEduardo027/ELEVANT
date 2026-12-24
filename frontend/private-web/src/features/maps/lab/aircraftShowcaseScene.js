import manifest from '../../../../public/models/aircraft/manifest.json';
import { CODE_AIRCRAFT } from '../aircraft/codeSpecs';
import { destinationPoint, METRES_PER_NM } from '../airport/geo';
import { runwayEnd } from '../airport/runwayInUse';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { createAirPicture, createMapFlights, trafficInstant, TRAFFIC_NOON } from '../testing/trafficFixtures';

// The detailed 3D aircraft and their liveries in the map lab (CN-30): live aircraft of six airlines along runway 08/26
// at Punta Cana, stopped, and one on short final for 08, gear down and turning, in the shape of the API's air picture
// (contracts 1.3). Invented addresses (the f0d0 block) and ZZ- registrations; the callsigns name real airlines only so their liveries
// (aircraft/liveries.js: brand colours and the airline's name in our own type) resolve. Choosing one up close draws it
// with its detailed model (core/aircraft3d.js: DETAIL_MIN_ZOOM). Pure data.

const ARP = Object.freeze(MDPC_LAYOUT.meta.arp);
const END_08 = runwayEnd(MDPC_LAYOUT, '08');
const round6 = value => Math.round(value * 1e6) / 1e6;
const along08 = metres => destinationPoint(END_08.threshold, END_08.headingTrue, metres);

/** The aircraft of the showcase, by its address: where it stands, its type, its callsign and its registration. */
export const SHOWCASE_AIRCRAFT = Object.freeze([
  { hex: 'f0d001', callsign: 'CMP893', registration: 'ZZ-CMP1', type: 'B738', at: along08(450), track: 73.8 },
  { hex: 'f0d002', callsign: 'AAL1421', registration: 'ZZ-AAL2', type: 'A321', at: along08(1050), track: 73.8 },
  { hex: 'f0d003', callsign: 'UAL1624', registration: 'ZZ-UAL3', type: 'B789', at: along08(1700), track: 73.8 },
  { hex: 'f0d004', callsign: 'JBU1833', registration: 'ZZ-JBU4', type: 'A320', at: along08(2300), track: 73.8 },
  { hex: 'f0d005', callsign: 'DWI304', registration: 'ZZ-DWI5', type: 'B38M', at: along08(2850), track: 253.8 },
  { hex: 'f0d006', callsign: null, registration: 'ZZ-ATR6', type: 'AT76',
    at: destinationPoint(ARP, 200, 380), track: 290 },
].map(Object.freeze));

/** The aircraft on short final for 08: 1.5 NM out, 480 ft over the field, descending on the glide path, turning. */
export const SHOWCASE_FINAL = Object.freeze({
  hex: 'f0d007', callsign: 'AVA247', registration: 'ZZ-AVA7', type: 'A320',
  at: destinationPoint(END_08.threshold, END_08.headingTrue + 180, 1.5 * METRES_PER_NM), track: 70,
});

const fix = ({ hex, callsign, registration, type, at, track }, { altitude = null, speed = 0, vrate = null,
  onGround = true } = {}) => ({
  hex, callsign, registration, typeIcaoCode: type, category: type === 'B789' ? 'A5' : 'A3',
  latitude: round6(at[1]), longitude: round6(at[0]), altitudeFeet: altitude, onGround, groundSpeedKnots: speed,
  trackDegrees: track, verticalRateFeetPerMinute: vrate, squawk: null, positionAt: trafficInstant(-2),
  matchedFlightKey: null, matchedBy: null, trail: [],
});

/** The scenario of the showcase scene, as lab/trafficScenes.js reads one: `{ at, picture, flights, tracks }`. */
export const SHOWCASE_SCENARIO = Object.freeze({
  at: TRAFFIC_NOON,
  picture: createAirPicture({
    aircraft: [
      ...SHOWCASE_AIRCRAFT.map(item => fix(item)),
      fix(SHOWCASE_FINAL, { altitude: 527, speed: 138, vrate: -730, onGround: false }),
    ],
  }),
  flights: createMapFlights({ flights: [] }),
  tracks: {},
  // Not a traffic scenario of lab/trafficScenes.js: the showcase of the detailed models.
  showcase: true,
});

// M5 (2026-11-28): the gallery of the third-party 3D models for the visual review of every type
// (tests/visual/lab/map-lab.models.spec.mjs): each type of public/models/aircraft/manifest.json three times, with three
// liveries of liveries.js (the airlines in turn, and the generic one without a callsign), stopped on the grass and the
// runway of Punta Cana with the track of 08. The three liveries of a type stand in three rows 400 m apart, so the camera
// of one never has another row between it and its aircraft; the types follow one another 160 m apart along the row.
// Invented addresses (the f0d1 block) and ZZ- registrations. Pure data.

/** The order of the gallery by family: a type of the manifest not named here follows them, by its ICAO code. */
export const GALLERY_ORDER = Object.freeze([
  'A319', 'A320', 'A20N', 'A321', 'A21N', 'A332', 'A333', 'A339', 'B737', 'B738', 'B739', 'B38M', 'B39M', 'B752',
  'B772', 'B77W', 'B788', 'B789', 'E190', 'E195', 'CRJ9', 'AT76',
]);

/** The types of a manifest v2's `aircraft` in the order of the gallery (GALLERY_ORDER, then the rest by code). */
export function galleryTypes(aircraft) {
  const types = Object.keys(aircraft ?? {});
  return [
    ...GALLERY_ORDER.filter(type => types.includes(type)),
    ...types.filter(type => !GALLERY_ORDER.includes(type)).sort(),
  ];
}

/**
 * Modelos 3D v2 (PR 4): the types with a model of their own, from public/models/aircraft/manifest.json itself, so a
 * batch of new models joins the gallery without another list; and, since PR 7, those drawn by code (aircraft/codeSpecs.js).
 */
export const GALLERY_TYPES = Object.freeze(galleryTypes({ ...manifest.aircraft, ...CODE_AIRCRAFT }));
// The ICAO callsign prefixes of liveries.js in turn, and null for the generic livery.
const GALLERY_AIRLINES = Object.freeze([
  'CMP', 'AAL', 'DAL', 'UAL', 'JBU', 'SWA', 'ACA', 'WJA', 'SWG', 'TSC', 'AFR', 'AEA', 'AVA', 'RPB', 'DWI', 'NKS', 'FFT',
  null,
]);
const WIDE = new Set(['A332', 'A333', 'A339', 'A359', 'A388', 'B772', 'B77W', 'B788', 'B789', 'B744', 'B763']);
const GALLERY_TRACK = 73.8;
const GALLERY_ROW_M = 400;
const GALLERY_STEP_M = 160;
const hex2 = value => value.toString(16).padStart(2, '0');
const lateral = (point, metres) => destinationPoint(point, END_08.headingTrue + (metres < 0 ? 90 : -90), Math.abs(metres));

/** The aircraft of the gallery: `{ hex, callsign, registration, type, airline, livery, at, track }`, three per type. */
export const GALLERY_AIRCRAFT = Object.freeze(GALLERY_TYPES.flatMap((type, index) => [0, 1, 2].map(row => {
  const serial = index * 3 + row;
  const airline = GALLERY_AIRLINES[serial % GALLERY_AIRLINES.length];
  return Object.freeze({
    hex: `f0d1${hex2(serial)}`, callsign: airline ? `${airline}${100 + serial}` : null,
    registration: `ZZ-G${hex2(serial).toUpperCase()}`, type, airline, livery: row,
    at: lateral(along08(300 + index * GALLERY_STEP_M), [0, GALLERY_ROW_M, -GALLERY_ROW_M][row]), track: GALLERY_TRACK,
  });
})));

// Every ISO 8601 instant of a fixture moved by `ms` (strings only; the rest kept as it is).
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function shifted(value, ms) {
  if (typeof value === 'string') return ISO.test(value) ? new Date(Date.parse(value) + ms).toISOString() : value;
  if (Array.isArray(value)) return value.map(item => shifted(item, ms));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shifted(item, ms)]));
  }
  return value;
}

/**
 * A traffic scenario of the showcase read at another instant (`atIso`): every instant of its picture moved with it,
 * so its aircraft are as fresh then as at noon (Modelos 3D v2, PR 4: the gallery by night).
 */
export function scenarioAt(scenario, atIso) {
  const ms = Date.parse(atIso) - Date.parse(scenario.at);
  return Object.freeze({ ...scenario, at: atIso, picture: shifted(scenario.picture, ms),
    flights: shifted(scenario.flights, ms) });
}

/** The scenario of the gallery scene, as lab/trafficScenes.js reads one. */
export const GALLERY_SCENARIO = Object.freeze({
  at: TRAFFIC_NOON,
  picture: createAirPicture({
    aircraft: GALLERY_AIRCRAFT.map(item => ({ ...fix(item), category: WIDE.has(item.type) ? 'A5' : 'A3' })),
  }),
  flights: createMapFlights({ flights: [] }),
  tracks: {},
  showcase: true,
});

/** Modelos 3D v2 (PR 4): the gallery at 22:00 in Punta Cana (scenes.js: NIGHT_INSTANT), for the lights by night. */
export const GALLERY_NIGHT_SCENARIO = scenarioAt(GALLERY_SCENARIO, '2026-11-14T02:00:00.000Z');
