import { cabinDoorsInFrame, cabinLayoutFor } from './cabinLayouts';
import {
  addBox, addDisc, addLathe, addTube, bodyRows, chordShares, createBody, createMeshBuilder, createSurface, lerp, poser,
  radians, slide, turn, unit,
} from './codeShapes';
import { CODE_AIRCRAFT, isCodeType } from './codeSpecs';
import { LIVERY_BANDS, finMark, namePlace } from './liveryMaterial';
import { MANIFEST_SCHEMA, SURFACE, ZONE_HINT, chainMatrixAt, frameFromLivery, transformPoint } from './modelContract';
import { AIRCRAFT_TYPES } from './types';

// The aircraft drawn by code on the path of the models v2 (Modelos 3D v2, PR 7): the Boeing 767-300ER, the Beechcraft
// 1900D and the Challenger 350 (aircraft/codeSpecs.js: their measures) as the same thing a GLB of the contract v2
// loads as: one indexed mesh with `_detail` per vertex (the class of its surface, its part, its occlusion and its zone)
// and an asset.extras.occ (the livery's frame, the moving parts with their pivots, the lights, the cabin's doors). The
// PBR material, the painted cabin, the registration, the parts' shader, the flares and the pools of light then draw
// them exactly as they draw a model from a file (aircraft/codeModels.js hands them to the layer).
//
// Two levels as the contract's: `l2`, the followed aircraft, and `l1`, the traffic's, the same shapes cut coarser
// (DETAIL). The build is a generator: it yields after every piece, so its caller runs it in slices of idle time and no
// frame waits for it (gltfModels.js: runSliced). Pure numbers: no three, no DOM.

/**
 * How finely each level is cut: `around` the fuselage, `rows` of the hero's rows along it, `chord` points on each side of
 * an airfoil, `span` stations per ten metres of a surface, `lathe` segments of a nacelle, `wheel` of a wheel, `tube`
 * of a strut, `patch` of a windscreen's pane, `glass` how far its frame and its pane stand off the measured skin
 * (further over a coarse skin, whose facets rise over it where the nose is hollow), `blade` rows of a blade, `lines` whether the seams of the control
 * surfaces and the aerials show.
 */
export const DETAIL = Object.freeze({
  l1: Object.freeze({ around: 36, rows: 0.55, chord: 9, span: 5, lathe: 26, wheel: 16, tube: 6, patch: 6, glass: [0.024, 0.042], blade: 2, lines: false }),
  l2: Object.freeze({ around: 80, rows: 1.25, chord: 22, span: 14, lathe: 64, wheel: 40, tube: 14, patch: 12, glass: [0.008, 0.016], blade: 7, lines: true }),
});

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const BOTH = Object.freeze([1, -1]);
const nameOf = side => (side > 0 ? 'derecho' : 'izquierdo');
const minus = (a, b) => a.map((value, k) => value - b[k]);
const plus = (a, b, scale = 1) => a.map((value, k) => value + scale * b[k]);

const LOOK = Object.freeze({
  body: Object.freeze({ zone: ZONE_HINT.fuselage }), belly: Object.freeze({ zone: ZONE_HINT.belly }),
  wing: Object.freeze({ zone: ZONE_HINT.wing }), stab: Object.freeze({ zone: ZONE_HINT.stabiliser }),
  fin: Object.freeze({ zone: ZONE_HINT.fin }), engine: Object.freeze({ zone: ZONE_HINT.engine }),
  pylon: Object.freeze({ zone: ZONE_HINT.pylon }), glass: Object.freeze({ surface: SURFACE.glass }),
  dark: Object.freeze({ surface: SURFACE.dark }), metal: Object.freeze({ surface: SURFACE.metal }),
  gear: Object.freeze({ surface: SURFACE.gear }), tyre: Object.freeze({ surface: SURFACE.tyre }),
  lens: Object.freeze({ surface: SURFACE.lens }), fan: Object.freeze({ surface: SURFACE.fan }),
});

// When the gear moves over its driver's travel (t 0 up, 1 down): the doors open first and close last.
const LEG_FROM = 0.16;
const LEG_TO = 0.84;

// The moving parts of an airframe under way, numbered from 1.
function createParts() {
  const list = [];
  const add = part => {
    list.push({ id: list.length + 1, ...part });
    return list.length;
  };
  return {
    list,
    chain: (name, kind, driver, chain) => add({ name, kind, driver, chain }),
    spin: (name, kind, pivot, blades) => add({ name, kind, driver: 'spin', pivot, axis: [0, 1, 0], blades }),
  };
}

// ------------------------------------------------------------------------------------------------------- fuselage

function* fuselageParts(air) {
  const { builder, spec, body, q, noseY } = air;
  const rows = bodyRows(body.first, spec.rows.map(([from, to, count]) => [from, to, Math.max(3, Math.round(count * q.rows))]));
  const sections = rows.map(s => body.section(s));
  builder.grid({ rows: rows.length, cols: q.around, wrap: true, look: { ...LOOK.body, ao: air.aoBody },
    at: (i, j) => body.point(sections[i], (2 * Math.PI * j) / q.around) });
  const end = sections[sections.length - 1];
  // The tail's open end: the auxiliary power unit's exhaust.
  builder.grid({ rows: 2, cols: 12, wrap: true, face: [0, -1, 0], look: { ...LOOK.dark, ao: 0.6 },
    at: (i, j) => (i === 0 ? body.point(end, (2 * Math.PI * j) / 12) : [0, noseY - end.s + 0.02, (end.top + end.bottom) / 2]) });
  yield;
  // The cockpit's glass: each pane over a slightly larger dark frame, both a little off the skin (DETAIL's `glass`).
  const { front, side: panes, frameM } = spec.panes;
  const mix = ([a, b, c, d], u, v) => [0, 1].map(k => lerp(lerp(a[k], b[k], v), lerp(d[k], c[k], v), u));
  const grown = corners => {
    const middle = [0, 1].map(k => corners.reduce((sum, corner) => sum + corner[k], 0) / 4);
    return corners.map(corner => corner.map((value, k) => value + Math.sign(value - middle[k]) * frameM));
  };
  const n = q.patch;
  // A point of the windscreen `offset` metres off the skin along its normal, seen from ahead at x, z.
  const forward = (x, z, offset) => {
    const step = 0.01;
    const s = body.ahead(x, z);
    const slope = [(body.ahead(x + step, z) - body.ahead(Math.max(0, x - step), z)) / (x + step - Math.max(0, x - step)),
      (body.ahead(x, z + step) - body.ahead(x, z - step)) / (2 * step)];
    const [nx, ny, nz] = unit([slope[0], 1, slope[1]]);
    return [x + offset * nx, noseY - s + offset * ny, z + offset * nz];
  };
  // The windscreen's outer edge stands a post's width inside the first side pane's front edge.
  const [inner, low, high] = front;
  const [outerLow, outerHigh] = panes[0].slice(0, 2).map(([s, z]) => {
    const section = body.section(s);
    return [body.point(section, body.heightAngle(section, z))[0] - 1.4 * frameM, z];
  });
  const windscreen = [[inner, low], [inner, high], outerHigh, outerLow];
  for (const side of BOTH) {
    for (const [offset, look, shape] of [[q.glass[0], { ...LOOK.dark, ao: 0.9 }, grown], [q.glass[1], LOOK.glass, corners => corners]]) {
      const corners = shape(windscreen).map(([x, z]) => [Math.max(0.004, x), z]);
      builder.grid({ rows: n + 1, cols: n + 1, face: [0, 1, 0.4], look, at(i, j) {
        const [x, z] = mix(corners, i / n, j / n);
        const [px, py, pz] = forward(x, z, offset);
        return [side * px, py, pz];
      } });
      for (const pane of panes) {
        const edge = shape(pane);
        builder.grid({ rows: n + 1, cols: n + 1, face: [side, 0, 0.2], look, at(i, j) {
          const [s, z] = mix(edge, i / n, j / n);
          const section = body.section(s);
          return body.point(section, side * body.heightAngle(section, z), offset);
        } });
      }
      yield;
    }
  }
  if (air.fairing !== null) {
    const { fairing } = air;
    const count = Math.max(10, Math.round(30 * q.rows));
    const cut = Array.from({ length: count + 1 }, (_, k) => fairing.section(lerp(fairing.first, fairing.last, k / count)));
    const cols = Math.round(q.around * 0.8);
    builder.grid({ rows: cut.length, cols, wrap: true, look: { ...LOOK.belly, ao: 0.9 },
      at: (i, j) => fairing.point(cut[i], (2 * Math.PI * j) / cols) });
    yield;
  }
  if (q.lines) {
    for (const [s, where] of spec.aerials) {
      const up = where === 'top' ? 1 : -1;
      const section = body.section(s);
      const inFairing = up < 0 && air.fairing !== null && s > air.fairing.first && s < air.fairing.last;
      const root = up > 0 ? section.top : Math.min(section.bottom, inFairing ? air.fairing.section(s).bottom : Infinity);
      const tall = 0.05 * section.half + 0.12;
      const blade = createSurface({ noseY, stations: [{ z: root - 0.02 * up, s, chord: 0.3, thick: 0.1, cantDeg: 90 },
        { z: root + tall * up, s: s + 0.13, chord: 0.17, thick: 0.1, cantDeg: 90 }] });
      addSkin(builder, blade, { from: 0, to: 1, rows: 3, chord: 6, look: LOOK.body, cap: true });
    }
    yield;
  }
}

// -------------------------------------------------------------------------------------------------------- surfaces

// The stations `u` of a surface between two of them: its own knots there and even steps between, so a kink keeps its edge.
function spanSteps(surface, from, to, perKnot) {
  const inside = surface.knots().filter(u => u > from + 1e-4 && u < to - 1e-4);
  const edges = [from, ...inside, to];
  const steps = [from];
  for (let i = 1; i < edges.length; i += 1) {
    const count = Math.max(1, Math.round(perKnot * (edges[i] - edges[i - 1])));
    for (let k = 1; k <= count; k += 1) steps.push(lerp(edges[i - 1], edges[i], k / count));
  }
  return steps;
}

// The skin of a surface between two stations, closed round its trailing edge or, with `cut` `[lower, upper]`, open from
// those shares of the chord aft (a flap's bay); `cap` closes its last station. `ringOf` gives the points of a section.
function addSkin(builder, surface, { from, to, rows, chord, look, move = null, cap = false, cut = null }) {
  const [lower, upper] = cut ?? [1, 1];
  const ring = [...chordShares(0, upper, chord).reverse().map(c => [c, true]),
    ...chordShares(0, lower, chord).slice(1).map(c => [c, false])];
  const steps = Array.isArray(rows) ? rows : Array.from({ length: rows }, (_, k) => lerp(from, to, k / (rows - 1)));
  const stations = steps.map(u => surface.at(u));
  builder.grid({ rows: steps.length, cols: ring.length, look, move,
    at: (i, j) => surface.point(stations[i], ring[j][0], ring[j][1]) });
  if (cap) addRib(builder, surface, { u: to, from: 0, to: 1, chord, look, move, out: 1 });
}

// A surface's section filled between two shares of its chord, facing outboard (`out` 1) or inboard (−1).
function addRib(builder, surface, { u, from, to, chord, look, move = null, out }) {
  const station = surface.at(u);
  const shares = chordShares(from, to, chord);
  const face = [out * surface.side * Math.cos(station.cant), 0, out * Math.sin(station.cant)];
  builder.grid({ rows: shares.length, cols: 2, look, move, face,
    at: (i, j) => surface.point(station, shares[i], j === 0) });
}

// A dark seam over a surface: along the span at `c` of the chord and down to the trailing edge at both ends.
function addSeams(builder, surface, { from, to, c, perKnot, chordM = 0.02 }) {
  const steps = spanSteps(surface, from, to, perKnot);
  const stations = steps.map(u => surface.at(u));
  for (const upper of [true, false]) {
    const sign = upper ? 1 : -1;
    const middle = surface.at((from + to) / 2);
    const face = [-sign * surface.side * Math.sin(middle.cant), 0, sign * Math.cos(middle.cant)];
    builder.grid({ rows: steps.length, cols: 2, face, look: { ...LOOK.dark, ao: 0.5 },
      at: (i, j) => surface.point(stations[i], c + (j * chordM) / stations[i].chord, upper, 0.004) });
    for (const u of [from, to]) {
      const shares = chordShares(c, 0.99, 5);
      const step = (0.02 / Math.max(0.5, Math.abs(surface.at(to).x - surface.at(from).x)
        + Math.abs(surface.at(to).z - surface.at(from).z))) * (to - from);
      const ends = [surface.at(u), surface.at(u + step)];
      builder.grid({ rows: shares.length, cols: 2, face, look: { ...LOOK.dark, ao: 0.5 },
        at: (i, j) => surface.point(ends[j], shares[i], upper, 0.004) });
    }
  }
}

// The hinge of a control surface: a point on it and its direction outward, turned so a positive angle lowers the
// trailing edge on both sides (the axis always runs toward +x).
function hingeOf(surface, from, to, c, lift) {
  const [a, b] = [surface.middle(surface.at(from), c, lift), surface.middle(surface.at(to), c, lift)];
  const along = unit(minus(b, a));
  return { pivot: a, axis: along[0] < 0 ? along.map(value => -value) : along };
}

const FLAP_SHROUD = 0.1;

// The section of a flap: its own rounded nose in the wing's bay, then the wing's skin to the trailing edge.
function flapRing(surface, station, from, points) {
  const upper = from + FLAP_SHROUD;
  const ring = chordShares(upper, 1, points).reverse().map(c => surface.point(station, c, true));
  const noses = Math.max(3, Math.round(points / 2));
  for (let k = 1; k <= noses; k += 1) {
    const angle = (Math.PI / 2) * (k / noses);
    const c = upper - (upper - from - 0.008) * Math.sin(angle);
    const [low, high] = [surface.point(station, c, false), surface.point(station, c, true)];
    const share = 0.88 * Math.cos(angle) ** 0.9;
    ring.push(low.map((value, axis) => lerp(value, high[axis], share)));
  }
  ring.push(...chordShares(from + 0.008, 1, points).slice(1).map(c => surface.point(station, c, false)));
  return ring;
}

function* wingParts(air) {
  const { builder, spec, q, parts } = air;
  const perKnot = q.span * (air.type.spanM / 20);
  for (const side of BOTH) {
    const wing = air.wings[side];
    const u = x => wing.u(x);
    // The wing's own skin, open over each flap's bay.
    const flaps = [...spec.flaps].sort((a, b) => a.span[0] - b.span[0]);
    const look = { ...LOOK.wing, ao: air.aoWing };
    let from = 0;
    for (const flap of flaps) {
      const [a, b] = flap.span.map(u);
      const upper = flap.from + FLAP_SHROUD;
      if (a > from) addSkin(builder, wing, { rows: spanSteps(wing, from, a, perKnot), chord: q.chord, look });
      const steps = spanSteps(wing, a, b, perKnot);
      addSkin(builder, wing, { rows: steps, chord: q.chord, look, cut: [flap.from, upper] });
      const stations = steps.map(step => wing.at(step));
      builder.grid({ rows: steps.length, cols: 4, look: { ...LOOK.dark, ao: 0.4 }, face: [0, -1, -0.3], at(i, j) {
        if (j === 0) return wing.point(stations[i], upper, true);
        if (j === 1) return wing.point(stations[i], upper - 0.002, true, -0.012);
        if (j === 2) return wing.point(stations[i], flap.from + 0.03, true, -0.02);
        return wing.point(stations[i], flap.from, false);
      } });
      addRib(builder, wing, { u: a, from: flap.from, to: 1, chord: 6, look: { ...LOOK.wing, ao: 0.6 }, out: 1 });
      addRib(builder, wing, { u: b, from: flap.from, to: 1, chord: 6, look: { ...LOOK.wing, ao: 0.6 }, out: -1 });
      from = b;
    }
    addSkin(builder, wing, { rows: spanSteps(wing, from, 1, perKnot), to: 1, chord: q.chord, look, cap: true });
    yield;
    for (const flap of flaps) {
      const [a, b] = flap.span.map(u);
      const [root, tip] = [wing.at(a), wing.at(b)];
      const hinge = hingeOf(wing, a, b, flap.from + 0.06, -0.12 * (1 - flap.from) * root.chord);
      const aft = unit(minus(wing.middle(root, 1, 0), wing.middle(root, flap.from, 0)));
      const id = parts.chain(`flap ${flap.name} ${nameOf(side)}`, 'flap', 'flap', [
        turn(hinge.pivot, hinge.axis, [[0, 0], [0.35, 0.28 * flap.angleDeg], [1, flap.angleDeg]]),
        slide(plus(aft, [0, 0, -0.12]), [[0, 0], [0.35, 0.65 * flap.travelM], [1, flap.travelM]]),
      ]);
      const gap = (0.012 / Math.max(0.5, tip.x - root.x)) * (b - a);
      const steps = spanSteps(wing, a + gap, b - gap, perKnot);
      const points = Math.max(5, Math.round(q.chord * 0.5));
      const rings = steps.map(step => flapRing(wing, wing.at(step), flap.from, points));
      const flapLook = { ...LOOK.wing, part: id };
      builder.grid({ rows: rings.length, cols: rings[0].length, look: flapLook, at: (i, j) => rings[i][j] });
      for (const [ring, out] of [[rings[0], -1], [rings[rings.length - 1], 1]]) {
        const middle = ring.reduce((sum, point) => plus(sum, point, 1 / ring.length), [0, 0, 0]);
        builder.grid({ rows: 2, cols: ring.length, look: flapLook, face: [out * side, 0, 0],
          at: (i, j) => (i === 0 ? ring[j] : middle) });
      }
      // The flap tracks' fairings under this flap: the front half on the wing, the back half with the flap.
      for (const x of spec.tracks.filter(value => value > flap.span[0] && value < flap.span[1])) {
        const station = wing.at(u(x));
        const size = 0.036 * station.chord + 0.05;
        const at = c => {
          const [px, py, pz] = wing.point(station, Math.min(c, 0.995), false, 0.35 * size);
          return [px, py - Math.max(0, c - 0.995) * station.chord, pz];
        };
        const canoe = (shares, radii, lookOf) => addTube(builder, { points: shares.map(at), radius: radii.map(r => r * size),
          segments: Math.max(8, q.tube), look: lookOf });
        canoe([0.4, 0.46, 0.54, 0.63, flap.from], [0.05, 0.5, 0.82, 0.98, 1], { ...LOOK.wing, ao: 0.85 });
        canoe([flap.from + 0.005, 0.84, 0.95, 1.05, 1.12], [1, 0.93, 0.72, 0.4, 0.04], { ...LOOK.wing, part: id, ao: 0.85 });
      }
    }
    yield;
    // The slats: a shell round the leading edge, a few millimetres off the wing, that slides ahead and droops.
    spec.slats.forEach((span, index) => {
      const [a, b] = span.map(u);
      const [root, tip] = [wing.at(a), wing.at(b)];
      const lead = unit(minus(wing.middle(tip, 0), wing.middle(root, 0)));
      const ahead = unit([side * Math.abs(lead[1]), Math.abs(lead[0]), 0]);
      const hinge = hingeOf(wing, a, b, 0.05, -0.05 * root.chord);
      const travel = 0.055 * (root.chord + tip.chord) / 2;
      const id = parts.chain(`slat ${index === 0 ? 'interior' : 'exterior'} ${nameOf(side)}`, 'slat', 'flap', [
        turn(hinge.pivot, hinge.axis, [[0, 0], [0.3, -13], [1, -24]]),
        slide([ahead[0], ahead[1], -0.42], [[0, 0], [0.3, 0.8 * travel], [1, travel]]),
      ]);
      const steps = spanSteps(wing, a, b, perKnot);
      const n = Math.max(5, Math.round(q.chord * 0.6));
      const outer = [...chordShares(0, 0.13, n).reverse().map(c => [c, true]), ...chordShares(0, 0.045, 3).slice(1).map(c => [c, false])];
      const stations = steps.map(step => wing.at(step));
      const cols = [...outer.map(point => [...point, 0.007]), ...[...outer].reverse().map(point => [...point, -0.02])];
      builder.grid({ rows: steps.length, cols: cols.length, wrap: true, look: { ...LOOK.wing, part: id },
        at: (i, j) => wing.point(stations[i], ...cols[j]) });
    });
    // The spoilers: plates on the upper skin ahead of the flaps, hinged at their front edge.
    for (const group of spec.spoilers) {
      const [a, b] = group.span.map(u);
      const flap = flaps.find(item => item.span[0] <= group.span[0] && item.span[1] >= group.span[1]) ?? flaps[flaps.length - 1];
      const aft = flap.from + FLAP_SHROUD - 0.004;
      const fore = aft - 0.13;
      const first = wing.point(wing.at(a), fore, true, 0.006);
      const last = wing.point(wing.at(b), fore, true, 0.006);
      const along = unit(minus(last, first));
      const id = parts.chain(`spoilers ${group.name} ${nameOf(side)}`, 'spoiler', 'spoiler', [
        turn(first, along[0] < 0 ? along.map(value => -value) : along, [[0, 0], [1, -48]])]);
      for (let k = 0; k < group.count; k += 1) {
        const gap = 0.03 * (b - a) / group.count;
        const ends = [lerp(a, b, k / group.count) + gap / 2, lerp(a, b, (k + 1) / group.count) - gap / 2];
        const stations = [0, 0.5, 1].map(t => wing.at(lerp(...ends, t)));
        const n = q.lines ? 5 : 2;
        builder.grid({ rows: 3, cols: n + 1, face: [0, 0, 1], look: { ...LOOK.wing, part: id },
          at: (i, j) => wing.point(stations[i], lerp(fore, aft, j / n), true, 0.006) });
      }
    }
    if (q.lines) {
      for (const span of spec.ailerons) addSeams(builder, wing, { from: u(span[0]), to: u(span[1]), c: 0.75, perKnot });
    }
    yield;
  }
}

function* tailParts(air) {
  const { builder, spec, q, fin } = air;
  const perKnot = q.span * 1.2;
  for (const side of BOTH) {
    const stab = createSurface({ stations: spec.stab, noseY: air.noseY, side });
    addSkin(builder, stab, { rows: spanSteps(stab, 0, 1, perKnot), to: 1, chord: q.chord, look: LOOK.stab, cap: true });
    if (q.lines) {
      addSeams(builder, stab, { from: stab.u(spec.elevator[0]), to: stab.u(spec.elevator[1]), c: 0.7, perKnot });
    }
    for (const { zone, stations } of spec.finlets ?? []) {
      const finlet = createSurface({ stations, noseY: air.noseY, side });
      addSkin(builder, finlet, { from: 0, to: 1, rows: 3, chord: Math.max(5, Math.round(q.chord / 2)), cap: true,
        look: { zone: ZONE_HINT[zone] } });
    }
  }
  yield;
  addSkin(builder, fin, { rows: spanSteps(fin, 0, 1, perKnot), to: 1, chord: q.chord, look: LOOK.fin, cap: true });
  if (q.lines) addSeams(builder, fin, { from: fin.u(spec.rudder[0], 'z'), to: fin.u(spec.rudder[1], 'z'), c: 0.72, perKnot });
  if (spec.bullet) {
    const { z, s: [from, to], radius } = spec.bullet;
    const shares = [0, 0.03, 0.1, 0.22, 0.4, 0.62, 0.82, 1];
    const radii = [0.02, 0.38, 0.68, 0.92, 1, 0.86, 0.5, 0.06];
    addLathe(builder, { profile: shares.map((share, i) => [radii[i] * radius, -share * (to - from)]), centre: [0, air.noseY - from, z],
      segments: Math.max(10, q.tube), look: LOOK.stab });
  }
  yield;
}

// --------------------------------------------------------------------------------------------------------- engines

// A fan's blades: twisted sheets from the hub to the tip, their leading edges ahead and toward their turn.
function addBlades(builder, { centre, count, hub, tip, chordAt, pitchAt, rows, cols, look, thick = null }) {
  for (let k = 0; k < count; k += 1) {
    const angle = (2 * Math.PI * k) / count;
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const place = (r, tangent, axial) => [centre[0] + r * sin + tangent * cos, centre[1] + axial, centre[2] + r * cos - tangent * sin];
    const section = i => {
      const share = i / (rows - 1);
      const pitch = radians(pitchAt(share));
      return { share, r: lerp(hub, tip, share), chord: chordAt(share), c: Math.cos(pitch), s: Math.sin(pitch) };
    };
    const cut = Array.from({ length: rows }, (_, i) => section(i));
    if (thick === null) {
      builder.grid({ rows, cols, look, face: [0, 1, 0], at(i, j) {
        const { r, chord, c, s } = cut[i];
        const along = (0.5 - j / (cols - 1)) * chord;
        return place(r, along * c, along * s);
      } });
      continue;
    }
    // A propeller's blade has a thickness: an airfoil round its chord.
    builder.grid({ rows, cols: 2 * cols, wrap: true, look, at(i, j) {
      const { share, r, chord, c, s } = cut[i];
      const turnAt = (Math.PI * j) / cols;
      const along = 0.5 * Math.cos(turnAt) * chord;
      const off = 0.5 * thick(share) * chord * Math.sin(turnAt);
      return place(r, along * c - off * s, along * s + off * c);
    } });
  }
}

function* turbofanParts(air) {
  const { builder, spec, q, parts, noseY } = air;
  const engine = spec.turbofan;
  const { radius: R, cowlM: L, sleeveM, slideM } = engine;
  const cut = L - sleeveM;
  // The cowl's outer radius along it, from the highlight of the lip to the fan's nozzle.
  const outer = d => {
    const share = d / L;
    if (share < 0.32) return R * (0.87 + 0.13 * Math.sin((Math.PI / 2) * Math.min(1, (share / 0.32) ** 0.55)));
    return R * (1 - 0.2 * ((share - 0.32) / 0.68) ** 1.9);
  };
  const steps = (from, to, count) => Array.from({ length: count + 1 }, (_, k) => lerp(from, to, k / count));
  const fanAt = 0.62 * R;
  const count = q.lines ? 1 : 0.5;
  for (const side of BOTH) {
    const centre = [side * engine.x, noseY - engine.s, engine.z];
    const lathe = (profile, look, extra = {}) => addLathe(builder, { profile: profile.map(([r, d]) => [r, -d]), centre,
      segments: q.lathe, look, ...extra });
    const lipM = 0.16 * R;
    // The lip, bare metal, folded into the intake; the intake's duct; the cowl; the thrust reverser's sleeve.
    lathe([[0.82 * R, lipM], [0.825 * R, 0.07 * R], [0.845 * R, 0.015 * R], [0.87 * R, 0], ...steps(0.012 * R, lipM, 4)
      .map(d => [outer(d), d])], LOOK.metal, { face: null });
    lathe([[0.82 * R, lipM], [0.835 * R, 0.35 * R], [0.85 * R, fanAt], [0.85 * R, fanAt + 0.3 * R]], { ...LOOK.metal, ao: 0.35 });
    lathe(steps(lipM, cut, Math.round(12 * count) + 2).map(d => [outer(d), d]), LOOK.engine);
    const reverser = parts.chain(`reversa ${nameOf(side)}`, 'reverser', 'reverser', [slide([0, -1, 0], [[0, 0], [1, slideM]])]);
    lathe([...steps(cut, L, Math.round(8 * count) + 2).map(d => [outer(d), d]), [outer(L) - 0.03, L - 0.01], [0.86 * outer(cut), L - 0.55 * sleeveM],
      [0.88 * outer(cut), cut + 0.02]], { ...LOOK.engine, part: reverser });
    // The cascades the sleeve uncovers, and the fan's dark nozzle.
    lathe([[0.95 * outer(cut), cut - 0.03], [0.93 * outer(cut + slideM), cut + slideM + 0.12], [0.6 * R, cut + slideM + 0.16]],
      { ...LOOK.dark, ao: 0.7 });
    yield;
    const [coreFront, coreBack, coreM] = engine.core;
    lathe([[0.55 * coreFront, cut - 0.1], [coreFront * 0.97, cut + 0.1], [coreFront, L - 0.2], [lerp(coreFront, coreBack, 0.35), L + 0.45 * coreM],
      [coreBack, L + coreM], [0.92 * coreBack, L + coreM - 0.02], [0.9 * coreBack, L + 0.7 * coreM]], LOOK.metal);
    lathe([[0.9 * coreBack, L + 0.7 * coreM], [0.66 * coreBack, L + 0.72 * coreM], [0.6 * coreBack, L + coreM - 0.05],
      [0.34 * coreBack, L + coreM + 0.5 * engine.plugM], [0.05 * coreBack, L + coreM + engine.plugM], [0, L + coreM + engine.plugM]],
    { ...LOOK.fan, ao: 0.8 });
    // The fan: its blades and its spinner turn; a dark disc behind them.
    const blades = q.lines ? engine.blades : engine.bladesLow;
    const hub = [centre[0], centre[1] - fanAt, centre[2]];
    const fan = parts.spin(`fan ${nameOf(side)}`, 'fan', hub, blades);
    const chord = ((2 * Math.PI * 0.55 * R) / blades) * 1.35;
    addBlades(builder, { centre: hub, count: blades, hub: 0.24 * R, tip: 0.84 * R, rows: q.blade + 1, cols: q.lines ? 4 : 2,
      chordAt: share => chord * (0.75 + 0.45 * share), pitchAt: share => 62 - 30 * share, look: { ...LOOK.fan, part: fan, ao: 0.75 } });
    addLathe(builder, { profile: [[0.27 * R, -0.05 * R], [0.255 * R, 0.08 * R], [0.2 * R, 0.24 * R], [0.11 * R, 0.37 * R],
      [0.035 * R, 0.43 * R], [0, 0.44 * R]], centre: hub, segments: Math.max(16, q.lathe / 2), look: { ...LOOK.metal, part: fan, ao: 0.8 } });
    addDisc(builder, { radius: 0.85 * R, centre: [hub[0], hub[1] - 0.16 * R, hub[2]], segments: q.lathe, face: [0, 1, 0],
      look: { ...LOOK.dark, ao: 0.25 } });
    // The pylon: sections up from the nacelle into the wing, or out from the fuselage into the pod.
    const n = Math.max(6, Math.round(q.chord * 0.6));
    const ring = [...chordShares(0, 1, n).reverse().map(c => [c, 1]), ...chordShares(0, 1, n).slice(1).map(c => [c, -1])];
    const across = createSurface({ noseY, stations: [{ x: 0, z: 0, s: 0, chord: 1, thick: 0.1 }, { x: 1, z: 0, s: 0, chord: 1, thick: 0.1 }] });
    const half = c => across.thicknessAt(across.at(0), c) * 5 * engine.pylonM;
    builder.grid({ rows: engine.pylon.length, cols: ring.length, look: { ...LOOK.pylon, ao: 0.85 }, at(i, j) {
      const [out, from, to] = engine.pylon[i];
      const [c, way] = ring[j];
      const y = noseY - lerp(from, to, c);
      return engine.mount === 'wing' ? [centre[0] + way * half(c), y, engine.z + out] : [side * out, y, engine.z + way * half(c)];
    } });
    yield;
  }
}

function* propellerParts(air) {
  const { builder, spec, q, parts, noseY } = air;
  const engine = spec.propeller;
  for (const side of BOTH) {
    const nacelle = air.nacelles[side];
    const x0 = side * engine.x;
    const rows = bodyRows(nacelle.first, [[nacelle.first, nacelle.last, Math.round(26 * q.rows)]]);
    const sections = rows.map(s => nacelle.section(s));
    const cols = Math.round(q.around * 0.6);
    builder.grid({ rows: rows.length, cols, wrap: true, look: LOOK.engine, at: (i, j) => nacelle.point(sections[i], (2 * Math.PI * j) / cols) });
    // The cowl's face behind the spinner.
    builder.grid({ rows: 2, cols, wrap: true, face: [0, 1, 0], look: { ...LOOK.dark, ao: 0.5 },
      at: (i, j) => (i === 0 ? nacelle.point(sections[0], (2 * Math.PI * j) / cols) : [x0, noseY - rows[0] - 0.02, engine.z]) });
    // The chin's intake: a lip with its dark mouth.
    const { s, z, half, tall } = engine.intake;
    const chin = createBody({ noseY, x0, power: 2.6, stations: [[s, z + tall, z - tall, z, half],
      [s + 0.03, z + 1.25 * tall, z - 1.25 * tall, z, 1.12 * half], [s + 0.3, z + 1.2 * tall, z - 1.5 * tall, z, 1.2 * half],
      [s + 1.1, z + tall, z - 1.2 * tall, z, half], [s + 1.7, z + 0.6 * tall, z - 0.3 * tall, z, 0.3 * half]] });
    const cuts = [s, s + 0.01, s + 0.03, s + 0.12, s + 0.3, s + 0.7, s + 1.1, s + 1.7].map(value => chin.section(value));
    const chinCols = Math.max(14, Math.round(cols / 2));
    builder.grid({ rows: cuts.length, cols: chinCols, wrap: true, look: LOOK.engine, at: (i, j) => chin.point(cuts[i], (2 * Math.PI * j) / chinCols) });
    builder.grid({ rows: 2, cols: chinCols, wrap: true, face: [0, 1, 0], look: { ...LOOK.dark, ao: 0.3 }, at(i, j) {
      return i === 0 ? chin.point(cuts[0], (2 * Math.PI * j) / chinCols) : [x0, noseY - s - 0.03, z];
    } });
    // The exhaust stubs of the PT6A, one a side, bent aft.
    for (const way of BOTH) {
      const section = nacelle.section(engine.exhaustS);
      const [ex, , ez] = nacelle.point(section, way * 1.62);
      const y = noseY - engine.exhaustS;
      const stub = [[ex - 0.08 * way, y, ez], [ex + 0.05 * way, y - 0.01, ez], [ex + 0.13 * way, y - 0.08, ez + 0.01],
        [ex + 0.17 * way, y - 0.22, ez + 0.02], [ex + 0.18 * way, y - 0.4, ez + 0.03]];
      addTube(builder, { points: stub, radius: [0.1, 0.1, 0.095, 0.085, 0.08], segments: Math.max(8, q.tube), look: LOOK.metal, capped: false });
      addDisc(builder, { radius: 0.078, centre: plus(stub[4], [0, 0.03, 0]), segments: Math.max(8, q.tube), face: [0, -1, 0],
        look: { ...LOOK.dark, ao: 0.3 } });
    }
    yield;
    // The propeller: four blades with their pale tips, on a polished spinner.
    const hub = [x0, noseY - engine.s, engine.z];
    const id = parts.spin(`hélice ${nameOf(side)}`, 'propeller', hub, engine.blades);
    const [tipS, spinnerR] = engine.spinner;
    const nose = engine.s - tipS;
    addLathe(builder, { profile: [[spinnerR, -0.11], [spinnerR * 1.02, -0.02], [spinnerR * 0.93, 0.35 * nose], [spinnerR * 0.68, 0.68 * nose],
      [spinnerR * 0.32, 0.92 * nose], [0, nose]], centre: hub, segments: Math.max(18, q.lathe / 2), look: { ...LOOK.metal, part: id } });
    const shape = {
      centre: hub, count: engine.blades, cols: q.lines ? 7 : 3, pitchAt: share => 62 - 38 * share ** 0.7,
      thick: share => lerp(0.34, 0.07, Math.min(1, share * 1.5)),
    };
    const chordAt = share => engine.chordM * (0.42 + 1.5 * share - 0.98 * share ** 2 - 0.5 * share ** 8);
    const split = 0.9;
    addBlades(builder, { ...shape, hub: 0.12, tip: lerp(0.12, engine.radius, split), rows: 2 * q.blade + 2, chordAt: share => chordAt(share * split),
      pitchAt: share => shape.pitchAt(share * split), thick: share => shape.thick(share * split), look: { ...LOOK.dark, part: id } });
    addBlades(builder, { ...shape, hub: lerp(0.12, engine.radius, split), tip: engine.radius, rows: 3,
      chordAt: share => chordAt(split + (1 - split) * share), pitchAt: share => shape.pitchAt(split + (1 - split) * share),
      thick: () => 0.07, look: { ...LOOK.wing, part: id } });
    yield;
  }
}

// ------------------------------------------------------------------------------------------------------------ gear

const TYRE = Object.freeze([[0.62, -0.42], [0.8, -0.5], [0.93, -0.46], [0.985, -0.3], [1, -0.12], [1, 0.12], [0.985, 0.3], [0.93, 0.46],
  [0.8, 0.5], [0.62, 0.42]]);

function addWheel(builder, { x, y, z, radius, width, q, part, move = null }) {
  const profile = q.lines ? TYRE : TYRE.filter((_, i) => i !== 1 && i !== 8 && i !== 4 && i !== 5).concat();
  addLathe(builder, { profile: profile.map(([r, along]) => [r * radius, along * width]), centre: [x, y, z], axis: 'x', segments: q.wheel,
    look: { ...LOOK.tyre, part }, move });
  for (const way of BOTH) {
    addLathe(builder, { profile: [[0.63 * radius, 0.41 * way * width], [0.56 * radius, 0.33 * way * width], [0.3 * radius, 0.3 * way * width],
      [0.2 * radius, 0.44 * way * width], [0, 0.45 * way * width]], centre: [x, y, z], axis: 'x', segments: q.wheel, face: [way, 0, 0],
    look: { ...LOOK.gear, part, ao: 0.85 }, move });
  }
}

const legKeys = angle => [[LEG_FROM, angle], [LEG_TO, 0]];
const DOOR_KEYS = angle => [[0, 0], [LEG_FROM, angle], [LEG_TO, angle], [1, 0]];
const OPEN_DOOR_KEYS = angle => [[0, -angle], [LEG_FROM, 0]];

/**
 * The stay of a leg, as two telescoping tubes that keep joining the airframe at `top` with the leg at `low` while the leg
 * turns by `angle` degrees about `pivot` along `axis`: each its own part, keyed exactly at a dozen places of the travel.
 */
function addStay(air, { name, top, low, pivot, axis, angle, radius }) {
  const { builder, q, parts } = air;
  const rest = minus(low, top);
  const restM = Math.hypot(...rest);
  const along = unit(rest);
  const normal = unit(axis);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a.reduce((sum, value, k) => sum + value * b[k], 0);
  const swings = [];
  const slides = [];
  const samples = 13;
  let last = 0;
  for (let k = 0; k <= samples; k += 1) {
    // From down (t 1) to up, so each swing goes on from the one before.
    const t = lerp(LEG_TO, LEG_FROM, k / samples);
    const moved = minus(transformPoint(chainMatrixAt([turn(pivot, axis, legKeys(angle))], t), low), top);
    let swing = (Math.atan2(dot(cross(along, moved), normal), dot(along, moved)) * 180) / Math.PI;
    while (swing - last > 180) swing -= 360;
    while (swing - last < -180) swing += 360;
    last = swing;
    swings.unshift([t, k === 0 ? 0 : swing]);
    slides.unshift([t, k === 0 ? 0 : Math.hypot(...moved) - restM]);
  }
  const swingStep = turn(top, axis, swings);
  const cylinder = parts.chain(`${name}, cilindro`, 'gear-leg', 'gear', [swingStep]);
  const rod = parts.chain(`${name}, vástago`, 'gear-leg', 'gear', [slide(along, slides), swingStep]);
  addTube(builder, { points: [top, plus(top, along, 0.56 * restM)], radius, segments: q.tube, look: { ...LOOK.gear, part: cylinder } });
  addTube(builder, { points: [plus(top, along, 0.46 * restM), low], radius: 0.62 * radius, segments: q.tube, look: { ...LOOK.metal, part: rod } });
}

// A leg: its shock absorber and piston, its torque links, its axles with their wheels, turned about `axis` to go up.
function addLeg(air, { name, x, spec: leg, axis, angle, stay }) {
  const { builder, q, parts, noseY } = air;
  const pivot = [x, noseY - leg.s, leg.pivotZ];
  const id = parts.chain(name, 'gear-leg', 'gear', [turn(pivot, axis, legKeys(angle))]);
  const r = leg.wheelM;
  const h = leg.pivotZ - r;
  const y = noseY - leg.s;
  const wheelY = y - (leg.trailingM ?? 0);
  const look = surface => ({ ...LOOK[surface], part: id });
  const tube = (points, radius, surface = 'gear', segments = q.tube) => addTube(builder, { points, radius, segments, look: look(surface) });
  if (leg.trailingM) {
    // A trailing arm: the leg ends ahead of the wheels, an arm runs aft to the axle and a shock absorber holds it.
    const knee = r + 0.22 * h;
    tube([[x, y, leg.pivotZ], [x, y, knee]], leg.strutM);
    tube([[x, y, knee + 0.02], [x, wheelY, r]], 0.8 * leg.strutM);
    tube([[x, y - 0.5 * leg.strutM, leg.pivotZ - 0.14 * h], [x, lerp(y, wheelY, 0.6), lerp(knee, r, 0.6)]], 0.55 * leg.strutM, 'metal');
  } else {
    const split = r + 0.42 * h;
    tube([[x, y, leg.pivotZ], [x, y, split]], leg.strutM);
    tube([[x, y, split + 0.02], [x, y, split - 0.03]], 1.18 * leg.strutM);
    tube([[x, y, split], [x, y, r]], 0.66 * leg.strutM, 'metal');
    const back = 2.4 * leg.strutM;
    tube([[x, y - 0.7 * leg.strutM, split + 0.02], [x, y - back, (split + r) / 2 + 0.06 * h], [x, y - 0.5 * leg.strutM, r + 0.12 * h]], 0.28 * leg.strutM);
  }
  const rows = leg.along ?? [0];
  if (rows.length > 1) {
    // The bogie's beam and its brake rods.
    tube([[x, y + rows[1] + 0.12, r], [x, y + rows[0] - 0.12, r]], 0.75 * leg.strutM);
    for (const way of BOTH) tube([[x + 0.24 * way, y + rows[1], 0.62 * r], [x + 0.24 * way, y + rows[0], 0.62 * r]], 0.035);
  }
  for (const row of rows) {
    const reach = Math.max(...leg.across.map(Math.abs));
    if (reach > 0) tube([[x - reach, wheelY + row, r], [x + reach, wheelY + row, r]], 0.42 * leg.strutM);
    for (const across of leg.across) {
      addWheel(builder, { x: x + across, y: wheelY + row, z: r, radius: r, width: leg.widthM, q, part: id });
    }
    if (reach === 0) {
      // A single wheel stands in a fork.
      for (const way of BOTH) {
        const out = x + way * (0.62 * leg.widthM);
        tube([[x, y, r + 0.32 * h], [out, y, r + 0.24 * h], [out, y, r]], 0.55 * leg.strutM);
      }
    }
  }
  addStay(air, { name: `montante ${name}`, pivot, axis, angle, radius: 0.55 * leg.strutM, ...stay({ pivot, h, r }) });
  return { id, pivot, r, h };
}

// A pair of doors under a body between `from` and `to`, hinged at their outer edges `half` metres from its middle, over a
// dark bay: closed with the gear down, or left open (`open`). The bay's roof sinks into the body while they are shut.
function addDoors(air, { name, body, s: [from, to], half, open, angle = 86, look = LOOK.body }) {
  const { builder, q, parts } = air;
  const n = Math.max(3, Math.round(q.patch * 0.8));
  const sections = Array.from({ length: n + 1 }, (_, k) => body.section(lerp(from, to, k / n)));
  const skin = (i, x, offset) => {
    const section = sections[i];
    return body.point(section, Math.PI - Math.asin(clamp(x / section.half, -1, 1)), offset);
  };
  for (const side of BOTH) {
    const [a, b] = [skin(0, side * half, 0.012), skin(n, side * half, 0.012)];
    const axis = unit(minus(b, a));
    // Which way lowers the door's inner edge.
    const inner = skin(0, 0, 0.012);
    const sign = poser([turn(a, axis, [[0, 0], [1, 10]])], 1)(inner)[2] < inner[2] ? 1 : -1;
    const swing = sign * angle;
    const id = parts.chain(`compuerta ${name} ${nameOf(side)}`, 'gear-door', 'gear',
      [turn(a, axis, open ? OPEN_DOOR_KEYS(swing) : DOOR_KEYS(swing))]);
    builder.grid({ rows: n + 1, cols: n + 1, face: [0, 0, -1], look: { ...look, part: id, ao: open ? 0.85 : 1 },
      move: open ? poser([turn(a, axis, [[0, 0], [1, swing]])], 1) : null,
      at: (i, j) => skin(i, side * lerp(0.004, half, j / n), 0.012) });
  }
  addBay(air, { name, open, at: (i, j) => skin(i, lerp(-half, half, j / n), open ? 0.005 : -0.18), rows: n + 1, cols: n + 1 });
}

// A bay's dark mouth: just under the doors while they are open, 18 cm inside the skin while they are shut.
function addBay(air, { name, open, at, rows, cols }) {
  const id = air.parts.chain(`pozo ${name}`, 'other', 'gear', [slide([0, 0, -1], open ? [[0, -0.185], [0.02, 0]]
    : [[0, 0], [0.02, 0.185], [0.98, 0.185], [1, 0]])]);
  air.builder.grid({ rows, cols, face: [0, 0, -1], look: { ...LOOK.dark, part: id, ao: 0.2 }, at });
}

function* gearParts(air) {
  const { builder, spec, body } = air;
  const { nose, main } = spec.gear;
  const ahead = nose.retractDeg > 0 ? 1 : -1;
  // The nose leg swings ahead (or aft) about the span.
  air.noseLeg = addLeg(air, { name: 'tren de morro', x: 0, spec: nose, axis: [1, 0, 0], angle: nose.retractDeg,
    stay: ({ pivot, h, r }) => ({ top: plus(pivot, [0, ahead * 0.32 * h, 0.05]), low: [0, pivot[1], r + 0.42 * h] }) });
  const [from, to] = nose.bay;
  if (nose.openFrom > from) addDoors(air, { name: 'de morro delantera', body, s: [from, nose.openFrom - 0.02], half: nose.bayHalf, open: false });
  addDoors(air, { name: 'de morro trasera', body, s: [nose.openFrom, to], half: nose.bayHalf, open: true });
  yield;
  for (const side of BOTH) {
    const x = side * main.x;
    const forward = main.forward === true;
    const axis = forward ? [1, 0, 0] : [0, 1, 0];
    const angle = forward ? main.retractDeg : side * main.retractDeg;
    const leg = addLeg(air, { name: `tren principal ${nameOf(side)}`, x, spec: main, axis, angle, stay({ pivot, h, r }) {
      const toward = forward ? [0, 0.34 * h, 0.02] : [-side * 0.34 * h, 0, 0.02];
      return { top: plus(pivot, toward), low: [x, pivot[1], r + 0.46 * h] };
    } });
    if (main.legDoor) {
      // The door the leg carries: it closes the leg's slot in the wing once up.
      const { x: out, z: [low, high], half } = main.legDoor;
      const plate = side * (main.x + out);
      addBox(builder, { from: [Math.min(plate, plate + 0.03 * side), leg.pivot[1] - half, low],
        to: [Math.max(plate, plate + 0.03 * side), leg.pivot[1] + half, high], look: { ...LOOK.belly, part: leg.id } });
      addTube(builder, { points: [[x, leg.pivot[1], lerp(low, high, 0.7)], [plate, leg.pivot[1], lerp(low, high, 0.7)]],
        radius: 0.35 * main.strutM, segments: 6, look: { ...LOOK.gear, part: leg.id } });
    }
    if (main.door.x) addBellyDoor(air, { side, door: main.door });
    else addDoors(air, { name: `principal ${nameOf(side)}`, body: air.nacelles[side], s: main.door.s, half: main.door.half, open: true, look: LOOK.engine });
    yield;
  }
}

// The door of a main gear's bay in the belly's fairing, hinged beside the keel: open only while the gear travels.
function addBellyDoor(air, { side, door }) {
  const { builder, q, parts, fairing } = air;
  const n = Math.max(4, q.patch);
  const [near, far] = door.x;
  const sections = Array.from({ length: n + 1 }, (_, k) => fairing.section(lerp(...door.s, k / n)));
  const skin = (i, x, offset) => {
    const section = sections[i];
    // The superellipse's angle whose skin stands at x.
    const share = clamp(x / section.half, -1, 1);
    const angle = Math.asin(Math.sign(share) * Math.abs(share) ** (air.spec.fairingPower / 2));
    return fairing.point(section, Math.PI - angle, offset);
  };
  const [a, b] = [skin(0, side * near, 0.012), skin(n, side * near, 0.012)];
  const axis = unit(minus(b, a));
  const outer = skin(0, side * far, 0.012);
  const sign = poser([turn(a, axis, [[0, 0], [1, 10]])], 1)(outer)[2] < outer[2] ? 1 : -1;
  const id = parts.chain(`compuerta principal ${nameOf(side)}`, 'gear-door', 'gear', [turn(a, axis, DOOR_KEYS(sign * door.angleDeg))]);
  builder.grid({ rows: n + 1, cols: n + 1, face: [0, 0, -1], look: { ...LOOK.belly, part: id },
    at: (i, j) => skin(i, side * lerp(near, far, j / n), 0.012) });
  addBay(air, { name: `principal ${nameOf(side)}`, open: false, rows: n + 1, cols: n + 1,
    at: (i, j) => skin(i, side * lerp(near, far, j / n), -0.18) });
}

// ---------------------------------------------------------------------------------------------------------- lights

function lightList(air) {
  const { builder, spec, q, body, noseY } = air;
  const lights = [];
  const add = (kind, pos, { dir = null, coneDeg = null, part = 0 } = {}) => lights.push({ kind, pos,
    ...(dir === null ? {} : { dir: unit(dir) }), ...(coneDeg === null ? {} : { coneDeg }), part });
  const dome = (centre, radius, up) => addLathe(builder, { segments: Math.max(8, q.tube), look: LOOK.lens, centre: [0, 0, 0],
    profile: [[radius, 0], [0.9 * radius, 0.45 * radius], [0.5 * radius, 0.85 * radius], [0, radius]],
    move: ([x, y, z]) => [centre[0] + x, centre[1] - z, centre[2] + up * y] });
  for (const side of BOTH) {
    const wing = air.wings[side];
    const hand = side > 0 ? 'right' : 'left';
    // The navigation light in the wingtip's leading edge, the strobe behind it.
    const tipU = Math.min(1, wing.u(spec.wing[Math.max(1, spec.wing.length - 3)].x));
    const tip = wing.at(tipU);
    const lens = [0.05, 0].map(back => wing.at(clamp(tipU - back, 0, 1)));
    builder.grid({ rows: 2, cols: 5, face: [0, 1, 0], look: LOOK.lens,
      at: (i, j) => wing.point(lens[i], [0.03, 0.008, 0, 0.008, 0.03][j], j < 2, 0.006) });
    add(`nav-${hand}`, plus(wing.middle(tip, 0), [0.03 * side, 0.03, 0]));
    add(`strobe-${hand}`, plus(wing.middle(tip, 0.92), [0.04 * side, 0, 0.02]));
    // The landing lights behind their glass in the leading edge.
    const [from, to] = spec.lights.landing.map(x => wing.at(wing.u(x)));
    builder.grid({ rows: 2, cols: 7, face: [0, 1, 0], look: LOOK.lens,
      at: (i, j) => wing.point(i === 0 ? from : to, [0.03, 0.012, 0.003, 0, 0.003, 0.012, 0.03][j], j < 3, 0.012) });
    const middle = wing.middle(wing.at(wing.u((spec.lights.landing[0] + spec.lights.landing[1]) / 2)), 0);
    add(`landing-${hand}`, plus(middle, [0, 0.04, 0]), { dir: [0, 1, -0.07], coneDeg: 24 });
    if (spec.lights.logo !== null) {
      const stab = createSurface({ stations: spec.stab, noseY, side });
      const [x, c] = spec.lights.logo;
      const pos = stab.point(stab.at(stab.u(x)), c, true, 0.04);
      const mark = air.frame.fin;
      add(`logo-${hand}`, pos, { dir: minus([0, mark.markYM, mark.markZM], pos), coneDeg: 60 });
    }
    if (spec.lights.wingLight !== null) {
      const [s, z] = spec.lights.wingLight;
      const section = body.section(s);
      const pos = body.point(section, side * body.heightAngle(section, z), 0.02);
      add(`wing-${hand}`, pos, { dir: minus(wing.middle(wing.at(0.6), 0), pos), coneDeg: 40 });
    }
  }
  const last = spec.body[spec.body.length - 1];
  const tail = spec.lights.tailTop ? [0, noseY - spec.bullet.s[1] - 0.02, spec.bullet.z] : [0, noseY - last[0] - 0.05, last[1] + 0.05];
  add('nav-tail', tail);
  add('strobe-tail', plus(tail, [0, 0, -0.12]));
  const [top, bottom] = spec.lights.beaconS;
  const size = 0.03 * body.section(top).half + 0.03;
  const crown = [0, noseY - top, body.section(top).top - 0.01];
  dome(crown, size, 1);
  add('beacon-top', plus(crown, [0, 0, size + 0.02]));
  const inFairing = air.fairing !== null && bottom > air.fairing.first && bottom < air.fairing.last;
  const keel = [0, noseY - bottom, Math.min(body.section(bottom).bottom, inFairing ? air.fairing.section(bottom).bottom : Infinity) + 0.01];
  dome(keel, size, -1);
  add('beacon-bottom', plus(keel, [0, 0, -size - 0.02]));
  // The taxi light on the nose leg, which it goes up with.
  const { id, pivot, r, h } = air.noseLeg;
  const lamp = [0, pivot[1] + 1.6 * spec.gear.nose.strutM + 0.03, r + 0.52 * h];
  addLathe(builder, { profile: [[0.6, -0.8], [1, -0.1], [1, 0], [0.7, 0.12], [0, 0.18]].map(([a, b]) => [a * 0.09, b * 0.09]), centre: lamp,
    segments: Math.max(10, q.tube), look: { ...LOOK.lens, part: id } });
  add('taxi', plus(lamp, [0, 0.03, 0]), { dir: [0, 1, -0.05], coneDeg: 60, part: id });
  return lights;
}

// ----------------------------------------------------------------------------------------------------------- frame

// The livery's frame (liveryMaterial.js: liveryFrame's shape) from the measures themselves instead of cuts of the mesh.
function frameOf({ type, spec, fin, noseY }) {
  const L = type.lengthM;
  const widest = spec.body.reduce((best, station) => (station[4] > best[4] ? station : best));
  const radius = (widest[1] - widest[2]) / 2;
  const axisZ = (widest[1] + widest[2]) / 2;
  const rootZ = axisZ + LIVERY_BANDS.finC * radius;
  const topZ = spec.fin[spec.fin.length - 1].z;
  const height = topZ - rootZ;
  const chordAt = z => {
    const { s, chord } = fin.at(fin.u(z, 'z'));
    return [noseY - s - chord, noseY - s];
  };
  const root = chordAt(rootZ + 0.12 * height);
  // Under a T-tail the mark ends below the tailplane's root.
  const [tail] = spec.stab;
  const mark = finMark(chordAt, root, rootZ, height, spec.bullet ? tail.z - 0.6 * tail.thick * tail.chord : Infinity);
  const engine = spec.turbofan ?? spec.propeller;
  const [front, back] = spec.turbofan ? [engine.s, engine.s + engine.cowlM + engine.core[2]]
    : [engine.nacelle[0][0], engine.nacelle[engine.nacelle.length - 1][0]];
  const radiusM = spec.turbofan ? engine.radius : 0.55;
  const engines = [{ x: engine.x, z: engine.z, reachM: 2 * LIVERY_BANDS.engineReach * radiusM, y0M: noseY - back, y1M: noseY - front }];
  return {
    halfLengthM: L / 2, yMinM: -L / 2, axisZM: axisZ, radiusM: radius, halfWidthM: widest[4],
    fin: { rootZM: rootZ, topZM: topZ, aftYM: root[0], rootChordM: root[1] - root[0], markYM: mark.y, markZM: mark.z, markWidthM: mark.width },
    name: spec.titles ?? namePlace({ yMin: -L / 2, length: L, axisZ, radius }, engines), engines,
  };
}

/**
 * The generator that draws a type by code (CODE_TYPES) at a level ('l1', the traffic's, or 'l2', the followed
 * aircraft's): it yields after every piece and returns `{ positions, normals, detail, index, triangles, vertices, extras }`,
 * `extras` an asset.extras.occ of the contract v2 (of its shape: the type is none of the manifest's). Throws a RangeError
 * for another type or level. The same input gives the same bytes.
 */
export function* codeAirframeSteps(code, level) {
  if (!isCodeType(code)) throw new RangeError(`${String(code)} is not drawn by code`);
  if (!Object.hasOwn(DETAIL, level)) throw new RangeError(`No level ${String(level)}`);
  const spec = CODE_AIRCRAFT[code];
  const type = AIRCRAFT_TYPES[code];
  const noseY = type.lengthM / 2;
  const builder = createMeshBuilder();
  const body = createBody({ stations: spec.body, noseY });
  const fin = createSurface({ stations: spec.fin.map(station => ({ cantDeg: 90, ...station })), noseY });
  const air = {
    code, spec, type, noseY, builder, parts: createParts(), q: DETAIL[level], body, fin,
    fairing: spec.fairing ? createBody({ stations: spec.fairing, noseY, power: spec.fairingPower }) : null,
    wings: Object.fromEntries(BOTH.map(side => [side, createSurface({ stations: spec.wing, noseY, side, camber: spec.camber })])),
    nacelles: spec.propeller ? Object.fromEntries(BOTH.map(side => [side, createBody({ stations: spec.propeller.nacelle, noseY,
      x0: side * spec.propeller.x })])) : null,
    noseLeg: null,
  };
  // The occlusion where the wing meets the fuselage: both darken toward the corner.
  const half = body.section(spec.wing[0].s).half;
  const [rootFrom, rootTo] = [spec.wing[1].s, spec.wing[0].s + spec.wing[0].chord];
  air.aoWing = ([x]) => 1 - 0.4 * Math.exp(-Math.max(0, Math.abs(x) - half) / (0.3 * half));
  air.aoBody = ([x, y, z]) => {
    const s = noseY - y;
    if (Math.abs(x) < 0.3 * half || s < rootFrom || s > rootTo) return 1;
    return 1 - 0.4 * Math.exp(-Math.abs(z - spec.wing[1].z) / (0.35 * half));
  };
  air.frame = frameOf(air);
  yield* fuselageParts(air);
  yield* wingParts(air);
  yield* tailParts(air);
  if (spec.turbofan) yield* turbofanParts(air);
  else yield* propellerParts(air);
  yield* gearParts(air);
  const lights = lightList(air);
  yield;
  const mesh = builder.result();
  yield;
  const frame = frameFromLivery(air.frame);
  const doors = cabinDoorsInFrame(cabinLayoutFor(code), frame.fuselage, { lengthM: type.lengthM });
  return {
    ...mesh, triangles: mesh.index.length / 3, vertices: mesh.positions.length / 3,
    extras: { schema: MANIFEST_SCHEMA, type: code, level, frame, parts: air.parts.list, lights, cabin: { source: 'tabla', doors } },
  };
}

/** The whole of codeAirframeSteps at once (the tests and the build's checks). */
export function buildCodeAirframe(code, level) {
  const steps = codeAirframeSteps(code, level);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
