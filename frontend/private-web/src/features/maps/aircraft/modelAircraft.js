import { buildGearGeometry } from './aircraftDetail';
import { createModelMaterial, liveryRow } from './liveryMaterial';
import { DETAIL_THREE_ATTRIBUTE, SURFACE, encodeDetail, liveryFrameOf } from './modelContract';

// The 3D models of the types (aircraft/gltfModels.js) made ready to draw: the L1 model as the geometry of an instanced
// mesh, the L2 model (or the L1 while it loads) as the airframe of the detailed aircraft (aircraft/aircraftDetail.js:
// airframe). Modelos 3D v2: every one of them a model material (aircraft/liveryMaterial.js: createModelMaterial) of
// the shading tier asked for. PR 4 (contract v2): the geometry is the file's, indexed, with `_detail` per vertex (the
// class of its surface, its part, its baked occlusion and its zone); one material draws a whole model, its glass and
// dark parts by their class; the livery's frame comes with the file (asset.extras.occ.frame); each instance carries
// its livery, the drivers of its moving parts and the rest of its state in three attributes (writeInstanceState).
// `three` is a parameter.

// Modelos 3D v2 (PR 3): whether a model's glass already holds its cabin windows, per loaded model.
const cabinGlass = new WeakMap();

/**
 * When a model's own glass counts as cabin windows (modelHasCabinWindows): at least `minVertices` of its glass vertices
 * (`_detail.z` glass) on the fuselage's sides (between `sideShare` and `outsideShare` of its half width from the
 * middle, within its radius of the axis) more than `behindShare` of its length behind the nose, where only a cockpit's
 * glass never reaches.
 */
export const CABIN_GLASS = Object.freeze({ behindShare: 0.25, sideShare: 0.5, outsideShare: 1.2, minVertices: 48 });

/**
 * Whether a loaded model's own glass already holds its cabin windows (some models model them; others only the
 * cockpit's): then the cabin painted by the models' shader (cabinPaint.js) leaves its windows out and paints only the
 * doors, the exits and the joints, so the windows are never doubled. `frame` its livery frame (modelFrame). Read once
 * per model.
 */
export function modelHasCabinWindows(model, frame) {
  if (model == null || frame == null) return false;
  let answer = cabinGlass.get(model);
  if (answer !== undefined) return answer;
  const position = model.geometry?.getAttribute?.('position') ?? null;
  const detail = model.geometry?.getAttribute?.(DETAIL_THREE_ATTRIBUTE) ?? null;
  let count = 0;
  if (position !== null && detail !== null) {
    const behind = frame.yMinM + 2 * frame.halfLengthM * (1 - CABIN_GLASS.behindShare);
    const inner = CABIN_GLASS.sideShare * frame.halfWidthM;
    const outer = CABIN_GLASS.outsideShare * frame.halfWidthM;
    for (let i = 0; i < position.count; i += 1) {
      if (detail.getZ(i) !== SURFACE.glass) continue;
      const ax = Math.abs(position.getX(i));
      if (position.getY(i) < behind && ax > inner && ax < outer
        && Math.abs(position.getZ(i) - frame.axisZM) < frame.radiusM) count += 1;
    }
  }
  answer = count >= CABIN_GLASS.minVertices;
  cabinGlass.set(model, answer);
  return answer;
}

/**
 * The livery frame of a loaded model (aircraft/liveryMaterial.js: liveryFrame's shape), as its file gives it:
 * asset.extras.occ.frame, measured once by the pipeline (modelContract.js: liveryFrameOf), never cut from the mesh here.
 */
export function modelFrame(model) {
  return model.frame ?? liveryFrameOf(model.extras.frame);
}

// A copy of a loaded model's geometry (indexed: positions, normals and `_detail`) that the caller owns and may give
// instance attributes.
function ownCopy(three, model) {
  const geometry = new three.BufferGeometry();
  for (const name of ['position', 'normal', DETAIL_THREE_ATTRIBUTE]) {
    geometry.setAttribute(name, model.geometry.getAttribute(name).clone());
  }
  geometry.setIndex(model.geometry.getIndex().clone());
  return geometry;
}

// A copy of a geometry of the app's gear, indexed, with only positions, normals and the `_detail` of its `surface`
// (rigid, open, no zone).
function gearPiece(three, geometry, surface) {
  const count = geometry.getAttribute('position').count;
  const piece = new three.BufferGeometry();
  piece.setAttribute('position', geometry.getAttribute('position').clone());
  piece.setAttribute('normal', geometry.getAttribute('normal').clone());
  const bytes = new Uint8Array(4 * count);
  const detail = encodeDetail({ surface });
  for (let at = 0; at < count; at += 1) bytes.set(detail, 4 * at);
  piece.setAttribute(DETAIL_THREE_ATTRIBUTE, new three.BufferAttribute(bytes, 4, false));
  const index = geometry.getIndex();
  piece.setIndex(index === null ? Array.from({ length: count }, (_, at) => at) : Array.from(index.array));
  return piece;
}

/**
 * The geometry of a type's L1 model for its instanced mesh: the model's own (indexed: positions, normals and
 * `_detail`) and, only when its manifest entry says gear "app", the app's gear (aircraftDetail.js: buildGearGeometry)
 * merged in as rigid gear and tyre surfaces, which the material folds away for an instance whose gear is up
 * (createModelMaterial: appGear). A new geometry the caller owns.
 */
export function instancedModelGeometry(three, model, spec, code = null) {
  const airframe = ownCopy(three, model);
  if (model.entry?.gear !== 'app') return airframe;
  const gear = buildGearGeometry(three, spec, code);
  if (gear === null) return airframe;
  const pieces = [gearPiece(three, gear.metal, SURFACE.gear), gearPiece(three, gear.tyres, SURFACE.tyre)];
  gear.metal.dispose();
  gear.tyres.dispose();
  const merged = three.mergeGeometries([airframe, ...pieces], false);
  airframe.dispose();
  for (const piece of pieces) piece.dispose();
  return merged;
}

/** Whether a loaded model's instanced geometry carries the app's gear (instancedModelGeometry). */
export const modelHasAppGear = model => model?.entry?.gear === 'app';

/** The bits of `occMisc.y`, the lights an instance shows (the model's own lights, from its extras). */
export const LIGHT_BITS = Object.freeze({ nav: 1, beacon: 2, strobe: 4, landing: 8, taxi: 16, logo: 32, wing: 64 });

/** The lights `{ nav, beacon, strobe, landing, taxi, logo, wing }` (each true or not) as the bits of LIGHT_BITS. */
export function lightBits(lights) {
  let bits = 0;
  for (const [name, bit] of Object.entries(LIGHT_BITS)) if (lights?.[name] === true) bits += bit;
  return bits;
}

const unit = (value, fallback) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback);

/** An instance's state when nothing says otherwise: gear down, flaps, spoilers and reversers in, on the ground. */
export const INSTANCE_REST = Object.freeze({ gear: 1, flap: 0, spoiler: 0, reverser: 0, spin: 0, lights: 0, ground: 1 });

/**
 * Writes the per-instance attributes of a model mesh's geometry for `capacity` instances (liveryMaterial.js:
 * MODEL_ATTRIBUTES_GLSL), no draw call more: `occLivery` (the palette's row, −1 for the plain instance colour) from
 * `liveries` (livery ids, or null); `occState` (gear, flap, spoiler, reverser, each 0 to 1) and `occMisc` (spin 0 or 1,
 * the lights' bits, the registration's cell, 1 on the ground) from `states` (`{ gear, flap, spoiler, reverser, spin,
 * lights, ground }` each, or null: INSTANCE_REST), `gear` (0 or 1 each, or null: overrides the state's gear) and
 * `slots` (cells of the registration atlas, registrationAtlas.js, or null: −1).
 */
export function writeInstanceState(three, geometry, { capacity, count, liveries = null, gear = null, states = null,
  slots = null }) {
  let livery = geometry.getAttribute('occLivery');
  let state = geometry.getAttribute('occState');
  let misc = geometry.getAttribute('occMisc');
  if (!livery || !state || !misc || livery.count < capacity) {
    const attribute = (name, size) => {
      const made = new three.InstancedBufferAttribute(new Float32Array(size * capacity), size);
      made.setUsage(three.DynamicDrawUsage);
      geometry.setAttribute(name, made);
      return made;
    };
    livery = attribute('occLivery', 1);
    state = attribute('occState', 4);
    misc = attribute('occMisc', 4);
  }
  for (let at = 0; at < count; at += 1) {
    const id = liveries?.[at] ?? null;
    livery.array[at] = id === null ? -1 : liveryRow(id);
    const own = states?.[at] ?? INSTANCE_REST;
    let down = unit(own.gear, INSTANCE_REST.gear);
    if (gear) down = gear[at] > 0.5 ? 1 : 0;
    state.array.set([down, unit(own.flap, 0), unit(own.spoiler, 0), unit(own.reverser, 0)], 4 * at);
    const bits = Number.isInteger(own.lights) && own.lights >= 0 ? own.lights : 0;
    const ground = own.ground === false || own.ground === 0 ? 0 : 1;
    misc.array.set([own.spin > 0.5 ? 1 : 0, bits, slots?.[at] ?? -1, ground], 4 * at);
  }
  livery.needsUpdate = true;
  state.needsUpdate = true;
  misc.needsUpdate = true;
}

/**
 * Writes the registration cells (registrationAtlas.js) of a model mesh's first `count` instances, `slotOf(at)` each
 * (−1 none), into `occMisc.z`, and answers whether one changed (then only is it uploaded again).
 */
export function writeRegistrationSlots(geometry, count, slotOf) {
  const attribute = geometry.getAttribute('occMisc');
  if (!attribute) return false;
  let changed = false;
  for (let at = 0; at < count && at < attribute.count; at += 1) {
    const slot = slotOf(at);
    if (attribute.array[4 * at + 2] !== slot) {
      attribute.array[4 * at + 2] = slot;
      changed = true;
    }
  }
  if (changed) attribute.needsUpdate = true;
  return changed;
}

/**
 * The key of a loaded model's livery material in a cache of shared materials: one per type, level and shading tier
 * ('pbr' or 'lambert', liveryMaterial.js: SHADING_TIERS).
 */
export const modelMaterialKey = (model, tier = 'pbr') => `model:livery:${model.code}:${model.level}:${tier}`;

/**
 * The key of the detailed aircraft's material (buildModelAirframe), per tier. Its own, never the instanced traffic's
 * (modelMaterialKey): the airframe's one instance has no instance colour, so three compiles it to another program, and
 * a material shared with the traffic would count as compiled when only the traffic's was.
 */
export const airframeMaterialKey = (model, tier = 'pbr') => `${modelMaterialKey(model, tier)}:airframe`;

/**
 * The airframe of the detailed aircraft from a type's model (its L2, or its L1 while the L2 loads), in `livery`:
 * `{ meshes, frame, gear, shading, setShading, setRegistration, setState, dispose, refreshLogo }`. PR 4: one
 * one-instance mesh with one material over the whole model (its glass, dark parts, metal, gear and tyres by the class
 * of each vertex's surface), the livery's row of the shared `textures` on its paint, in the shading tier `shading`
 * ('pbr' or 'lambert') with the layer's shared `uniforms` (liveryMaterial.js: createModelUniforms). `gear` says who
 * draws its gear ('model': the file's parts; 'app': aircraftDetail.js's own, never merged here). `setShading(tier)`
 * puts it in the material of another tier (made the first time); `setRegistration(slot)` (Modelos 3D v2, PR 3) paints
 * the registration of that cell of the shared atlas (registrationAtlas.js; −1 none); `setState(state)` writes its
 * drivers and the rest of its state (writeInstanceState) and answers whether it changed. The model's own geometry is
 * shared with its cache and never disposed here.
 */
export function buildModelAirframe(three, model, { spec, livery, textures, materials: shared = null, shading = 'pbr',
  uniforms = null }) {
  const frame = modelFrame(model);
  const owned = [];
  const own = new Map();
  // HOTFIX-3D: with a cache of shared materials (`materials(key, make)`), the material is the cache's: a detailed
  // aircraft built again makes none, and dispose() leaves it. Without one, each tier's is its own.
  const materialOf = (key, make) => {
    if (typeof shared === 'function') return shared(key, make);
    let made = own.get(key);
    if (made === undefined) {
      made = make();
      own.set(key, made);
      owned.push(made);
    }
    return made;
  };
  const material = tier => materialOf(airframeMaterialKey(model, tier),
    () => createModelMaterial(three, { tier, frame, textures, uniforms, type: model.code, spec,
      cabinWindows: !modelHasCabinWindows(model, frame) }));
  const geometry = ownCopy(three, model);
  let state = { ...INSTANCE_REST };
  let slot = -1;
  const write = () => writeInstanceState(three, geometry, { capacity: 1, count: 1, liveries: [livery.id],
    states: [state], slots: [slot] });
  write();
  const mesh = new three.InstancedMesh(geometry, material(shading), 1);
  mesh.instanceMatrix.array.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  mesh.name = 'fuselage';
  mesh.frustumCulled = false;
  const airframe = {
    meshes: [mesh],
    frame,
    gear: model.entry?.gear === 'model' ? 'model' : 'app',
    shading,
    setShading(tier) {
      if (tier === airframe.shading) return;
      mesh.material = material(tier);
      airframe.shading = tier;
    },
    setRegistration(next) {
      slot = next >= 0 ? next : -1;
      return writeRegistrationSlots(geometry, 1, () => slot);
    },
    setState(next) {
      const merged = { ...state, ...next };
      if (Object.keys(INSTANCE_REST).every(key => merged[key] === state[key])) return false;
      state = merged;
      write();
      return true;
    },
    // The lettering lives in the shared atlas: the layer paints it again when a logo loads.
    refreshLogo: () => false,
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      for (const item of owned) item.dispose();
    },
  };
  return airframe;
}
