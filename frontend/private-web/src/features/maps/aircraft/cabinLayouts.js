// Where the doors, the windows and the registration of each fixed-wing type with a cabin stand (plan «Modelos 3D v2»,
// PR 1): data for the livery's windows and door outlines (PR 3), and for asset.extras.occ.cabin when a model's doors
// come from this table (source "tabla", aircraft/modelContract.js). Pure data and helpers: no three, no DOM.
//
// Per type, `{ source, doors, windows, registration }`, in metres:
// - `source`: the public planning document the doors' stations come from (Airbus «Aircraft Characteristics – Airport
//   and Maintenance Planning», Boeing «Airplane Characteristics for Airport Planning», Airbus «A220-300 Airport
//   Planning»), or "estimado" when no readable document gave them: then they are standard values of the family, good
//   to about ±0.3 m.
// - `doors`: `{ id, sides: "LR" | "L" | "R", kind (modelContract.js DOOR_KINDS), fromNoseM (the door's centre, from the
//   nose tip), widthM, heightM, centreAboveAxisM }`. Hold doors (kind "cargo" under the cabin floor) stand below it.
// - `windows`: one row per deck (the A380 and the 747 have two): `{ pitchM, widthM, heightM, centreAboveAxisM, runs:
//   [{ fromNoseM, toNoseM }] }`, a window every pitchM from fromNoseM to toNoseM. A run goes across the doors and the
//   exits: windowRuns cuts it around the doors of a side. No cockpit windows: the cockpit's glass is the model's
//   (_DETAIL surface "glass") or the livery's cockpit zone.
// - `registration`: `{ fromTailM (its centre, from the tail's end), heightM (of the letters), centreAboveAxisM }`.
// Heights are measured from the fuselage's axis as liveryMaterial.js's liveryFrame measures it, the one
// asset.extras.occ.frame.fuselage.axisZM carries: the middle of the fuselage's height between 0.68 and 0.80 of its
// length from the tail, at the forward cabin. For the 747 those sections cut the hump, so its heights are from an axis
// B744_HUMP_AXIS_RISE_M above its main section's (see b744Main). The cabin floors of the A320, the A330, the A350, the A380 and the 737 come from the ground
// clearances of their planning documents (door sills, fuselage top and bottom); the other floors, the windows and the
// registrations are estimates for every type (frame pitch and window size of the family).

/** How far a window keeps from the edge of a door, beyond their half widths. */
export const WINDOW_CLEARANCE_M = 0.1;

/** The sides a door of the table stands on. */
export const CABIN_DOOR_SIDES = Object.freeze(['LR', 'L', 'R']);

const millimetres = value => {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const deepFreeze = value => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

// A deck whose floor stands `floorM` from the fuselage's axis (negative: below it). Its doors open a sill `sillM` above
// the floor (overwing exits step over the wing's root), its hold doors close `holdGapM` under the floor, and its
// windows have their centre `centreAboveFloorM` above the floor.
function deck(floorM, holdGapM = 0.25) {
  const door = (id, sides, kind, fromNoseM, [widthM, heightM], sillM = 0) => ({
    id, sides, kind, fromNoseM, widthM, heightM, centreAboveAxisM: millimetres(floorM + sillM + heightM / 2),
  });
  return {
    door,
    pax: (id, sides, fromNoseM, size, sillM = 0) => door(id, sides, 'pax', fromNoseM, size, sillM),
    service: (id, sides, fromNoseM, size, sillM = 0) => door(id, sides, 'service', fromNoseM, size, sillM),
    exit: (id, sides, fromNoseM, size, sillM = 0) => door(id, sides, 'emergency', fromNoseM, size, sillM),
    overwing: (id, sides, fromNoseM, size = OVERWING, sillM = 0.45) => door(id, sides, 'overwing', fromNoseM, size,
      sillM),
    hold: (id, sides, fromNoseM, [widthM, heightM]) => ({
      id, sides, kind: 'cargo', fromNoseM, widthM, heightM,
      centreAboveAxisM: millimetres(floorM - holdGapM - heightM / 2),
    }),
    windows: ({ pitchM, widthM, heightM, centreAboveFloorM }, runs) => ({
      pitchM, widthM, heightM, centreAboveAxisM: millimetres(floorM + centreAboveFloorM),
      runs: runs.map(([fromNoseM, toNoseM]) => ({ fromNoseM, toNoseM })),
    }),
  };
}

const registration = (fromTailM, heightM, centreAboveAxisM) => ({ fromTailM, heightM, centreAboveAxisM });

// Door sizes, [width, height] (from the planning documents where they give them).
const OVERWING = [0.51, 0.92];
const BOEING_OVERWING = [0.51, 0.97];
const SMALL_OVERWING = [0.51, 0.91];
const AIRBUS_NARROW = [0.81, 1.85];
const AIRBUS_TYPE_C = [0.76, 1.52];
const TYPE_A = [1.07, 1.93];
const BOEING_TYPE_A = [1.07, 1.88];
const B737_ENTRY = [0.86, 1.83];
const B737_SERVICE = [0.76, 1.65];
const B737_AFT_ENTRY = [0.76, 1.83];

// Window rows by family (estimates): frame pitch, window size, centre above the floor.
const WINDOWS = deepFreeze({
  airbusNarrow: { pitchM: 0.533, widthM: 0.23, heightM: 0.33, centreAboveFloorM: 1 },
  boeingNarrow: { pitchM: 0.508, widthM: 0.25, heightM: 0.36, centreAboveFloorM: 1 },
  a330: { pitchM: 0.533, widthM: 0.23, heightM: 0.33, centreAboveFloorM: 1.05 },
  a350: { pitchM: 0.635, widthM: 0.28, heightM: 0.42, centreAboveFloorM: 1.1 },
  a380: { pitchM: 0.533, widthM: 0.26, heightM: 0.38, centreAboveFloorM: 1.1 },
  boeingWide: { pitchM: 0.508, widthM: 0.25, heightM: 0.38, centreAboveFloorM: 1.05 },
  b777: { pitchM: 0.533, widthM: 0.27, heightM: 0.38, centreAboveFloorM: 1.05 },
  b787: { pitchM: 0.61, widthM: 0.27, heightM: 0.47, centreAboveFloorM: 1.1 },
  ejet: { pitchM: 0.533, widthM: 0.27, heightM: 0.37, centreAboveFloorM: 0.95 },
  a220: { pitchM: 0.56, widthM: 0.28, heightM: 0.42, centreAboveFloorM: 1 },
  crj: { pitchM: 0.508, widthM: 0.23, heightM: 0.31, centreAboveFloorM: 0.8 },
  atr: { pitchM: 0.76, widthM: 0.25, heightM: 0.35, centreAboveFloorM: 0.95 },
  q400: { pitchM: 0.79, widthM: 0.25, heightM: 0.38, centreAboveFloorM: 0.95 },
  kingAir: { pitchM: 0.62, widthM: 0.3, heightM: 0.42, centreAboveFloorM: 0.75 },
  beech1900: { pitchM: 0.76, widthM: 0.29, heightM: 0.44, centreAboveFloorM: 0.94 },
  challenger: { pitchM: 0.83, widthM: 0.28, heightM: 0.41, centreAboveFloorM: 0.95 },
  gulfstream: { pitchM: 1.6, widthM: 0.71, heightM: 0.52, centreAboveFloorM: 0.9 },
});

const airbus = (model, figure, revision, models) => `Airbus, ${model} Aircraft Characteristics – Airport and `
  + `Maintenance Planning (rev. ${revision}), 2-7-0, figura ${figure} (${models})`;
const ESTIMATED = 'estimado';

// The A320 family: its floor 0.4 m below the axis (the A320's ground clearances: door sills 3.48 and 3.70 m, fuselage
// bottom 1.82 and 1.95 m and top 5.97 and 6.09 m), its hold doors' tops 0.15 m under it.
const a320Deck = deck(-0.4, 0.15);
const a320Family = ({ source, doors, lastWindowM, fromTailM }) => ({
  source,
  doors,
  windows: [a320Deck.windows(WINDOWS.airbusNarrow, [[6, lastWindowM]])],
  registration: registration(fromTailM, 0.45, 0.6),
});
const A320_SOURCE = airbus('A320', '2-7-0-991-003-A01', '1 may. 2023', 'A320-200 y A320neo');
const A320_DOORS = [
  a320Deck.pax('1', 'LR', 5.04, AIRBUS_NARROW),
  a320Deck.overwing('E1', 'LR', 14.43),
  a320Deck.overwing('E2', 'LR', 15.28),
  a320Deck.pax('2', 'LR', 29.53, AIRBUS_NARROW),
  a320Deck.hold('C1', 'R', 8.16, [1.82, 1.24]),
  a320Deck.hold('C2', 'R', 22.69, [1.82, 1.23]),
  a320Deck.hold('C3', 'R', 26.29, [0.95, 0.77]),
];

// The 737 family: its floor 0.42 m below the axis and its small hold doors 0.45 m under it (the 737-7's ground
// clearances). The forward entry door is on the left, the service door on the right.
const b737Deck = deck(-0.42, 0.45);
const b737Family = ({ source, stations, lastWindowM, fromTailM, midExitM = null }) => ({
  source,
  doors: [
    b737Deck.service('1R', 'R', stations.service, B737_SERVICE),
    b737Deck.pax('1L', 'L', stations.entry, B737_ENTRY),
    ...stations.overwing.map((at, i) => b737Deck.overwing(`E${i + 1}`, 'LR', at, BOEING_OVERWING)),
    // The 737-900ER's mid-cabin exit doors, aft of the wing.
    ...(midExitM === null ? [] : [b737Deck.exit('E3', 'LR', midExitM, [0.51, 1.12], 0.3)]),
    b737Deck.pax('2L', 'L', stations.aft, B737_AFT_ENTRY),
    b737Deck.service('2R', 'R', stations.aft, B737_SERVICE),
    b737Deck.hold('C1', 'R', stations.forwardHold, [1.22, 0.89]),
    b737Deck.hold('C2', 'R', stations.aftHold, [1.22, 0.84]),
  ],
  windows: [b737Deck.windows(WINDOWS.boeingNarrow, [[5.8, lastWindowM]])],
  registration: registration(fromTailM, 0.45, 0.58),
});
const B737_MAX_SOURCE = 'Boeing, 737 MAX Airplane Characteristics for Airport Planning (D6-38A004 rev. K, jul. 2025), '
  + '2.7.1';
const B737_8_STATIONS = { service: 4.67, entry: 5.03, overwing: [16.71, 17.68], aft: 31.88, forwardHold: 8.53,
  aftHold: 27.97 };
const B737_9_STATIONS = { service: 4.67, entry: 5.03, overwing: [18.29, 19.25], aft: 34.52, forwardHold: 8.53,
  aftHold: 30.61 };

// The 757-200: the 737's section (Ø 3.76 m), deeper holds.
const b757Deck = deck(-0.42, 0.3);

// The A330: its floor 0.43 m below the axis and its hold doors 0.16 m under it (its ground clearances); door 3 is an
// emergency exit.
const a330Deck = deck(-0.43, 0.16);
const a330 = ({ source, stations, lastWindowM, fromTailM }) => ({
  source,
  doors: [
    a330Deck.pax('1', 'LR', stations[0], TYPE_A),
    a330Deck.pax('2', 'LR', stations[1], TYPE_A),
    a330Deck.exit('3', 'LR', stations[2], AIRBUS_NARROW),
    a330Deck.pax('4', 'LR', stations[3], TYPE_A),
    a330Deck.hold('C1', 'R', stations[4], [2.7, 1.7]),
    a330Deck.hold('C2', 'R', stations[5], [2.72, 1.68]),
    a330Deck.hold('C3', 'R', stations[6], [0.95, 1.07]),
  ],
  windows: [a330Deck.windows(WINDOWS.a330, [[7, lastWindowM]])],
  registration: registration(fromTailM, 0.6, 0.62),
});

// The 787 (floor estimated 0.45 m below the axis); the bulk hold's door on the left.
const b787Deck = deck(-0.45);
const b787 = ({ stations, lastWindowM, fromTailM }) => ({
  source: 'Boeing, 787 Airplane Characteristics for Airport Planning (D6-58333 rev. Q, oct. 2025), 2.7.1',
  doors: [
    ...stations.slice(0, 4).map((at, i) => b787Deck.pax(String(i + 1), 'LR', at, BOEING_TYPE_A)),
    b787Deck.hold('C1', 'R', stations[4], [2.69, 1.7]),
    b787Deck.hold('C2', 'R', stations[5], [2.69, 1.7]),
    b787Deck.hold('C3', 'L', stations[6], [0.91, 1.14]),
  ],
  windows: [b787Deck.windows(WINDOWS.b787, [[7.2, lastWindowM]])],
  registration: registration(fromTailM, 0.6, 0.65),
});

// The 777 (estimated): its floor 0.5 m below the axis (Ø 6.2 m); its doors' stations measured on the models of
// franck-vmd/Boeing-777-Flightgear, whose own doors the painted seams go round (the bulk hold's is on the right).
const b777Deck = deck(-0.5);
const b777 = ({ stations, holds, lastWindowM, fromTailM }) => ({
  source: ESTIMATED,
  doors: [
    ...stations.map((at, i) => b777Deck.pax(String(i + 1), 'LR', at, BOEING_TYPE_A)),
    b777Deck.hold('C1', 'R', holds[0], [2.69, 1.7]),
    b777Deck.hold('C2', 'R', holds[1], [1.78, 1.7]),
    b777Deck.hold('C3', 'R', holds[2], [0.91, 1.14]),
  ],
  windows: [b777Deck.windows(WINDOWS.b777, [[8.3, lastWindowM]])],
  registration: registration(fromTailM, 0.6, 0.55),
});

// The E-Jets (estimated): their floor 0.4 m below the axis; passenger doors on the left, service doors on the right,
// two overwing exits a side; the registration on the tail cone, aft of the rear doors.
const ejetDeck = deck(-0.4);
const ejet = ({ overwing, aft, aftHold, lastWindowM }) => ({
  source: ESTIMATED,
  doors: [
    ejetDeck.pax('1L', 'L', 4.4, [0.81, 1.83]),
    ejetDeck.service('1R', 'R', 4.4, [0.66, 1.37]),
    ...overwing.map((at, i) => ejetDeck.overwing(`E${i + 1}`, 'LR', at, SMALL_OVERWING, 0.35)),
    ejetDeck.pax('2L', 'L', aft, [0.81, 1.83]),
    ejetDeck.service('2R', 'R', aft, [0.66, 1.37]),
    ejetDeck.hold('C1', 'R', 8.5, [1.1, 0.9]),
    ejetDeck.hold('C2', 'R', aftHold, [0.9, 0.9]),
  ],
  windows: [ejetDeck.windows(WINDOWS.ejet, [[5.4, lastWindowM]])],
  registration: registration(3.3, 0.4, 0.55),
});

// The A350 (its floor 0.41 m below the axis, its ground clearances); the bulk hold's door on the left.
const a350Deck = deck(-0.41);
// The A380: main deck floor 1.45 m below the axis (the middle of its 8.41 m height), upper deck floor 1.33 m above it,
// the hold doors' tops 0.35 m under the main deck (its ground clearances).
const a380Main = deck(-1.45, 0.35);
const a380Upper = deck(1.33);
/**
 * How far the 747-400's frame axis (liveryFrame's, measured where the hump is) stands above the axis of its main
 * section (Ø 6.5 m), estimated: the hump's crown rises about 1.3 m above the main section's, its belly does not.
 */
export const B744_HUMP_AXIS_RISE_M = 0.65;
// The 747-400 (estimated): main deck floor 0.6 m below the axis of its main section, upper deck floor 2.2 m above it,
// in the hump; both from the frame axis, B744_HUMP_AXIS_RISE_M higher.
const b744Main = deck(millimetres(-0.6 - B744_HUMP_AXIS_RISE_M));
const b744Upper = deck(millimetres(2.2 - B744_HUMP_AXIS_RISE_M));
const b767Deck = deck(-0.5);
const a220Deck = deck(-0.4, 0.3);
const crjDeck = deck(-0.5);
const atrDeck = deck(-0.6);
const q400Deck = deck(-0.55);
const kingAirDeck = deck(-0.65);
const beech1900Deck = deck(-0.75);
const challengerDeck = deck(-0.7);
const gulfstreamDeck = deck(-0.7);

/** The cabin of each fixed-wing type with one, by ICAO designator (frozen). */
export const CABIN_LAYOUTS = deepFreeze({
  A319: a320Family({
    source: airbus('A319', '2-7-0-991-002-A01', '1 jul. 2026', 'A319'),
    doors: [
      a320Deck.pax('1', 'LR', 5.04, AIRBUS_NARROW),
      a320Deck.overwing('E1', 'LR', 12.83),
      a320Deck.overwing('E2', 'LR', 13.68),
      a320Deck.pax('2', 'LR', 25.81, AIRBUS_NARROW),
      a320Deck.hold('C1', 'R', 8.16, [1.82, 1.24]),
      a320Deck.hold('C2', 'R', 20.56, [1.82, 1.24]),
    ],
    lastWindowM: 25,
    fromTailM: 4.7,
  }),
  A320: a320Family({ source: A320_SOURCE, doors: A320_DOORS, lastWindowM: 28.7, fromTailM: 5.3 }),
  A20N: a320Family({ source: A320_SOURCE, doors: A320_DOORS, lastWindowM: 28.7, fromTailM: 5.3 }),
  // Doors 2 and 3 of the A321 are emergency exits (type C).
  A321: a320Family({
    source: airbus('A321', '2-7-0-991-004-A01', '1 jul. 2026', 'A321-100, A321-200 y A321neo'),
    doors: [
      a320Deck.pax('1', 'LR', 5.02, AIRBUS_NARROW),
      a320Deck.exit('2', 'LR', 13.84, AIRBUS_TYPE_C),
      a320Deck.exit('3', 'LR', 24.79, AIRBUS_TYPE_C),
      a320Deck.pax('4', 'LR', 36.58, AIRBUS_NARROW),
      a320Deck.hold('C1', 'R', 8.16, [1.82, 1.24]),
      a320Deck.hold('C2', 'R', 29.62, [1.82, 1.24]),
      a320Deck.hold('C3', 'R', 33.22, [0.95, 0.77]),
    ],
    lastWindowM: 35.7,
    fromTailM: 6.2,
  }),
  // The A321neo with Airbus Cabin Flex (two overwing exits a side instead of door 2), the cabin of today's deliveries.
  A21N: a320Family({
    source: airbus('A321', '2-7-0-991-047-A01', '1 jul. 2026', 'A321neo ACF y XLR'),
    doors: [
      a320Deck.pax('1', 'LR', 5.04, AIRBUS_NARROW),
      a320Deck.overwing('E1', 'LR', 18.7),
      a320Deck.overwing('E2', 'LR', 19.54),
      a320Deck.exit('3', 'LR', 26.82, AIRBUS_TYPE_C),
      a320Deck.pax('4', 'LR', 36.47, AIRBUS_NARROW),
      a320Deck.hold('C1', 'R', 8.56, [1.82, 1.24]),
      a320Deck.hold('C2', 'R', 30.02, [1.82, 1.24]),
      a320Deck.hold('C3', 'R', 33.22, [0.95, 0.77]),
    ],
    lastWindowM: 35.6,
    fromTailM: 6.2,
  }),
  A332: a330({
    source: airbus('A330', '2-7-0-991-006-A01', '1 dic. 2026', 'A330-200 y A330-800'),
    stations: [5.85, 14.56, 32.77, 45.63, 9.53, 38.98, 42.01],
    lastWindowM: 44.6,
    fromTailM: 8.2,
  }),
  A333: a330({
    source: airbus('A330', '2-7-0-991-006-B01', '1 dic. 2026', 'A330-300 y A330-900'),
    stations: [5.85, 17.74, 35.96, 50.96, 9.53, 44.36, 47.35],
    lastWindowM: 49.9,
    fromTailM: 8.9,
  }),
  A339: a330({
    source: airbus('A330', '2-7-0-991-006-B01', '1 dic. 2026', 'A330-300 y A330-900'),
    stations: [5.85, 17.74, 35.96, 50.96, 9.53, 44.36, 47.35],
    lastWindowM: 49.9,
    fromTailM: 8.9,
  }),
  A359: {
    source: airbus('A350', '2-7-0-991-001-A01', '1 jul. 2026', 'A350-900'),
    doors: [
      a350Deck.pax('1', 'LR', 6.54, TYPE_A),
      a350Deck.pax('2', 'LR', 18.86, TYPE_A),
      a350Deck.pax('3', 'LR', 37.93, TYPE_A),
      a350Deck.pax('4', 'LR', 52.55, TYPE_A),
      a350Deck.hold('C1', 'R', 11.68, [2.7, 1.75]),
      a350Deck.hold('C2', 'R', 47.3, [2.7, 1.75]),
      a350Deck.hold('C3', 'L', 49.99, [0.95, 1.07]),
    ],
    windows: [a350Deck.windows(WINDOWS.a350, [[7.8, 51.4]])],
    registration: registration(9.3, 0.6, 0.69),
  },
  // Door M3 of the A380 is an emergency exit.
  A388: {
    source: airbus('A380', '2-7-0-991-002-A01', '1 dic. 2026', 'A380-800'),
    doors: [
      a380Main.pax('M1', 'LR', 6.32, TYPE_A),
      a380Main.pax('M2', 'LR', 16.5, TYPE_A),
      a380Main.exit('M3', 'LR', 32.68, TYPE_A),
      a380Main.pax('M4', 'LR', 44.74, TYPE_A),
      a380Main.pax('M5', 'LR', 53.63, TYPE_A),
      a380Upper.pax('U1', 'LR', 20.94, TYPE_A),
      a380Upper.pax('U2', 'LR', 40.3, TYPE_A),
      a380Upper.pax('U3', 'LR', 49.19, TYPE_A),
      a380Main.hold('C1', 'R', 11.73, [2.7, 1.7]),
      a380Main.hold('C2', 'R', 48.07, [2.7, 1.7]),
      a380Main.hold('C3', 'R', 51.09, [0.95, 1.13]),
    ],
    windows: [a380Main.windows(WINDOWS.a380, [[7.3, 57]]), a380Upper.windows(WINDOWS.a380, [[9, 55]])],
    registration: registration(10.2, 0.75, -0.35),
  },
  // The 737-700: the 737-8's stations without the 737-800's plugs (3.02 m ahead of the wing, 2.82 m behind it), one
  // overwing exit a side.
  B737: b737Family({
    source: ESTIMATED,
    stations: { service: 4.67, entry: 5.03, overwing: [13.9], aft: 26.04, forwardHold: 8, aftHold: 22.1 },
    lastWindowM: 25.4,
    fromTailM: 4.7,
  }),
  // The 737-800 and the 737-900ER: their planning document draws the doors without numbers; these are the stations of
  // the 737-8 and the 737-9 (the same fuselage and wing), and the 737-900ER's mid-cabin exits.
  B738: b737Family({ source: ESTIMATED, stations: B737_8_STATIONS, lastWindowM: 31.2, fromTailM: 5.5 }),
  B739: b737Family({
    source: ESTIMATED, stations: B737_9_STATIONS, lastWindowM: 33.85, fromTailM: 5.9, midExitM: 26.7,
  }),
  B38M: b737Family({ source: B737_MAX_SOURCE, stations: B737_8_STATIONS, lastWindowM: 31.2, fromTailM: 5.5 }),
  // The 737-9's mid-cabin exits are not drawn: many fly with them plugged (a panel with a window).
  B39M: b737Family({ source: B737_MAX_SOURCE, stations: B737_9_STATIONS, lastWindowM: 33.85, fromTailM: 5.9 }),
  // The 757-200: doors 1, 2 and 4 and the holds from its document, the overwing exits estimated.
  B752: {
    source: 'Boeing, 757-200/300 Airplane Characteristics for Airport Planning (D6-58327 rev. H, dic. 2024), 2.7.1; '
      + 'salidas sobre el ala estimadas',
    doors: [
      b757Deck.service('1R', 'R', 4.78, [0.76, 1.65]),
      b757Deck.pax('1L', 'L', 5.05, [0.84, 1.83]),
      b757Deck.pax('2', 'LR', 13.99, [0.84, 1.83]),
      b757Deck.overwing('E1', 'LR', 19.4, BOEING_OVERWING),
      b757Deck.overwing('E2', 'LR', 20.3, BOEING_OVERWING),
      b757Deck.pax('4', 'LR', 38.23, [0.76, 1.83]),
      b757Deck.hold('C1', 'R', 10.95, [1.4, 1.08]),
      b757Deck.hold('C2', 'R', 31.78, [1.4, 1.14]),
    ],
    windows: [b757Deck.windows(WINDOWS.boeingNarrow, [[5.9, 37.5]])],
    registration: registration(6.6, 0.5, 0.58),
  },
  // The 767-300ER: the doors' stations of 2.7 (the exit over the wing, from its drawing); its floor 0.5 m below the axis
  // (5.41 m high) and one overwing exit a side, estimated.
  B763: {
    source: 'Boeing, 767 Airplane Characteristics for Airport Planning (D6-58328 rev. I), 2.7.1 a 2.7.6',
    doors: [
      b767Deck.pax('1', 'LR', 5.7, BOEING_TYPE_A),
      b767Deck.pax('2', 'LR', 15.96, BOEING_TYPE_A),
      b767Deck.overwing('E1', 'LR', 22.5, BOEING_OVERWING),
      b767Deck.pax('4', 'LR', 42.55, BOEING_TYPE_A),
      b767Deck.hold('C1', 'R', 12.32, [1.78, 1.7]),
      b767Deck.hold('C2', 'R', 37.29, [1.78, 1.7]),
      b767Deck.hold('C3', 'L', 40.62, [0.97, 1.22]),
    ],
    windows: [b767Deck.windows(WINDOWS.boeingWide, [[6.7, 41.7]])],
    // Between the last door and the tailplane, which hides the tail cone from above.
    registration: registration(10.66, 0.45, 0.75),
  },
  B772: b777({ stations: [7.08, 17.49, 36.66, 49.61], holds: [12.23, 40.94, 46.09], lastWindowM: 48.6, fromTailM: 12.1 }),
  B77W: b777({ stations: [7.07, 17.48, 32.83, 46.81, 59.75], holds: [12.22, 51.09, 56.23], lastWindowM: 58.7, fromTailM: 12.1 }),
  B788: b787({ stations: [6.3, 15.32, 32.39, 43.56, 11, 37.21, 41.66], lastWindowM: 42.7, fromTailM: 10.6 }),
  B789: b787({ stations: [6.3, 18.36, 35.43, 49.66, 11, 43.31, 47.75], lastWindowM: 48.8, fromTailM: 10.9 }),
  // The 747-400 (estimated): five main deck doors a side and the upper deck's exit.
  B744: {
    source: ESTIMATED,
    doors: [
      ...[6.3, 15.9, 32.5, 45.4, 56.9].map((at, i) => b744Main.pax(String(i + 1), 'LR', at, TYPE_A)),
      b744Upper.exit('U1', 'LR', 20.8, [0.61, 1.22], 0.1),
      b744Main.hold('C1', 'R', 19.5, [2.64, 1.68]),
      b744Main.hold('C2', 'R', 47, [2.64, 1.68]),
      b744Main.hold('C3', 'R', 51.5, [1.12, 1.19]),
    ],
    windows: [b744Main.windows(WINDOWS.boeingWide, [[7.6, 60.4]]), b744Upper.windows(WINDOWS.boeingWide, [[8.6, 24]])],
    registration: registration(8.2, 0.6, millimetres(0.45 - B744_HUMP_AXIS_RISE_M)),
  },
  E190: ejet({ overwing: [15, 15.6], aft: 30.9, aftHold: 26.5, lastWindowM: 29.95 }),
  E195: ejet({ overwing: [16.2, 16.8], aft: 33.3, aftHold: 28.9, lastWindowM: 32.4 }),
  // The A220-300: the doors of figure 11 in the order of its tables 10 and 11 (1L, 1R, the two overwing exits a side,
  // the rear doors and the holds).
  BCS3: {
    source: 'Airbus, A220-300 Airport Planning (BD500-3AB48-13800-00, 16 oct. 2026), tablas 10 y 11 y figura 11',
    doors: [
      a220Deck.pax('1L', 'L', 4.6, [0.8, 1.9]),
      a220Deck.service('1R', 'R', 4.8, [0.8, 1.52]),
      a220Deck.overwing('E1', 'LR', 15.26, [0.59, 1.08], 0.4),
      a220Deck.overwing('E2', 'LR', 19.74, [0.59, 1.08], 0.4),
      a220Deck.pax('2L', 'L', 32.33, [0.8, 1.83]),
      a220Deck.service('2R', 'R', 32.33, [0.8, 1.52]),
      a220Deck.hold('C1', 'R', 6.5, [1.47, 0.84]),
      a220Deck.hold('C2', 'R', 29.46, [1.47, 0.84]),
    ],
    windows: [a220Deck.windows(WINDOWS.a220, [[5.6, 31.6]])],
    registration: registration(4.3, 0.45, 0.6),
  },
  // The CRJ900 (estimated): low windows, two overwing exits a side, the baggage door aft on the left, the registration
  // under the engines.
  CRJ9: {
    source: ESTIMATED,
    doors: [
      crjDeck.pax('1L', 'L', 4.3, [0.91, 1.78]),
      crjDeck.service('1R', 'R', 4.3, [0.61, 1.22], 0.2),
      crjDeck.overwing('E1', 'LR', 15.3, SMALL_OVERWING, 0.35),
      crjDeck.overwing('E2', 'LR', 15.9, SMALL_OVERWING, 0.35),
      crjDeck.door('C1', 'L', 'cargo', 27.9, [0.91, 0.86], 0.3),
    ],
    windows: [crjDeck.windows(WINDOWS.crj, [[5.3, 26.9]])],
    registration: registration(6, 0.35, -0.35),
  },
  // The ATR 72-600 (estimated): the cargo door ahead on the left, the passenger door aft on the left.
  AT76: {
    source: ESTIMATED,
    doors: [
      atrDeck.door('C1', 'L', 'cargo', 4.6, [1.27, 1.53], 0.1),
      atrDeck.service('1R', 'R', 4.4, [0.69, 1.27]),
      atrDeck.pax('2L', 'L', 21.9, [0.72, 1.75]),
      atrDeck.service('2R', 'R', 21.9, [0.69, 1.27]),
    ],
    windows: [atrDeck.windows(WINDOWS.atr, [[6.3, 21.2]])],
    registration: registration(3.4, 0.4, 0.35),
  },
  // The Dash 8-400 (estimated): the rear baggage door on the left, aft of the rear passenger door.
  DH8D: {
    source: ESTIMATED,
    doors: [
      q400Deck.pax('1L', 'L', 4.4, [0.79, 1.65]),
      q400Deck.service('1R', 'R', 4.6, [0.61, 1.22], 0.25),
      q400Deck.pax('2L', 'L', 26.4, [0.79, 1.65]),
      q400Deck.service('2R', 'R', 26.4, [0.61, 1.22], 0.25),
      q400Deck.door('C1', 'L', 'cargo', 28.4, [1.52, 1.27], 0.2),
    ],
    windows: [q400Deck.windows(WINDOWS.q400, [[5.6, 25.6]])],
    registration: registration(2.6, 0.4, 0.4),
  },
  // The King Air 350 (estimated): the airstair door aft on the left, the emergency exit over the right wing.
  B350: {
    source: ESTIMATED,
    doors: [
      kingAirDeck.pax('1L', 'L', 9.2, [0.68, 1.31]),
      kingAirDeck.overwing('E1', 'R', 6, [0.51, 0.66], 0.3),
    ],
    windows: [kingAirDeck.windows(WINDOWS.kingAir, [[4.6, 8.32]])],
    registration: registration(3.4, 0.3, 0.1),
  },
  // The Beechcraft 1900D (estimated, off the three views of the CAA of New Zealand's TAR 98/07): the airstair door ahead
  // and the cargo door aft on the left, exits over the wing, two on the right and one on the left. The registration
  // stands under the last windows, behind the wing, where the fuselage's side is still upright: on the tail cone it
  // wrapped under the belly.
  B190: {
    source: ESTIMATED,
    doors: [
      beech1900Deck.pax('1L', 'L', 3.82, [0.68, 1.6]),
      beech1900Deck.overwing('E1', 'R', 6.76, [0.51, 0.66], 0.6),
      beech1900Deck.overwing('E2', 'LR', 8.27, [0.51, 0.66], 0.6),
      beech1900Deck.door('C1', 'L', 'cargo', 11.83, [1.32, 1.45], 0.1),
    ],
    windows: [beech1900Deck.windows(WINDOWS.beech1900, [[5.25, 10.57]])],
    registration: registration(7.43, 0.3, -0.4),
  },
  // The Challenger 350 (estimated, off the drawings of the Challenger 300's operating manual): the door ahead on the
  // left, an overwing exit on the right in the place of the fifth window, the baggage door aft; the registration
  // between the last window and the engines.
  CL35: {
    source: ESTIMATED,
    doors: [
      challengerDeck.pax('1L', 'L', 4.16, [0.76, 1.89]),
      challengerDeck.overwing('E1', 'R', 8.87, SMALL_OVERWING, 0.35),
      challengerDeck.door('C1', 'L', 'cargo', 11.72, [0.62, 0.7]),
    ],
    windows: [challengerDeck.windows(WINDOWS.challenger, [[5.55, 9.7]])],
    registration: registration(10.27, 0.3, 0.17),
  },
  // The G550 (estimated): the door ahead on the left, an overwing exit on the right in the place of the fifth window
  // (its own window keeps the row's pace), the baggage door aft on the left;
  // the registration under the engines.
  GLF5: {
    source: ESTIMATED,
    doors: [
      gulfstreamDeck.pax('1L', 'L', 3.5, [0.91, 1.83]),
      gulfstreamDeck.overwing('E1', 'R', 12, SMALL_OVERWING, 0.35),
      gulfstreamDeck.door('C1', 'L', 'cargo', 20.8, [0.71, 0.86], 0.4),
    ],
    windows: [gulfstreamDeck.windows(WINDOWS.gulfstream, [[5.6, 15.2]])],
    registration: registration(6, 0.35, -0.25),
  },
});

/** The types the table holds: the fixed-wing types with a cabin (no Cessna 172, no helicopters). */
export const CABIN_TYPES = Object.freeze(Object.keys(CABIN_LAYOUTS));

/** A type's cabin (CABIN_LAYOUTS), or null. */
export function cabinLayoutFor(type) {
  return typeof type === 'string' && Object.hasOwn(CABIN_LAYOUTS, type) ? CABIN_LAYOUTS[type] : null;
}

const isSide = side => side === 'L' || side === 'R';

/** The doors of a cabin on one side, L or R (none for no cabin or another side). */
export function doorsOnSide(layout, side) {
  if (!layout || !isSide(side)) return [];
  return layout.doors.filter(door => door.sides.includes(side));
}

const span = (centre, size) => [centre - size / 2, centre + size / 2];
const overlaps = ([a0, a1], [b0, b1]) => a0 < b1 && b0 < a1;

/**
 * The windows of a cabin on one side, cut around that side's doors (and exits) at their height: per row of
 * layout.windows, `{ pitchM, widthM, heightM, centreAboveAxisM, runs: [{ fromNoseM, toNoseM, count }] }`, each run
 * `count` windows every pitchM, none closer to a door than their half widths and `clearanceM`. A door below the row (a
 * hold's) or above it (the other deck's) cuts nothing. No cabin or another side: no rows.
 */
export function windowRuns(layout, side, { clearanceM = WINDOW_CLEARANCE_M } = {}) {
  if (!layout || !isSide(side)) return [];
  const doors = doorsOnSide(layout, side);
  return layout.windows.map(row => {
    const rowSpan = span(row.centreAboveAxisM, row.heightM);
    const cutting = doors.filter(door => overlaps(span(door.centreAboveAxisM, door.heightM), rowSpan));
    const isClear = at => cutting.every(door => Math.abs(at - door.fromNoseM) >= (door.widthM + row.widthM) / 2
      + clearanceM);
    const runs = [];
    for (const run of row.runs) {
      let current = null;
      for (let k = 0, at = run.fromNoseM; at <= run.toNoseM + 1e-9; k += 1, at = run.fromNoseM + k * row.pitchM) {
        if (!isClear(at)) {
          current = null;
        } else if (current === null) {
          current = { fromNoseM: millimetres(at), toNoseM: millimetres(at), count: 1 };
          runs.push(current);
        } else {
          current.toNoseM = millimetres(at);
          current.count += 1;
        }
      }
    }
    const { pitchM, widthM, heightM, centreAboveAxisM } = row;
    return { pitchM, widthM, heightM, centreAboveAxisM, runs };
  });
}

/**
 * A cabin's doors as asset.extras.occ.cabin lists them (source "tabla") in a model's frame, `fuselage` being
 * asset.extras.occ.frame.fuselage (`{ noseYM, tailYM, axisZM }`, the model's nose towards +Y): `[{ side, kind, yM, zM,
 * widthM, heightM }]`, a door on both sides once per side (left first), to the millimetre. With `lengthM` (the type's
 * length) the stations stretch to the model's length, noseYM − tailYM; the doors' sizes do not.
 */
export function cabinDoorsInFrame(layout, { noseYM, tailYM, axisZM }, { lengthM } = {}) {
  if (!layout) return [];
  const scale = Number.isFinite(lengthM) && lengthM > 0 ? (noseYM - tailYM) / lengthM : 1;
  return layout.doors.flatMap(door => ['L', 'R'].filter(side => door.sides.includes(side)).map(side => ({
    side,
    kind: door.kind,
    yM: millimetres(noseYM - door.fromNoseM * scale),
    zM: millimetres(axisZM + door.centreAboveAxisM),
    widthM: door.widthM,
    heightM: door.heightM,
  })));
}
