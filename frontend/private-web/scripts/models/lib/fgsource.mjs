// A FlightGear aircraft (AC3D + XML, lib/recipes.mjs `kind: 'fg'`) as the pieces, parts and lights of a v2 model:
// the exterior is walked from its -set.xml as SimGear would (lib/fgxml.mjs, only pinned files, nothing executed),
// every shown .ac read into the app's frame (lib/ac3d.mjs) with the animations above each object, then curated
// (lib/curate.mjs), classified (lib/classes.mjs), split into moving parts (lib/parts.mjs) and its lights placed
// (lib/fglights.mjs), each light posed as its pieces are and riding the part whose chain is its own.

import { readAc3dPieces, readAc3dTree } from './ac3d.mjs';
import { classifyPieces, nameMatches } from './classes.mjs';
import { curate } from './curate.mjs';
import { assembleExterior, objectStates, placeAnimation, resolveAxisObjects, transformPoint } from './fgxml.mjs';
import { DEFAULT_BEAMS, DIRECTED_LIGHT_KINDS, LIGHT_KINDS, lightsFromModel, poseLights } from './fglights.mjs';
import { piecesBounds } from './model.mjs';
import { makePanes } from './panes.mjs';
import { buildParts } from './parts.mjs';

// The pieces of one source: its exterior's shown .ac files, each piece in the app's frame with its object's stack.
// The files of `repos` as one aircraft folder: a path is the first repository's that pins it (a model whose XML names
// files only a donor repository has: omega13a's 737-900 and YV3399's wings, tail and nose gear).
export function layeredResolver(sources, repos) {
  const resolvers = repos.map(repo => sources.resolverOf(repo));
  const owner = filePath => resolvers.find(resolver => resolver.exists(filePath)) ?? null;
  return {
    exists: filePath => owner(filePath) !== null,
    read: filePath => owner(filePath)?.read(filePath) ?? null,
  };
}

function sourcePieces(source, sources, recipe) {
  const resolver = layeredResolver(sources, [source.repo, ...(source.donors ?? [])]);
  const properties = { ...(recipe.fixed ?? {}), ...(source.properties ?? {}) };
  const exterior = assembleExterior(source.set ?? source.xml, resolver, {
    properties, keep: source.keep ?? [], drop: source.drop ?? [],
  });
  // The walker keeps a model XML it could not read as an error and goes on without it: a file that is not the pinned
  // one (or not well formed) would silently leave its geometry out, so it stops the build here.
  if (exterior.errors.length > 0) {
    throw new Error(`fgsource: ${source.repo}: ${exterior.errors.map(e => `${e.file}: ${e.message}`).join('; ')}`);
  }
  const trees = new Map();
  const objectsOf = file => {
    if (!trees.has(file)) {
      const data = resolver.read(file);
      trees.set(file, data ? readAc3dTree(data).objects : []);
    }
    return trees.get(file);
  };
  resolveAxisObjects(exterior, objectsOf);
  const byObject = new Map();
  for (const object of objectStates(exterior, objectsOf)) {
    const key = `${object.ac}|${object.path}`;
    if (!byObject.has(key)) byObject.set(key, object);
  }
  const pieces = [];
  const stacks = [];
  for (const ac of exterior.acs) {
    if (exterior.instances[ac.instance].shown === false) continue;
    const read = readAc3dPieces(resolver.read(ac.source), {
      source: ac.source, frame: 'ac', tessellate: recipe.tessellate === true,
    });
    for (const piece of read.pieces) {
      const p = piece.positions;
      for (let i = 0; i < p.length; i += 3) p.set(transformPoint(ac.matrix, [p[i], p[i + 1], p[i + 2]]), i);
      const object = byObject.get(`${ac.id}|${piece.path}`) ?? { stack: [], frames: [], visible: true, hiddenBy: [] };
      pieces.push(object.visible === false
        ? { ...piece, keep: false, reason: `fg:${object.hiddenBy.join('; ') || 'hidden'}` } : piece);
      stacks.push(object.stack.map((id, k) => ({ animation: id, ...placeAnimation(exterior, id, object.frames[k]) })));
    }
  }
  return takeAndPlace(source, { exterior, pieces, stacks, objectsOf });
}

// Modelos 3D v2 (PR 5): a source may give only some of its objects (`objects`: names or RegExps, as the recipe's
// include) and be moved as a whole by `offsetM` (metres in the app's frame), its animations' centres with it, so a
// donor's wing, tail or gear sits on another source's fuselage. The objects it does not give are not read at all.
// Modelos 3D v2 (PR 6): a donor's piece may also be fitted onto another wing (`placeM: { fromM, toM, scale }`, metres
// in the app's frame): each point p goes to toM + scale × (p − fromM), scale one factor per axis (the A350's winglet,
// brought to the A330's wingtip as the A330-900's sharklet). Only for pieces the build leaves rigid: the centres of
// their animations move with them, their axes stay.
export function placeOf(placeM) {
  if (!placeM) return null;
  const { fromM, toM, scale } = placeM;
  const triple = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  if (!triple(fromM) || !triple(toM) || !triple(scale) || !scale.every(v => v > 0)) {
    throw new Error('fgsource: placeM is { fromM: [x, y, z], toM: [x, y, z], scale: [sx, sy, sz] > 0 }');
  }
  return point => point.map((v, k) => toM[k] + scale[k] * (v - fromM[k]));
}

function takeAndPlace(source, read) {
  const offset = source.offsetM ?? [0, 0, 0];
  if (!Array.isArray(offset) || offset.length !== 3 || !offset.every(Number.isFinite)) {
    throw new Error(`fgsource: ${source.repo}: offsetM is [x, y, z] in metres`);
  }
  const take = source.objects ? read.pieces.map(piece => nameMatchesAny(piece, source.objects)) : null;
  if (take && !take.some(Boolean)) {
    throw new Error(`fgsource: ${source.repo}: none of its objects is ${source.objects}`);
  }
  const place = placeOf(source.placeM);
  const moved = offset.some(v => v !== 0) || place !== null;
  const shift = point => (place ? place(point) : point).map((v, k) => v + offset[k]);
  const pieces = [];
  const stacks = [];
  read.pieces.forEach((piece, i) => {
    if (take && !take[i]) return;
    if (moved) {
      const p = Float32Array.from(piece.positions);
      for (let j = 0; j < p.length; j += 3) p.set(shift([p[j], p[j + 1], p[j + 2]]), j);
      pieces.push({ ...piece, positions: p });
    } else {
      pieces.push(piece);
    }
    stacks.push(moved ? read.stacks[i].map(entry => ({ ...entry, center: shift(entry.center ?? [0, 0, 0]) }))
      : read.stacks[i]);
  });
  return { ...read, pieces, stacks, offset, moved, shift };
}

const nameMatchesAny = (piece, list) => list.some(matcher => nameMatches(piece, matcher));

// The fixed properties a step may be baked at: numbers, and switches as 1 or 0 (text is only for the walker).
function numericValues(fixed = {}) {
  const out = {};
  for (const [property, value] of Object.entries(fixed)) {
    if (typeof value === 'boolean') out[property] = value ? 1 : 0;
    else if (Number.isFinite(value)) out[property] = value;
  }
  return out;
}

/**
 * The lights the recipe places on objects of the model (`lights.objects`: { object name: kind }), for a model that
 * draws its lights as billboards and declares none of the three kinds lib/fglights.mjs reads (FGMEMBERS' 757-200: rednav,
 * strobelight_1, beacon_1… placed by constant translations, select'ed by multiplayer switches): each one at the centre
 * of its object's pieces in the rest pose (kept or dropped: the billboards themselves are effects the recipe excludes),
 * riding their part; a directed kind takes the kind's direction and cone (DEFAULT_BEAMS, or the recipe's cone). Throws
 * for a kind the contract does not have or an object no piece is named.
 */
export function objectLights(pieces, recipe) {
  return Object.entries(recipe.lights?.objects ?? {}).map(([name, kind]) => {
    if (!LIGHT_KINDS.includes(kind)) throw new Error(`fgsource: the recipe makes ${name} a light of kind ${kind}`);
    const own = pieces.filter(piece => piece.name === name && piece.indices.length > 0);
    if (own.length === 0) throw new Error(`fgsource: the recipe makes ${name} a light, but no piece has its name`);
    const box = piecesBounds(own);
    const pos = box.min.map((v, k) => Math.round(((v + box.max[k]) / 2) * 1e6) / 1e6 + 0);
    const beam = DIRECTED_LIGHT_KINDS.includes(kind) ? DEFAULT_BEAMS[kind] : null;
    return {
      kind, pos,
      ...(beam ? { dir: [...beam.dir], coneDeg: recipe.lights?.cone?.[kind] ?? beam.coneDeg } : {}),
      part: own[0].part,
    };
  });
}

/**
 * The lights the recipe adds (`lights.add`: [{ kind, pos (the app's frame), why }]) where the model's XML places one
 * that FlightGear loses (omega13a's left landing light, whose <model> SimGear's numbering overwrites): rigid, a directed
 * kind with its default beam (or the recipe's cone). Throws for a kind the contract does not have.
 */
export function addedLights(recipe) {
  return (recipe.lights?.add ?? []).map(({ kind, pos }) => {
    if (!LIGHT_KINDS.includes(kind)) throw new Error(`fgsource: the recipe adds a light of kind ${kind}`);
    const beam = DIRECTED_LIGHT_KINDS.includes(kind) ? DEFAULT_BEAMS[kind] : null;
    return {
      kind, pos: [...pos],
      ...(beam ? { dir: [...beam.dir], coneDeg: recipe.lights?.cone?.[kind] ?? beam.coneDeg } : {}),
      part: 0,
    };
  });
}

/**
 * The animations the recipe adds to a model that lacks them (`addAnimations`: [{ objects: [names], type: 'rotate' |
 * 'translate', property, factor? | table?, center, axis, why }], centre and axis in the app's frame: naviat's 737 MAX 8,
 * whose nose gear never retracts). Each joins `animations` (a copy) and goes outermost on the stack of every piece of
 * its objects, as SimGear would nest an animation of the model's root XML written after the rest. Returns the
 * animations and the stacks; throws for an object no piece is named.
 */
export function addAnimations(recipe, pieces, animations, stacks) {
  const added = recipe.addAnimations ?? [];
  if (added.length === 0) return { animations, stacks };
  const allAnimations = [...animations];
  const allStacks = [...stacks];
  added.forEach((item, k) => {
    const index = allAnimations.length;
    const { objects, why: _why, ...rest } = item;
    allAnimations.push({ ...rest, objects: [...objects], xml: 'recipe.addAnimations', order: k, written: null });
    const names = new Set(objects);
    const seen = new Set();
    pieces.forEach((piece, i) => {
      if (!names.has(piece.name)) return;
      seen.add(piece.name);
      allStacks[i] = [...allStacks[i], { animation: index, center: [...item.center], axis: [...item.axis] }];
    });
    const missing = objects.filter(name => !seen.has(name));
    if (missing.length > 0) throw new Error(`fgsource: the recipe animates ${missing.join(', ')}, but no piece has that name`);
  });
  return { animations: allAnimations, stacks: allStacks };
}

/**
 * Modelos 3D v2 (PR 6): the stacks without the animations the recipe skips (`skipAnimations`: [{ object, why }]), every
 * animation that names one of those objects, for an object the recipe leaves out whose animations also move kept ones
 * (the c172p's blurred disc, Propeller.Fast, spins with the Spinner a second time). Throws for a rule no animation
 * names.
 */
export function skipAnimations(recipe, animations, stacks) {
  const rules = recipe.skipAnimations ?? [];
  if (rules.length === 0) return stacks;
  const skipped = new Set();
  for (const rule of rules) {
    const named = animations.flatMap((animation, i) => (animation.objects.includes(rule.object) ? [i] : []));
    if (named.length === 0) throw new Error(`fgsource: the recipe skips the animations of ${rule.object}, but none names it`);
    for (const index of named) skipped.add(index);
  }
  return stacks.map(stack => stack.filter(entry => !skipped.has(entry.animation)));
}

/**
 * Modelos 3D v2 (PR 6): the pieces with the islands the recipe splits off (`splits`: [{ match, as, box: { min, max },
 * why }]), for a part the source modelled inside another object: the AS350's skids and cross tubes are islands of its
 * fuselage objects. An island (triangles joined by shared corners) of a piece `match` names whose bounds lie wholly in
 * `box` (the app's frame, metres, before any fit) becomes a piece of its own named `as`, with the piece's material,
 * flags and stack; the rules run in order. Returns { pieces, stacks, moved: [{ as, triangles }] }; throws for a rule
 * that moves nothing.
 */
export function splitPieces(recipe, pieces, stacks) {
  const moved = [];
  let current = { pieces, stacks };
  for (const rule of recipe.splits ?? []) {
    const { triangles, ...next } = splitOff(rule, current.pieces, current.stacks);
    if (triangles === 0) throw new Error(`fgsource: the recipe splits off ${rule.as}, but no island lies in its box`);
    moved.push({ as: rule.as, triangles });
    current = next;
  }
  return { ...current, moved };
}

// One rule of splitPieces, in order: the rules after it see its pieces.
function splitOff({ match, box, as }, pieces, stacks) {
  const outPieces = [];
  const outStacks = [];
  let triangles = 0;
  pieces.forEach((piece, i) => {
    if (!nameMatches(piece, match)) {
      outPieces.push(piece);
      outStacks.push(stacks[i]);
      return;
    }
    const { positions, indices } = piece;
    const vertices = positions.length / 3;
    const parent = Uint32Array.from({ length: vertices }, (_, v) => v);
    const find = v => {
      let root = v;
      while (parent[root] !== root) root = parent[root];
      while (parent[v] !== root) [parent[v], v] = [root, parent[v]];
      return root;
    };
    const join = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    };
    const corner = new Map();
    for (let v = 0; v < vertices; v += 1) {
      const key = `${positions[v * 3]} ${positions[v * 3 + 1]} ${positions[v * 3 + 2]}`;
      if (corner.has(key)) join(v, corner.get(key));
      else corner.set(key, v);
    }
    for (let t = 0; t < indices.length; t += 3) {
      join(indices[t], indices[t + 1]);
      join(indices[t], indices[t + 2]);
    }
    const inside = new Map();
    for (let v = 0; v < vertices; v += 1) {
      const root = find(v);
      const ok = [0, 1, 2].every(a => positions[v * 3 + a] >= box.min[a] && positions[v * 3 + a] <= box.max[a]);
      inside.set(root, (inside.get(root) ?? true) && ok);
    }
    const halves = [[], []];
    for (let t = 0; t < indices.length; t += 3) {
      halves[inside.get(find(indices[t])) ? 1 : 0].push(indices[t], indices[t + 1], indices[t + 2]);
    }
    const pieceOf = (list, extra) => {
      const map = new Map();
      const pos = [];
      const idx = list.map(v => {
        if (!map.has(v)) {
          map.set(v, map.size);
          pos.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
        }
        return map.get(v);
      });
      return { ...piece, ...extra, positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
    };
    if (halves[1].length === 0) {
      outPieces.push(piece);
      outStacks.push(stacks[i]);
      return;
    }
    triangles += halves[1].length / 3;
    if (halves[0].length > 0) {
      outPieces.push(pieceOf(halves[0], {}));
      outStacks.push(stacks[i]);
    }
    const parentPath = piece.path.split('/').slice(0, -1);
    outPieces.push(pieceOf(halves[1], { name: as, path: [...parentPath, as].join('/') }));
    outStacks.push(stacks[i]);
  });
  return { pieces: outPieces, stacks: outStacks, triangles };
}

/**
 * Modelos 3D v2 (PR 6): the pieces of the files the recipe rescales (`rescale`: [{ file, factor, center, why }]), for a
 * static <scale> animation the parts cannot hold: the AS350 draws its tail rotor (TailRotor/*.ac) at 0.76 by an
 * <overlay> of its include. Every piece whose source file `file` (a RegExp) matches is scaled by `factor` about
 * `center` (the app's frame, metres, before any fit); throws for a rule no piece matches.
 */
export function rescalePieces(recipe, pieces) {
  const rules = recipe.rescale ?? [];
  if (rules.length === 0) return pieces;
  const used = new Set();
  const out = pieces.map(piece => {
    const rule = rules.find(item => item.file.test(piece.source));
    if (!rule) return piece;
    used.add(rule);
    const { center, factor } = rule;
    return { ...piece, positions: Float32Array.from(piece.positions, (v, k) => center[k % 3] + (v - center[k % 3]) * factor) };
  });
  const unused = rules.filter(rule => !used.has(rule)).map(rule => String(rule.file));
  if (unused.length > 0) throw new Error(`fgsource: the recipe rescales ${unused.join(', ')}, but no piece comes from it`);
  return out;
}

/**
 * A FlightGear recipe's model: `{ pieces (classified, posed at rest, with their parts; dropped ones keep: false with
 * their reason), parts, lights, curation (lib/curate.mjs result without its pieces), report (lib/parts.mjs), lightReport,
 * errors }`. Several sources are joined in the order of the recipe (their parts and lights from the first only); a source
 * reads the files its `donors` (repositories) pin and it does not, and one with neither set nor xml only lends.
 */
export function readFgModel(recipe, sources) {
  const all = [];
  const allStacks = [];
  // The animations of every source, one list (a source's stacks point past those of the sources before it).
  const animations = [];
  let first = null;
  // A source without a set or model XML only lends files to another (its `donors`).
  for (const source of recipe.sources.filter(own => own.set || own.xml)) {
    const read = sourcePieces(source, sources, recipe);
    first ??= read;
    const base = animations.length;
    animations.push(...read.exterior.animations);
    all.push(...read.pieces);
    allStacks.push(...read.stacks.map(stack => (base === 0 ? stack
      : stack.map(entry => ({ ...entry, animation: entry.animation + base })))));
  }
  // Modelos 3D v2 (PR 6): the panes of the holes a source leaves in its skin, moving as the skin does (lib/panes.mjs).
  for (const { piece, of } of makePanes(all, recipe.panes)) {
    all.push(piece);
    allStacks.push(allStacks[of]);
  }
  const split = splitPieces(recipe, rescalePieces(recipe, all), skipAnimations(recipe, animations, allStacks));
  const extended = addAnimations(recipe, split.pieces, animations, split.stacks);
  const curation = curate(split.pieces, recipe);
  const classified = classifyPieces(curation.pieces, { fuselage: curation.fuselage, overrides: recipe.overrides ?? [] });
  // The lights are found first so that buildParts poses them with the pieces: each light's whole stack, placed as the
  // pieces' are, gets the static pose those pieces get and rides the part whose chain is its own.
  const found = lightsFromModel(first.exterior, {
    objectsOf: first.objectsOf, axisZM: curation.fuselage?.axisZM, families: recipe.lights?.families,
  });
  const drop = new Set(recipe.lights?.drop ?? []);
  // The first source's lights move with it (offsetM).
  const kept = found.lights.map((light, i) => ({ light: first.moved ? { ...light, pos: first.shift(light.pos) } : light,
    detail: found.details[i] }))
    .filter(({ light }) => !drop.has(light.kind));
  const lightStacks = kept.map(({ detail }) => detail.stack.map((id, k) => {
    const placed = placeAnimation(first.exterior, id, detail.frames[k]);
    const center = first.shift(placed.center ?? [0, 0, 0]);
    return { animation: id, ...placed, ...(first.moved ? { center } : {}) };
  }));
  const built = buildParts(classified, extended.animations, {
    recipe: {
      driverMap: recipe.driverMap,
      bake: { ...numericValues(recipe.fixed), ...(recipe.bake ?? {}) }, blades: recipe.blades,
      kinds: recipe.kinds, staticCompression: recipe.staticCompression, ride: recipe.ride,
      mergeSlides: recipe.mergeSlides, bakeAnimations: recipe.bakeAnimations,
    },
    stacks: (piece, i) => extended.stacks[i],
    extraStacks: lightStacks,
  });
  const lights = poseLights({ lights: kept.map(k => k.light), details: kept.map(k => k.detail) },
    (detail, i) => built.extra[i])
    .map(light => (recipe.lights?.cone?.[light.kind] && light.coneDeg !== undefined
      ? { ...light, coneDeg: recipe.lights.cone[light.kind] } : light))
    .concat(objectLights(built.pieces, recipe), addedLights(recipe));
  const { pieces: _curated, ...curationStats } = curation;
  return {
    pieces: built.pieces,
    parts: built.parts,
    lights,
    curation: curationStats,
    splits: split.moved,
    report: built.report,
    lightReport: { dropped: found.dropped, unclassified: found.unclassified, details: kept.map(k => k.detail) },
    errors: built.errors,
  };
}
