// The pose checks of a v2 model's parts (plan «Modelos 3D v2», 16-dic-2026), run by the build on what
// lib/parts.mjs made: pieces posed at rest with their part ids and the contract's parts. They catch a pivot, an axis
// or a frame read wrongly before the model ships:
//   - gear up (t 0): every piece of the gear stays inside the airframe: within ENVELOPE_MARGIN_M of the fuselage,
//     wings and nacelles above and below it;
//   - full flap (t 1): a flap ends at most FLAP_HINGE_M farther from its hinge line than it is at rest (the hinge
//     stowed, or carried by the flap the segment rides on);
//   - at every sample of its driver (and a spinning part at every eighth of a turn), a part stays within BOX_FACTOR
//     times its size of its box at rest (the size of everything its outermost step moves: a door on a leg travels
//     with the leg).
// Pure; the errors are sentences for the build's log.

import {
  PART_SAMPLES, chainMatrix, identity4, normalize, rotationAboutRadians, sampleTimes, transformDirection, transformPoint,
} from '../../../src/features/maps/aircraft/partsMath.js';
import { SURFACE, ZONE } from './model.mjs';

export const ENVELOPE_MARGIN_M = 0.15;
export const FLAP_HINGE_M = 0.3;
export const BOX_FACTOR = 1.2;

/** The side of a cell of the airframe's height field, in metres. */
export const ENVELOPE_CELL_M = 0.15;

/**
 * Holes in the airframe's underside up to twice this wide are closed over: a wheel well whose skin is the gear's own
 * door or the tyre itself (the A320's main gear bay, under its doors, is a hole about 1.5 m by 2 m; 0.75 m left its
 * doors 0.1 m out). The gap between a fuselage and a nacelle, wider, stays open.
 */
export const ENVELOPE_FILL_M = 1;

// The zones of the airframe that hide a retracted gear; `auto` (not yet assigned) counts.
const ENVELOPE_ZONES = new Set([ZONE.auto, ZONE.fuselage, ZONE.belly, ZONE.wing, ZONE.engine, ZONE.pylon, ZONE.nose]);
const GEAR_SURFACES = new Set([SURFACE.gear, SURFACE.tyre]);

const fixed = (value, digits = 2) => value.toFixed(digits);
const where = ([x, y, z]) => `x ${fixed(x)}, y ${fixed(y)}, z ${fixed(z)}`;

function eachVertex(piece, visit) {
  const { positions } = piece;
  for (let i = 0; i < positions.length; i += 3) visit([positions[i], positions[i + 1], positions[i + 2]]);
}

// A square window filter of `radius` cells over a grid, one axis at a time: `pick(a, b)` of the values in the window.
function windowFilter(grid, nx, ny, radius, pick, empty) {
  const pass = (source, along) => {
    const out = new Float64Array(source.length).fill(empty);
    const [n, m] = along === 'x' ? [nx, ny] : [ny, nx];
    for (let j = 0; j < m; j += 1) {
      for (let i = 0; i < n; i += 1) {
        let value = empty;
        for (let d = Math.max(0, i - radius); d <= Math.min(n - 1, i + radius); d += 1) {
          value = pick(value, source[along === 'x' ? j * nx + d : d * nx + j]);
        }
        out[along === 'x' ? j * nx + i : i * nx + j] = value;
      }
    }
    return out;
  };
  return pass(pass(grid, 'x'), 'y');
}

const lower = (a, b) => (b < a ? b : a);
const higher = (a, b) => (b > a ? b : a);
// The highest of the values that are some height (+∞ marks a column without surface).
const higherFinite = (a, b) => (b === Infinity ? a : a === Infinity || b > a ? b : a);

/**
 * The airframe's height field: for every cell of `cell` metres in x and y, the lowest and highest z of the pieces'
 * surfaces over it (their triangles sampled at half a cell), the lowest opened (a minimum, then a maximum, filter of
 * `fillM`) so that holes in the underside narrower than twice `fillM` take the height of their rim; a column without
 * surface stays empty. `span(x, y, reach)` gives the lowest and highest z within `reach` cells of a point, or null where
 * the airframe has no surface.
 */
export function heightField(pieces, { cell = ENVELOPE_CELL_M, fillM = ENVELOPE_FILL_M } = {}) {
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { positions } of pieces) {
    for (let i = 0; i < positions.length; i += 3) {
      minX = Math.min(minX, positions[i]);
      maxX = Math.max(maxX, positions[i]);
      minY = Math.min(minY, positions[i + 1]);
      maxY = Math.max(maxY, positions[i + 1]);
    }
  }
  if (!(minX <= maxX)) return { span: () => null };
  const radius = Math.max(0, Math.ceil(fillM / cell));
  const pad = radius + 2;
  const x0 = Math.floor(minX / cell) - pad;
  const y0 = Math.floor(minY / cell) - pad;
  const nx = Math.floor(maxX / cell) - x0 + pad + 1;
  const ny = Math.floor(maxY / cell) - y0 + pad + 1;
  const bottom = new Float64Array(nx * ny).fill(Infinity);
  const top = new Float64Array(nx * ny).fill(-Infinity);
  const add = (x, y, z) => {
    const k = (Math.floor(y / cell) - y0) * nx + (Math.floor(x / cell) - x0);
    if (z < bottom[k]) bottom[k] = z;
    if (z > top[k]) top[k] = z;
  };
  for (const { positions, indices } of pieces) {
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]].map(v => [positions[v * 3], positions[v * 3 + 1],
        positions[v * 3 + 2]]);
      const edge = Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(b[0] - c[0], b[1] - c[1]),
        Math.hypot(c[0] - a[0], c[1] - a[1]));
      const steps = Math.max(1, Math.ceil((2 * edge) / cell));
      for (let u = 0; u <= steps; u += 1) {
        for (let v = 0; v <= steps - u; v += 1) {
          const s = u / steps;
          const r = v / steps;
          const q = 1 - s - r;
          add(q * a[0] + s * b[0] + r * c[0], q * a[1] + s * b[1] + r * c[1], q * a[2] + s * b[2] + r * c[2]);
        }
      }
    }
  }
  const floor = windowFilter(windowFilter(bottom, nx, ny, radius, lower, Infinity), nx, ny, radius, higherFinite,
    Infinity);
  // The top only bounds a gear from above, which it rarely nears: the highest surface within `fillM` will do.
  const ceiling = windowFilter(top, nx, ny, radius, higher, -Infinity);
  // The filters reach past the airframe's outline; the outline stays where the surfaces are.
  for (let k = 0; k < bottom.length; k += 1) {
    if (bottom[k] === Infinity) {
      floor[k] = Infinity;
      ceiling[k] = -Infinity;
    }
  }
  return {
    span(x, y, reach = 1) {
      const ix = Math.floor(x / cell) - x0;
      const iy = Math.floor(y / cell) - y0;
      let low = Infinity;
      let high = -Infinity;
      for (let j = Math.max(0, iy - reach); j <= Math.min(ny - 1, iy + reach); j += 1) {
        for (let i = Math.max(0, ix - reach); i <= Math.min(nx - 1, ix + reach); i += 1) {
          low = lower(low, floor[j * nx + i]);
          high = higher(high, ceiling[j * nx + i]);
        }
      }
      return low < Infinity ? [low, Math.max(high, low)] : null;
    },
  };
}

/** How far `point` lies outside the box `{ min, max }` (0 inside). */
export function outsideBox([x, y, z], { min, max }) {
  const dx = Math.max(min[0] - x, 0, x - max[0]);
  const dy = Math.max(min[1] - y, 0, y - max[1]);
  const dz = Math.max(min[2] - z, 0, z - max[2]);
  return Math.hypot(dx, dy, dz);
}

function boxOf(pieces) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const piece of pieces) {
    eachVertex(piece, p => {
      for (let k = 0; k < 3; k += 1) {
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
    });
  }
  return { min, max, size: min[0] <= max[0] ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0 };
}

/** The distance from `point` to the line through `pivot` along the unit `axis`. */
export function distanceToLine([x, y, z], pivot, axis) {
  const d = [x - pivot[0], y - pivot[1], z - pivot[2]];
  const along = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
  return Math.hypot(d[0] - along * axis[0], d[1] - along * axis[1], d[2] - along * axis[2]);
}

const label = part => `part ${part.id} «${part.name}» (${part.kind})`;

// The matrix of a part at the driver's t, or for a spinning part at `turn` of a revolution.
const poseOf = (part, t) => (part.driver === 'spin'
  ? rotationAboutRadians(part.pivot, part.axis, 2 * Math.PI * t)
  : chainMatrix(part.chain, t));

/**
 * Check the parts' poses. `pieces` are posed at rest with their part ids, `parts` the contract's parts (lib/parts.mjs,
 * buildParts). Returns `{ errors, checked }`: one sentence per failing part and check, and how many pieces and parts
 * each check saw. Options: the margins and samples of the checks (this file's head), and `fillM`, the holes of the
 * underside the envelope closes (ENVELOPE_FILL_M); PR 6: `fixedGear`, a gear that never retracts (a helicopter's
 * skids), whose rigid pieces the gear-up check leaves out.
 */
export function checkPoses(pieces, parts, options = {}) {
  const {
    envelopeMarginM = ENVELOPE_MARGIN_M, flapHingeM = FLAP_HINGE_M, boxFactor = BOX_FACTOR, samples = PART_SAMPLES,
    fillM = ENVELOPE_FILL_M, fixedGear = false,
  } = options;
  const errors = [];
  const kept = pieces.filter(piece => piece.keep !== false && piece.indices.length > 0);
  const byId = new Map(parts.map(part => [part.id, part]));
  const piecesOf = new Map(parts.map(part => [part.id, kept.filter(piece => piece.part === part.id)]));
  const isGear = piece => byId.get(piece.part)?.driver === 'gear' || (piece.part === 0 && GEAR_SURFACES.has(piece.surface));
  const checked = { gearPieces: 0, flaps: 0, parts: 0 };

  // Gear up: inside the airframe's height field, within the margin above and below and one cell around.
  const gear = kept.filter(piece => isGear(piece) && !(fixedGear && piece.part === 0));
  if (gear.length > 0) {
    const envelope = heightField(kept.filter(piece => !isGear(piece) && ENVELOPE_ZONES.has(piece.zone)
      && (piece.part === 0 || byId.get(piece.part)?.driver !== 'spin')), { fillM });
    const reach = Math.max(1, Math.ceil(envelopeMarginM / ENVELOPE_CELL_M));
    const worst = new Map();
    for (const piece of gear) {
      checked.gearPieces += 1;
      const part = byId.get(piece.part) ?? { id: 0, name: piece.name, kind: 'rigid gear piece', driver: 'gear' };
      const matrix = piece.part > 0 ? poseOf(part, 0) : null;
      eachVertex(piece, rest => {
        const p = matrix ? transformPoint(matrix, rest) : rest;
        const span = envelope.span(p[0], p[1], reach);
        const out = span ? Math.max(span[0] - envelopeMarginM - p[2], p[2] - span[1] - envelopeMarginM, 0) : Infinity;
        if (out <= 1e-6) return;
        const key = piece.part > 0 ? `part ${piece.part}` : `piece ${piece.path}`;
        const item = worst.get(key) ?? { part, count: 0, out: 0, at: p };
        item.count += 1;
        if (out > item.out) Object.assign(item, { out, at: p });
        worst.set(key, item);
      });
    }
    for (const { part, count, out, at } of worst.values()) {
      const how = Number.isFinite(out) ? `sticks out of the fuselage, wings and nacelles by up to ${fixed(out)} m`
        : 'lies beyond the airframe\'s outline';
      errors.push(`gear up: ${part.id > 0 ? label(part) : `${part.kind} «${part.name}»`} ${how} (${count} vertices; `
        + `worst at ${where(at)})`);
    }
  }

  // Full flap: no farther from its hinge line than at rest, plus the margin. A flap's hinge is the innermost turn of its
  // chain: stowed, or, on a segment that rides on another flap (a turn outside its own: the aft segment of a
  // double-slotted flap), where the steps outside it carry it at full flap.
  for (const part of parts.filter(p => p.kind === 'flap')) {
    const own = part.chain.findIndex(step => step.op === 'rotate');
    if (own < 0) continue;
    checked.flaps += 1;
    const hinge = part.chain[own];
    const outside = part.chain.slice(own + 1);
    const carry = outside.some(step => step.op === 'rotate') ? chainMatrix(outside, 1) : identity4();
    const axis = normalize(hinge.axis);
    const carriedPivot = transformPoint(carry, hinge.pivot);
    const carriedAxis = normalize(transformDirection(carry, axis));
    const matrix = poseOf(part, 1);
    let rest = Infinity;
    let down = Infinity;
    for (const piece of piecesOf.get(part.id)) {
      eachVertex(piece, p => {
        rest = Math.min(rest, distanceToLine(p, hinge.pivot, axis));
        down = Math.min(down, distanceToLine(transformPoint(matrix, p), carriedPivot, carriedAxis));
      });
    }
    if (down - rest > flapHingeM + 1e-6) {
      errors.push(`full flap: ${label(part)} ends ${fixed(down - rest)} m farther from its hinge line than at rest `
        + `(${fixed(rest)} m → ${fixed(down)} m; at most ${flapHingeM} m)`);
    }
  }

  // Every sample: within boxFactor times the size of what the part's outermost step moves, of its box at rest.
  const outermost = part => (part.driver === 'spin' ? `spin ${part.id}`
    : JSON.stringify(part.chain[part.chain.length - 1]));
  const assemblies = new Map();
  for (const part of parts) {
    const key = outermost(part);
    assemblies.set(key, [...(assemblies.get(key) ?? []), ...piecesOf.get(part.id)]);
  }
  const times = part => (part.driver === 'spin' ? Array.from({ length: 8 }, (_, k) => k / 8) : sampleTimes(samples));
  for (const part of parts) {
    const own = piecesOf.get(part.id);
    if (own.length === 0) continue;
    checked.parts += 1;
    const box = boxOf(own);
    const limit = boxFactor * boxOf(assemblies.get(outermost(part))).size;
    let worst = { out: 0, t: 0, at: null };
    for (const t of times(part)) {
      const matrix = poseOf(part, t);
      for (const piece of own) {
        eachVertex(piece, rest => {
          const p = transformPoint(matrix, rest);
          const out = outsideBox(p, box);
          if (out > worst.out) worst = { out, t, at: p };
        });
      }
    }
    if (worst.out > limit + 1e-6) {
      const when = part.driver === 'spin' ? `at ${fixed(worst.t * 360, 0)}° of a turn` : `at ${part.driver} ${fixed(worst.t, 3)}`;
      errors.push(`${when}: ${label(part)} leaves its box at rest by ${fixed(worst.out)} m (at most ${fixed(limit)} m, `
        + `${boxFactor} × its size; worst at ${where(worst.at)})`);
    }
  }
  return { errors, checked };
}
