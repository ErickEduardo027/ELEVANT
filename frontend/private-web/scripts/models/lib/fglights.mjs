// The lights of a FlightGear model (lib/fgxml.mjs), in the form of the contract (src/features/maps/aircraft/
// modelContract.js, plan «Modelos 3D v2»): every place a model declares a light becomes a candidate, candidates closer
// than `mergeM` are one light, and each gets a kind of the contract by its names, its colour and its place. Three
// sources, as SimGear builds them:
//   - compositor <light> elements (SGLight::appendLight): position x-m/y-m/z-m, direction (x/y/z, pitch/roll/heading
//     or a look-at point, turning (0, 0, −1)), spot-cutoff (half the cone, degrees), range-m, diffuse colour;
//   - light sub-models (<model> under a Lights folder or named as a light, among them FGDATA's
//     Aircraft/Generic/spotlight.xml with its <overlay><params>): their origin, and the overlay's direction and colour;
//   - light animations (type light, Rembrandt): position/x…, direction/x…, cutoff (half the cone), far-m, diffuse.
// The contract's coneDeg is the full angle: twice SimGear's cutoff. Only the directed kinds keep a direction and a cone
// (the model's, or the kind's default when the model gives none, with a note). A light is dropped when a static
// variant hides it (a select false, an instance not shown); one whose stack has a moving animation hangs from a part:
// its `part` is null and its details' `movedBy` lists those animations (innermost first) for the part builder
// (poseLights, which also puts every light in the pose its pieces get); a rigid light has part 0. Pure.

import { LIGHT_KINDS } from '../../../src/features/maps/aircraft/modelContract.js';
import {
  transformDirection as poseDirection, transformPoint as posePoint,
} from '../../../src/features/maps/aircraft/partsMath.js';
import {
  TRANSFORM_TYPES, animationStacks, headingPitchRoll, transformDirection, transformPoint, unitVector,
} from './fgxml.mjs';

export { LIGHT_KINDS };

/**
 * The lights the pipeline gives a direction and a cone: they shine one way. The contract allows `dir` and `coneDeg` on
 * any light and checks them only when present; which kinds carry them is the pipeline's choice. The others
 * (navigation, beacons, strobes) carry neither: their kind says how they shine.
 */
export const DIRECTED_LIGHT_KINDS = Object.freeze([
  'landing-left', 'landing-right', 'landing-nose', 'taxi', 'turnoff-left', 'turnoff-right', 'logo-left', 'logo-right',
  'wing-left', 'wing-right',
]);

const LIGHTISH = /light|lamp|beacon|strobe|nav|landing|taxi|turn.?off|logo|anti.?coll/i;

/**
 * The direction and full cone a directed light takes when its model gives none (app frame: x right, y nose, z up):
 * landing and taxi lights ahead and a little down, turn-off lights 30° outboard, logo lights up at the fin from the
 * stabiliser, wing lights outboard along the wing's leading edge.
 */
export const DEFAULT_BEAMS = Object.freeze({
  'landing-left': { dir: [0, 0.995, -0.0998], coneDeg: 40 },
  'landing-right': { dir: [0, 0.995, -0.0998], coneDeg: 40 },
  'landing-nose': { dir: [0, 0.995, -0.0998], coneDeg: 40 },
  taxi: { dir: [0, 0.981, -0.1951], coneDeg: 50 },
  'turnoff-left': { dir: [-0.5, 0.866, 0], coneDeg: 50 },
  'turnoff-right': { dir: [0.5, 0.866, 0], coneDeg: 50 },
  'logo-left': { dir: [0.6, 0, 0.8], coneDeg: 60 },
  'logo-right': { dir: [-0.6, 0, 0.8], coneDeg: 60 },
  'wing-left': { dir: [-0.9285, -0.3714, 0], coneDeg: 30 },
  'wing-right': { dir: [0.9285, -0.3714, 0], coneDeg: 30 },
});

// SimGear's cutoff (half the cone) as the contract's full cone.
const fullCone = cutoff => {
  const value = Number(cutoff);
  return Number.isFinite(value) && value > 0 ? Math.min(180, 2 * value) : null;
};

/** Lower-case words of a name: separators, camelCase and letter–digit changes split it. */
export function nameWords(text) {
  return String(text ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])([0-9])|([0-9])([A-Za-z])/g, (match, a, b, c, d) => (a ? `${a} ${b}` : `${c} ${d}`))
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// The family of a light by its words, the first rule that matches.
const FAMILIES = [
  ['turnoff', words => words.includes('turnoff') || /turn off|runway turn|rwy turn/.test(words.join(' '))],
  ['taxi', words => words.some(word => word.startsWith('taxi'))],
  ['logo', words => words.includes('logo')],
  ['wing', words => /wing (?:light|lamp|scan|insp|illum|ice)|ice (?:light|insp)|wingscan|winglight/.test(words.join(' '))],
  ['beacon', words => words.some(word => word.startsWith('beacon')) || /anti ?coll|rotating/.test(words.join(' '))],
  ['strobe', words => words.some(word => word.startsWith('strobe'))],
  ['landing', words => words.some(word => word.startsWith('landing') || word === 'ldg' || word === 'lnd')],
  ['nav', words => words.some(word => /^(?:nav|navlights?|rednav|greennav|whitenav|navigation|position)$/.test(word))
    || /tail light|white light|pos light/.test(words.join(' '))],
];

/** The light family a text names ("nav", "beacon", …) or null. */
export function lightFamily(text) {
  const words = nameWords(text);
  return FAMILIES.find(([, test]) => test(words))?.[0] ?? null;
}

const LEFT = new Set(['left', 'port', 'lh', 'l', 'lt', 'lhs']);
const RIGHT = new Set(['right', 'starboard', 'stbd', 'rh', 'r', 'rt', 'rhs']);

/** "left", "right" or null, by the words of a text. */
export function sideByName(text) {
  const words = nameWords(text);
  const left = words.some(word => LEFT.has(word));
  const right = words.some(word => RIGHT.has(word));
  return left === right ? null : left ? 'left' : 'right';
}

const colourSide = rgb => {
  if (!rgb) return null;
  const [r, g, b] = rgb;
  if (r > 0.5 && g < 0.5 * r && b < 0.5 * r) return 'left';
  if (g > 0.5 && r < 0.6 * g) return 'right';
  return null;
};

const rgbOf = colour => {
  if (!colour || typeof colour !== 'object') return null;
  const values = ['r', 'g', 'b'].map(key => Number(colour[key]));
  return values.every(Number.isFinite) ? values : null;
};

const numberOf = value => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value));
const xyz = (node, keys = ['x', 'y', 'z']) => (node && typeof node === 'object'
  ? keys.map(key => (node[key] === undefined || node[key] === null || node[key] === '' ? 0 : numberOf(node[key])))
  : null);

// SGLight::appendLight's direction: a turn of (0, 0, −1) by pitch/roll/heading, toward a point, or toward x/y/z.
function compositorDirection(config, position) {
  const node = config.direction;
  if (!node || typeof node !== 'object') return [0, 0, -1];
  if (node['pitch-deg'] !== undefined) {
    return transformDirection(headingPitchRoll(numberOf(node['heading-deg'] ?? 0), numberOf(node['pitch-deg'] ?? 0),
      numberOf(node['roll-deg'] ?? 0)), [0, 0, -1]);
  }
  if (node['lookat-x-m'] !== undefined) {
    const at = xyz(node, ['lookat-x-m', 'lookat-y-m', 'lookat-z-m']);
    return [at[0] - position[0], at[1] - position[1], at[2] - position[2]];
  }
  if (node.x !== undefined) return xyz(node);
  return [0, 0, -1];
}

/**
 * The lights of a model as the contract wants them.
 * @param {ReturnType<import('./fgxml.mjs').loadModel>} model A loaded model or assembled exterior (its `visible` and
 *   `shown` then drop what a static variant hides).
 * @param {{ stacks?: ReturnType<typeof animationStacks>, objectsOf?: Function, mergeM?: number, axisZM?: number,
 *   families?: Record<string, string> }} [options] `stacks` (or `objectsOf` to build them) tell what moves each light;
 *   `axisZM` the fuselage axis height that splits top and bottom beacons (otherwise the beacons' own heights do);
 *   `families` gives the family of the lights whose first name its names do not tell (omega13a's Greenlight, flashleft).
 * @returns {{ lights: object[], details: object[], candidates: object[], dropped: object[], unclassified: object[] }}
 *   `lights` hold exactly the contract's keys: { kind, pos, part } or, for DIRECTED_LIGHT_KINDS, { kind, pos, dir,
 *   coneDeg, part }, with part 0 (rigid) or null (moved: withLightParts fills it). `details[i]` tells of `lights[i]`:
 *   { name, family, movedBy, stack and frames (every animation above it, innermost first, and the instance each is
 *   read in: animationStacks), visible (true, or null when a state of the flight switches it), rgb?, rangeM?, via,
 *   sources, notes }. Positions and directions are as the model writes them, before any animation: poseLights puts
 *   them in the pose the pieces get.
 */
export function lightsFromModel(model, options = {}) {
  const { mergeM = 0.3 } = options;
  const stacks = options.stacks ?? animationStacks(model, options.objectsOf ?? null);
  const candidates = [];

  // Light sub-models: the leaves of the light-ish instances (a light XML that only places FGDATA's spotlight counts
  // once, with its own and its parent's names).
  const lightish = instance => instance.via === 'model' && !instance.discarded
    && (LIGHTISH.test(instance.name) || /(?:^|\/)lights?\//i.test(instance.ref) || LIGHTISH.test(instance.ref.split('/').pop()));
  for (const instance of model.instances) {
    if (!lightish(instance)) continue;
    if (instance.children.some(id => lightish(model.instances[id]))) continue;
    const params = instance.overlay?.params ?? null;
    const parent = instance.parent === null ? null : model.instances[instance.parent];
    const texts = [params?.name, instance.name, parent && lightish(parent) ? parent.name : null,
      instance.ref.split('/').pop(), parent && lightish(parent) ? parent.ref.split('/').pop() : null, instance.ref]
      .filter(text => typeof text === 'string' && text !== '');
    const direction = params?.direction ? xyz(params.direction) : null;
    candidates.push({
      via: 'submodel', source: `${instance.label} (${instance.ref})`, texts, instance: instance.id,
      pos: transformPoint(instance.matrix, [0, 0, 0]),
      // FGDATA's spotlight.xml is not pinned; in the models read so far its params point away from the light's sector
      // (a tail light forward, a left strobe inboard), so they are taken reversed.
      dir: direction ? unitVector(transformDirection(instance.matrix, direction.map(v => -v))) : null,
      dirFrom: direction ? 'spotlight params, reversed' : null,
      rgb: rgbOf(params?.diffuse) ?? rgbOf(params?.ambient) ?? rgbOf(params?.specular),
      coneDeg: params?.['spot-cutoff'] !== undefined ? fullCone(params['spot-cutoff']) : null,
      stack: stacks.instances[instance.id], hidden: instance.shown === false,
    });
  }

  // Compositor lights.
  for (const light of model.lights) {
    const { config } = light;
    const instance = model.instances[light.instance];
    const local = xyz(config.position, ['x-m', 'y-m', 'z-m']) ?? [0, 0, 0];
    const type = String(config.type ?? 'point');
    candidates.push({
      via: 'compositor', source: `${light.name || 'light'} (${light.where})`, texts: [light.name], light: light.id,
      pos: transformPoint(instance.matrix, local),
      dir: type === 'spot' ? unitVector(transformDirection(instance.matrix, compositorDirection(config, local))) : null,
      rgb: rgbOf(config.diffuse) ?? rgbOf(config.ambient), type,
      coneDeg: type === 'spot' && config['spot-cutoff'] !== undefined ? fullCone(config['spot-cutoff']) : null,
      rangeM: config['range-m'] !== undefined ? numberOf(config['range-m']) : null,
      stack: stacks.lights[light.id], hidden: instance.shown === false,
    });
  }

  // Light animations.
  for (const animation of model.animations) {
    if (animation.type !== 'light') continue;
    const placed = stacks.animations[animation.id];
    const frame = placed?.placedIn?.[0] ?? animation.instance;
    const matrix = model.instances[frame].matrix;
    const raw = animation.raw ?? {};
    const local = xyz(raw.position) ?? [0, 0, 0];
    const direction = raw.direction ? xyz(raw.direction) : null;
    candidates.push({
      via: 'animation', source: `${animation.name ?? 'light'} (${animation.where})`, animation: animation.id,
      texts: [animation.name, raw['light-type'], ...animation.objects, animation.xml.split('/').pop()]
        .filter(text => typeof text === 'string' && text !== ''),
      pos: transformPoint(matrix, local),
      dir: direction && unitVector(direction) ? unitVector(transformDirection(matrix, direction)) : null,
      rgb: rgbOf(raw.diffuse) ?? rgbOf(raw.ambient),
      coneDeg: raw.cutoff !== undefined && numberOf(raw.cutoff) < 180 ? fullCone(raw.cutoff) : null,
      rangeM: raw['far-m'] !== undefined ? numberOf(raw['far-m']) : null,
      stack: placed ?? { stack: [], frames: [], removedBy: null }, hidden: model.instances[animation.instance].shown === false,
    });
  }

  // What hides or moves each candidate.
  const dropped = [];
  const live = [];
  for (const candidate of candidates) {
    const stack = candidate.stack ?? { stack: [], frames: [], removedBy: null };
    const hiddenBy = [];
    let visible = true;
    if (candidate.hidden) hiddenBy.push('instance not shown');
    if (stack.removedBy !== null && stack.removedBy !== undefined) hiddenBy.push(`animation ${stack.removedBy}: select without condition`);
    for (const id of stack.stack) {
      const animation = model.animations[id];
      if (animation.visible === false) hiddenBy.push(`animation ${id}: ${animation.type}`);
      else if (animation.visible === null || (animation.type === 'select' && animation.visible === undefined)) visible = null;
    }
    const movedBy = stack.stack.filter(id => {
      const animation = model.animations[id];
      return TRANSFORM_TYPES.includes(animation.type) && (animation.property !== null || animation.expression);
    });
    const item = { ...candidate, visible, movedBy, placed: { stack: [...stack.stack], frames: [...(stack.frames ?? [])] } };
    delete item.stack;
    delete item.hidden;
    if (hiddenBy.length > 0) dropped.push({ ...item, hiddenBy });
    else live.push(item);
  }

  // One light per place: a compositor light takes the others closer than mergeM; others merge with their own family.
  const order = { compositor: 0, animation: 1, submodel: 2 };
  live.sort((a, b) => order[a.via] - order[b.via]);
  const merged = [];
  const unclassified = [];
  for (const candidate of live) {
    const family = options.families?.[candidate.texts[0]] ?? candidate.texts.map(lightFamily).find(Boolean) ?? null;
    const near = merged
      .map(light => ({ light, distance: Math.hypot(...light.pos.map((v, i) => v - candidate.pos[i])) }))
      .filter(({ light, distance }) => distance <= mergeM
        && ((light.via.includes('compositor') && candidate.via !== 'compositor') || (family && light.family === family)))
      .sort((a, b) => a.distance - b.distance)[0]?.light;
    if (near) {
      near.via.push(candidate.via);
      near.sources.push(candidate.source);
      near.texts.push(...candidate.texts);
      if (!near.dir && candidate.dir) {
        near.dir = candidate.dir;
        near.dirFrom = candidate.dirFrom ?? null;
      }
      near.rgb ??= candidate.rgb;
      near.coneDeg ??= candidate.coneDeg;
      near.rangeM ??= candidate.rangeM;
      if (near.movedBy.length === 0 && candidate.movedBy.length > 0) {
        near.movedBy = candidate.movedBy;
        near.placed = candidate.placed;
      }
      if (candidate.visible === null) near.visible = null;
      near.family ??= family;
      continue;
    }
    if (!family) {
      unclassified.push(candidate);
      continue;
    }
    merged.push({ ...candidate, family, via: [candidate.via], sources: [candidate.source], texts: [...candidate.texts] });
  }

  // Kinds: side by place when clearly off the centre line, else by name, else by colour; tops and bottoms by height.
  const beacons = merged.filter(light => light.family === 'beacon');
  const beaconSplit = options.axisZM ?? (beacons.length >= 2
    ? (Math.min(...beacons.map(light => light.pos[2])) + Math.max(...beacons.map(light => light.pos[2]))) / 2 : null);
  const built = merged.map(light => {
    const notes = [];
    const text = light.texts.join(' ');
    const words = nameWords(text);
    const [x] = light.pos;
    const named = sideByName(light.texts[0]) ?? sideByName(text);
    const side = Math.abs(x) > 0.5 ? (x < 0 ? 'left' : 'right') : named ?? (light.family === 'nav' ? colourSide(light.rgb) : null);
    if (named && Math.abs(x) > 0.5 && named !== side) notes.push(`named ${named} but placed ${side}`);
    let kind;
    switch (light.family) {
      case 'nav':
      case 'strobe':
        kind = Math.abs(x) <= 0.5 && !named ? `${light.family}-tail` : `${light.family}-${side ?? 'tail'}`;
        break;
      case 'beacon': {
        const top = words.some(word => ['top', 'upper', 'dorsal'].includes(word));
        const bottom = words.some(word => ['bottom', 'lower', 'belly', 'ventral'].includes(word));
        if (top !== bottom) kind = top ? 'beacon-top' : 'beacon-bottom';
        else if (beaconSplit !== null) kind = light.pos[2] >= beaconSplit ? 'beacon-top' : 'beacon-bottom';
        else {
          kind = 'beacon-top';
          notes.push('one beacon, no height to compare: top');
        }
        break;
      }
      case 'landing':
        kind = words.some(word => ['nose', 'nosegear', 'nlg', 'front'].includes(word)) || (Math.abs(x) <= 0.5 && !named)
          ? 'landing-nose' : `landing-${side ?? 'left'}`;
        break;
      case 'taxi':
        kind = 'taxi';
        break;
      default:
        kind = `${light.family}-${side ?? 'left'}`;
        if (!side) notes.push('no side by place, name or colour: left');
    }
    const out = { kind, pos: light.pos };
    if (DIRECTED_LIGHT_KINDS.includes(kind)) {
      const beam = DEFAULT_BEAMS[kind];
      out.dir = light.dir ?? [...beam.dir];
      out.coneDeg = light.coneDeg ?? beam.coneDeg;
      if (!light.dir) notes.push('direction by kind (the model gives none)');
      else if (light.dirFrom) notes.push(`direction from ${light.dirFrom}`);
      if (light.coneDeg === null || light.coneDeg === undefined) notes.push('cone by kind (the model gives none)');
    }
    out.part = light.movedBy.length > 0 ? null : 0;
    const detail = {
      name: light.texts[0] ?? '', family: light.family, movedBy: light.movedBy, stack: light.placed.stack,
      frames: light.placed.frames, visible: light.visible,
      ...(light.rgb ? { rgb: light.rgb } : {}),
      ...(light.rangeM !== null && light.rangeM !== undefined ? { rangeM: light.rangeM } : {}),
      via: light.via, sources: light.sources, notes,
    };
    return { out, detail };
  });
  const counts = new Map();
  for (const { out } of built) counts.set(out.kind, (counts.get(out.kind) ?? 0) + 1);
  for (const { out, detail } of built) {
    if (counts.get(out.kind) > 1) detail.notes.push(`${counts.get(out.kind)} lights of kind ${out.kind}`);
  }
  return { lights: built.map(({ out }) => out), details: built.map(({ detail }) => detail), candidates, dropped,
    unclassified };
}

/**
 * The lights in the pose their pieces get (lib/parts.mjs buildParts posed every piece by its baked steps and the rest
 * of its chain): `poseOf(detail, i)` gives `{ matrix, part }` for `lights[i]`, the static pose of its stack (buildParts
 * `extra`, a partsMath column-major matrix) and the part whose chain is its own (0 for none). Its position and
 * direction move by that matrix; a moved light (part null) takes that part, a rigid one stays 0. Throws when a moved
 * light is left without a valid part.
 */
export function poseLights({ lights, details }, poseOf) {
  return lights.map((light, i) => {
    const { matrix, part } = poseOf(details[i], i);
    const out = { ...light };
    // The identity leaves the numbers exactly as they were.
    if (!matrix.every((value, k) => Math.abs(value - (k % 5 === 0 ? 1 : 0)) < 1e-9)) {
      out.pos = posePoint(matrix, light.pos);
      if (light.dir) out.dir = unitVector(poseDirection(matrix, light.dir)) ?? light.dir;
    }
    if (light.part !== null) return out;
    if (!Number.isInteger(part) || part < 0 || part > 63) throw new Error(`light ${i} (${light.kind}): no part for it`);
    return { ...out, part };
  });
}

/**
 * The lights with every part filled: `partOf(movedBy, light, detail)` gives the id (1–63) of the part whose chain
 * those animations became, or 0 to keep the light rigid. Throws when a light is still without a part.
 */
export function withLightParts({ lights, details }, partOf) {
  return lights.map((light, i) => {
    if (light.part !== null) return light;
    const part = partOf(details[i].movedBy, light, details[i]);
    if (!Number.isInteger(part) || part < 0 || part > 63) throw new Error(`light ${i} (${light.kind}): no part for it`);
    return { ...light, part };
  });
}
