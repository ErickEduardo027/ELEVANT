import { parseInstant } from '../../../services/serverClock';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { destinationPoint, METRES_PER_NM } from '../airport/geo';
import { runwayEnd } from '../airport/runwayInUse';
import { createRenderClock } from '../core/frameLoop';
import {
  createAirPicture, createDemoBlock, createDemoFlights, createMapFlights, createTrack, TRAFFIC_FLIGHT_KEY as KEY,
  TRAFFIC_HEX as HEX, TRAFFIC_NOON, trafficInstant,
} from '../testing/trafficFixtures';
import { createMotionStore } from '../traffic/motionStore';
import { buildRoute } from '../traffic/routeFeatures';
import { buildSituation, selectionTarget, toFlightsModel, toPictureModel, toTrackModel } from '../traffic/situationModel';
import { createTrailStore, trailFeatures } from '../traffic/trailStore';
import { offPlanScenario, replayScenarioAt } from './replayScenes';

// The traffic of the map lab's scenes (PR M5 and M6): synthetic air pictures, map flights and tracks at the lab's noon,
// in the shape of the API (contracts 1.3), built on the fixtures of maps/testing/trafficFixtures.js. Invented hex
// codes, registrations and callsigns; nothing comes from a provider. The lab draws them without polling, the way the
// app does: every scenario goes through the motion store (traffic/motionStore.js), which estimates the ELEVANT flights
// without a fix and the demo flight from the server's instants, on a render clock frozen at the lab's instant
// (labTraffic). Pure data.
//
// - region-traffic-mixed: an AVIAM arrival on final and a departure climbing out, a dozen other aircraft across the
//   region (every icon category), one whose position is 45 s old, and the ELEVANT flights F-1 estimates;
// - approach-traffic-demo: the demo arrival on final for 08, where its fitted trajectory has it (its «Demo» plate and
//   its «est.» ring), the live arrival on base and other traffic around the approach;
// - ramp-traffic-ground: the arrival taxiing to A4 (GND), a departure on A6, ZZ300 parked on A1 with a transponder
//   hidden inside it, and other traffic taxiing out on taxiway B;
// - approach-traffic-estimated-stale: the air picture more than a minute late (every live aircraft dimmed, its tag
//   saying the time of its last position, those without a signal for longest fading out, and the chip that says the
//   traffic is late) and an ELEVANT flight drawn from its schedule on the approach;
// - region-traffic-selected and region-layers-menu: the region's mixed traffic, with ZZ161 chosen (its data block and
//   its route) or with the layers menu open;
// - approach-traffic-hex-selected: the approach with another airline's aircraft chosen by its address, with the track
//   the server keeps of it;
// - PR M6, the demo flight in motion: on final (approach-demo-final), taxiing to A6 once imported
//   (airfield-demo-taxiing), waiting at terminal B's apron hold before anyone imported it (ramp-demo-awaiting-stand),
//   fading out after the provider cancelled it (airfield-demo-cancelled) and fired with two minutes, compressed
//   (approach-demo-accelerated); and the three sources of a position side by side, live, without a signal for 20 s
//   and estimated (approach-traffic-live-estimated);
// - PR M6, the route of the chosen flight and follow mode: the demo arrival a minute after it appeared, imported onto A6
//   (approach-demo-route: estimated from New York, still to fly down to A6), its departure taxiing from A6 to 08 for New
//   York (airfield-departure-route), and the demo flight followed on final (approach-follow-final) and on the taxiway
//   (airfield-follow-taxi);
// - 10 December 2026 («Reproducción exacta del tráfico real»), the feed of airfield-playback (playbackScenarioAt): real
//   traffic read every 2 s whose truth is known at every instant (playbackTruthAt), played back a few seconds late; and
//   of airfield-playback-busy (playbackBusyScenarioAt): 70 real aircraft whose trails the scene keeps across its reads
//   (labTrailStore), for the cost of the trails of all the traffic;
// - 12 December 2026 (D11), the feed of the handoff scenes (handoffScenarioAt): a followed ELEVANT flight that loses its
//   aircraft, which goes on as other traffic or as the next flight of another visit.

const ARP = Object.freeze([-68.3634, 18.5674]);
const THRESHOLD_08 = Object.freeze([-68.383055, 18.57031]);
const KNOT_MS = METRES_PER_NM / 3_600;
const round6 = value => Math.round(value * 1e6) / 1e6;
const uuid = (prefix, number) => `${prefix}-0000-4000-8000-${String(number).padStart(12, '0')}`;
const standCentre = code => MDPC_LAYOUT.stands.find(stand => stand.code === code).center;

/** Where an aircraft was `seconds` before its fix, going back along its track at its speed (and its climb). */
function behind(aircraft, seconds) {
  const from = [aircraft.longitude, aircraft.latitude];
  const speed = (aircraft.groundSpeedKnots ?? 0) * KNOT_MS;
  const [longitude, latitude] = speed > 0 && aircraft.trackDegrees != null
    ? destinationPoint(from, (aircraft.trackDegrees + 180) % 360, speed * seconds) : from;
  const climb = ((aircraft.verticalRateFeetPerMinute ?? 0) * seconds) / 60;
  return { latitude: round6(latitude), longitude: round6(longitude),
    altitudeFeet: aircraft.altitudeFeet == null ? null : Math.max(0, Math.round(aircraft.altitudeFeet - climb)),
    onGround: aircraft.onGround };
}

/** `count` points `stepSeconds` apart, the newest `lastSeconds` before the fix, oldest first. */
function pointsBehind(aircraft, count, stepSeconds, lastSeconds = 0) {
  const fixAt = parseInstant(aircraft.positionAt);
  return Array.from({ length: count }, (_, index) => {
    const before = lastSeconds + (count - 1 - index) * stepSeconds;
    return { at: new Date(fixAt - before * 1_000).toISOString(), ...behind(aircraft, before) };
  });
}

/**
 * One aircraft of an air picture: `at` ([lng, lat]) or `bearing` and `nm` from `from` (the ARP by default); speeds in
 * knots, altitudes in feet, its fix `ageS` seconds before noon and a short trail of up to eight points.
 */
function aircraft({
  hex, callsign = null, registration = null, type = null, category = null, at = null, from = ARP, bearing = 0, nm = 0,
  altitude = null, speed = null, track = null, vrate = null, onGround = false, squawk = null, ageS = 5, key = null,
  matchedBy = null, trail = 4,
}) {
  const [longitude, latitude] = at ?? destinationPoint(from, bearing, nm * METRES_PER_NM);
  const item = {
    hex, callsign, registration, typeIcaoCode: type, category, latitude: round6(latitude), longitude: round6(longitude),
    altitudeFeet: altitude, onGround, groundSpeedKnots: speed, trackDegrees: track, verticalRateFeetPerMinute: vrate, squawk,
    positionAt: trafficInstant(-ageS), matchedFlightKey: key, matchedBy, trail: [],
  };
  item.trail = trail > 0 ? pointsBehind(item, trail, 10, 10) : [];
  return item;
}

/** The track the server's memory would hold of an aircraft: `count` points 10 s apart up to its fix. */
const trackOf = (item, count = 30) => ({ hex: item.hex, serverTime: TRAFFIC_NOON, source: null,
  points: pointsBehind(item, count, 10) });

// Other traffic across the region: every icon category, at the heights and speeds of their phase of flight.
const REGION_OTHERS = Object.freeze([
  { hex: 'f0b001', callsign: 'ZZZ330', registration: 'ZZ-TRB1', type: 'B77W', category: 'A5', bearing: 330, nm: 150,
    altitude: 37_000, speed: 480, track: 140, vrate: 0 },
  { hex: 'f0b002', callsign: 'ZZZ744', registration: 'ZZ-TRB2', type: 'B744', category: 'A5', bearing: 205, nm: 175,
    altitude: 35_000, speed: 470, track: 20, vrate: 0 },
  { hex: 'f0b003', callsign: 'ZZZ211', registration: 'ZZ-TRB3', type: 'A21N', category: 'A3', bearing: 280, nm: 90,
    altitude: 24_000, speed: 410, track: 95, vrate: -1_500 },
  { hex: 'f0b004', callsign: 'ZZZ381', registration: 'ZZ-TRB4', type: 'B38M', category: 'A3', bearing: 60, nm: 120,
    altitude: 31_000, speed: 450, track: 250, vrate: -500 },
  { hex: 'f0b005', callsign: 'ZZZ190', registration: 'ZZ-TRB5', type: 'E190', category: 'A3', bearing: 250, nm: 60,
    altitude: 17_000, speed: 330, track: 70, vrate: -1_800 },
  { hex: 'f0b006', callsign: 'ZZZ720', registration: 'ZZ-TRB6', type: 'AT76', category: 'A2', bearing: 300, nm: 32,
    altitude: 9_000, speed: 240, track: 120, vrate: -900 },
  { hex: 'f0b007', callsign: 'ZZZ900', registration: 'ZZ-TRB7', type: 'CRJ9', category: 'A3', bearing: 165, nm: 140,
    altitude: 29_000, speed: 430, track: 340, vrate: 0 },
  { hex: 'f0b008', callsign: 'ZZZ505', registration: 'ZZ-TRB8', type: 'GLF5', category: 'A2', bearing: 20, nm: 75,
    altitude: 41_000, speed: 470, track: 200, vrate: 0 },
  { hex: 'f0b009', callsign: null, registration: 'ZZ-TRB9', type: 'C172', category: 'A1', bearing: 268, nm: 24,
    altitude: 3_500, speed: 105, track: 300, vrate: 0 },
  { hex: 'f0b00a', callsign: 'ZZZ7', registration: 'ZZ-TRBA', type: 'EC45', category: 'A7', bearing: 225, nm: 12,
    altitude: 1_500, speed: 120, track: 60, vrate: 0 },
  { hex: 'f0b00b', callsign: null, registration: null, type: null, category: null, bearing: 120, nm: 200,
    altitude: 33_000, speed: 460, track: 300, vrate: 0 },
].map(Object.freeze));

// ZZ700 left A3 eight minutes ago for Toronto: climbing north on its way out.
const DEPARTURE = Object.freeze({ hex: 'f0a007', callsign: 'ZZZ700', registration: 'ZZ-TST8', type: 'B738', category: 'A3',
  bearing: 18, nm: 30, altitude: 14_000, speed: 310, track: 345, vrate: 1_600, squawk: '3312', key: KEY.departed,
  matchedBy: 'Registration' });

function regionScenario() {
  const base = createAirPicture();
  const departure = aircraft(DEPARTURE);
  const others = REGION_OTHERS.map(aircraft);
  return {
    at: TRAFFIC_NOON,
    picture: { ...base, aircraft: [...base.aircraft, departure, ...others] },
    flights: createMapFlights(),
    tracks: { [HEX.arrival]: createTrack(HEX.arrival), [departure.hex]: trackOf(departure) },
  };
}

const APPROACH_OTHERS = Object.freeze([
  // Out of runway 08 and turning east, and another airline's arrival on downwind for 08.
  { hex: 'f0c001', callsign: 'ZZZ124', registration: 'ZZ-TRC1', type: 'A20N', category: 'A3', bearing: 78, nm: 9,
    altitude: 7_000, speed: 260, track: 82, vrate: 1_800 },
  { hex: 'f0c002', callsign: 'ZZZ880', registration: 'ZZ-TRC2', type: 'B738', category: 'A3', bearing: 330, nm: 12,
    altitude: 5_000, speed: 210, track: 254, vrate: -700 },
  { hex: 'f0c003', callsign: 'ZZZ7', registration: 'ZZ-TRBA', type: 'EC45', category: 'A7', bearing: 200, nm: 14,
    altitude: 1_200, speed: 115, track: 30, vrate: 0 },
].map(Object.freeze));

// ZZ161, the live AVIAM arrival, on base for 08 from the south-west: its trail and the demo's path stay apart.
const ARRIVAL_ON_BASE = Object.freeze({ hex: HEX.arrival, callsign: 'ZZZ161', registration: 'ZZ-TST1', type: 'B38M',
  category: 'A3', from: THRESHOLD_08, bearing: 222, nm: 10, altitude: 4_000, speed: 190, track: 340, vrate: -700,
  squawk: '4521', ageS: 4, key: KEY.arrival, matchedBy: 'Registration' });

// The demo arrival of the fixtures appeared three minutes before noon for its stand in eight: at noon it is on final for
// 08, 84 s before its touchdown, where its fitted trajectory has it (the motion store estimates it).
function approachDemoScenario() {
  const base = createAirPicture();
  const arrival = aircraft(ARRIVAL_ON_BASE);
  return {
    at: TRAFFIC_NOON,
    picture: { ...base, aircraft: [...base.aircraft.filter(item => item.hex !== HEX.arrival), arrival,
      ...APPROACH_OTHERS.map(aircraft)] },
    flights: createMapFlights(),
    tracks: { [HEX.arrival]: trackOf(arrival) },
  };
}

// The ramp: the visits of the scene sit where the lab's stand pattern (scenes.js: labStands) shows them, A1 occupied,
// A4 arriving and A6 releasing.
const RAMP = Object.freeze({
  arrivalStand: 'A4',
  parkedStand: 'A1',
  departureStand: 'A6',
});
const zz701 = Object.freeze({ legArrival: uuid('5c000000', 701), legDeparture: uuid('5c000000', 702),
  turnaround: uuid('5d000000', 701), operation: uuid('5e000000', 701) });

function rampFlights() {
  const flights = createMapFlights();
  const standOf = code => ({ id: uuid('5f000000', 9_000 + Number(code.replace(/\D/g, ''))), code, terminalCode: 'A' });
  const rows = flights.flights.map(row => {
    if (row.flightKey === KEY.arrival || row.flightKey === KEY.departure) {
      return { ...row, stand: standOf(RAMP.arrivalStand),
        ...(row.flightKey === KEY.arrival ? { phase: 'landed', actualAt: trafficInstant(-150), actualKind: 'Runway' } : {}) };
    }
    if (row.flightKey === KEY.parkedArrival || row.flightKey === KEY.parkedDeparture) return { ...row, stand: standOf(RAMP.parkedStand) };
    return row;
  });
  // ZZ701/ZZ702: a visit on A6 whose departure is due in ten minutes.
  const parked = rows.find(row => row.flightKey === KEY.parkedArrival);
  const visit = { id: zz701.turnaround, operationCode: 'ZZ701-1113', status: 'InProgress', operationId: zz701.operation,
    operationStatus: 'InProgress' };
  const aircraftOfVisit = { registration: 'ZZ-TST3', typeIcaoCode: 'A320', model: 'A320-200', sizeCategory: 'Narrowbody' };
  const common = { visitKey: `t:${zz701.turnaround}`, turnaroundId: zz701.turnaround, counterpart: parked.counterpart,
    aircraft: aircraftOfVisit, imported: true, turnaround: visit, stand: standOf(RAMP.departureStand),
    milestones: [{ code: 'BLOCK_ON', actualAt: trafficInstant(-55 * 60) }], proposalId: null, isDemo: false, demo: null,
    suggestedStandCode: null, providerStatus: null };
  rows.push(
    { ...parked, ...common, flightKey: `l:${zz701.legArrival}`, legId: zz701.legArrival, direction: 'Arrival',
      flightNumber: 'ZZ701', callsign: 'ZZZ701', scheduledAt: trafficInstant(-60 * 60), estimatedAt: null,
      actualAt: trafficInstant(-55 * 60), actualKind: 'OnBlock', phase: 'arrived' },
    { ...parked, ...common, flightKey: `l:${zz701.legDeparture}`, legId: zz701.legDeparture, direction: 'Departure',
      flightNumber: 'ZZ702', callsign: 'ZZZ702', scheduledAt: trafficInstant(10 * 60), estimatedAt: null, actualAt: null,
      actualKind: null, phase: 'scheduled' },
  );
  return { ...flights, flights: rows };
}

function rampScenario() {
  const base = createAirPicture();
  const [a1, a6] = [standCentre(RAMP.parkedStand), standCentre(RAMP.departureStand)];
  const picture = {
    ...base,
    aircraft: [
      // Off runway 08 by taxiway B and along the apron lane, eastbound to A4.
      aircraft({ hex: HEX.arrival, callsign: 'ZZZ161', registration: 'ZZ-TST1', type: 'B38M', category: 'A3',
        at: [-68.3632, 18.56481], altitude: null, onGround: true, speed: 15, track: 92, squawk: '4521', ageS: 3,
        key: KEY.arrival, matchedBy: 'Registration', trail: 0 }),
      // ZZ702's aircraft on A6, nose in, its engines not yet running.
      aircraft({ hex: 'f0a00a', callsign: 'ZZZ702', registration: 'ZZ-TST3', type: 'A320', category: 'A3', at: a6,
        onGround: true, speed: 0, track: 174.9, ageS: 6, key: `l:${zz701.legDeparture}`, matchedBy: 'Registration', trail: 0 }),
      // A transponder with no identity inside A1, which the ZZ300 visit holds: not drawn.
      aircraft({ hex: HEX.groundInOwnedStand, category: 'A3', at: a1, onGround: true, speed: 0, ageS: 8, trail: 0 }),
      // Another airline's aircraft taxiing out north on taxiway B.
      aircraft({ hex: HEX.groundOnFreeStand, callsign: 'ZZZ415', registration: 'ZZ-TST4', type: 'B738', category: 'A3',
        at: [-68.36412, 18.56688], onGround: true, speed: 14, track: 355, squawk: '1200', ageS: 4, trail: 0 }),
      // Beyond the ramp view, so neither is listed in its legend: an overflight and an aircraft 15 NM east.
      ...base.aircraft.filter(item => item.hex === HEX.overflight || item.hex === HEX.stale),
    ],
  };
  // ZZ161's way in, as the trail the server kept: down taxiway B, then east along the apron lane.
  const taxiIn = [[-68.36412, 18.5684], [-68.36408, 18.5676], [-68.36402, 18.5668], [-68.36396, 18.5660],
    [-68.3639, 18.5653], [-68.36375, 18.56495], [-68.36350, 18.56485], [-68.3632, 18.56481]];
  const fixAt = parseInstant(trafficInstant(-3));
  const taxiTrack = { hex: HEX.arrival, serverTime: TRAFFIC_NOON, source: null,
    points: taxiIn.map(([longitude, latitude], index) => ({ at: new Date(fixAt - (taxiIn.length - 1 - index) * 15_000).toISOString(),
      latitude, longitude, altitudeFeet: null, onGround: true })) };
  return { at: TRAFFIC_NOON, picture, flights: rampFlights(), tracks: { [HEX.arrival]: taxiTrack } };
}

/** How late the picture of approach-traffic-estimated-stale is: more than a minute, less than the drop of a fix. */
export const LAB_STALE_LATE_S = 75;

// The Live picture as the server keeps it when the provider stopped answering `lateS` seconds ago: every instant that
// much earlier (less the 2 s the Live picture is old), Stale, and asked again in 30 s.
function latePicture(lateS) {
  const live = createAirPicture();
  const shift = value => new Date(Date.parse(value) - (lateS - 2) * 1_000).toISOString();
  return {
    ...live, status: 'Stale', reason: 'provider_error', observedAt: trafficInstant(-lateS), ageSeconds: lateS,
    refreshAfterSeconds: 30,
    aircraft: live.aircraft.map(item => ({ ...item, positionAt: shift(item.positionAt),
      trail: item.trail.map(point => ({ ...point, at: shift(point.at) })) })),
  };
}

/** The map flights with ZZ500 on the approach at noon: on its stand 14 minutes later (its schedule only). */
function flightsWithZz500OnApproach() {
  const flights = createMapFlights();
  return { ...flights, flights: flights.flights.map(row => (row.flightKey === KEY.noFix
    ? { ...row, scheduledAt: trafficInstant(15 * 60), estimatedAt: trafficInstant(14 * 60), phase: 'approaching',
      providerStatus: 'Approaching' }
    : row)) };
}

function estimatedStaleScenario() {
  return {
    at: TRAFFIC_NOON,
    picture: latePicture(LAB_STALE_LATE_S),
    // ZZ500, with no live position, drawn where its schedule puts it: on the approach to 08.
    flights: flightsWithZz500OnApproach(),
    tracks: {},
  };
}

// The demo flight in motion (PR M6). Each scene fires it with createDemoBlock (the server's timeline) so that at the
// lab's noon it is where the scene wants it: `appearS` seconds before noon, `minutes` to its stand.
const NOON_MS = parseInstant(TRAFFIC_NOON);
const demoBlockAt = ({ appearS, minutes = 8, ...options }) => createDemoBlock({ ...options, minutes,
  appearAt: NOON_MS - appearS * 1_000 });

// The approach's traffic with the demo pair on a clock of its own. An imported pair has A6, the stand the lab's board
// (scenes.js) shows it arriving at; one nobody imported has B21 suggested, as the fixtures do.
function demoScenario(block, { imported = false, standCode = imported ? 'A6' : 'B21', picture = createAirPicture() } = {}) {
  return {
    at: TRAFFIC_NOON,
    picture,
    flights: createDemoFlights(block, { imported, standCode }),
    tracks: { [HEX.arrival]: createTrack(HEX.arrival) },
  };
}

// On final: imported on A6, two minutes before its touchdown (8 minutes to the stand: the touchdown is 264 s after it
// appeared).
const approachDemoFinal = () => demoScenario(demoBlockAt({ appearS: 144, imported: true }), { imported: true });
// Taxiing to A6 a minute and a half after its touchdown.
const airfieldDemoTaxiing = () => demoScenario(demoBlockAt({ appearS: 264 + 90, imported: true }), { imported: true });
// Nobody imported it: on its terminal's apron hold since before its on-block, a minute ago.
const rampDemoAwaitingStand = () => demoScenario(demoBlockAt({ appearS: 9 * 60 }));
// Cancelled by the provider 2 s before noon on very short final (its touchdown would have been 4 s after noon): it
// fades out where it is.
const airfieldDemoCancelled = () => demoScenario(demoBlockAt({ appearS: 260, cancelAtMs: NOON_MS - 2_000 }));
// Fired with two minutes to its stand: the 30 s it has in the air are too few for real speeds from 5 NM out.
const approachDemoAccelerated = () => demoScenario(demoBlockAt({ appearS: 10, minutes: 2 }));
// The route of the chosen flight (PR M6). A minute after it appeared, imported onto A6: on the approach to 08.
const approachDemoRoute = () => demoScenario(demoBlockAt({ appearS: 60, imported: true }), { imported: true });
// Its departure, taxiing to 08 two minutes after it left A6 on time (on its stand since 8 minutes after it appeared, for
// the hour its schedule gives it): on the apron's taxiway, clear of the open legend, at both laptop sizes.
const DEPARTURE_TAXI_S = 120;
const airfieldDepartureRoute = () => demoScenario(demoBlockAt({ appearS: (8 + 60) * 60 + DEPARTURE_TAXI_S,
  imported: true, offBlockAfterMin: 60 }), { imported: true });

// The three sources of a position on the approach: ZZ161 live (its fix 4 s old), ZZ700 climbing out without a signal
// for 20 s, and ZZ500 estimated from its schedule.
function liveEstimatedScenario() {
  const base = createAirPicture();
  const departure = aircraft({ ...DEPARTURE, nm: 18, altitude: 9_000, speed: 280, vrate: 1_800, ageS: 20 });
  return {
    at: TRAFFIC_NOON,
    picture: { ...base, aircraft: [...base.aircraft, departure] },
    flights: flightsWithZz500OnApproach(),
    tracks: { [HEX.arrival]: createTrack(HEX.arrival), [departure.hex]: trackOf(departure) },
  };
}

/** The address of the other traffic chosen in approach-traffic-hex-selected: ZZZ880 on downwind for 08. */
export const LAB_CHOSEN_HEX = APPROACH_OTHERS[1].hex;

// The approach with ZZZ880 chosen: the server's track of it too, so its route shows what it flew.
function approachHexScenario() {
  const base = approachDemoScenario();
  const chosen = base.picture.aircraft.find(item => item.hex === LAB_CHOSEN_HEX);
  return { ...base, tracks: { ...base.tracks, [chosen.hex]: trackOf(chosen) } };
}

// The live feed of the lab's motion measurements (CN-18, map-lab.fluency.spec.mjs): the approach's traffic with the
// demo flight and FEED_TRAFFIC_COUNT other aircraft, a third of them turning, read again every `periodMs` as the app
// polls the air picture. Each read reaches the map `lateMs` after the server answered it (a busy main thread, a slow
// network) and moves the server clock's offset by the next of `offsetsMs` (the clock settling on another sample), the
// two things that made the aircraft jump. Invented addresses and callsigns; the positions are a function of the time
// alone (feedPictureAt), so every run reads the same.
export const LAB_FEED = Object.freeze({
  periodMs: 10_000,
  lateMs: 3_000,
  offsetsMs: Object.freeze([0, 180, -120, 240, -60, 150, -200, 90]),
});
const FEED_TRAFFIC_COUNT = 40;
const FEED_TYPES = Object.freeze([['A20N', 'A3'], ['B738', 'A3'], ['E190', 'A3'], ['AT76', 'A2'], ['B77W', 'A5']]);

// The other traffic of the feed, the same on every run: around PUJ within 6 to 40 NM, below 15 000 ft; every third
// aircraft turns at 1.5 to 3°/s (a holding, a vector onto final), the rest fly straight.
const FEED_SPECS = Object.freeze(Array.from({ length: FEED_TRAFFIC_COUNT }, (_, index) => {
  const [type, category] = FEED_TYPES[index % FEED_TYPES.length];
  const turning = index % 3 === 0;
  return Object.freeze({
    hex: `f0d${String(index).padStart(3, '0')}`, callsign: `ZZZ${String(300 + index)}`, type, category,
    start: destinationPoint(ARP, (index * 137.5) % 360, (6 + ((index * 7) % 35)) * METRES_PER_NM),
    track: (index * 53) % 360, speed: 180 + ((index * 11) % 120), altitude: 3_000 + ((index * 977) % 12_000),
    turnDegS: turning ? (index % 2 === 0 ? 1 : -1) * (1.5 + (index % 4) * 0.5) : 0,
  });
}));

/** Where a feed aircraft is `seconds` after noon: along its track at its speed, turning at its rate, and its heading. */
export function feedTruthAt(spec, seconds) {
  const speedMs = spec.speed * KNOT_MS;
  const h0 = (spec.track * Math.PI) / 180;
  const omega = (spec.turnDegS * Math.PI) / 180;
  const [east, north] = Math.abs(omega) < 1e-9
    ? [speedMs * seconds * Math.sin(h0), speedMs * seconds * Math.cos(h0)]
    : [(speedMs / omega) * (Math.cos(h0) - Math.cos(h0 + omega * seconds)),
      (speedMs / omega) * (Math.sin(h0 + omega * seconds) - Math.sin(h0))];
  const bearing = (Math.atan2(east, north) * 180) / Math.PI;
  const point = destinationPoint(spec.start, (bearing + 360) % 360, Math.hypot(east, north));
  return { point, track: (((spec.track + spec.turnDegS * seconds) % 360) + 360) % 360 };
}

/** The ids the map draws the feed's measured aircraft as: the demo flight, a straight one and a turning one. */
export const LAB_FEED_IDS = Object.freeze({
  demo: `f:${KEY.demoArrival}`,
  straight: `h:${FEED_SPECS[1].hex}`,
  turning: `h:${FEED_SPECS[3].hex}`,
});

// The air picture of the feed answered at `readAtMs`: each aircraft's fix 2 to 6 s older than the answer.
function feedPictureAt(base, readAtMs) {
  const iso = ms => new Date(ms).toISOString();
  const moved = base.aircraft.map(item => {
    const fixAt = parseInstant(item.positionAt);
    const ageS = (readAtMs - 2_000 - fixAt) / 1_000;
    if (!(ageS > 0) || item.onGround) return item;
    const speed = (item.groundSpeedKnots ?? 0) * KNOT_MS;
    const [longitude, latitude] = speed > 0 && item.trackDegrees != null
      ? destinationPoint([item.longitude, item.latitude], item.trackDegrees, speed * ageS) : [item.longitude, item.latitude];
    const climbFt = ((item.verticalRateFeetPerMinute ?? 0) * ageS) / 60;
    return { ...item, latitude: round6(latitude), longitude: round6(longitude), positionAt: iso(readAtMs - 2_000),
      altitudeFeet: item.altitudeFeet == null ? null : Math.max(0, Math.round(item.altitudeFeet + climbFt)), trail: [] };
  });
  const others = FEED_SPECS.map((spec, index) => {
    const fixAt = readAtMs - (2 + (index % 5)) * 1_000;
    const { point, track } = feedTruthAt(spec, (fixAt - NOON_MS) / 1_000);
    return {
      hex: spec.hex, callsign: spec.callsign, registration: null, typeIcaoCode: spec.type, category: spec.category,
      latitude: round6(point[1]), longitude: round6(point[0]), altitudeFeet: spec.altitude, onGround: false,
      groundSpeedKnots: spec.speed, trackDegrees: Math.round(track * 10) / 10, verticalRateFeetPerMinute: 0, squawk: null,
      positionAt: iso(fixAt), matchedFlightKey: null, matchedBy: null, trail: [],
    };
  });
  return { ...base, serverTime: iso(readAtMs), observedAt: iso(readAtMs - 2_000), ageSeconds: 2,
    aircraft: [...moved, ...others] };
}

// FOLLOW-ALTITUD (2026-11-28): an aircraft at cruise to follow in 3D, as AA752 was on the VPS (a B738 at FL309-342 and
// 420-460 kt over the sea north-west of PUJ): ZZZ752 at FL340 and 450 kt, 30 NM north-west of PUJ, crossing the coast
// of the lab's invented island out to sea, read every 5 s (the app's pace when these scenes were made; since 10
// December 2026 the app reads every 2 s while the server reads the airfield, and an aircraft 30 NM out comes with the
// server's read of the whole circle, every 10 s: the scenes keep 5 s so their measurements stay comparable); and the
// same aircraft parked on B24, the reference of what the base map asks for when the followed aircraft is on the
// ground. Invented, no provider.
export const CRUISE_HEX = 'f0e752';
export const CRUISE_FEED = Object.freeze({ periodMs: 5_000, lateMs: 500, offsetsMs: Object.freeze([0]) });
const CRUISE = Object.freeze({ start: Object.freeze(destinationPoint(ARP, 320, 30 * METRES_PER_NM)), altitude: 34_000,
  speed: 450, track: 300 });
export const CRUISE_PARKED_STAND = 'B24';

/** The air picture of the cruise scenes answered at `readAtMs`: ZZZ752's fix 2 s older, in the air or parked. */
function cruisePictureAt(readAtMs, parked) {
  const iso = ms => new Date(ms).toISOString();
  const fixAt = readAtMs - 2_000;
  const stand = MDPC_LAYOUT.stands.find(item => item.code === CRUISE_PARKED_STAND);
  const [longitude, latitude] = parked ? stand.center
    : destinationPoint(CRUISE.start, CRUISE.track, CRUISE.speed * KNOT_MS * ((fixAt - NOON_MS) / 1_000));
  const item = {
    hex: CRUISE_HEX, callsign: 'ZZZ752', registration: 'ZZ-TRE1', typeIcaoCode: 'B738', category: 'A3',
    latitude: round6(latitude), longitude: round6(longitude), altitudeFeet: parked ? null : CRUISE.altitude,
    onGround: parked, groundSpeedKnots: parked ? 0 : CRUISE.speed, trackDegrees: parked ? stand.headingTrue : CRUISE.track,
    verticalRateFeetPerMinute: 0, squawk: parked ? null : '2201', positionAt: iso(fixAt), matchedFlightKey: null,
    matchedBy: null, trail: [],
  };
  return { ...createAirPicture(), serverTime: iso(readAtMs), observedAt: iso(fixAt), ageSeconds: 2, aircraft: [item] };
}

/** A cruise scenario (`parked` or in the air) as the read answered at `readAtMs` brings it. */
function cruiseScenarioAt(parked, readAtMs) {
  return { at: new Date(readAtMs).toISOString(), cruise: parked ? 'parked' : 'air', feed: CRUISE_FEED,
    picture: cruisePictureAt(readAtMs, parked),
    flights: { ...createMapFlights(), serverTime: new Date(readAtMs).toISOString() }, tracks: {} };
}

// 10 December 2026 («Reproducción exacta del tráfico real», L6): the acceptance scene of the playback of real traffic
// (airfield-playback, tests/visual/lab/map-lab.playback.spec.mjs), on a running clock read every 2 s, the app's pace
// while the server reads the airfield (PLAYBACK_FEED):
// - ZZZ631 (B738, another airline's) taxiing at 14 kt round a loop north of the apron: 150 m straight, then a 90° turn
//   of 45 m radius to the left, four times (122.6 s). Each read brings its newest fix, as late on reaching the map as the
//   next of PLAYBACK_TAXI.lagsS (2.3 to 4.4 s): one fix a read, 2 s apart on average, and the fixes of the eight reads
//   before as its trail (the most a picture carries, OCC_AIR_PICTURE_LIMITS.maxTrailPoints: the app's trail store keeps
//   more across its reads, the lab's starts again at each);
// - ZZZ250 (A20N) holding 30 NM north-west of PUJ at 9 000 ft and 250 kt in a standard-rate turn (3°/s to the right, a
//   whole circle in 2 minutes), whose fixes come with the server's read of the whole circle: one every 10 s, 4.5 to 10 s
//   late on reaching the map;
// - the demo flight taxiing to A6 (as in airfield-demo-taxiing), drawn in real time.
// Where both real aircraft were at any instant is a function of the time alone (playbackTruthAt), so the visual suite
// compares where the map draws them with where they were at the instant drawn. Invented hex codes and callsigns.

const RAD = Math.PI / 180;
const modulo = (value, size) => ((value % size) + size) % size;
const isoOf = ms => new Date(ms).toISOString();

/** The ADS-B addresses of airfield-playback's real aircraft. */
export const PLAYBACK_HEX = Object.freeze({ taxi: 'f0f631', air: 'f0f250' });
/** The ids the map draws airfield-playback's aircraft as: the taxiing one, the holding one and the demo flight. */
export const PLAYBACK_IDS = Object.freeze({
  taxi: `h:${PLAYBACK_HEX.taxi}`,
  air: `h:${PLAYBACK_HEX.air}`,
  demo: `f:${KEY.demoArrival}`,
});
/** The reads of airfield-playback: every 2 s, each answer 0.3 s on its way to the map, on a server clock that holds. */
export const PLAYBACK_FEED = Object.freeze({ periodMs: 2_000, lateMs: 300, offsetsMs: Object.freeze([0]) });
/**
 * The taxiing aircraft of airfield-playback: its speed (kt), the loop's straights (m) and turn radius (m), where the
 * loop starts (its first straight, southbound, begins there at the lab's noon) and how late the fix of each read
 * reaches the map (s), read after read.
 */
export const PLAYBACK_TAXI = Object.freeze({
  speedKt: 14,
  straightM: 150,
  radiusM: 45,
  start: Object.freeze([-68.3636, 18.5686]),
  lagsS: Object.freeze([2.3, 3.1, 4.4, 2.8, 3.6]),
});
/**
 * The holding aircraft of airfield-playback: its speed (kt), its rate of turn (°/s, to the right), its height (ft), its
 * heading at the lab's noon, the centre of its circle, a fix every `fixEveryS` and how late each one is in the server's
 * picture (s), fix after fix: the reads every 2 s add up to 2 s more on reaching the map.
 */
export const PLAYBACK_AIR = Object.freeze({
  speedKt: 250,
  turnDegS: 3,
  altitudeFeet: 9_000,
  headingAtNoon: 40,
  centre: Object.freeze(destinationPoint(ARP, 320, 30 * METRES_PER_NM)),
  fixEveryS: 10,
  lagsS: Object.freeze([4.5, 6.5, 8, 5.5, 7.5]),
});
// The fixes the trails carry, at most the eight of the API (OCC_AIR_PICTURE_LIMITS.maxTrailPoints): the taxiing
// aircraft's eight reads before (16 s) and the holding aircraft's last minute.
const PLAYBACK_TAXI_TRAIL = 8;
const PLAYBACK_AIR_TRAIL = 6;

const TAXI_MS = PLAYBACK_TAXI.speedKt * KNOT_MS;
const TAXI_TURN_M = (PLAYBACK_TAXI.radiusM * Math.PI) / 2;
const TAXI_SIDE_M = PLAYBACK_TAXI.straightM + TAXI_TURN_M;
const TAXI_LOOP_M = 4 * TAXI_SIDE_M;
const unitOf = deg => [Math.sin(deg * RAD), Math.cos(deg * RAD)];

// The loop's four sides in metres east and north of its start, southbound, eastbound, northbound and westbound: where
// each begins, its heading and the centre of the left turn at its end.
const TAXI_SIDES = (() => {
  const { straightM, radiusM } = PLAYBACK_TAXI;
  const sides = [];
  let start = [0, 0];
  for (let side = 0; side < 4; side += 1) {
    const heading = modulo(180 - 90 * side, 360);
    const [east, north] = unitOf(heading);
    const [leftEast, leftNorth] = unitOf(heading - 90);
    const centre = [start[0] + east * straightM + leftEast * radiusM, start[1] + north * straightM + leftNorth * radiusM];
    sides.push(Object.freeze({ heading, start: Object.freeze(start), centre: Object.freeze(centre) }));
    start = [centre[0] + east * radiusM, centre[1] + north * radiusM];
  }
  return Object.freeze(sides);
})();

// The point `east` and `north` metres from `from`, on the sphere.
function offsetPoint(from, east, north) {
  const distance = Math.hypot(east, north);
  if (distance === 0) return [from[0], from[1]];
  return destinationPoint(from, modulo(Math.atan2(east, north) / RAD, 360), distance);
}

// Where an aircraft taxiing round the loop is at `ms`: along a straight, or round the turn at its end, at its steady
// speed; its loop starts at `start` (ZZZ631's by default) and it is `phaseS` seconds along it at the lab's noon.
function loopTruthAt(ms, start = PLAYBACK_TAXI.start, phaseS = 0) {
  const along = modulo(TAXI_MS * ((ms - NOON_MS) / 1_000 + phaseS), TAXI_LOOP_M);
  const index = Math.min(3, Math.floor(along / TAXI_SIDE_M));
  const side = TAXI_SIDES[index];
  const into = along - index * TAXI_SIDE_M;
  let heading = side.heading;
  let east;
  let north;
  if (into <= PLAYBACK_TAXI.straightM) {
    const [ue, un] = unitOf(heading);
    [east, north] = [side.start[0] + ue * into, side.start[1] + un * into];
  } else {
    heading = side.heading - (into - PLAYBACK_TAXI.straightM) / PLAYBACK_TAXI.radiusM / RAD;
    const [le, ln] = unitOf(heading - 90);
    [east, north] = [side.centre[0] - le * PLAYBACK_TAXI.radiusM, side.centre[1] - ln * PLAYBACK_TAXI.radiusM];
  }
  const [lon, lat] = offsetPoint(start, east, north);
  return Object.freeze({ lon, lat, trackDeg: modulo(heading, 360), speedKt: PLAYBACK_TAXI.speedKt, onGround: true,
    altitudeFeet: null, segment: into <= PLAYBACK_TAXI.straightM ? 'straight' : 'turn' });
}
const taxiTruthAt = ms => loopTruthAt(ms);

// Where an aircraft turning round a circle (`{ centre, speedKt, turnDegS, headingAtNoon, altitudeFeet }`, PLAYBACK_AIR's
// shape) is at `ms`: the centre on its right.
function circleTruthAt(ms, circle) {
  const heading = modulo(circle.headingAtNoon + circle.turnDegS * ((ms - NOON_MS) / 1_000), 360);
  const radiusM = (circle.speedKt * KNOT_MS) / (circle.turnDegS * RAD);
  const [lon, lat] = destinationPoint(circle.centre, modulo(heading - 90, 360), radiusM);
  return Object.freeze({ lon, lat, trackDeg: heading, speedKt: circle.speedKt, onGround: false,
    altitudeFeet: circle.altitudeFeet, segment: 'air' });
}
const airTruthAt = ms => circleTruthAt(ms, PLAYBACK_AIR);

/**
 * Where a real aircraft of airfield-playback was at `ms` (its map id, PLAYBACK_IDS): `{ lon, lat, trackDeg, speedKt,
 * onGround, altitudeFeet, segment }`, `segment` being 'straight' or 'turn' on the ground and 'air' in the air; null for
 * any other aircraft (the demo flight is the motion store's own).
 */
export function playbackTruthAt(id, ms) {
  if (!Number.isFinite(ms)) return null;
  if (id === PLAYBACK_IDS.taxi) return taxiTruthAt(ms);
  if (id === PLAYBACK_IDS.air) return airTruthAt(ms);
  return null;
}

// The index of the read answered at `readAtMs` (one every PLAYBACK_FEED.periodMs from the lab's noon), and the instant
// of the taxiing aircraft's fix that read brings: its lag before the answer reaches the map.
const taxiReadIndex = readAtMs => Math.round((readAtMs - NOON_MS) / PLAYBACK_FEED.periodMs);
const taxiFixAt = (index, readAtMs) => Math.round(readAtMs + PLAYBACK_FEED.lateMs
  - PLAYBACK_TAXI.lagsS[modulo(index, PLAYBACK_TAXI.lagsS.length)] * 1_000);

// The index of the holding aircraft's newest fix on the map with the read answered at `readAtMs`: the newest whose lag
// has passed when the answer reaches the map (its instants every PLAYBACK_AIR.fixEveryS from the lab's noon).
function airFixIndex(readAtMs) {
  const everyMs = PLAYBACK_AIR.fixEveryS * 1_000;
  const arrivesAt = readAtMs + PLAYBACK_FEED.lateMs;
  let index = Math.floor((arrivesAt - NOON_MS) / everyMs);
  while (NOON_MS + index * everyMs + PLAYBACK_AIR.lagsS[modulo(index, PLAYBACK_AIR.lagsS.length)] * 1_000 > arrivesAt) {
    index -= 1;
  }
  return index;
}

const playbackTrailPoint = (truth, ms) => ({ at: isoOf(ms), latitude: round6(truth.lat), longitude: round6(truth.lon),
  altitudeFeet: truth.altitudeFeet, onGround: truth.onGround });

// A fix of a real aircraft of the scene at `ms`, in the shape of the air picture, with its trail.
function playbackFix(identity, truth, ms, trail) {
  return {
    ...identity, latitude: round6(truth.lat), longitude: round6(truth.lon), altitudeFeet: truth.altitudeFeet,
    onGround: truth.onGround, groundSpeedKnots: truth.speedKt, trackDegrees: modulo(Math.round(truth.trackDeg * 10) / 10, 360),
    verticalRateFeetPerMinute: truth.onGround ? null : 0, positionAt: isoOf(ms), matchedFlightKey: null, matchedBy: null,
    trail,
  };
}

// The air picture of airfield-playback answered at `readAtMs`: the taxiing aircraft's fix of that read and the holding
// aircraft's newest, each with its trail; Live at the usual pace, as the server answers (refreshAfterSeconds 10, the
// instant of its read of the whole circle as `observedAt`: the taxiing aircraft's newer fix is one of its airfield
// reads, useMapSituation.js: carriesAirfieldReads). The lab reads it every 2 s, the app's pace while it carries them.
function playbackPictureAt(readAtMs) {
  const index = taxiReadIndex(readAtMs);
  const taxiAt = taxiFixAt(index, readAtMs);
  const taxiTrail = [];
  for (let back = PLAYBACK_TAXI_TRAIL; back >= 1; back -= 1) {
    const at = taxiFixAt(index - back, readAtMs - back * PLAYBACK_FEED.periodMs);
    taxiTrail.push(playbackTrailPoint(taxiTruthAt(at), at));
  }
  const airEveryMs = PLAYBACK_AIR.fixEveryS * 1_000;
  const airAt = NOON_MS + airFixIndex(readAtMs) * airEveryMs;
  const airTrail = [];
  for (let back = PLAYBACK_AIR_TRAIL; back >= 1; back -= 1) {
    const at = airAt - back * airEveryMs;
    airTrail.push(playbackTrailPoint(airTruthAt(at), at));
  }
  const taxi = playbackFix({ hex: PLAYBACK_HEX.taxi, callsign: 'ZZZ631', registration: 'ZZ-TRP1', typeIcaoCode: 'B738',
    category: 'A3', squawk: '1200' }, taxiTruthAt(taxiAt), taxiAt, taxiTrail);
  const air = playbackFix({ hex: PLAYBACK_HEX.air, callsign: 'ZZZ250', registration: 'ZZ-TRP2', typeIcaoCode: 'A20N',
    category: 'A3', squawk: '4250' }, airTruthAt(airAt), airAt, airTrail);
  return { ...createAirPicture(), serverTime: isoOf(readAtMs), observedAt: isoOf(airAt),
    ageSeconds: Math.round((readAtMs - airAt) / 1_000), refreshAfterSeconds: 10, aircraft: [taxi, air] };
}

// The demo pair taxiing to A6 (airfield-demo-taxiing), alone: the scene's flights.
const PLAYBACK_FLIGHTS = (() => {
  const flights = demoScenario(demoBlockAt({ appearS: 264 + 90, imported: true }), { imported: true }).flights;
  const demo = new Set([KEY.demoArrival, KEY.demoDeparture]);
  return { ...flights, flights: flights.flights.filter(row => demo.has(row.flightKey)) };
})();

/** airfield-playback as the read answered at `readAtMs` brings it (feedScenarioAt), with its truth (playbackTruthAt). */
export function playbackScenarioAt(readAtMs) {
  return {
    at: isoOf(readAtMs), picture: playbackPictureAt(readAtMs),
    flights: { ...PLAYBACK_FLIGHTS, serverTime: isoOf(readAtMs) }, tracks: {},
    playbackScene: true, feed: PLAYBACK_FEED, truthAt: playbackTruthAt,
  };
}

// 10 December 2026 (L6, the open question of its step 2): airfield-playback-busy, what the trails of all the traffic
// cost when each traffic write moves their tips (core/OccMap.jsx: writeTrailTips, one setData of the whole trails
// source). PLAYBACK_BUSY.taxiing aircraft taxi round loops like ZZZ631's, on a grid over the airfield, and
// PLAYBACK_BUSY.airborne circle over it at 160 kt: 70 real aircraft read every 2 s as the airfield's, each fix as late
// as one of ZZZ631's lags, with the demo flight. The scene keeps their trails across its reads as the app does
// (`keepsTrails`: up to 60 points of their last 2 minutes, traffic/trailStore.js), and opens with «Estelas de todo el
// tráfico» on. Invented hex codes (f0f700 to f0f745) and callsigns.

/** The busy scene's traffic: how many taxi and fly, its grid, and the circles over the airfield. */
export const PLAYBACK_BUSY = Object.freeze({
  taxiing: 56, airborne: 14, columns: 8, gridM: 260, airSpeedKt: 160, airTurnDegS: 4, airAltitudeFeet: 2_000,
  airCentreM: 2_000,
});

// Each aircraft of the busy scene: who it is and where it was at any instant.
const BUSY_AIRCRAFT = (() => {
  const { taxiing, airborne, columns, gridM } = PLAYBACK_BUSY;
  const rows = Math.ceil(taxiing / columns);
  const origin = offsetPoint(ARP, (-(columns - 1) * gridM) / 2, ((rows - 1) * gridM) / 2);
  return Object.freeze(Array.from({ length: taxiing + airborne }, (_, index) => {
    const identity = Object.freeze({ hex: `f0f7${index.toString(16).padStart(2, '0')}`, callsign: `ZZZ${700 + index}`,
      registration: `ZZ-TQ${String(index).padStart(2, '0')}`, typeIcaoCode: index % 2 === 0 ? 'B738' : 'A20N',
      category: 'A3', squawk: null });
    if (index < taxiing) {
      const start = offsetPoint(origin, (index % columns) * gridM, -Math.floor(index / columns) * gridM);
      return Object.freeze({ identity, truthAt: ms => loopTruthAt(ms, start, index * 7.3) });
    }
    const angle = ((index - taxiing) * 2 * Math.PI) / airborne;
    const circle = Object.freeze({ speedKt: PLAYBACK_BUSY.airSpeedKt, turnDegS: PLAYBACK_BUSY.airTurnDegS,
      altitudeFeet: PLAYBACK_BUSY.airAltitudeFeet, headingAtNoon: (index * 47) % 360,
      centre: Object.freeze(offsetPoint(ARP, PLAYBACK_BUSY.airCentreM * Math.sin(angle),
        PLAYBACK_BUSY.airCentreM * Math.cos(angle))) });
    return Object.freeze({ identity, truthAt: ms => circleTruthAt(ms, circle) });
  }));
})();

// The air picture of airfield-playback-busy answered at `readAtMs`: each aircraft's fix of that read (the lag of the
// cycle, shifted by its place) with the eight before as its trail; Live at the usual pace, its read of the whole circle
// at least 4.5 s before the answer.
function busyPictureAt(readAtMs) {
  const index = taxiReadIndex(readAtMs);
  const aircraft = BUSY_AIRCRAFT.map((item, place) => {
    const fixAt = taxiFixAt(index + place, readAtMs);
    const trail = [];
    for (let back = PLAYBACK_TAXI_TRAIL; back >= 1; back -= 1) {
      const at = taxiFixAt(index + place - back, readAtMs - back * PLAYBACK_FEED.periodMs);
      trail.push(playbackTrailPoint(item.truthAt(at), at));
    }
    return playbackFix(item.identity, item.truthAt(fixAt), fixAt, trail);
  });
  const circleAt = NOON_MS + Math.floor((readAtMs - 4_500 - NOON_MS) / 10_000) * 10_000;
  return { ...createAirPicture(), serverTime: isoOf(readAtMs), observedAt: isoOf(circleAt),
    ageSeconds: Math.round((readAtMs - circleAt) / 1_000), refreshAfterSeconds: 10, aircraft };
}

/** airfield-playback-busy as the read answered at `readAtMs` brings it (feedScenarioAt). */
export function playbackBusyScenarioAt(readAtMs) {
  return {
    at: isoOf(readAtMs), picture: busyPictureAt(readAtMs),
    flights: { ...PLAYBACK_FLIGHTS, serverTime: isoOf(readAtMs) }, tracks: {},
    playbackScene: true, busy: true, keepsTrails: true, feed: PLAYBACK_FEED,
  };
}

// 12 December 2026 (D11, round 2: «Seguir» and «Seguir en 3D» go on with the aircraft when the followed flight loses
// it): airfield-follow-handoff-other and airfield-follow-handoff-next (handoffScenarioAt). ZZ641, an ELEVANT arrival on
// A3 since 40 minutes ago (its `actualAt` set), whose aircraft ZZZ641 (f0f641, ZZ-TRP4) rolls along runway 08 at 14 kt
// and from HANDOFF_RUN.rollS on accelerates on it at 2 m/s² up to 120 kt, without lifting off (a rolling take-off). Its
// fixes are read every 2 s and reach the map 2.3 to 4.4 s late, as airfield-playback's taxiing aircraft's. The server
// gives them to ZZ641 up to the fix of HANDOFF_RUN.renameS (matchedFlightKey), and from that fix on to nothing (`other`:
// the aircraft goes on as other traffic, h:f0f641) or to ZZ652 (`next`: the departure of another visit with the same
// registration, f:<ZZ652>), so the map stops drawing ZZ641 while its aircraft goes on under its new name
// (traffic/motionStore.js: goesOnElsewhere, aircraftOfFlight). Where the aircraft was at any instant is a function of
// the time alone (handoffTruthAt), the same under its three names. Invented hex code, callsign and registration.

/** The ADS-B address of the aircraft of the handoff scenes. */
export const HANDOFF_HEX = 'f0f641';
/** The flight that loses the aircraft (ZZ641, an arrival that happened) and the next flight it goes on as (ZZ652). */
export const HANDOFF_KEYS = Object.freeze({ lost: `l:${uuid('5c000000', 641)}`, next: `l:${uuid('5c000000', 652)}` });
/** The ids the map draws the aircraft as: under the flight it loses, as other traffic, and as the next flight. */
export const HANDOFF_IDS = Object.freeze({ lost: `f:${HANDOFF_KEYS.lost}`, other: `h:${HANDOFF_HEX}`,
  next: `f:${HANDOFF_KEYS.next}` });
/**
 * The run of the handoff scenes' aircraft: its taxi speed (kt), the first fix the server no longer gives ZZ641 and the
 * instant its roll starts (s after the lab's noon), its acceleration (m/s²) and top speed (kt), how far along runway 08
 * from its threshold it is at the lab's noon (m), the runway, and how late each read's fix reaches the map (s).
 */
export const HANDOFF_RUN = Object.freeze({
  taxiKt: 14,
  renameS: 40,
  rollS: 42,
  rollMs2: 2,
  rollMaxKt: 120,
  startM: 150,
  runway: '08',
  lagsS: PLAYBACK_TAXI.lagsS,
});
const HANDOFF_RUNWAY = runwayEnd(MDPC_LAYOUT, HANDOFF_RUN.runway);
const HANDOFF_TRAIL = 8;

// Where the handoff scenes' aircraft is at `ms`: along runway 08's centreline from its threshold, at 14 kt until the
// roll, then accelerating to its top speed.
export function handoffRunAt(ms) {
  const t = (ms - NOON_MS) / 1_000;
  const taxi = HANDOFF_RUN.taxiKt * KNOT_MS;
  const top = HANDOFF_RUN.rollMaxKt * KNOT_MS;
  const accel = HANDOFF_RUN.rollMs2;
  let along = HANDOFF_RUN.startM + taxi * Math.min(t, HANDOFF_RUN.rollS);
  let speed = taxi;
  if (t > HANDOFF_RUN.rollS) {
    const rolled = t - HANDOFF_RUN.rollS;
    const toTop = (top - taxi) / accel;
    const accelerating = Math.min(rolled, toTop);
    along += taxi * accelerating + (accel * accelerating ** 2) / 2 + top * Math.max(0, rolled - toTop);
    speed = Math.min(top, taxi + accel * rolled);
  }
  const [lon, lat] = destinationPoint(HANDOFF_RUNWAY.threshold, HANDOFF_RUNWAY.headingTrue, along);
  return Object.freeze({ lon, lat, trackDeg: HANDOFF_RUNWAY.headingTrue, speedKt: speed / KNOT_MS, onGround: true,
    altitudeFeet: null, alongM: along, segment: t > HANDOFF_RUN.rollS ? 'roll' : 'taxi' });
}

/**
 * Where the aircraft of the handoff scenes was at `ms`, under any of its ids (HANDOFF_IDS), as playbackTruthAt answers
 * (`segment` 'taxi' or 'roll'); null for any other id.
 */
export function handoffTruthAt(id, ms) {
  if (!Number.isFinite(ms) || !Object.values(HANDOFF_IDS).includes(id)) return null;
  return handoffRunAt(ms);
}

const handoffFixAt = (index, readAtMs) => Math.round(readAtMs + PLAYBACK_FEED.lateMs
  - HANDOFF_RUN.lagsS[modulo(index, HANDOFF_RUN.lagsS.length)] * 1_000);
// The flight the server gives the fix of `fixAtMs` to: ZZ641 before HANDOFF_RUN.renameS, then none or ZZ652.
const handoffMatchOf = (variant, fixAtMs) => {
  if (fixAtMs < NOON_MS + HANDOFF_RUN.renameS * 1_000) return HANDOFF_KEYS.lost;
  return variant === 'next' ? HANDOFF_KEYS.next : null;
};

// The air picture of a handoff scene answered at `readAtMs`: the aircraft's fix of that read with the eight before as
// its trail, matched as handoffMatchOf says; Live at the usual pace, as airfield-playback-busy answers.
function handoffPictureAt(variant, readAtMs) {
  const index = Math.round((readAtMs - NOON_MS) / PLAYBACK_FEED.periodMs);
  const fixAt = handoffFixAt(index, readAtMs);
  const trail = [];
  for (let back = HANDOFF_TRAIL; back >= 1; back -= 1) {
    const at = handoffFixAt(index - back, readAtMs - back * PLAYBACK_FEED.periodMs);
    trail.push(playbackTrailPoint(handoffRunAt(at), at));
  }
  const key = handoffMatchOf(variant, fixAt);
  const fix = { ...playbackFix({ hex: HANDOFF_HEX, callsign: 'ZZZ641', registration: 'ZZ-TRP4', typeIcaoCode: 'B738',
    category: 'A3', squawk: '2641' }, handoffRunAt(fixAt), fixAt, trail),
  matchedFlightKey: key, matchedBy: key === null ? null : 'Registration' };
  const circleAt = NOON_MS + Math.floor((readAtMs - 4_500 - NOON_MS) / 10_000) * 10_000;
  return { ...createAirPicture(), serverTime: isoOf(readAtMs), observedAt: isoOf(circleAt),
    ageSeconds: Math.round((readAtMs - circleAt) / 1_000), refreshAfterSeconds: 10, aircraft: [fix] };
}

// The map flights of a handoff scene: ZZ641 on A3 since 40 minutes ago (its visit has no departure), and, in `next`,
// ZZ652, the departure of another visit of the same aircraft, imported, due in 5 minutes and not pushed back (so
// nothing draws it until a fix is its).
function handoffFlights(variant) {
  const flights = createMapFlights();
  const parked = flights.flights.find(row => row.flightKey === KEY.parkedArrival);
  const standA3 = { id: uuid('5f000000', 9_003), code: 'A3', terminalCode: 'A' };
  const aircraftOfVisit = { registration: 'ZZ-TRP4', typeIcaoCode: 'B738', model: null, sizeCategory: 'Narrowbody' };
  const visitOf = (number, status) => ({ id: uuid('5d000000', number), operationCode: `ZZ${number}-1113`, status,
    operationId: null, operationStatus: null });
  const lost = { ...parked, flightKey: HANDOFF_KEYS.lost, visitKey: `t:${uuid('5d000000', 641)}`,
    legId: HANDOFF_KEYS.lost.slice(2), turnaroundId: uuid('5d000000', 641), flightNumber: 'ZZ641', callsign: 'ZZZ641',
    scheduledAt: trafficInstant(-50 * 60), estimatedAt: null, actualAt: trafficInstant(-40 * 60), actualKind: 'OnBlock',
    phase: 'arrived', aircraft: aircraftOfVisit, turnaround: visitOf(641, 'InProgress'), stand: standA3,
    milestones: [{ code: 'BLOCK_ON', actualAt: trafficInstant(-40 * 60) }] };
  const rows = [lost];
  if (variant === 'next') {
    rows.push({ ...lost, flightKey: HANDOFF_KEYS.next, visitKey: `t:${uuid('5d000000', 652)}`,
      legId: HANDOFF_KEYS.next.slice(2), turnaroundId: uuid('5d000000', 652), direction: 'Departure',
      flightNumber: 'ZZ652', callsign: 'ZZZ652', scheduledAt: trafficInstant(5 * 60), actualAt: null, actualKind: null,
      phase: 'scheduled', providerStatus: 'Expected', turnaround: visitOf(652, 'Confirmed'), milestones: [] });
  }
  return { ...flights, flights: rows };
}
const HANDOFF_FLIGHTS = Object.freeze({ other: handoffFlights('other'), next: handoffFlights('next') });

/** A handoff scene (`variant` 'other' or 'next') as the read answered at `readAtMs` brings it (feedScenarioAt). */
export function handoffScenarioAt(variant, readAtMs) {
  return {
    at: isoOf(readAtMs), picture: handoffPictureAt(variant, readAtMs),
    flights: { ...HANDOFF_FLIGHTS[variant], serverTime: isoOf(readAtMs) }, tracks: {},
    playbackScene: true, handoff: variant, feed: PLAYBACK_FEED, truthAt: handoffTruthAt,
  };
}

// How far back the trails of the other traffic go (traffic/trailStore.js: createTrailStore's `otherWindowMs`).
const OTHER_TRAILS_MS = 120_000;

/**
 * The trail store of a scene that keeps its trails across its reads (`keepsTrails`, 10 December 2026:
 * airfield-playback-busy), holding what the app's holds after two minutes on screen: the scene's reads of the two
 * minutes before `atMs`. Null for any other scene (labTraffic makes one of its own at each read).
 */
export function labTrailStore(scenario, atMs) {
  if (scenario?.keepsTrails !== true || !Number.isFinite(atMs)) return null;
  const store = createTrailStore();
  const periodMs = scenario.feed?.periodMs ?? PLAYBACK_FEED.periodMs;
  for (let readAt = atMs - OTHER_TRAILS_MS; readAt < atMs; readAt += periodMs) {
    store.ingestPicture(toPictureModel(feedScenarioAt(scenario, readAt).picture));
  }
  return store;
}

/** A feed scenario as the read answered at `readAtMs` brings it: its picture and its map flights of that instant. */
export function feedScenarioAt(scenario, readAtMs) {
  // The replay of a real visit (CN-31, lab/replayScenes.js) answers with its own fixes at that instant.
  if (scenario.replay === true) return replayScenarioAt(readAtMs);
  // The playback scenes (10 December 2026) too.
  if (scenario.playbackScene === true) {
    // 12 December 2026 (D11): the handoff scenes, too.
    if (scenario.handoff === 'other' || scenario.handoff === 'next') return handoffScenarioAt(scenario.handoff, readAtMs);
    return scenario.busy === true ? playbackBusyScenarioAt(readAtMs) : playbackScenarioAt(readAtMs);
  }
  if (scenario.cruise === 'air' || scenario.cruise === 'parked') return cruiseScenarioAt(scenario.cruise === 'parked', readAtMs);
  const base = scenario.feedBase ?? scenario;
  return {
    ...scenario,
    at: new Date(readAtMs).toISOString(),
    picture: feedPictureAt(base.picture, readAtMs),
    flights: { ...base.flights, serverTime: new Date(readAtMs).toISOString() },
  };
}

function feedScenario(base) {
  const frozenBase = Object.freeze({ picture: base.picture, flights: base.flights });
  return { ...feedScenarioAt({ ...base, feedBase: frozenBase }, NOON_MS), feed: LAB_FEED };
}

/** The feed scenarios of the lab's motion measurements by scene id (scenes.js: perf-*). */
export const FEED_SCENARIOS = Object.freeze({
  // The demo flight three minutes out on the approach, landing and taxiing in during a minute's measurement.
  'perf-approach-feed': feedScenario(demoScenario(demoBlockAt({ appearS: 30, imported: true }), { imported: true })),
  // The demo flight taxiing to A6 among the same traffic, at the airfield's zoom.
  'perf-airfield-feed': feedScenario(airfieldDemoTaxiing()),
  // FOLLOW-ALTITUD: ZZZ752 at cruise, and parked on B24 (the reference).
  'cruise-follow-air': cruiseScenarioAt(false, NOON_MS),
  'cruise-follow-ground': cruiseScenarioAt(true, NOON_MS),
  // 10 December 2026: the playback of real traffic, a taxiing aircraft, a holding one and the demo flight (L6), and the
  // trails of 70 real aircraft played back.
  'airfield-playback': playbackScenarioAt(NOON_MS),
  'airfield-playback-busy': playbackBusyScenarioAt(NOON_MS),
  // 12 December 2026 (D11): the followed ZZ641 loses its aircraft, which goes on as other traffic or as ZZ652.
  'airfield-follow-handoff-other': handoffScenarioAt('other', NOON_MS),
  'airfield-follow-handoff-next': handoffScenarioAt('next', NOON_MS),
});

/** The traffic scenarios of the lab by scene id: `{ at, picture, flights, tracks, estimates, estimatedTrails }`. */
export const TRAFFIC_SCENARIOS = Object.freeze({
  'region-traffic-mixed': regionScenario(),
  'approach-traffic-demo': approachDemoScenario(),
  'ramp-traffic-ground': rampScenario(),
  'approach-traffic-estimated-stale': estimatedStaleScenario(),
  'region-traffic-selected': regionScenario(),
  'approach-traffic-hex-selected': approachHexScenario(),
  'region-layers-menu': regionScenario(),
  'approach-demo-final': approachDemoFinal(),
  'airfield-demo-taxiing': airfieldDemoTaxiing(),
  'ramp-demo-awaiting-stand': rampDemoAwaitingStand(),
  'approach-traffic-live-estimated': liveEstimatedScenario(),
  'airfield-demo-cancelled': airfieldDemoCancelled(),
  'approach-demo-accelerated': approachDemoAccelerated(),
  'approach-demo-route': approachDemoRoute(),
  'airfield-departure-route': airfieldDepartureRoute(),
  // Followed (the scenes say `follow`): on final as approach-demo-final, taxiing as airfield-demo-taxiing.
  'approach-follow-final': approachDemoFinal(),
  'airfield-follow-taxi': airfieldDemoTaxiing(),
  // CN-29: AA465 live north-west of Higüey, off its plan, chosen (lab/replayScenes.js).
  'approach-live-offplan': offPlanScenario(),
});

/**
 * What the lab's map draws of a scenario at `nowMs` (the frozen clock; the scenario's own instant without one), for
 * the URL's `selection`, the way the app draws it: the scenario's reads go into the motion store (`motion`, the lab's
 * own; without one, a store on a render clock frozen at that instant), whose estimates the situation draws. Returns the
 * `map` prop of OccMap (`{ aircraft, trails, route, source, motion }`), the air picture model for MapSourceStatus, the
 * instant used, the situation, what the selection names (`target`, for the data block), the station's airport and the
 * motion store. The trails are those of the picture and the tracks; with `allTrails` also those of the other traffic,
 * which the map shows only while «Estelas de todo el tráfico» is on; a scene that keeps its trails across its reads
 * (10 December 2026: `keepsTrails`, as the app keeps them) passes its own `trailStore`. The route is the chosen flight's
 * (traffic/routeFeatures.js), from its aircraft's trail (with its track) and the trajectory the motion store has for it,
 * as useMapSituation builds it, and `map.routeAt(tMs, [lng, lat])` the same with the aircraft where a frame draws it.
 */
export function labTraffic(scenario, { nowMs = null, selection = null, allTrails = false, motion = null,
  language = 'es', trailStore = null } = {}) {
  const time = Number.isFinite(nowMs) ? nowMs : parseInstant(scenario.at);
  const picture = toPictureModel(scenario.picture);
  const flights = toFlightsModel(scenario.flights);
  // A frozen scene draws every aircraft at its own instant (10 December 2026: no playback), so its captures hold still.
  const moving = motion ?? createMotionStore({ clock: createRenderClock({ frozenAt: time }), playback: null });
  moving.ingest({ picture, flights });
  const situation = buildSituation({ picture, flights, nowMs: time, estimates: moving.estimatesAt(time),
    estimatesChangeAt: moving.nextChangeAt(time) });
  const target = selectionTarget(selection, situation);
  const chosenHex = target?.aircraft?.hex ?? null;
  const store = trailStore ?? createTrailStore();
  store.ingestPicture(picture);
  const tracks = new Map(Object.values(scenario.tracks ?? {}).map(track => [track.hex, toTrackModel(track)]));
  for (const model of tracks.values()) store.ingestTrack(model.hex, model.points);
  const aviamHexes = new Set(situation.aircraft.filter(item => item.kind === 'aviam' && item.hex).map(item => item.hex));
  // Cut where each aircraft is drawn, as useMapSituation does (the instant itself without playback).
  const observed = trailFeatures(store.getSnapshot(), { aviamHexes, includeOther: allTrails, selectedHex: chosenHex,
    nowMs: time, selectionActive: target !== null, drawnAtOf: hex => moving.drawnInstantOfHex(hex, time) });
  const trails = { type: 'FeatureCollection', features: observed.features };
  const snapshot = store.getSnapshot();
  const chosenTrail = chosenHex === null ? null : snapshot.entries.get(chosenHex)?.points ?? null;
  const routeInputs = target === null ? null : {
    target, segments: chosenTrail === null ? [] : [chosenTrail], track: chosenHex === null ? null : tracks.get(chosenHex) ?? null,
    trajectory: target.flight ? moving.trajectoryForRoute(target.flight) : null, breakMs: snapshot.breakMs, language,
  };
  const route = routeInputs === null ? null : buildRoute({ ...routeInputs, nowMs: time });
  const routeAt = routeInputs === null ? undefined
    : (tMs, aircraft, state = null) => buildRoute({ ...routeInputs, nowMs: tMs, aircraft, state,
      drawnAt: chosenHex === null ? null : moving.drawnInstantOfHex(chosenHex, tMs) });
  return {
    map: { aircraft: situation.aircraft, trails, route, routeAt, source: situation.source, motion: moving },
    picture,
    nowMs: time,
    situation,
    target,
    stationAirport: flights.stationAirport,
    // The map flight rows, for the panel of «Seguir en 3D» (CN-30).
    flights,
    motion: moving,
  };
}
