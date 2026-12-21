// The curation of a FlightGear model for the v2 pipeline (plan «Modelos 3D v2»): which pieces of the common format
// (lib/model.mjs, app frame, metres) the model keeps and which it drops, each drop with the code of its rule for the
// log and the NOTICE. Pure: nothing is executed, nothing is read.
//
// The rules, in order (the recipe's lists command over all of them):
//   0. The recipe: an override with `keep`, then `exclude` (dropped) and `include` (kept, safe from rules 1–3 and 5).
//   1. Names: effects (shadows, halos, light cones, blur discs, pick hot spots, collision and helper objects…) and the
//      interior (cockpit, cabin, seats, panels…), on the object's name or a group's. An exterior word wins over an
//      interior one (n1.interior and IntakeInterior are a nacelle's inside, NLGFittingPanel is gear, CockpitWindows
//      glass), and so does a source file of the outside (CRJ700-engine.ac's Interior, LWing.ac's lowerpanel); window
//      glass that says inner or interior is the cabin's side of it. Panel, cabin and floor alone say too little (a
//      wing's lowerpanel, a helicopter's door_cabin01): they need a second interior word, or the hull decides. A group
//      named effect or reflect gathers the objects of a FlightGear shader (JMaverick16's A330 effect-group holds its
//      engines and belly fairing), not effects.
//   2. Materials: a transparency of 0.95 or more, or a material called invisible or null; glass and lenses stay (their
//      effects draw them in FlightGear: legoboyvdlp's glass materials are fully transparent).
//   3. The hull: a piece with 98 % of its vertices inside the fuselage, 8 cm or more inside its skin, is the inside of
//      the aircraft. The hull is the skin the model keeps (fuselage, belly, nose, radome, tail cone) cut every 0.25 m
//      along its length; each cut becomes a profile around its centre, the skin's nearest radius in each 5° sector,
//      and the sectors the skin leaves empty (a door, cargo door or windshield opening: those are other pieces) take
//      the radius of their neighbours around the circle. The nearest radius keeps the fin (in legoboyvdlp's Fuselage)
//      and the belly fairing's shell out of the profile. The gear (its wells and bays show when it is down) and what an
//      opening of the skin shows (an APU's exhaust, an intake, a vent) are never inside.
//   4. Triangles: degenerate ones (a repeated position, no area) and duplicates (the same three positions in the same
//      turn as an earlier triangle) go; a piece left without triangles goes with them. A two-sided pair (the same
//      triangle turned the other way) stays. In the pieces the recipe's `strays` name, a stray triangle (one with a
//      corner farther than its `maxM` from the piece's median point: REXO's 737-9 mlg.scissorLL reaches the other
//      main gear with one sliver) goes first.
//   5. Size: a piece smaller than 4 cm in every direction, unless it is an antenna or a light.

import { GLASS_NAMES, LENS_NAMES, groupNames, nameMatches, pieceNames } from './classes.mjs';
import { dropPiece } from './model.mjs';
import { counted, removed } from './words.mjs';

/** The codes of the curation rules: the `reason` of a dropped piece. */
export const REASONS = Object.freeze({
  override: 'recipe:override',
  exclude: 'recipe:exclude',
  effect: 'name:effect',
  interior: 'name:interior',
  invisible: 'material:invisible',
  hull: 'hull:inside',
  degenerate: 'mesh:degenerate',
  duplicate: 'mesh:duplicate',
  tiny: 'size:tiny',
});

/** The words of the objects that are effects, not surfaces. */
export const EFFECT_WORDS = Object.freeze([
  'shadow', 'lightcone', 'halo', 'flare', 'glare', 'beam', 'reflect', 'blur', 'propdisc', 'disc', 'fx', 'effect',
  'vapour', 'vapor', 'exhaust', 'hotspot', 'pick', 'collision', 'invisible', 'dummy', 'helper',
]);
/** The words of the objects of the interior. */
export const INTERIOR_WORDS = Object.freeze([
  'cockpit', 'seat', 'panel', 'pedestal', 'yoke', 'throttle', 'cabin', 'interior', 'overhead', 'instrument', 'pilot',
  'mcp', 'fmc', 'cdu', 'chair', 'floor', 'galley', 'lav',
]);
// The interior words that need another one (overhead.panel, cabin.floor): alone, the outside uses them too.
const WEAK_INTERIOR_WORDS = new Set(['panel', 'cabin', 'floor']);
// The effect words that a group's name does not carry to its kids: FlightGear's shader groups.
const SHADER_GROUP_WORDS = new Set(['effect', 'reflect']);

// A word is found anywhere in a name, whatever its case (FlightGear names glue words: lpropblur, cinstpanel), except a
// short one, which has to start a word (after a non-letter or at a lower-to-upper turn): «fx» is in Light.fx and
// LightFX, not in BeaconOffX; «lav» in AftLav, not in MLGSlaveLink.
function wordTest(word) {
  if (word.length > 3) return name => name.toLowerCase().includes(word);
  const letters = [...word].map(c => `[${c.toLowerCase()}${c.toUpperCase()}]`).join('');
  const pattern = new RegExp(`(?:^|(?<=[^a-zA-Z])|(?<=[a-z])(?=[A-Z]))${letters}`);
  return name => pattern.test(name);
}
const wordTests = words => words.map(word => [word, wordTest(word)]);
const EFFECT = wordTests(EFFECT_WORDS);
const INTERIOR = wordTests(INTERIOR_WORDS);
// An exhaust is a nozzle (n1.exhaust, ExhaustCFM56L, apu.exhaust: every one in the 254 AC3D files of the v2 sources)
// unless the name says flame, heat or smoke; a beam is a light's unless it is structure (a rotor's flexbeam); a disc is
// a blur disc or a brake's, not a static discharger; a glare shield is the cockpit's (the interior rule takes it).
const NOT_AN_EFFECT = Object.freeze({
  exhaust: name => !/flame|fire|glow|heat|smoke|haze|particle|plume|trail|effect|blur|(^|[^a-z])fx/i.test(name),
  beam: name => /flexbeam|crossbeam|keelbeam/i.test(name),
  disc: name => /disch|static/i.test(name),
  glare: name => /glare.?shield/i.test(name),
});
// Words of the outside: an engine's, the gear's, a wing's or a service panel's (n1.interior, IntakeInterior, n1.panel,
// NLGFittingPanel, gpu.pilot-call).
const EXTERIOR = new RegExp([
  '^n\\d+(?![a-z])', '(^|[^a-z])n\\d+[._ -]', 'nacelle', 'engine', '(^|[^a-z])eng(?![a-z])', 'cowl', 'intake', 'inlet',
  'reverser', 'pylon', 'gear', 'mlg', 'nlg', 'fitting', 'wing', 'access', 'service', 'gpu', '(^|[^a-z])apu',
  '(^|[^a-z])rat(?![a-z])', 'fuel', 'exterior', 'external',
].join('|'), 'i');
const GLASSY = /glass|window|windshield|windsheild|canopy|frame/i;
const INNER = /inner|interior|(^|[^a-z])int([^a-z]|$)/i;

/** The words of a list a name holds (EFFECT_WORDS, INTERIOR_WORDS). */
const wordsIn = (name, tests) => tests.filter(([, holds]) => holds(name)).map(([word]) => word);

/**
 * Rule 1 on a name: REASONS.effect, REASONS.interior or null. `group`: the name is a group's, above the piece;
 * `outside`: the piece comes from a source file of the outside (an engine's, a wing's: sourceIsOutside).
 */
export function nameRule(name, { group = false, outside = false } = {}) {
  if (!name) return null;
  const effects = wordsIn(name, EFFECT).filter(word => !(group && SHADER_GROUP_WORDS.has(word)));
  if (effects.some(word => !NOT_AN_EFFECT[word]?.(name))) return REASONS.effect;
  if (GLASSY.test(name) && INNER.test(name)) return REASONS.interior;
  if (outside || EXTERIOR.test(name) || GLASSY.test(name)) return null;
  const interior = wordsIn(name, INTERIOR);
  if (interior.some(word => !WEAK_INTERIOR_WORDS.has(word)) || interior.length > 1) return REASONS.interior;
  return null;
}

/** Whether a piece's source file is of the outside by its name (CRJ700-engine.ac, LWing.ac, cowling.ac). */
export function sourceIsOutside(source) {
  const file = String(source ?? '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
  return file !== '' && EXTERIOR.test(file);
}

/** The fuselage's skin for the hull, by name: fuselage, belly, nose, radome, tail cone (with .001 or side suffixes). */
export const SKIN_NAMES = /^(fuselage|fuse|body|skin|hull|belly|nose|radome|tail-?cone)([._ -]?(\d+|[lr]|left|right))*$/i;
// The gear's pieces are never inside the hull: its wells and bays show with the gear down; nor what is seen through an
// opening of the skin (an APU's exhaust in the tail cone, an intake, a vent).
const HULL_EXEMPT = /gear|mlg|nlg|wheel|well|(^|[^a-z])bay|tyre|tire|strut|exhaust|nozzle|intake|inlet|outlet|vent|scoop/i;
const ANTENNA = /antenn|aerial|whip|vhf|uhf|(^|[^a-z])dme|(^|[^a-z])atc|tcas|gps|satcom|glide.?slope|localizer|marker/i;

/**
 * The recipe of a model's curation: lists of matchers (lib/classes.mjs, nameMatches: a name, a RegExp, or
 * { material }) that command over the rules.
 * @typedef {object} CurationRecipe
 * @property {Array<string | RegExp | { material: string | RegExp }>} [include] Kept whatever rules 1–3 and 5 say
 *   (the allow list); still cleaned by rule 4.
 * @property {Array<string | RegExp | { material: string | RegExp }>} [exclude] Dropped (REASONS.exclude).
 * @property {Array<{ match: *, keep?: boolean, reason?: string, surface?: *, zone?: * }>} [overrides] The first
 *   override with `keep` that names a piece decides it (dropped with `reason`, REASONS.override by default). Their
 *   `surface` and `zone` are for lib/classes.mjs (classifyPieces).
 * @property {Array<string | RegExp | { material: string | RegExp }>} [skin] The fuselage's skin for the hull
 *   (default: SKIN_NAMES on the object's name).
 * @property {number} [stationM] The step of the hull's cuts, 0.25 m.
 * @property {number} [hullMarginM] How far inside the skin a vertex has to be, 0.08 m.
 * @property {number} [hullShare] The share of a piece's vertices that have to be inside, 0.98.
 * @property {number} [minSizeM] The smallest piece kept, 0.04 m.
 * @property {number} [weldM] Positions closer than this are one for rule 4, 1e-4 m.
 * @property {Array<{ match: *, maxM?: number }>} [strays] Pieces whose stray triangles go (rule 4): those with a corner
 *   farther than `maxM` (1 m) from the piece's median point.
 */

// ── The hull ──────────────────────────────────────────────────────────────────────────────────────────────────────

const TURN = 2 * Math.PI;
const cross = (ax, az, bx, bz) => ax * bz - az * bx;

/**
 * A cut's profile around its centre: the nearest radius of its segments in each of `sectors` sectors (sector b centred
 * on the angle b · 360° / sectors, from +x toward +z), the empty ones filled around the circle from their nearest
 * neighbours. The centre is the middle of the cut's width and of its height without the fin (from the points off the
 * centre line). Null for a cut that fills less than half of the sectors.
 */
export function sectionProfile(segments, sectors = 72) {
  if (segments.length === 0) return null;
  let xMin = Infinity; let xMax = -Infinity; let zMin = Infinity; let zMax = -Infinity;
  for (let i = 0; i < segments.length; i += 2) {
    xMin = Math.min(xMin, segments[i]); xMax = Math.max(xMax, segments[i]);
    zMin = Math.min(zMin, segments[i + 1]); zMax = Math.max(zMax, segments[i + 1]);
  }
  const cx = (xMin + xMax) / 2;
  const off = 0.3 * ((xMax - xMin) / 2);
  let zTop = -Infinity;
  for (let i = 0; i < segments.length; i += 2) {
    if (Math.abs(segments[i] - cx) >= off) zTop = Math.max(zTop, segments[i + 1]);
  }
  const cz = (zMin + (Number.isFinite(zTop) ? zTop : zMax)) / 2;
  const step = TURN / sectors;
  const radius = new Float64Array(sectors).fill(Infinity);
  const sectorOf = angle => ((Math.round(angle / step) % sectors) + sectors) % sectors;
  const near = (b, r) => { if (r < radius[b]) radius[b] = r; };
  for (let i = 0; i < segments.length; i += 4) {
    const x1 = segments[i] - cx; const z1 = segments[i + 1] - cz;
    const x2 = segments[i + 2] - cx; const z2 = segments[i + 3] - cz;
    const a1 = Math.atan2(z1, x1);
    let span = Math.atan2(z2, x2) - a1;
    if (span > Math.PI) span -= TURN;
    if (span <= -Math.PI) span += TURN;
    near(sectorOf(a1), Math.hypot(x1, z1));
    near(sectorOf(a1 + span), Math.hypot(x2, z2));
    // Every sector centre the segment passes, where the ray from the centre meets it.
    const dx = x2 - x1; const dz = z2 - z1;
    const first = Math.ceil(Math.min(a1, a1 + span) / step);
    const last = Math.floor(Math.max(a1, a1 + span) / step);
    for (let b = first; b <= last; b += 1) {
      const ux = Math.cos(b * step); const uz = Math.sin(b * step);
      const d = cross(ux, uz, dx, dz);
      if (Math.abs(d) < 1e-12) continue;
      const t = cross(x1, z1, dx, dz) / d;
      if (t > 0) near(((b % sectors) + sectors) % sectors, t);
    }
  }
  const filled = [];
  for (let b = 0; b < sectors; b += 1) if (Number.isFinite(radius[b])) filled.push(b);
  if (filled.length * 2 < sectors) return null;
  const known = Float64Array.from(radius);
  for (let b = 0; b < sectors; b += 1) {
    if (Number.isFinite(known[b])) continue;
    let back = 1;
    while (!Number.isFinite(known[(b - back + sectors) % sectors])) back += 1;
    let ahead = 1;
    while (!Number.isFinite(known[(b + ahead) % sectors])) ahead += 1;
    const r0 = known[(b - back + sectors) % sectors];
    const r1 = known[(b + ahead) % sectors];
    radius[b] = r0 + ((r1 - r0) * back) / (back + ahead);
  }
  return { cx, cz, radius, xMin, xMax, zMin, zMax };
}

/**
 * The hull of a fuselage: the skin's pieces cut by the planes y = yMin + k · stationM, each cut with its profile
 * (sectionProfile) or null. Null for an empty skin.
 */
export function hullProfile(skin, { stationM = 0.25, sectors = 72 } = {}) {
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const { positions, indices } of skin) {
    for (const v of indices) {
      const y = positions[v * 3 + 1];
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  if (!(yMax > yMin)) return null;
  const count = Math.floor((yMax - yMin) / stationM) + 1;
  const cuts = Array.from({ length: count }, () => []);
  for (const { positions: p, indices } of skin) {
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
      const ys = corners.map(c => p[c + 1]);
      const from = Math.max(0, Math.ceil((Math.min(...ys) - yMin) / stationM));
      const to = Math.min(count - 1, Math.floor((Math.max(...ys) - yMin) / stationM));
      for (let k = from; k <= to; k += 1) {
        const y = yMin + k * stationM;
        const cut = [];
        for (let e = 0; e < 3; e += 1) {
          const i = corners[e];
          const j = corners[(e + 1) % 3];
          const di = p[i + 1] - y;
          const dj = p[j + 1] - y;
          if ((di < 0) === (dj < 0)) continue;
          const s = di / (di - dj);
          cut.push(p[i] + s * (p[j] - p[i]), p[i + 2] + s * (p[j + 2] - p[i + 2]));
        }
        if (cut.length === 4) cuts[k].push(...cut);
      }
    }
  }
  const stations = cuts.map((cut, k) => ({ y: yMin + k * stationM, ...sectionProfile(Float64Array.from(cut), sectors),
    segments: cut.length / 4 }));
  return { stationM, yMin, yMax, sectors, stations };
}

// Whether (x, z) lies inside a station's profile, `margin` or more inside it (the radius between two sector centres
// is interpolated).
function insideSection(station, x, z, margin) {
  if (!station?.radius) return false;
  const dx = x - station.cx;
  const dz = z - station.cz;
  const sectors = station.radius.length;
  const at = Math.atan2(dz, dx) / (TURN / sectors);
  const b = Math.floor(at);
  const w = at - b;
  const r0 = station.radius[((b % sectors) + sectors) % sectors];
  const r1 = station.radius[(((b + 1) % sectors) + sectors) % sectors];
  return Math.hypot(dx, dz) <= r0 + (r1 - r0) * w - margin;
}

/** Whether a point is inside the hull, `marginM` or more inside its skin: inside the profiles on both sides of it. */
export function insideHull(hull, x, y, z, marginM = 0.08) {
  if (!hull) return false;
  const k = Math.floor((y - hull.yMin) / hull.stationM);
  if (k < 0 || k + 1 >= hull.stations.length) return false;
  return insideSection(hull.stations[k], x, z, marginM) && insideSection(hull.stations[k + 1], x, z, marginM);
}

/** Whether `share` or more of a piece's vertices are inside the hull (rule 3). */
export function pieceInsideHull(piece, hull, { marginM = 0.08, share = 0.98 } = {}) {
  const p = piece.positions;
  const count = p.length / 3;
  if (!hull || count === 0) return false;
  const allowed = Math.floor(count * (1 - share) + 1e-9);
  let outside = 0;
  for (let v = 0; v < count; v += 1) {
    if (!insideHull(hull, p[v * 3], p[v * 3 + 1], p[v * 3 + 2], marginM)) {
      outside += 1;
      if (outside > allowed) return false;
    }
  }
  return true;
}

const quantile = (values, q) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * q)];
};

/**
 * The fuselage's frame from its hull (estimated): { axisZM, radiusM, halfWidthM, noseYM, tailYM }. Nose and tail are
 * the hull's ends; the half width and the radius (half height) are the lower quartiles of the cuts' boxes over the
 * middle half of the length, so the belly fairing does not widen them (no fin stands there); the axis is the median
 * top less the radius. Null without a hull.
 */
export function fuselageFrame(hull) {
  if (!hull) return null;
  const length = hull.yMax - hull.yMin;
  const middle = hull.stations.filter(s => s.radius && s.y > hull.yMin + length * 0.25
    && s.y < hull.yMax - length * 0.25);
  if (middle.length === 0) return null;
  const halfWidthM = quantile(middle.map(s => (s.xMax - s.xMin) / 2), 0.25);
  const radiusM = quantile(middle.map(s => (s.zMax - s.zMin) / 2), 0.25);
  const axisZM = quantile(middle.map(s => s.zMax), 0.5) - radiusM;
  return { axisZM, radiusM, halfWidthM, noseYM: hull.yMax, tailYM: hull.yMin };
}

// ── Triangles ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Rule 4 on one piece: its triangles without the degenerate ones (two corners within `weldM`, or no area) and without
 * the duplicates (of an earlier triangle of the piece, or of one `seen` holds), and its vertices without those no
 * triangle uses. `seen` (a Set) is not changed: the caller adds `added`, the keys of the triangles kept, once it keeps
 * the piece. Returns `{ positions, indices, degenerate, duplicate, added }`.
 */
export function cleanTriangles(piece, seen = new Set(), { weldM = 1e-4, minArea = 1e-10 } = {}) {
  const p = piece.positions;
  const tri = piece.indices;
  const key = v => `${Math.round(p[v * 3] / weldM)},${Math.round(p[v * 3 + 1] / weldM)},${Math.round(p[v * 3 + 2] / weldM)}`;
  const kept = [];
  const added = new Set();
  let degenerate = 0;
  let duplicate = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
    const keys = [key(a), key(b), key(c)];
    if (keys[0] === keys[1] || keys[1] === keys[2] || keys[0] === keys[2]) {
      degenerate += 1;
      continue;
    }
    const u = [0, 1, 2].map(k => p[b * 3 + k] - p[a * 3 + k]);
    const w = [0, 1, 2].map(k => p[c * 3 + k] - p[a * 3 + k]);
    const area = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    if (!(area > minArea)) {
      degenerate += 1;
      continue;
    }
    // The same turn from its smallest corner: a two-sided pair (the other turn) is another triangle.
    const first = keys.indexOf([...keys].sort()[0]);
    const turn = `${keys[first]};${keys[(first + 1) % 3]};${keys[(first + 2) % 3]}`;
    if (seen.has(turn) || added.has(turn)) {
      duplicate += 1;
      continue;
    }
    added.add(turn);
    kept.push(a, b, c);
  }
  const remap = new Map();
  const positions = [];
  const indices = new Uint32Array(kept.length);
  kept.forEach((v, i) => {
    if (!remap.has(v)) {
      remap.set(v, remap.size);
      positions.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
    }
    indices[i] = remap.get(v);
  });
  return { positions: Float32Array.from(positions), indices, degenerate, duplicate, added };
}

/**
 * The piece without its stray triangles: those with a corner farther than `maxM` from the median point of the
 * piece's vertices (each axis's median). Returns `{ piece, stray }` (the same piece when none is stray).
 */
export function dropStrayTriangles(piece, maxM = 1) {
  const p = piece.positions;
  const count = p.length / 3;
  if (count === 0) return { piece, stray: 0 };
  const median = [0, 1, 2].map(k => {
    const values = Float64Array.from({ length: count }, (_, v) => p[v * 3 + k]).sort();
    return values[Math.floor(count / 2)];
  });
  const far = v => Math.hypot(p[v * 3] - median[0], p[v * 3 + 1] - median[1], p[v * 3 + 2] - median[2]) > maxM;
  const kept = [];
  let stray = 0;
  for (let t = 0; t < piece.indices.length; t += 3) {
    const corners = [piece.indices[t], piece.indices[t + 1], piece.indices[t + 2]];
    if (corners.some(far)) stray += 1;
    else kept.push(...corners);
  }
  return stray === 0 ? { piece, stray } : { piece: { ...piece, indices: Uint32Array.from(kept) }, stray };
}

/** The largest side of the box of a piece's vertices, in metres. */
export function pieceSize(piece) {
  const p = piece.positions;
  if (p.length === 0) return 0;
  let size = 0;
  for (let k = 0; k < 3; k += 1) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = k; i < p.length; i += 3) {
      if (p[i] < min) min = p[i];
      if (p[i] > max) max = p[i];
    }
    size = Math.max(size, max - min);
  }
  return size;
}

// ── Curation ──────────────────────────────────────────────────────────────────────────────────────────────────────

const named = (piece, list = []) => list.some(matcher => nameMatches(piece, matcher));
const ownAndGroups = piece => [piece.name, ...groupNames(piece)].filter(Boolean);
const isLight = piece => pieceNames(piece).some(name => LENS_NAMES.test(name));
const isGlassOrLight = piece => isLight(piece) || pieceNames(piece).some(name => GLASS_NAMES.test(name));

/**
 * Curate the pieces of a model (rules 0–5 of this file's head) with a recipe. Returns:
 *   - `pieces`: every piece in order, kept or dropped (dropped with `keep: false` and `reason`); a kept piece without
 *     its degenerate and duplicate triangles;
 *   - `kept`, `dropped`: the same pieces, split;
 *   - `stats`: { pieces, triangles, kept: { pieces, triangles }, dropped: { pieces, triangles }, byReason: { [reason]:
 *     { pieces, triangles, names } }, degenerateTriangles, duplicateTriangles } (triangles as they came in);
 *   - `hull` (hullProfile) and `fuselage` (fuselageFrame), null without a skin.
 * A piece that came in dropped stays dropped, with its reason.
 * @param {import('./model.mjs').Piece[]} pieces
 * @param {CurationRecipe} [recipe]
 */
export function curate(pieces, recipe = {}) {
  const {
    include = [], exclude = [], overrides = [], skin = null, stationM = 0.25, hullMarginM = 0.08, hullShare = 0.98,
    minSizeM = 0.04, weldM = 1e-4, strays = [],
  } = recipe;
  const decided = overrides.filter(override => typeof override.keep === 'boolean');
  // Rule 0, 1 and 2: one state per piece.
  const state = pieces.map(piece => {
    if (piece.keep === false) return { piece, safe: false };
    const override = decided.find(o => nameMatches(piece, o.match));
    if (override) {
      return override.keep ? { piece, safe: true } : { piece: dropPiece(piece, override.reason ?? REASONS.override) };
    }
    if (named(piece, exclude)) return { piece: dropPiece(piece, REASONS.exclude) };
    if (named(piece, include)) return { piece, safe: true };
    const outside = sourceIsOutside(piece.source);
    const byName = [nameRule(piece.name, { outside }), ...groupNames(piece).map(n => nameRule(n, { group: true, outside }))]
      .find(Boolean);
    if (byName) return { piece: dropPiece(piece, byName) };
    const material = piece.material ?? {};
    if ((material.transparency >= 0.95 || /invisible|(^|[^a-z])null([^a-z]|$)/i.test(material.name ?? ''))
      && !isGlassOrLight(piece)) {
      return { piece: dropPiece(piece, REASONS.invisible) };
    }
    return { piece, safe: false };
  });

  // Rule 3: the hull from the skin still kept.
  const isSkin = piece => (skin ? named(piece, skin) : SKIN_NAMES.test(piece.name));
  const skinPieces = state.filter(s => s.piece.keep !== false && isSkin(s.piece)).map(s => s.piece);
  const hull = skinPieces.length > 0 ? hullProfile(skinPieces, { stationM }) : null;
  if (hull) {
    for (const s of state) {
      const { piece } = s;
      if (piece.keep === false || s.safe || isSkin(piece) || ownAndGroups(piece).some(n => HULL_EXEMPT.test(n))) continue;
      if (pieceInsideHull(piece, hull, { marginM: hullMarginM, share: hullShare })) {
        s.piece = dropPiece(piece, REASONS.hull);
      }
    }
  }

  // Rules 4 and 5, piece by piece in order: its degenerate and duplicate triangles go (a piece left without any goes
  // with them), then the piece if it is small, unless it is an antenna or a light. Only a kept piece's triangles count
  // for the duplicates of the next ones.
  const seen = new Set();
  let degenerateTriangles = 0;
  let duplicateTriangles = 0;
  let strayTriangles = 0;
  for (const s of state) {
    const { piece } = s;
    if (piece.keep === false) continue;
    const strayRule = strays.find(rule => nameMatches(piece, rule.match));
    const { piece: unstrayed, stray } = strayRule ? dropStrayTriangles(piece, strayRule.maxM ?? 1) : { piece, stray: 0 };
    const clean = cleanTriangles(unstrayed, seen, { weldM });
    if (clean.indices.length === 0) {
      s.piece = dropPiece(piece, clean.duplicate > 0 ? REASONS.duplicate : REASONS.degenerate);
      continue;
    }
    const cleaned = clean.degenerate + clean.duplicate + stray > 0
      ? { ...piece, positions: clean.positions, indices: clean.indices } : piece;
    if (!s.safe && pieceSize(cleaned) < minSizeM && !isLight(piece) && !ownAndGroups(piece).some(n => ANTENNA.test(n))) {
      s.piece = dropPiece(piece, REASONS.tiny);
      continue;
    }
    for (const turn of clean.added) seen.add(turn);
    degenerateTriangles += clean.degenerate;
    duplicateTriangles += clean.duplicate;
    strayTriangles += stray;
    s.piece = cleaned;
  }

  const result = state.map(s => s.piece);
  const triangles = list => list.reduce((sum, piece) => sum + piece.indices.length / 3, 0);
  const byReason = {};
  let droppedTriangles = 0;
  result.forEach((piece, i) => {
    if (piece.keep !== false) return;
    const incoming = pieces[i].indices.length / 3;
    const entry = (byReason[piece.reason] ??= { pieces: 0, triangles: 0, names: [], piecesByName: {} });
    entry.pieces += 1;
    entry.triangles += incoming;
    droppedTriangles += incoming;
    if (!entry.names.includes(piece.name)) entry.names.push(piece.name);
    entry.piecesByName[piece.name] = (entry.piecesByName[piece.name] ?? 0) + 1;
  });
  const kept = result.filter(piece => piece.keep !== false);
  const dropped = result.filter(piece => piece.keep === false);
  return {
    pieces: result,
    kept,
    dropped,
    stats: {
      pieces: pieces.length,
      triangles: triangles(pieces),
      kept: { pieces: kept.length, triangles: triangles(kept) },
      dropped: { pieces: dropped.length, triangles: droppedTriangles },
      byReason,
      degenerateTriangles,
      duplicateTriangles,
      ...(strayTriangles > 0 ? { strayTriangles } : {}),
      settings: { stationM, hullMarginM, hullShare, minSizeM, weldM },
    },
    hull,
    fuselage: fuselageFrame(hull),
  };
}

// ── The NOTICE ────────────────────────────────────────────────────────────────────────────────────────────────────

// Why each rule dropped its pieces, for one piece and for several.
const WHY = Object.freeze({
  [REASONS.override]: ['por decisión de la receta', 'por decisión de la receta'],
  [REASONS.exclude]: ['excluida por la receta', 'excluidas por la receta'],
  [REASONS.effect]: ['de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas)'],
  [REASONS.interior]: ['del interior (cabina de mando, cabina de pasajeros, asientos o paneles)'],
  [REASONS.invisible]: ['invisible (material transparente o nulo)', 'invisibles (material transparente o nulo)'],
  [REASONS.hull]: ['dentro del fuselaje, que no se ve desde fuera', 'dentro del fuselaje, que no se ven desde fuera'],
  [REASONS.degenerate]: ['sin triángulos con área'],
  [REASONS.duplicate]: ['repetida', 'repetidas'],
  [REASONS.tiny]: ['de menos de {size} cm'],
});
// What hid a piece in FlightGear (lib/fgsource.mjs: `fg:` and objectStates' `hiddenBy`, joined by «; »), in Spanish.
function fgCause(cause) {
  let match = /^animation (\d+): select without condition$/.exec(cause);
  if (match) return `la animación select n.º ${match[1]} del modelo, sin condición`;
  match = /^animation (\d+): ([\w-]+)$/.exec(cause);
  if (match) return `la animación ${match[2]} n.º ${match[1]} del modelo`;
  match = /^instance (.+)$/.exec(cause);
  if (match) return `la instancia ${match[1]}, que no se muestra`;
  return `«${cause}»`;
}

// Why a rule dropped its pieces, for one piece and for several: WHY's, a FlightGear one, or the rule's own name.
function whyOf(reason) {
  if (WHY[reason]) return WHY[reason];
  if (reason.startsWith('fg:')) {
    const causes = reason.slice(3).split('; ').filter(cause => cause && cause !== 'hidden').map(fgCause);
    const by = causes.length > 0 ? ` (${causes.join('; ')})` : '';
    return [`oculta en FlightGear con los valores que fija la receta${by}`,
      `ocultas en FlightGear con los valores que fija la receta${by}`];
  }
  return [`por la regla «${reason}»`];
}
const cm = metres => (metres * 100).toLocaleString('es', { maximumFractionDigits: 1 });
// «Quitado 1 triángulo degenerado», «Quitados 29 triángulos degenerados» (words.mjs speaks of pieces, feminine).
const removedTriangles = (n, one, many) => `${n === 1 ? 'Quitado' : 'Quitados'} ${n} `
  + `${n === 1 ? `triángulo ${one}` : `triángulos ${many}`}`;

/**
 * The curation in Spanish, one sentence per rule, for the changes of a NOTICE.md (GPLv2 § 2a): what each rule dropped
 * (pieces, triangles as they came, their names) and the triangles cleaned from the pieces kept.
 */
export function curationNotes({ stats }, { maxNames = 12 } = {}) {
  const notes = [];
  const reasons = [...Object.keys(WHY), ...Object.keys(stats.byReason).filter(reason => !WHY[reason])];
  for (const reason of reasons) {
    const entry = stats.byReason[reason];
    if (!entry) continue;
    const [one, many = one] = whyOf(reason);
    const why = (entry.pieces === 1 ? one : many).replace('{size}', cm(stats.settings?.minSizeM ?? 0.04));
    // Several pieces may share a name: each name says how many it stands for, and the rest is counted in pieces, so
    // the list adds up to the pieces of the sentence.
    const piecesOf = name => entry.piecesByName?.[name] ?? 1;
    const shown = entry.names.slice(0, maxNames);
    const rest = entry.pieces - shown.reduce((sum, name) => sum + piecesOf(name), 0);
    const names = shown.map(name => (piecesOf(name) > 1 ? `${name} (${counted(piecesOf(name), 'pieza', 'piezas')})` : name));
    const more = rest > 0 ? ` y ${counted(rest, 'pieza más', 'piezas más')}` : '';
    notes.push(`${removed(entry.pieces, 'pieza', 'piezas')} ${why} (${counted(entry.triangles, 'triángulo', 'triángulos')})`
      + `: ${names.join(', ')}${more}.`);
  }
  if (stats.degenerateTriangles > 0) {
    notes.push(`${removedTriangles(stats.degenerateTriangles, 'degenerado', 'degenerados')} (sin área o con dos esquinas `
      + 'en el mismo punto) de las piezas que quedan.');
  }
  if (stats.strayTriangles > 0) {
    notes.push(`${removedTriangles(stats.strayTriangles, 'suelto', 'sueltos')} (con una esquina lejos del resto de su pieza: `
      + 'astillas que cruzan el avión) de las piezas que la receta nombra.');
  }
  if (stats.duplicateTriangles > 0) {
    notes.push(`${removedTriangles(stats.duplicateTriangles, 'repetido', 'repetidos')} de las piezas que quedan.`);
  }
  return notes;
}

