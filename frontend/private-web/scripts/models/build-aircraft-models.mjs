#!/usr/bin/env node
// Builds the 3D aircraft models of the OCC maps under the contract v2 (src/features/maps/aircraft/modelContract.js;
// plan «Modelos 3D v2»), reproducibly, from GPL models of FlightGear published on GitHub:
//
//   node scripts/models/build-aircraft-models.mjs <sources-dir> [--only A320,B738] [--out <dir>] [--workers n]
//                                                [--inspect] [--check-determinism] [--check-published]
//
// <sources-dir> holds the files pinned in scripts/models/aircraft-sources.json at <owner>__<repo>/<commit>/<path>
// (fetch-aircraft-sources.mjs --pins scripts/models/aircraft-sources.json downloads or checks them); each file's bytes
// and SHA-256 are checked before it is read, and nothing from the sources is executed. For each type of
// lib/recipes.mjs (recipeFor), in public/models/aircraft/<ICAO>/ (or --out):
//
//   1. sources and roles of its recipe → pieces in the app's frame (x right, y toward the nose, z up, metres):
//      `legacy`, the v1 steps on the v1 sources (lib/legacy.mjs: the same geometry as v1); `fg`, FlightGear's
//      exterior walked as SimGear would (lib/fgsource.mjs);
//   2. curation (lib/curate.mjs; legacy: v1's drops) and the surface class and zone of every piece (lib/classes.mjs);
//   3. moving parts and lights (lib/parts.mjs, lib/fglights.mjs; legacy: none, the app draws the gear);
//   4. the frame of the livery (liveryMaterial.js liveryFrame, measured once) and the cabin's doors (cabinLayouts.js);
//   5. the levels l2 (only above 20 000 triangles) and l1, with the occlusion baked (lib/levels.mjs, lib/ao.mjs);
//   6. their GLB files, named by SHA-256 and checked against the contract (lib/glb.mjs);
//   7. entry.json, LICENSE (the official text of the licence all sources allow), NOTICE.md and SOURCE.md
//      (lib/notices.mjs, lib/licence.mjs).
//
// Then manifest.json is assembled from every folder's entry.json (assemble-manifest.mjs). --inspect prints, per
// piece, whether it is kept and why, its triangles, part and driver, and writes nothing. --check-determinism builds
// the types twice in two temporary folders and compares every byte, writing nothing to --out. --check-published builds
// the types once in a temporary folder and compares every byte with the published folders (public/models/aircraft,
// and its manifest.json when every type is built): the models in the repository are what the scripts make today.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import './lib/appModules.mjs';
import { assembleFolder } from './assemble-manifest.mjs';
import { defaultAoWorkers } from './lib/ao.mjs';
import { nameMatches } from './lib/classes.mjs';
import { curationNotes } from './lib/curate.mjs';
import { readFgModel } from './lib/fgsource.mjs';
import { writeModelGlb } from './lib/glb.mjs';
import { adjustLegacy, cleanupLegacy, legacyPieces, loadLegacyBase } from './lib/legacy.mjs';
import { LEVEL_LIMITS, buildLevels } from './lib/levels.mjs';
import { effectiveLicence, readLicenceText } from './lib/licence.mjs';
import { SURFACE, ZONE, piecesBounds, sweptBounds, triangleCount } from './lib/model.mjs';
import { makePlugs } from './lib/plugs.mjs';
import { checkPoses } from './lib/poses.mjs';
import { entrySources, levelChanges, noticeMarkdown, sourceMarkdown } from './lib/notices.mjs';
import { RECIPE_TYPES, recipeFor } from './lib/recipes.mjs';
import { loadPins, openSources } from './lib/sources.mjs';
import { decimal, integer, tally } from './lib/words.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '../..');
const DEFAULT_OUT = path.join(APP, 'public/models/aircraft');
export const SOURCES_FILE = path.join(HERE, 'aircraft-sources.json');
/** The date of v1's changes (plan M5), kept in each NOTICE with the changes it made. */
export const CHANGE_DATE_V1 = '2026-11-27';
/** The date of the changes of the v2 build (GPLv2 § 2a). Fixed, so a rebuild gives the same bytes. */
export const CHANGE_DATE = '2026-12-19';
/** The types changed on another day (PR 6), each with the day of its last change: a new recipe changes it here. */
export const CHANGE_DATES = Object.freeze({
  ...Object.fromEntries(['A332', 'A333', 'A339', 'A359', 'AS50', 'EC35'].map(icao => [icao, '2026-12-22'])),
  ...Object.fromEntries(['A388', 'B772', 'B77W', 'B788', 'B789', 'B744', 'C172', 'B350', 'GLF5']
    .map(icao => [icao, '2026-12-23'])),
});
/** The day of a type's last change, which its entry.json and its NOTICE.md give. */
export const changeDateOf = icao => CHANGE_DATES[icao] ?? CHANGE_DATE;

const aircraft = path.join(APP, 'src/features/maps/aircraft');
const { AIRCRAFT_TYPES } = await import(pathToFileURL(path.join(aircraft, 'types.js')).href);
const { liveryFrame } = await import(pathToFileURL(path.join(aircraft, 'liveryMaterial.js')).href);
const { cabinDoorsInFrame, cabinLayoutFor } = await import(pathToFileURL(path.join(aircraft, 'cabinLayouts.js')).href);
const {
  ENTRY_FILE, MANIFEST_SCHEMA, MODEL_TYPE_ORDER, SPIN_KINDS, frameFromLivery, validateEntry, validateModelExtras,
} = await import(pathToFileURL(path.join(aircraft, 'modelContract.js')).href);

const SURFACE_NAMES = Object.fromEntries(Object.entries(SURFACE).map(([name, code]) => [code, name]));
const ZONE_NAMES = Object.fromEntries(Object.entries(ZONE).map(([name, code]) => [code, name]));
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

// ── Pieces ────────────────────────────────────────────────────────────────────────────────────────────────────────

// Positions and triangles of several pieces or v1 parts, one after another.
function joinGeometry(items, positionsOf, indicesOf) {
  const positions = new Float32Array(items.reduce((sum, item) => sum + positionsOf(item).length, 0));
  const index = new Uint32Array(items.reduce((sum, item) => sum + indicesOf(item).length, 0));
  let v = 0;
  let t = 0;
  for (const item of items) {
    const p = positionsOf(item);
    const tri = indicesOf(item);
    positions.set(p, v * 3);
    for (let i = 0; i < tri.length; i += 1) index[t + i] = tri[i] + v;
    v += p.length / 3;
    t += tri.length;
  }
  return { positions, index };
}

// A legacy recipe: v1's steps, then the pieces.
async function legacyModel(recipe, spec, sources, io) {
  const source = recipe.sources[0];
  const log = [];
  const raw = await loadLegacyBase(io, sources, source, log);
  const sourceTriangles = raw.reduce((sum, part) => sum + part.tri.length / 3, 0);
  const cleaned = cleanupLegacy(raw, recipe.legacy.drop, log);
  const baseSpec = AIRCRAFT_TYPES[recipe.base];
  if (!baseSpec) throw new Error(`${recipe.icao}: its base ${recipe.base} has no row in types.js`);
  const { groundM } = adjustLegacy(recipe.icao, cleaned.parts, { recipe: recipe.legacy, spec, baseSpec }, log);
  const rows = cleaned.parts;
  return {
    log, groundM, parts: [], lights: [],
    counts: { sourcePieces: raw.length, keptPieces: rows.length, sourceTriangles },
    dropped: [...cleaned.dropped.map(name => ({ name, reason: 'recipe:drop' })),
      ...cleaned.duplicates.map(d => ({ name: d.name ?? 'duplicate', reason: 'mesh:duplicate', triangles: d.triangles }))],
    makePieces: fuselage => legacyPieces(rows, { source: `${source.repo}/${source.model}`, fuselage }),
    positionsOf: () => joinGeometry(rows, part => part.pos, part => part.tri),
  };
}

// A FlightGear model scaled by `factor` about its origin, as SimGear's scale animation without objects scales the whole
// model (FGMEMBERS' 757-200.xml: 1.01936, every axis): the pieces in their pose, the parts' pivots and translations
// and the lights. The same model when the factor is 1.
export function scaleFgModel(read, factor) {
  if (factor === 1) return read;
  if (!(Number.isFinite(factor) && factor > 0)) throw new Error(`the recipe's scale ${factor} is not a positive number`);
  const scaled = v => v.map(value => round(value * factor, 6));
  const pieces = read.pieces.map(piece => ({ ...piece, positions: piece.positions.map(value => value * factor) }));
  const parts = read.parts.map(part => (part.driver === 'spin' ? { ...part, pivot: scaled(part.pivot) } : {
    ...part,
    chain: part.chain.map(step => ({
      ...step, pivot: scaled(step.pivot),
      ...(step.op === 'translate' ? { keys: step.keys.map(([t, value]) => [t, round(value * factor, 6)]) } : {}),
    })),
  }));
  const lights = read.lights.map(light => ({ ...light, pos: scaled(light.pos) }));
  return { ...read, pieces, parts, lights };
}

/**
 * Modelos 3D v2 (PR 6): some pieces of a FlightGear model scaled alike about a point, as a sibling's bigger engine
 * (the A330-900's Trent 7000 from the A330-300's Trent 772B): the recipe's `resize` ([{ objects, except?, scale,
 * aboutM, note }], names or RegExps as the recipe's include, aboutM in the app's frame of the source). The parts whose
 * pieces are all resized move with them (pivots about the same point, slides scaled; the axes stay); a part only partly
 * resized stops the build. Returns the model and, per rule, the names of the pieces it resized.
 */
export function resizeFgModel(read, rules = []) {
  if (rules.length === 0) return { read, resized: [] };
  let { pieces, parts } = read;
  const resized = [];
  for (const rule of rules) {
    const { objects, except = [], scale, aboutM } = rule;
    if (!(Number.isFinite(scale) && scale > 0) || !Array.isArray(aboutM) || aboutM.length !== 3) {
      throw new Error(`resize: ${JSON.stringify(rule)} needs a positive scale and aboutM [x, y, z]`);
    }
    const hit = piece => piece.keep !== false && objects.some(m => nameMatches(piece, m))
      && !except.some(m => nameMatches(piece, m));
    const move = point => point.map((v, k) => round(aboutM[k] + scale * (v - aboutM[k]), 6));
    const names = new Set();
    const touched = new Map();
    pieces = pieces.map(piece => {
      if (piece.keep === false) return piece;
      const inside = hit(piece);
      const counts = touched.get(piece.part) ?? { inside: 0, outside: 0 };
      counts[inside ? 'inside' : 'outside'] += 1;
      touched.set(piece.part, counts);
      if (!inside) return piece;
      names.add(piece.name);
      const p = Float32Array.from(piece.positions);
      for (let i = 0; i < p.length; i += 3) {
        for (let k = 0; k < 3; k += 1) p[i + k] = aboutM[k] + scale * (p[i + k] - aboutM[k]);
      }
      return { ...piece, positions: p };
    });
    if (names.size === 0) throw new Error(`resize: no piece is ${objects.join(', ')}`);
    parts = parts.map(part => {
      const counts = touched.get(part.id);
      if (!counts?.inside) return part;
      if (counts.outside > 0) throw new Error(`resize: the part ${part.name} is only partly resized`);
      return part.driver === 'spin' ? { ...part, pivot: move(part.pivot) } : {
        ...part,
        chain: part.chain.map(step => ({
          ...step, pivot: move(step.pivot),
          ...(step.op === 'translate' ? { keys: step.keys.map(([t, value]) => [t, round(value * scale, 6)]) } : {}),
        })),
      };
    });
    resized.push({ ...rule, pieces: [...names].sort() });
  }
  return { read: { ...read, pieces, parts }, resized };
}

/**
 * Modelos 3D v2 (PR 6): a FlightGear model pitched by `degrees` about the x axis through its origin (negative: nose
 * down), for a source whose wheels do not touch the ground together (the G550's nose wheel 0.44 m up): the pieces, the
 * parts' pivots and axes and the lights' places and beams. The same model at 0.
 */
export function pitchFgModel(read, degrees) {
  if (!degrees) return read;
  if (!Number.isFinite(degrees) || Math.abs(degrees) > 10) throw new Error(`the recipe's pitch ${degrees}° is not small`);
  const a = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const turn = ([x, y, z]) => [x, y * c - z * s, y * s + z * c];
  const exact = (v, digits = 6) => turn(v).map(value => round(value, digits) + 0);
  const pieces = read.pieces.map(piece => {
    const p = Float32Array.from(piece.positions);
    for (let i = 0; i < p.length; i += 3) p.set(turn([p[i], p[i + 1], p[i + 2]]), i);
    return { ...piece, positions: p };
  });
  const parts = read.parts.map(part => (part.driver === 'spin'
    ? { ...part, pivot: exact(part.pivot), axis: exact(part.axis, 7) }
    : { ...part, chain: part.chain.map(step => ({ ...step, pivot: exact(step.pivot), axis: exact(step.axis, 7) })) }));
  const lights = read.lights.map(light => ({
    ...light, pos: exact(light.pos), ...(light.dir ? { dir: exact(light.dir) } : {}),
  }));
  return { ...read, pieces, parts, lights };
}

/**
 * Modelos 3D v2 (PR 6): a FlightGear model stretched along its length by `factor` about y = 0, its spinning parts
 * whole (each moves with its pivot, so a rotor stays round): for a helicopter whose airframe is shorter than its type
 * while its rotor and height are not (the EC135's, 2.3 % short from the tail to the rotor's tip and 13 % tall at the
 * fin, so that a uniform fit would make it taller still). The lights' beams turn with the stretch. A part that is not
 * spinning stops it: its turns would no longer be rigid. The same model at 1.
 */
export function stretchFgModel(read, factor) {
  if (factor === undefined || factor === 1) return read;
  if (!Number.isFinite(factor) || factor < 0.9 || factor > 1.1) throw new Error(`the recipe's stretch ${factor} is not small`);
  const chains = read.parts.filter(part => part.driver !== 'spin').map(part => part.name);
  if (chains.length > 0) throw new Error(`stretch: the parts ${chains.join(', ')} would not stay rigid`);
  const shiftOf = new Map(read.parts.map(part => [part.id, part.pivot[1] * (factor - 1)]));
  const pieces = read.pieces.map(piece => {
    const p = Float32Array.from(piece.positions);
    const shift = shiftOf.get(piece.part);
    for (let i = 1; i < p.length; i += 3) p[i] = shift === undefined ? p[i] * factor : p[i] + shift;
    return { ...piece, positions: p };
  });
  const parts = read.parts.map(part => ({ ...part, pivot: [part.pivot[0], round(part.pivot[1] * factor, 6), part.pivot[2]] }));
  const lights = read.lights.map(light => {
    const shift = shiftOf.get(light.part);
    const pos = [light.pos[0], round(shift === undefined ? light.pos[1] * factor : light.pos[1] + shift, 6), light.pos[2]];
    if (!light.dir || shift !== undefined) return { ...light, pos };
    const dir = [light.dir[0], light.dir[1] * factor, light.dir[2]];
    const length = Math.hypot(...dir);
    return { ...light, pos, dir: dir.map(v => round(v / length, 7) + 0) };
  });
  return { ...read, pieces, parts, lights };
}

/**
 * A FlightGear model shortened by the recipe's `cuts` ([{ fromM, lengthM, wing: 'behind' | 'ahead' }], fromM metres
 * from the nose to the cut's forward face): each takes out a slab of fuselage of constant section, lengthM long, as a
 * shorter sibling lacks it (the 737-700 from the 737-800). Within the fuselage band (|x| up to 1.2 times its
 * half-width), what lies ahead of the slab moves aft by lengthM and what lies in it closes onto its aft face, so the
 * skin stays whole; outside it (wings, engines) what lies across the slab moves with the wing, by lengthM when the wing
 * is ahead of the cut and not at all when it is behind. Pieces wholly in the slab and band go (keep: false, reason
 * 'recipe:cut'), the triangles the slab flattens too; the parts' pivots and the lights move as the points they sit on.
 * The aft cut runs first; each one's stations are from the nose as the cuts before it leave it. Returns the model and, per cut, the pieces it took.
 */
export function cutFgModel(read, cuts = []) {
  if (cuts.length === 0) return { read, taken: [] };
  const halfWidth = read.curation.fuselage?.halfWidthM;
  if (!Number.isFinite(halfWidth)) throw new Error('cut: the model has no fuselage to measure its band');
  const band = halfWidth * 1.2;
  let { pieces, parts, lights } = read;
  const taken = [];
  for (const cut of [...cuts].sort((a, b) => b.fromM - a.fromM)) {
    if (!(cut.lengthM > 0) || !(cut.fromM > 0)) throw new Error(`cut: ${JSON.stringify(cut)} is not a slab`);
    if (cut.wing !== 'behind' && cut.wing !== 'ahead') throw new Error(`cut: say where the wing is (${cut.wing})`);
    // Stations from the nose as it is now: an aft cut moves the nose and everything ahead of it alike.
    const nose = piecesBounds(pieces.filter(piece => piece.keep !== false)).max[1];
    const top = nose - cut.fromM;
    const bottom = top - cut.lengthM;
    const across = cut.wing === 'ahead' ? cut.lengthM : 0;
    const inSlab = (x, y) => y > bottom && y < top && Math.abs(x) <= band;
    const map = ([x, y, z]) => {
      if (y <= bottom) return [x, y, z];
      if (y >= top) return [x, y - cut.lengthM, z];
      return Math.abs(x) <= band ? [x, bottom, z] : [x, y - across, z];
    };
    const names = [];
    pieces = pieces.map(piece => {
      if (piece.keep === false) return piece;
      const p = piece.positions;
      let inside = 0;
      for (let i = 0; i < p.length; i += 3) if (inSlab(p[i], p[i + 1])) inside += 1;
      if (inside === 0) {
        const out = Float32Array.from(p);
        for (let i = 0; i < out.length; i += 3) out.set(map([out[i], out[i + 1], out[i + 2]]), i);
        return { ...piece, positions: out };
      }
      if (inside === p.length / 3) {
        names.push(piece.path);
        return { ...piece, keep: false, reason: 'recipe:cut' };
      }
      const out = Float32Array.from(p);
      for (let i = 0; i < out.length; i += 3) out.set(map([out[i], out[i + 1], out[i + 2]]), i);
      // The triangles the slab flattens (all their corners on its face, or two in one point).
      const indices = [];
      for (let t = 0; t < piece.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map(k => piece.indices[t + k] * 3);
        const u = [0, 1, 2].map(k => out[b + k] - out[a + k]);
        const v = [0, 1, 2].map(k => out[c + k] - out[a + k]);
        const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
        if (area > 1e-10) indices.push(piece.indices[t], piece.indices[t + 1], piece.indices[t + 2]);
      }
      return { ...piece, positions: out, indices: Uint32Array.from(indices) };
    });
    const mapped = v => map(v).map(value => round(value, 6));
    parts = parts.map(part => (part.driver === 'spin' ? { ...part, pivot: mapped(part.pivot) } : {
      ...part, chain: part.chain.map(step => ({ ...step, pivot: step.op === 'rotate' ? mapped(step.pivot) : step.pivot })),
    }));
    lights = lights.map(light => ({ ...light, pos: mapped(light.pos) }));
    taken.push({ ...cut, pieces: names.sort() });
  }
  return { read: { ...read, pieces, parts, lights }, taken: taken.reverse() };
}

// A cut in the NOTICE.
function cutNote({ fromM, lengthM, pieces }) {
  return `Retirado un tramo de fuselaje de ${decimal(lengthM)} m a ${decimal(fromM)} m de la nariz (sección constante)`
    + `${pieces.length > 0 ? `, con ${tally(pieces.length, 'pieza', 'piezas')} que quedaban dentro (${pieces.join(', ')})` : ''}.`;
}

// A FlightGear recipe: the walked, curated and classified pieces, centred on the span and the length, the wheels (or,
// with the app's gear, the lowest point 0.3 m above it) on the ground.
function fgModel(recipe, spec, sources) {
  // Modelos 3D v2 (PR 6), after the scale and before the cuts, in this order: some pieces resized about a point
  // (recipe.resize), the whole model pitched (recipe.pitchDeg) and stretched along its length with its spinning parts
  // whole (recipe.stretch).
  const sized = resizeFgModel(scaleFgModel(readFgModel(recipe, sources), recipe.scale ?? 1), recipe.resize);
  const pitched = stretchFgModel(pitchFgModel(sized.read, recipe.pitchDeg ?? 0), recipe.stretch?.factor);
  const { read, taken } = cutFgModel(pitched, recipe.cuts);
  if (read.errors.length > 0) throw new Error(`${recipe.icao}: ${read.errors.join('; ')}`);
  // Modelos 3D v2 (PR 5): a sibling's airframe brought to the type's length by fuselage plugs (lib/plugs.mjs).
  const plugged = plugModel(recipe, spec, {
    pieces: read.pieces.filter(piece => piece.keep !== false), parts: read.parts, lights: read.lights,
  });
  const kept = plugged.pieces;
  const box = sweptBounds(kept, plugged.parts);
  const isGear = piece => piece.surface === SURFACE.tyre || piece.surface === SURFACE.gear;
  const wheels = kept.filter(isGear);
  // Modelos 3D v2 (PR 5): adjustments of a source to its type (lib/recipes.mjs), in this order:
  // - `fit: 'length'` scales the whole model alike (about the ground under its centre) to the length of types.js, for
  //   a source a little shorter or longer than its type; shapes, angles and parts stay the same;
  // - `span: { fromM, alongM: [min, max] }` stretches across the span what lies beyond `fromM` of the centre line
  //   within `alongM` of the length (the wing, never the tail or engines on the fuselage) to the span of types.js;
  //   the parts' pivots, axes and travels and the lights go with it;
  // - `lights.shift` (`[{ kinds, nearM, byM, note }]`) moves the lights of those kinds within 0.3 m of `nearM` by
  //   `byM`, and `lights.remove` (`[{ kinds, nearM, note }]`) takes them out, both in the model's final metres, for a
  //   light a source copied from a sibling or placed where there is no airframe.
  if (recipe.fit !== undefined && recipe.fit !== 'length') throw new Error(`${recipe.icao}: unknown fit ${recipe.fit}`);
  const sourceLengthM = box.max[1] - box.min[1];
  const scale = recipe.fit === 'length' ? spec.lengthM / sourceLengthM : 1;
  const groundZ = recipe.gear === 'model' && wheels.length > 0 ? piecesBounds(wheels).min[2] : box.min[2] - 0.3 / scale;
  const offset = [-(box.min[0] + box.max[0]) / 2, -(box.min[1] + box.max[1]) / 2, -groundZ];
  const fitted = ([x, y, z]) => [(x + offset[0]) * scale, (y + offset[1]) * scale, (z + offset[2]) * scale];
  const span = recipe.span;
  const sourceSpanM = (box.max[0] - box.min[0]) * scale;
  const stretch = span ? (spec.spanM / 2 - span.fromM) / (sourceSpanM / 2 - span.fromM) : 1;
  const stretched = ([x, y]) => stretch !== 1 && Math.abs(x) > span.fromM && y >= span.alongM[0] && y <= span.alongM[1];
  const move = point => {
    const p = fitted(point);
    return stretched(p) ? [Math.sign(p[0]) * (span.fromM + (Math.abs(p[0]) - span.fromM) * stretch), p[1], p[2]] : p;
  };
  // A direction at a point (before the move): its new direction (unit) and how much a length along it grows.
  const turn = (point, dir) => {
    const v = stretched(fitted(point)) ? [dir[0] * stretch, dir[1], dir[2]] : [...dir];
    const length = Math.hypot(...v);
    return { dir: v.map(c => c / length), grows: length / Math.hypot(...dir) };
  };
  const pieces = kept.map(piece => {
    const p = Float32Array.from(piece.positions);
    for (let i = 0; i < p.length; i += 3) p.set(move([p[i], p[i + 1], p[i + 2]]), i);
    return { ...piece, positions: p };
  });
  const moveStep = step => {
    const { dir, grows } = turn(step.pivot, step.axis);
    return {
      ...step, pivot: move(step.pivot).map(v => round(v, 6)),
      ...(grows !== 1 ? { axis: dir.map(v => round(v, 7)) } : {}),
      ...(step.op === 'translate' && (scale !== 1 || grows !== 1)
        ? { keys: step.keys.map(([t, value]) => [t, round(value * scale * grows, 6)]) } : {}),
    };
  };
  const parts = plugged.parts.map(part => (part.driver === 'spin'
    ? { ...part, ...moveStep({ pivot: part.pivot, axis: part.axis }) }
    : { ...part, chain: part.chain.map(moveStep) }));
  const nearLight = (rule, light, pos) => rule.kinds.includes(light.kind)
    && Math.hypot(...pos.map((v, k) => v - rule.nearM[k])) <= 0.3;
  const shifts = recipe.lights?.shift ?? [];
  const removals = recipe.lights?.remove ?? [];
  const matched = new Set();
  const lights = plugged.lights.flatMap(light => {
    const pos = move(light.pos);
    const removal = removals.find(rule => nearLight(rule, light, pos));
    if (removal) {
      matched.add(removal);
      return [];
    }
    const shift = shifts.find(rule => nearLight(rule, light, pos));
    if (shift) matched.add(shift);
    return [{
      ...light, pos: (shift ? pos.map((v, k) => v + shift.byM[k]) : pos).map(v => round(v, 3)),
      ...(light.dir && stretched(fitted(light.pos))
        ? { dir: turn(light.pos, light.dir).dir.map(v => round(v, 6)) } : {}),
    }];
  });
  const unused = [...shifts, ...removals].filter(rule => !matched.has(rule));
  if (unused.length > 0) throw new Error(`${recipe.icao}: a light rule matches no light (${JSON.stringify(unused)})`);
  // Modelos 3D v2 (PR 5): the parts whose two slides were joined into one (the recipe's mergeSlides).
  const joined = read.report.parts.flatMap(part => (part.notes ?? [])
    .map(note => /^two slides joined into one \(off by up to ([\d.]+) m/.exec(note))
    .filter(Boolean).map(match => ({ name: part.name, errorM: Number(match[1]) })));
  const body = pieces.filter(piece => !isGear(piece));
  // The poses of the parts (gear up inside the airframe, flaps near their hinges, nothing flung away) are reported,
  // not fatal: some sources move struts with animations the contract cannot hold (locked-track).
  // A recipe may close wider holes of the underside (recipe.poses.fillM: the 757's main gear bays, under body doors
  // 1.6 m wide).
  const poses = parts.length > 0 ? checkPoses(pieces, parts, recipe.poses ?? {}) : { errors: [] };
  return {
    warnings: [...read.report.warnings, ...poses.errors.map(error => `pose: ${error}`)],
    ridden: read.report.ridden ?? [],
    log: [
      ...recipe.sources.filter(source => source.note).map(source => source.note),
      ...(recipe.panes ?? []).map(rule => `${rule.note}.`),
      // Modelos 3D v2 (PR 6): the files the recipe rescales (recipe.rescale), and the islands split off into pieces of their own (recipe.splits).
      ...(recipe.rescale ?? []).map(item => `Escaladas ×${decimal(item.factor, 2)} las piezas de ${item.label} `
        + `sobre su centro: ${item.why}.`),
      ...(read.splits ?? []).map(({ as, triangles }) => `Separados en la pieza ${as} ${integer(triangles)} triángulos `
        + `que la fuente modela dentro de otros objetos: ${recipe.splits.find(rule => rule.as === as).why}.`),
      ...curationNotes({ stats: read.curation.stats }),
      ...sized.resized.map(rule => `${rule.note} Escaladas × ${decimal(rule.scale, 2)} alrededor de `
        + `(${rule.aboutM.map(v => decimal(v, 2)).join('; ')}) m, con sus partes: ${rule.pieces.join(', ')}.`),
      ...taken.map(cutNote),
      ...plugged.log,
      ...(scale !== 1
        ? [`Escalado todo el modelo ×${decimal(scale, 4)} (forma, partes y luces por igual) para que mida los `
          + `${decimal(spec.lengthM, 2)} m de largo del tipo: la fuente mide ${decimal(sourceLengthM, 2)} m.`]
        : []),
      ...(stretch !== 1
        ? [`${span.note} Envergadura de ${decimal(sourceSpanM, 2)} a ${decimal(spec.spanM, 2)} m: lo que queda a `
          + `más de ${decimal(span.fromM, 2)} m del eje se estira ×${decimal(stretch, 4)} hacia fuera, con sus partes `
          + 'y luces.']
        : []),
      ...shifts.map(rule => `${rule.note}, con un desplazamiento de `
        + `(${rule.byM.map(v => decimal(v, 2)).join('; ')}) m.`),
      ...removals.map(rule => `${rule.note}.`),
      ...(joined.length > 0
        ? [`En ${tally(joined.length, 'parte', 'partes')} (${[...new Set(joined.map(item => item.name))].join(', ')}) `
          + 'dos traslaciones seguidas se unen en una sola, porque el contrato admite cuatro pasos por cadena: la pose '
          + 'es exacta abajo y arriba y se aparta como mucho '
          + `${decimal(Math.max(...joined.map(item => item.errorM)) * 100, 1)} cm durante el recorrido.`]
        : []),
    ],
    parts, lights, groundM: recipe.gear === 'model' ? 0 : 0.3,
    counts: { sourcePieces: read.pieces.length, keptPieces: kept.length, sourceTriangles: read.curation.stats.triangles },
    dropped: read.pieces.filter(piece => piece.keep === false)
      .map(piece => ({ name: piece.path, reason: piece.reason, triangles: piece.indices.length / 3 })),
    makePieces: () => pieces,
    positionsOf: () => joinGeometry(body, piece => piece.positions, piece => piece.indices),
  };
}

// The fuselage plugs of a recipe (`plugs`), made on the kept pieces, the parts and the lights, with a dated change for
// the NOTICE per plug (dated changeDateOf). Without plugs, the model as it was.
function plugModel(recipe, spec, model) {
  if (!recipe.plugs?.length) return { ...model, log: [] };
  const bandHalfWidthM = (spec.fuselageDiaM / 2) * 1.2;
  const made = makePlugs(model, recipe.plugs, { bandHalfWidthM });
  const log = made.report.map(plug => {
    if (plug.torn > 0) throw new Error(`${recipe.icao}: the plug ${plug.fromM}–${plug.toM} m tears ${plug.torn} triangles`);
    const what = plug.deltaM >= 0 ? 'Alargado' : 'Acortado';
    const along = plug.stretched.length > 0 ? ` (con ${plug.stretched.join(', ')} en el tramo)` : '';
    return `${what} el fuselaje ${decimal(Math.abs(plug.deltaM), 3)} m en el tramo de ${decimal(plug.fromM, 2)} a `
      + `${decimal(plug.toM, 2)} m desde la nariz${along}; fuera del fuselaje nada se estira: lo que está delante de `
      + `${decimal(plug.outerM, 2)} m se mueve entero con la nariz y lo demás se queda (tapón estimado con las `
      + 'estaciones de la referencia).';
  });
  return { pieces: made.pieces, parts: made.parts, lights: made.lights, log };
}

// How many items of a list fall under each key, in the order the keys first appear.
function tallyBy(items, keyOf) {
  const counts = {};
  for (const item of items) counts[keyOf(item)] = (counts[keyOf(item)] ?? 0) + 1;
  return counts;
}

// ── Inspection ────────────────────────────────────────────────────────────────────────────────────────────────────

function inspectTable(icao, pieces, dropped, parts) {
  const driverOf = new Map(parts.map(part => [part.id, part.driver]));
  const lines = [`== ${icao}: ${pieces.length} pieces kept (${triangleCount(pieces)} triangles), ${dropped.length} dropped`];
  lines.push(`${'piece'.padEnd(40)} ${'why'.padEnd(20)} ${'tris'.padStart(7)} part driver   surface zone`);
  for (const piece of [...pieces].sort((a, b) => a.path.localeCompare(b.path))) {
    lines.push(`${piece.path.slice(-40).padEnd(40)} ${'kept'.padEnd(20)} ${String(piece.indices.length / 3).padStart(7)} `
      + `${String(piece.part).padStart(4)} ${(driverOf.get(piece.part) ?? '-').padEnd(8)} `
      + `${SURFACE_NAMES[piece.surface].padEnd(7)} ${ZONE_NAMES[piece.zone]}`);
  }
  for (const item of [...dropped].sort((a, b) => a.name.localeCompare(b.name))) {
    lines.push(`${item.name.slice(-40).padEnd(40)} ${String(item.reason).slice(0, 20).padEnd(20)} `
      + `${String(item.triangles ?? '').padStart(7)}`);
  }
  return lines.join('\n');
}

// ── One type ──────────────────────────────────────────────────────────────────────────────────────────────────────

// The sources as the notices take them: every pinned file of the source's repository that the build read or that the
// recipe lists, with its bytes and SHA-256.
function noticeSources(recipe, sources) {
  // A repository read in several groups (a donor's wing, tail and gear) is listed once: its files, authors and licence
  // are the same, so in its «model» role when it has one (PR 5: the A220-300 listed GodBoyBr/CSeries twice, as donor
  // and as model, word for word).
  const roleOf = source => (recipe.sources.some(other => other.repo === source.repo && other.role === 'model')
    ? 'model' : source.role);
  const once = recipe.sources.filter((source, i) => recipe.sources.findIndex(other => other.repo === source.repo) === i)
    .map(source => ({ ...source, role: roleOf(source) }));
  return once.map(source => {
    const listed = new Set(source.files ?? []);
    for (const pin of sources.used.values()) if (pin.repo === source.repo) listed.add(pin.path);
    const files = [...listed].sort().map(file => {
      const pin = sources.pin(source.repo, file);
      return { path: file, bytes: pin.bytes, sha256: pin.sha256 };
    });
    return {
      role: source.role, repository: source.repo, commit: sources.commitOf(source.repo), files,
      licence: source.licence, ...(source.licenceEvidence ? { licenceEvidence: source.licenceEvidence } : {}),
      ...(source.licenceNote ? { licenceNote: source.licenceNote } : {}),
      authors: source.authors, upstream: source.upstream ?? null,
    };
  });
}

/**
 * Modelos 3D v2 (PR 6): the livery's frame with the airline's name where the recipe puts it (`namePlace: { y0M?, z0M?,
 * lengthM?, heightM?, why }`, metres of the finished model), for a type whose windows or doors fall on the measured
 * place (liveryMaterial.js namePlace: over the windows, at a share of the length). The same frame without one.
 */
export function placedName(frame, place) {
  if (!place) return frame;
  const { why, ...moved } = place;
  const unknown = Object.keys(moved).filter(key => !Object.hasOwn(frame.name, key));
  if (unknown.length > 0 || !why) throw new Error(`namePlace: ${unknown.join(', ') || 'why'} is not right`);
  return { ...frame, name: { ...frame.name, ...moved } };
}

/** What the app draws for a model that does not come from its sources (NOTICE.md). */
function generatedBy(recipe, parts) {
  return [
    ...(recipe.gear === 'app' ? ['El tren de aterrizaje: lo dibuja la app (procedural), apoyado en z = 0.'] : []),
    'La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo '
      + 'no trae texturas.',
    'Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos '
      + 'públicos de planificación de aeropuertos o estimadas.',
    ...(parts.length === 0 ? ['Las partes móviles (tren, flaps, spoilers, reversas, fans) no se animan.'] : []),
  ];
}

/**
 * Build one type into `dir` (emptied first) from `pins` (lib/sources.mjs) under `sourcesDir`, by its recipe
 * (recipeFor by default). Returns `{ entry, summary }`; with `inspect`, prints the table of pieces and returns null
 * without writing.
 */
export async function buildType(icao, { sourcesDir, pins, io, dir, workers = defaultAoWorkers(), inspect = false,
  log = console.log, recipe = recipeFor(icao) }) {
  if (!MODEL_TYPE_ORDER.includes(icao)) throw new Error(`${icao}: not a type of the contract (MODEL_TYPE_ORDER)`);
  const spec = AIRCRAFT_TYPES[icao];
  if (!spec) throw new Error(`${icao}: no row in types.js`);
  const sources = openSources(sourcesDir, pins);
  const readStarted = performance.now();
  const model = recipe.kind === 'legacy' ? await legacyModel(recipe, spec, sources, io) : fgModel(recipe, spec, sources);

  // The frame of the livery, measured on the body (no gear), and the cabin's doors in it.
  const { positions, index } = model.positionsOf();
  const frame = placedName(frameFromLivery(liveryFrame(positions, spec, index)), recipe.namePlace);
  const doors = cabinDoorsInFrame(cabinLayoutFor(icao), frame.fuselage, { lengthM: spec.lengthM })
    .filter(door => door.yM > frame.fuselage.tailYM && door.yM < frame.fuselage.noseYM);
  const pieces = model.makePieces(frame.fuselage);
  const readMs = Math.round(performance.now() - readStarted);
  for (const warning of model.warnings ?? []) log(`${icao}: aviso: ${warning}`);
  if (inspect) {
    log(inspectTable(icao, pieces, model.dropped, model.parts));
    return null;
  }

  const extrasOf = level => ({
    schema: MANIFEST_SCHEMA, type: icao, level, frame, parts: model.parts, lights: model.lights,
    cabin: { source: 'tabla', doors },
  });
  const probe = extrasOf('l2');
  const extrasErrors = validateModelExtras(probe, { type: icao, level: 'l2' });
  if (extrasErrors.length > 0) throw new Error(`${icao}: asset.extras.occ breaks the contract: ${extrasErrors.join('; ')}`);
  const extrasBytes = Math.ceil(Buffer.byteLength(JSON.stringify(probe)) / 1024) * 1024 + 1024;
  const box = sweptBounds(pieces, model.parts);
  const levels = await buildLevels(pieces, {
    fuselageDiameterM: spec.fuselageDiaM, lengthM: box.max[1] - box.min[1], workers, extrasBytes,
    withHero: recipe.hero !== false,
    decal: piece => (recipe.decalAo ?? []).some(matcher => nameMatches(piece, matcher)),
    open: piece => (recipe.openAo ?? []).some(matcher => nameMatches(piece, matcher)),
  });
  // Times and counts for the log only (never in the files, which stay deterministic).
  const seconds = ms => `${(ms / 1000).toFixed(1)} s`;
  const byDriver = Object.entries(tallyBy(model.parts, part => part.driver)).map(([d, n]) => `${d} ${n}`).join(', ');
  log(`${icao}: tiempos: fuentes, curado y partes ${seconds(readMs)}; héroe ${seconds(levels.timings.heroMs)}; oclusión `
    + `${seconds(levels.timings.aoMs)}; l1 ${seconds(levels.timings.l1Ms)}. Partes por driver: ${byDriver || 'ninguna'}`);

  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const files = {};
  for (const [level, mesh] of [['l1', levels.l1], ['l2', levels.l2]]) {
    if (!mesh) continue;
    const written = await writeModelGlb({ ...mesh, extras: extrasOf(level) });
    fs.writeFileSync(path.join(dir, written.name), written.bytes);
    files[level] = {
      file: written.name, bytes: written.stats.bytes, sha256: written.sha256, triangles: written.stats.triangles,
      vertices: written.stats.vertices, ...(level === 'l2' ? { primitives: written.stats.primitives } : {}),
    };
  }

  const notice = noticeSources(recipe, sources);
  // Whether a riding piece rides a part of the gear (its host's part, by the host's first piece).
  const driverOfPart = new Map(model.parts.map(part => [part.id, part.driver]));
  const ridesGear = ({ rides }) => driverOfPart.get(pieces.find(piece => piece.name === rides)?.part) === 'gear';
  const licence = effectiveLicence(notice);
  const v2Changes = [
    'Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, '
      + 'vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.',
    'Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con '
      + `${tally(doors.length, 'puerta', 'puertas')} de la cabina.`,
    ...(model.parts.length > 0
      ? [`${tally(model.parts.length, 'parte móvil', 'partes móviles')} con su cadena de giros y traslaciones en t.`]
      : []),
    // Modelos 3D v2 (PR 4): the pieces the recipe has ride another's part (lib/parts.mjs: recipe.ride). PR 5: those
    // FlightGear leaves static (moved: false) are told apart from those it moves by locked-track.
    ...((model.ridden ?? []).some(item => item.moved !== false)
      ? [`${tally(model.ridden.filter(item => item.moved !== false).length, 'pieza', 'piezas')} que FlightGear mueve `
        + 'con locked-track (que las partes no siguen) se mueven con la parte de otra para plegarse con el tren: '
        + `${model.ridden.filter(item => item.moved !== false)
          .map(({ object, rides }) => `${object} con ${rides}`).join(', ')}.`]
      : []),
    ...((model.ridden ?? []).some(item => item.moved === false && ridesGear(item))
      ? [(still => `${tally(still.length, 'pieza', 'piezas')} que FlightGear deja ${still.length === 1 ? 'quieta' : 'quietas'} `
        + `(con el tren recogido ${still.length === 1 ? 'colgaría' : 'colgarían'} bajo sus compuertas) `
        + `${still.length === 1 ? 'se mueve' : 'se mueven'} con la parte de otra para plegarse con el tren: `
        + `${still.map(({ object, rides }) => `${object} con ${rides}`).join(', ')}.`)(
        model.ridden.filter(item => item.moved === false && ridesGear(item)))]
      : []),
    // Modelos 3D v2 (PR 6): those FlightGear leaves static on a part that is not the gear (the King Air's flap strips).
    ...((model.ridden ?? []).some(item => item.moved === false && !ridesGear(item))
      ? [(still => `${tally(still.length, 'pieza', 'piezas')} que FlightGear deja ${still.length === 1 ? 'quieta' : 'quietas'} `
        + `${still.length === 1 ? 'se mueve' : 'se mueven'} con la parte de otra, a la que ${still.length === 1 ? 'pertenece' : 'pertenecen'}: `
        + `${still.map(({ object, rides }) => `${object} con ${rides}`).join(', ')}.`)(
        model.ridden.filter(item => item.moved === false && !ridesGear(item)))]
      : []),
    // Modelos 3D v2 (PR 5): the animations the recipe adds (recipe.addAnimations), each with its reason.
    ...(recipe.addAnimations ?? []).map(item => `Añadida una animación que la fuente no tiene: ${item.why}.`),
    // Modelos 3D v2 (PR 6): one animation of some objects fixed at a value (recipe.bakeAnimations), with its reason.
    ...(recipe.tessellate ? ['Los polígonos cóncavos de la fuente (la piel que rodea cada ventanilla) se parten en '
      + 'triángulos sin tapar sus huecos, como los dibuja FlightGear.'] : []),
    ...(recipe.openAo ? [`Sin oclusión precalculada en ${recipe.openAo.join(' y ')}: con tan pocos vértices, los del `
      + 'pie, dentro del fuselaje, oscurecían la pieza entera.'] : []),
    ...(recipe.decalAo ? [`${recipe.decalAo.join(' y ')} no da oclusión precalculada: son láminas sobre la piel y `
      + 'ennegrecían los vértices que tapan.'] : []),
    ...(recipe.notes ?? []),
    ...(recipe.namePlace ? [`El nombre de la aerolínea se pinta en otro sitio del que mide la app: ${recipe.namePlace.why}.`]
      : []),
    ...(recipe.bakeAnimations ?? []).map(item => `Fijada una animación de la fuente: ${item.why}.`),
    // Modelos 3D v2 (PR 6): the animations of a left-out object that also move kept ones (recipe.skipAnimations).
    ...(recipe.skipAnimations ?? []).map(item => `Sin las animaciones de ${item.object}: ${item.why}.`),
    ...(recipe.lights?.add ?? []).map(item => `Añadida una luz ${item.kind}: ${item.why}.`),
    ...(recipe.pitchDeg
      ? [`Girado todo el modelo ${decimal(Math.abs(recipe.pitchDeg), 2)}° con el morro hacia ${recipe.pitchDeg < 0 ? 'abajo' : 'arriba'} `
        + `(forma, partes y luces por igual): ${recipe.pitchWhy}.`]
      : []),
    ...(recipe.stretch
      ? [`Estirado a lo largo ×${decimal(recipe.stretch.factor, 3)}, con los rotores enteros (cada uno se mueve con su eje): `
        + `${recipe.stretch.why}.`]
      : []),
    // Modelos 3D v2 (PR 5): the whole model scaled as its XML scales it (recipe.scale).
    ...((recipe.scale ?? 1) !== 1
      ? [`Escalado entero × ${decimal(recipe.scale, 5)} desde su origen, como lo escala su XML con una animación scale `
        + 'sin objetos (el recorrido de FlightGear de la tubería no la lee).']
      : []),
    ...(model.lights.length > 0 ? [`${tally(model.lights.length, 'luz colocada', 'luces colocadas')}.`] : []),
    ...levelChanges(levels.stats),
    // Modelos 3D v2 (PR 6): a recipe's hero: false keeps l1 alone (lib/levels.mjs buildLevels withHero).
    ...(recipe.hero === false && levels.l2 === null && levels.stats.hero.sourceTriangles > LEVEL_LIMITS.l1.triangles
      ? [`Sin nivel l2: las piezas curadas tienen ${integer(levels.stats.hero.sourceTriangles)} triángulos, apenas por `
        + `encima de los ${integer(LEVEL_LIMITS.l1.triangles)} del l1, y un l2 no mostraría nada que el l1 no tenga.`]
      : []),
  ];
  const changes = recipe.kind === 'legacy'
    ? [...model.log.map(text => ({ date: CHANGE_DATE_V1, text })), ...v2Changes]
    : [...model.log, ...v2Changes];
  const dims = {
    lengthM: round(box.max[1] - box.min[1]), spanM: round(box.max[0] - box.min[0]), heightM: round(box.max[2]),
  };
  const entry = {
    name: recipe.name,
    proxy: Boolean(recipe.proxy),
    licence,
    changeDate: changeDateOf(icao),
    dims,
    gear: recipe.gear,
    parts: model.parts.length,
    spinParts: model.parts.filter(part => SPIN_KINDS.includes(part.kind)).length,
    lights: model.lights.length,
    files,
    sources: entrySources(notice),
  };
  const entryErrors = validateEntry(entry, icao);
  if (entryErrors.length > 0) throw new Error(`${icao}: entry.json breaks the contract: ${entryErrors.join('; ')}`);
  fs.writeFileSync(path.join(dir, ENTRY_FILE), `${JSON.stringify(entry, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'LICENSE'), readLicenceText(licence));
  fs.writeFileSync(path.join(dir, 'NOTICE.md'), noticeMarkdown({
    icao, name: recipe.name, proxy: Boolean(recipe.proxy), proxyNote: recipe.proxyNote, licence,
    changeDate: changeDateOf(icao), sources: notice, changes, counts: model.counts, generated: generatedBy(recipe, model.parts),
    files,
  }));
  fs.writeFileSync(path.join(dir, 'SOURCE.md'), sourceMarkdown({ icao, sources: notice, files }));
  const summary = `${icao}: ${files.l2 ? `l2 ${files.l2.triangles} △ ${files.l2.bytes} B, ` : 'sin l2, '}`
    + `l1 ${files.l1.triangles} △ ${files.l1.bytes} B; ${dims.lengthM} × ${dims.spanM} × ${dims.heightM} m; `
    + `${model.parts.length} partes, ${model.lights.length} luces, ${doors.length} puertas; AO media `
    + `${levels.stats.hero.ao.mean}; suelo ${decimal(model.groundM, 2)} m`;
  return { entry, summary };
}

// ── Main ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { sources: null, only: null, out: DEFAULT_OUT, inspect: false, determinism: false, workers: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--only') args.only = argv[++i].split(',').map(code => code.trim().toUpperCase()).filter(Boolean);
    else if (arg === '--out') args.out = path.resolve(argv[++i]);
    else if (arg === '--workers') args.workers = Number(argv[++i]);
    else if (arg === '--inspect') args.inspect = true;
    else if (arg === '--check-determinism') args.determinism = true;
    else if (arg === '--check-published') args.published = true;
    else if (!args.sources && !arg.startsWith('--')) args.sources = path.resolve(arg);
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!args.sources) {
    throw new Error('usage: build-aircraft-models.mjs <sources-dir> [--only A320,B738] [--out dir] [--workers n] '
      + '[--inspect] [--check-determinism] [--check-published]');
  }
  return args;
}

/** Build `codes` into `out` (one folder each) and assemble its manifest. Returns the summaries. */
export async function buildAll(codes, { sourcesDir, out, workers, inspect = false, log = console.log }) {
  const pins = loadPins(SOURCES_FILE);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const summaries = [];
  for (const icao of codes) {
    const started = Date.now();
    const built = await buildType(icao, { sourcesDir, pins, io, dir: path.join(out, icao), workers, inspect, log });
    if (built) {
      summaries.push(built.summary);
      log(`${built.summary} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    }
  }
  if (!inspect) {
    const manifest = assembleFolder(out);
    log(`manifest: ${Object.keys(manifest.aircraft).length} tipos, ${manifest.totalBytes} B `
      + `(${(manifest.totalBytes / 1024 / 1024).toFixed(2)} MiB)`);
  }
  return summaries;
}

// Every file under `dir`, relative, sorted.
function listFiles(dir) {
  const files = [];
  const walk = (at, prefix) => {
    for (const name of fs.readdirSync(at).sort()) {
      const full = path.join(at, name);
      if (fs.statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else files.push(`${prefix}${name}`);
    }
  };
  walk(dir, '');
  return files;
}

// The differences between the files `files` of two folders (none: []).
function compareFiles(a, b, files) {
  const differences = [];
  for (const file of files) {
    const [fa, fb] = [path.join(a, file), path.join(b, file)];
    if (!fs.existsSync(fa) || !fs.existsSync(fb)) differences.push(`${file}: only in one build`);
    else if (!fs.readFileSync(fa).equals(fs.readFileSync(fb))) differences.push(`${file}: the bytes differ`);
  }
  return differences;
}

/**
 * Build `codes` once in a temporary folder and compare every file of their folders with `published` (and manifest.json
 * when `codes` are all the types it lists). Returns the differences (none: []).
 */
export async function checkPublished(codes, { sourcesDir, workers, published = DEFAULT_OUT, log = console.log }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'elevant-models-'));
  try {
    await buildAll(codes, { sourcesDir, out: root, workers, log });
    const listed = Object.keys(JSON.parse(fs.readFileSync(path.join(published, 'manifest.json'), 'utf8')).aircraft);
    const all = listed.length === codes.length && listed.every(code => codes.includes(code));
    const files = new Set(all ? ['manifest.json'] : []);
    for (const code of codes) {
      for (const dir of [root, published]) {
        if (fs.existsSync(path.join(dir, code))) for (const file of listFiles(path.join(dir, code))) files.add(`${code}/${file}`);
      }
    }
    const differences = compareFiles(root, published, [...files].sort());
    log(`published: ${files.size} files of ${codes.length} types against ${published}, `
      + `${differences.length === 0 ? 'identical' : 'DIFFERENT'}`);
    return differences;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/**
 * Build `codes` twice in two temporary folders (the second time with another number of occlusion threads) and compare
 * every byte. Returns the differences (none: []).
 */
export async function checkDeterminism(codes, { sourcesDir, workers = defaultAoWorkers(), log = console.log }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'elevant-models-'));
  const [a, b] = ['a', 'b'].map(name => path.join(root, name));
  try {
    await buildAll(codes, { sourcesDir, out: a, workers, log });
    await buildAll(codes, { sourcesDir, out: b, workers: workers === 1 ? 2 : 1, log });
    const [listA, listB] = [listFiles(a), listFiles(b)];
    const differences = compareFiles(a, b, [...new Set([...listA, ...listB])]);
    const digest = createHash('sha256');
    for (const file of listA) digest.update(file).update(fs.readFileSync(path.join(a, file)));
    log(`determinism: ${listA.length} files in ${root}, ${differences.length === 0 ? 'identical' : 'DIFFERENT'} `
      + `(sha256 ${digest.digest('hex').slice(0, 16)})`);
    return differences;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const codes = args.only ?? MODEL_TYPE_ORDER.filter(code => RECIPE_TYPES.includes(code));
  for (const code of codes) if (!RECIPE_TYPES.includes(code)) throw new Error(`${code}: no recipe`);
  if (args.published) {
    const differences = await checkPublished(codes, { sourcesDir: args.sources, workers: args.workers });
    for (const difference of differences) console.error(difference);
    if (differences.length > 0) process.exitCode = 1;
    return;
  }
  if (args.determinism) {
    const differences = await checkDeterminism(codes, { sourcesDir: args.sources, workers: args.workers });
    for (const difference of differences) console.error(difference);
    if (differences.length > 0) process.exitCode = 1;
    return;
  }
  await buildAll(codes, { sourcesDir: args.sources, out: args.out, workers: args.workers, inspect: args.inspect });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
  });
}
