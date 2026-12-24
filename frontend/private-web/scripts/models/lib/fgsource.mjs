// A FlightGear aircraft (AC3D + XML, lib/recipes.mjs `kind: 'fg'`) as the pieces, parts and lights of a v2 model:
// the exterior is walked from its -set.xml as SimGear would (lib/fgxml.mjs, only pinned files, nothing executed),
// every shown .ac read into the app's frame (lib/ac3d.mjs) with the animations above each object, then curated
// (lib/curate.mjs), classified (lib/classes.mjs), split into moving parts (lib/parts.mjs) and its lights placed
// (lib/fglights.mjs), each light posed as its pieces are and riding the part whose chain is its own.

import { readAc3dPieces, readAc3dTree } from './ac3d.mjs';
import { classifyPieces } from './classes.mjs';
import { curate } from './curate.mjs';
import { assembleExterior, objectStates, placeAnimation, resolveAxisObjects, transformPoint } from './fgxml.mjs';
import { lightsFromModel, poseLights } from './fglights.mjs';
import { buildParts } from './parts.mjs';

// The pieces of one source: its exterior's shown .ac files, each piece in the app's frame with its object's stack.
function sourcePieces(source, sources, recipe) {
  const resolver = sources.resolverOf(source.repo);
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
    const read = readAc3dPieces(resolver.read(ac.source), { source: ac.source, frame: 'ac' });
    for (const piece of read.pieces) {
      const p = piece.positions;
      for (let i = 0; i < p.length; i += 3) p.set(transformPoint(ac.matrix, [p[i], p[i + 1], p[i + 2]]), i);
      const object = byObject.get(`${ac.id}|${piece.path}`) ?? { stack: [], frames: [], visible: true, hiddenBy: [] };
      pieces.push(object.visible === false
        ? { ...piece, keep: false, reason: `fg:${object.hiddenBy.join('; ') || 'hidden'}` } : piece);
      stacks.push(object.stack.map((id, k) => ({ animation: id, ...placeAnimation(exterior, id, object.frames[k]) })));
    }
  }
  return { exterior, pieces, stacks, objectsOf };
}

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
 * A FlightGear recipe's model: `{ pieces (classified, posed at rest, with their parts; dropped ones keep: false with
 * their reason), parts, lights, curation (lib/curate.mjs result without its pieces), report (lib/parts.mjs), lightReport,
 * errors }`. Several sources are joined in the order of the recipe (their parts and lights from the first only).
 */
export function readFgModel(recipe, sources) {
  const all = [];
  const allStacks = [];
  let first = null;
  for (const source of recipe.sources) {
    const read = sourcePieces(source, sources, recipe);
    first ??= read;
    all.push(...read.pieces);
    allStacks.push(...read.stacks);
  }
  const curation = curate(all, recipe);
  const classified = classifyPieces(curation.pieces, { fuselage: curation.fuselage, overrides: recipe.overrides ?? [] });
  // The lights are found first so that buildParts poses them with the pieces: each light's whole stack, placed as the
  // pieces' are, gets the static pose those pieces get and rides the part whose chain is its own.
  const found = lightsFromModel(first.exterior, { objectsOf: first.objectsOf, axisZM: curation.fuselage?.axisZM });
  const drop = new Set(recipe.lights?.drop ?? []);
  const kept = found.lights.map((light, i) => ({ light, detail: found.details[i] }))
    .filter(({ light }) => !drop.has(light.kind));
  const lightStacks = kept.map(({ detail }) => detail.stack
    .map((id, k) => ({ animation: id, ...placeAnimation(first.exterior, id, detail.frames[k]) })));
  const built = buildParts(classified, first.exterior.animations, {
    recipe: {
      driverMap: recipe.driverMap, bake: { ...numericValues(recipe.fixed), ...(recipe.bake ?? {}) }, blades: recipe.blades,
      kinds: recipe.kinds, staticCompression: recipe.staticCompression, ride: recipe.ride,
    },
    stacks: (piece, i) => allStacks[i],
    extraStacks: lightStacks,
  });
  const lights = poseLights({ lights: kept.map(k => k.light), details: kept.map(k => k.detail) },
    (detail, i) => built.extra[i])
    .map(light => (recipe.lights?.cone?.[light.kind] && light.coneDeg !== undefined
      ? { ...light, coneDeg: recipe.lights.cone[light.kind] } : light));
  const { pieces: _curated, ...curationStats } = curation;
  return {
    pieces: built.pieces,
    parts: built.parts,
    lights,
    curation: curationStats,
    report: built.report,
    lightReport: { dropped: found.dropped, unclassified: found.unclassified, details: kept.map(k => k.detail) },
    errors: built.errors,
  };
}
