// The class of a part of a source model (plan M5), from its names: what the livery shader paints (body), the glass
// and the dark trim. Pure; used by build-aircraft-models.mjs. The v2 pipeline (plan «Modelos 3D v2») adds, from the
// same kind of evidence, the surface class (_DETAIL.z) and the suggested zone (_DETAIL.w) of every piece of the common
// format (lib/model.mjs): surfaceOf, zoneOf and classifyPieces below.

import { SURFACE, ZONE, pathSegments } from './model.mjs';

// What a part is, from its names: glass (windows and windshields), dark (engine insides, fans, exhausts, tyres, black
// and metal trim) or body.
const GLASS = /glass|window|windshield|transparent|^emit|cockpitwin/i;
const DARK = new RegExp([
  'black', 'rubber', 'dark', 'tire', 'tyre', 'nozzle', 'exhaust', 'tailpipe', 'intake.?interior', '^fan', 'fan$',
  'fanwheel', 'blade', 'shroud', 'casing', '^core', 'spinner', 'chrome', 'metal', 'alumin', 'grey', 'gray', 'nospec',
  'wire', 'duct', 'opening', 'engcore', '^turbofan_\\d',
].join('|'), 'i');
// The outer skin of a nacelle (fan cowl, intake lip, thrust reverser cowl) carries the livery's engine colour, though
// its names may say «fan» (FANCOWL, LReverserTurbofan): QA of 2026-11-28 found the A320 family and 757 nacelles black.
// The inside of the intake, the fan face (the 757's turbofan_N discs) and the aft faces (the CRJ900's ReverserRear,
// black) stay dark.
const NACELLE_SKIN = /fancowl|reverser|^nacelle(\.\d+)?$|^intake(\.\d+)?$|^engine[lr](\.\d+)?$/i;
const NACELLE_INSIDE = /intake.?interior|rear/i;
export function classify(...names) {
  const given = names.filter(Boolean);
  if (given.some(name => GLASS.test(name))) return 'glass';
  if (!given.some(name => NACELLE_INSIDE.test(name)) && given.some(name => NACELLE_SKIN.test(name))) return 'body';
  if (given.some(name => DARK.test(name))) return 'dark';
  return 'body';
}

// ── v2: surface classes and zones of the pieces of the common format ─────────────────────────────────────────────────
//
// The names come from the FlightGear models of the v2 evaluation (models-src/v2): legoboyvdlp's A320 (MLGWheelsL,
// MLGSlidingTubeAxleL, navglass, Windsheild, WindshildWiperL, glass.red), REXO's 737 MAX (n1.chrome, n1.cone, n1.fan,
// mlg.tireL, mlg.coverL1, light.strobeL, lightning.wingL, wiper.L) and the other sources evaluated there.

/** Light lenses and covers, and the coloured glass of the navigation lights; not «lightning» (static dischargers). */
export const LENS_NAMES = new RegExp([
  'light(?!ning)', 'lamp', 'lens', 'beacon', 'strobe', 'navglass', 'nav[._ -]?(light|lt|glass)',
  'land(ing)?[._ -]?(light|lt)', 'landlt', 'taxi[._ -]?(light|lt)', 'turn-?off', 'logo[._ -]?(light|lt)',
  '^glass[._ -]?(red|green|white)$',
].join('|'), 'i');
/** Glass: windows, windshields (with the A320's «Windsheild»), canopies. */
export const GLASS_NAMES = /glass|window|windshield|windsheild|transparent|^emit|cockpitwin|canopy/i;
// A window's frame or seal and a windshield's wiper are not glass.
const NOT_GLASS = /frame|wiper|seal|surround/i;
/** What spins: fans, spinners, propellers, rotors and their blades. */
export const FAN_NAMES = /fan|spinner|propell?er|(^|[^a-z])prop([^a-z]|$)|prop(blade|hub|disc)|rotor|blade/i;
// An engine's spinner cone named by its engine (REXO's n1.cone).
const ENGINE_CONE = /^(n|eng|engine|fan)[._ -]?\d*[._ -]?(spinner|cone)$/i;
// A nacelle's skin does not spin, though its names may say fan (FANCOWL, LReverserTurbofan); nor a blade antenna.
const NOT_FAN = /cowl|reverser|nacelle|intake|inlet|antenna|aerial|shroud|case|casing|duct|fairing/i;
/** Tyres and wheels (a wheel object holds its tyre). */
export const TYRE_NAMES = /tyre|tire|rubber|wheel/i;
// Not the wells and bays they retract into, their doors, hubs, brakes or steering.
const NOT_TYRE = /well|bay|door|hub|rim|brake|steer/i;
// Gear wells and bays.
const WELL = /well|(^|[^a-z])bay/i;
/** Dark trim: nacelle and intake insides, wipers, static dischargers, cables, mechanisms. */
export const DARK_NAMES = new RegExp([
  'wiper', 'lightning', 'discharg', 'wick', 'whisker', 'black', 'dark', 'interior', 'inner', 'opening', 'shroud',
  'casing', '(^|[^a-z])core', 'engcore', 'duct', 'grey', 'gray', 'nospec', 'wire', 'cable', 'mechanism', 'track',
  'carriage',
].join('|'), 'i');
/** Bare metal: intake lips, exhausts and nozzles, chrome, gear pistons and axles, probes and sensors. */
export const METAL_NAMES = new RegExp([
  'chrome', 'polish', 'alumin', 'metal', 'steel', 'titan', '(^|[^a-z])lip([^a-z]|$)', 'inlet.?lip', 'intake.?lip',
  'exhaust', 'nozzle', 'tailpipe', 'sliding.?tube', 'piston', 'oleo', 'axle', 'pitot', 'probe', 'vane', 'sensor',
].join('|'), 'i');
/** Landing gear structure: legs, struts, links, stays, fittings. */
export const GEAR_NAMES = new RegExp([
  'gear', 'mlg', 'nlg', 'strut', 'torque.?link', 'scissor', 'stay', 'fitting', 'slave.?link', 'bogie', 'truck',
  '(^|[^a-z])leg', 'retract',
].join('|'), 'i');
// A door, cover or fairing of the gear is skin (paint), unless the name says it is its arm, rod or actuator.
const SKIN_OF_GEAR = /door|cover|hatch|fairing|panel|flap/i;
const STRUCTURE = /arm|link|rod|actuator|stay|strut|fitting|tube|scissor|axle|inner|interior/i;
// An actuator away from the gear (a spoiler's, a cargo door's) is bare metal.
const ACTUATOR = /actuator|(^|[^a-z])rod([^a-z]|$)|rod[lr]?\d*$|jack/i;

const text = value => (typeof value === 'string' ? value : '');

/** The names of the groups above a piece, nearest first (its path without its own name). */
export function groupNames(piece) {
  const segments = pathSegments(text(piece.path));
  if (segments.length > 0 && segments[segments.length - 1] === piece.name) segments.pop();
  return segments.reverse();
}

/** The names of a piece in the order they decide: its own, its material's, then its groups' (nearest first). */
export function pieceNames(piece) {
  return [text(piece.name), text(piece.material?.name), ...groupNames(piece)].filter(Boolean);
}

/**
 * The surface class of a piece (SURFACE, _DETAIL.z), from its names (its own, its material's, its groups') and its
 * material's transparency: lens, glass (by name, or a transparency of 0.2–0.9), fan, tyre, dark for a gear well, paint
 * for a gear door or cover, metal, gear, metal for another actuator, dark; paint otherwise.
 */
export function surfaceOf(piece) {
  const names = pieceNames(piece);
  const own = text(piece.name);
  const material = text(piece.material?.name);
  const transparency = piece.material?.transparency ?? 0;
  const anyName = pattern => names.some(name => pattern.test(name));
  if (anyName(LENS_NAMES)) return SURFACE.lens;
  if (/wiper/i.test(own)) return SURFACE.dark;
  if ((anyName(GLASS_NAMES) && !NOT_GLASS.test(own)) || (transparency >= 0.2 && transparency <= 0.9)) {
    return SURFACE.glass;
  }
  if (ENGINE_CONE.test(own) || ((FAN_NAMES.test(own) || FAN_NAMES.test(material)) && !NOT_FAN.test(own))) {
    return SURFACE.fan;
  }
  if ((TYRE_NAMES.test(own) || TYRE_NAMES.test(material)) && !NOT_TYRE.test(own)) return SURFACE.tyre;
  if (WELL.test(own)) return SURFACE.dark;
  const gear = anyName(GEAR_NAMES);
  if (gear && SKIN_OF_GEAR.test(own) && !STRUCTURE.test(own)) return SURFACE.paint;
  if (METAL_NAMES.test(own)) return SURFACE.metal;
  if (gear) return SURFACE.gear;
  if (ACTUATOR.test(own)) return SURFACE.metal;
  if (DARK_NAMES.test(own) || DARK_NAMES.test(material)) return SURFACE.dark;
  if (METAL_NAMES.test(material)) return SURFACE.metal;
  return SURFACE.paint;
}

// Zones by name, in the order they decide (an MLG wing door is belly, a v-stab is fin, an engine pylon is pylon), each
// with the names it does not take (an APU's intake is not an engine's, its flap no control surface).
const ZONE_NAMES = Object.freeze([
  [ZONE.rotor, /propell?er|(^|[^a-z])prop([^a-z]|$)|prop(blade|hub|disc)|rotor/i, null],
  [ZONE.pylon, /pylon/i, null],
  [ZONE.belly, /belly|keel|ventral|(gear|mlg|nlg|wheel).*(door|cover|well|bay|fairing)|(door|cover|well|bay).*(gear|mlg|nlg|wheel)/i,
    null],
  [ZONE.engine, new RegExp([
    'engine', '(^|[^a-z])eng([^a-z]|\\d|$)', 'nacelle', 'cowl', 'intake', 'inlet', 'reverser', '^n\\d+[._ -]',
    '(^|[^a-z])fan', 'spinner', 'turbofan', 'cfm', 'leap', 'v2500', '(^|[^a-z])iae', '(^|[^a-z])pw\\d', 'trent', 'genx',
    'ge90',
  ].join('|'), 'i'), /apu|(^|[^a-z])rat([^a-z]|$)|^rat/i],
  [ZONE.controlSurface, new RegExp([
    'aileron', 'elevator', 'rudder', '(^|[^a-z])flap', 'slat', 'spoiler', 'krueger', 'flaperon', 'speed.?brake',
    'air.?brake', '(^|[^a-z])tab([^a-z]|$)', 'trim',
  ].join('|'), 'i'), /apu|door|cowl|inlet|outflow|vent/i],
  [ZONE.fin, /vstab|v-stab|vert(ical)?[._ -]?(stab|tail|fin)|tail.?fin|(^|[^a-z])fin([^a-z]|s?$)/i, null],
  [ZONE.stabiliser, /hstab|h-stab|horiz|stabili[sz]er|tail.?plane|(^|[^a-z])stabs?([^a-z]|$)/i, null],
  [ZONE.wing, /wing|sharklet|winglet|fence/i, null],
  [ZONE.nose, /radome|nose.?cone|^nose([._ -]?\d+)?$/i, null],
  [ZONE.fuselage, /fuselage|(^|[^a-z])fuse([^a-z]|$)|body|skin|door|hatch|cargo|cdoor|tail.?cone|(^|[^a-z])apu/i,
    null],
]);

/** The zone a piece's own name (then its groups', nearest first) suggests (ZONE, _DETAIL.w), or ZONE.auto. */
export function zoneByName(piece) {
  const names = [text(piece.name), ...groupNames(piece)].filter(Boolean);
  for (const name of names) {
    for (const [zone, pattern, not] of ZONE_NAMES) {
      if (pattern.test(name) && !(not && not.test(name))) return zone;
    }
  }
  return ZONE.auto;
}

/**
 * The zone of a piece by where its box's centre lies, for a name that says nothing: inside the fuselage's section it
 * is nose (the front tenth), belly (below 55 % of the radius under the axis) or fuselage; just above or below it (an
 * antenna, a beacon, a fairing: within 1.4 radii of the axis) fuselage or belly; higher in the aft 30 %, fin; beside it
 * in the aft 30 %, stabiliser; beside it elsewhere, wing. `fuselage` is the frame lib/curate.mjs measures
 * (fuselageFrame): { axisZM, radiusM, halfWidthM, noseYM, tailYM }. ZONE.auto without one.
 */
export function zoneByPosition(piece, fuselage) {
  if (!fuselage || piece.indices.length === 0) return ZONE.auto;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const v of piece.indices) {
    for (let k = 0; k < 3; k += 1) {
      const value = piece.positions[v * 3 + k];
      if (value < min[k]) min[k] = value;
      if (value > max[k]) max[k] = value;
    }
  }
  const [x, y, z] = min.map((value, k) => (value + max[k]) / 2);
  const { axisZM, radiusM, halfWidthM, noseYM, tailYM } = fuselage;
  const length = noseYM - tailYM;
  const along = y >= tailYM && y <= noseYM;
  if (Math.abs(x) <= halfWidthM * 1.05 && Math.abs(z - axisZM) <= radiusM * 1.05 && along) {
    if (y > noseYM - length * 0.1) return ZONE.nose;
    if (z < axisZM - radiusM * 0.55) return ZONE.belly;
    return ZONE.fuselage;
  }
  if (Math.abs(x) <= halfWidthM && Math.abs(z - axisZM) <= radiusM * 1.4 && along) {
    return z < axisZM ? ZONE.belly : ZONE.fuselage;
  }
  const aft = y < tailYM + length * 0.3;
  if (Math.abs(x) <= halfWidthM && z > axisZM + radiusM && aft) return ZONE.fin;
  if (Math.abs(x) > halfWidthM && aft) return ZONE.stabiliser;
  if (Math.abs(x) > halfWidthM) return ZONE.wing;
  return ZONE.auto;
}

/**
 * The zone of a piece: by name; else belly for the gear (its tyres, and its axles and pistons, metal, by their names);
 * else by position (with a fuselage frame); else ZONE.auto, which leaves it to the build. A fuselage or belly piece
 * that reaches far past the fuselage's section is ZONE.auto too (reachesPastFuselage).
 */
export function zoneOf(piece, fuselage = null, surface = surfaceOf(piece)) {
  const named = zoneByName(piece);
  if (named !== ZONE.auto) return reachesPastFuselage(piece, fuselage, named) ? ZONE.auto : named;
  if (surface === SURFACE.gear || surface === SURFACE.tyre) return ZONE.belly;
  if ([text(piece.name), ...groupNames(piece)].some(name => GEAR_NAMES.test(name))) return ZONE.belly;
  const placed = zoneByPosition(piece, fuselage);
  return reachesPastFuselage(piece, fuselage, placed) ? ZONE.auto : placed;
}

// A fuselage or belly piece that reaches far past the fuselage's section, up into the fin or out along the wings
// (legoboyvdlp's A320: «Fuselage» holds the fin, «Static-Elements» the wing-to-body fairing and the wing roots), is no
// one zone: ZONE.auto lets the livery's frame decide each vertex, instead of painting the fin as fuselage.
const SPAN_SHARE = 1.6;
function reachesPastFuselage(piece, fuselage, zone) {
  if (!fuselage || (zone !== ZONE.fuselage && zone !== ZONE.belly) || piece.indices.length === 0) return false;
  const { axisZM, radiusM, halfWidthM } = fuselage;
  for (const v of piece.indices) {
    const x = piece.positions[v * 3];
    const z = piece.positions[v * 3 + 2];
    if (Math.abs(x) > halfWidthM * SPAN_SHARE || z - axisZM > radiusM * SPAN_SHARE) return true;
  }
  return false;
}

/** A SURFACE code from a code or a class name ("glass"); throws on anything else. */
export function surfaceCode(value) {
  const code = typeof value === 'string' ? SURFACE[value] : value;
  if (!Number.isInteger(code) || !Object.values(SURFACE).includes(code)) {
    throw new Error(`classes: ${value} is not a surface class`);
  }
  return code;
}

/** A ZONE code from a code or a zone name ("controlSurface"); throws on anything else. */
export function zoneCode(value) {
  const code = typeof value === 'string' ? ZONE[value] : value;
  if (!Number.isInteger(code) || !Object.values(ZONE).includes(code)) throw new Error(`classes: ${value} is not a zone`);
  return code;
}

const test = (pattern, value) => {
  pattern.lastIndex = 0;
  return pattern.test(value);
};

/**
 * Whether a recipe's matcher names a piece. A string is a name: the piece's, or one of its groups' (a group takes its
 * kids). A RegExp is tested on the same names. `{ material }` (a string or a RegExp) names the material.
 */
export function nameMatches(piece, matcher) {
  if (matcher instanceof RegExp) return [text(piece.name), ...pathSegments(text(piece.path))].some(n => test(matcher, n));
  if (typeof matcher === 'string') return piece.name === matcher || pathSegments(text(piece.path)).includes(matcher);
  if (matcher && typeof matcher === 'object' && 'material' in matcher) {
    const name = text(piece.material?.name);
    return matcher.material instanceof RegExp ? test(matcher.material, name) : matcher.material === name;
  }
  throw new Error(`classes: ${String(matcher)} is not a name, a RegExp or { material }`);
}

/**
 * The pieces with their surface class and zone (copies): surfaceOf and zoneOf (with `fuselage`, the frame of
 * lib/curate.mjs, for the zones by position), then the recipe's `overrides` in order ({ match, surface?, zone? }, a
 * class or zone by code or by name; the last that names a piece wins).
 */
export function classifyPieces(pieces, { fuselage = null, overrides = [] } = {}) {
  return pieces.map(piece => {
    let surface = surfaceOf(piece);
    let zone = zoneOf(piece, fuselage, surface);
    for (const override of overrides) {
      if (!nameMatches(piece, override.match)) continue;
      if (override.surface !== undefined) surface = surfaceCode(override.surface);
      if (override.zone !== undefined) zone = zoneCode(override.zone);
    }
    return { ...piece, surface, zone };
  });
}
