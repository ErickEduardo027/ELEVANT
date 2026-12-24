import { buildGearGeometry } from './aircraftDetail';
import { createModelMaterial, liveryFrame, liveryRow } from './liveryMaterial';

// The 3D models of the types (aircraft/gltfModels.js) made ready to draw (PR M5): the L1 model as the geometry of an
// instanced mesh, with the app's landing gear merged in (the models have none) and marked so the livery material folds
// it away per instance; the L2 model as the airframe of the detailed aircraft (aircraft/aircraftDetail.js: airframe),
// its body in its airline's livery and its glass and dark parts in their own plain materials. Modelos 3D v2 (PR 2):
// every one of them a model material (aircraft/liveryMaterial.js: createModelMaterial) of the shading tier asked for.
// `three` is a parameter.

// The plain surfaces of an L2 model's parts (liveryMaterial.js: MODEL_SURFACES); any other part is dark.
const PLAIN_SURFACES = Object.freeze(['glass', 'dark']);

// One livery frame per loaded model: its positions do not change.
const frames = new WeakMap();

// Modelos 3D v2 (PR 3): whether an L2 model's glass already holds its cabin windows, per loaded model.
const cabinGlass = new WeakMap();

/**
 * When a model's own glass counts as cabin windows (modelHasCabinWindows): at least `minVertices` of its vertices on
 * the fuselage's sides (between `sideShare` and `outsideShare` of its half width from the middle, within its radius of
 * the axis) more than `behindShare` of its length behind the nose, where only a cockpit's glass never reaches.
 */
export const CABIN_GLASS = Object.freeze({ behindShare: 0.25, sideShare: 0.5, outsideShare: 1.2, minVertices: 48 });

/**
 * Whether a loaded model's own `glass` part already holds its cabin windows (some vendored L2 models model them, the
 * A320 family's, the 757's, 777's, 787's and CRJ900's; others only the cockpit's): then the cabin painted by the
 * models' shader (cabinPaint.js) leaves its windows out and paints only the doors, the exits and the joints, so the
 * windows are never doubled. `frame` its livery frame (modelFrame). Read once per model.
 */
export function modelHasCabinWindows(model, frame) {
  if (model == null || frame == null) return false;
  let answer = cabinGlass.get(model);
  if (answer !== undefined) return answer;
  const glass = (model.parts ?? []).find(part => part.name === 'glass')?.geometry?.getAttribute?.('position') ?? null;
  let count = 0;
  if (glass !== null) {
    const behind = frame.yMinM + 2 * frame.halfLengthM * (1 - CABIN_GLASS.behindShare);
    const inner = CABIN_GLASS.sideShare * frame.halfWidthM;
    const outer = CABIN_GLASS.outsideShare * frame.halfWidthM;
    for (let i = 0; i < glass.count; i += 1) {
      const ax = Math.abs(glass.getX(i));
      if (glass.getY(i) < behind && ax > inner && ax < outer && Math.abs(glass.getZ(i) - frame.axisZM) < frame.radiusM) {
        count += 1;
      }
    }
  }
  answer = count >= CABIN_GLASS.minVertices;
  cabinGlass.set(model, answer);
  return answer;
}

/** The livery frame (aircraft/liveryMaterial.js: liveryFrame) of a loaded model, read once. */
export function modelFrame(model, spec) {
  let frame = frames.get(model);
  if (frame === undefined) {
    // Every part of the model: the L1 model is one primitive already, and in L2 the intakes are dark parts.
    const body = model.geometry;
    frame = liveryFrame(body.getAttribute('position').array, spec, body.getIndex()?.array ?? null);
    frames.set(model, frame);
  }
  return frame;
}

function partAttribute(three, count, value) {
  return new three.Float32BufferAttribute(new Float32Array(count).fill(value), 1);
}

/**
 * The geometry of a type's L1 model for its instanced mesh: positions, normals and `liveryPart` (0 the airframe, 1 the
 * gear's legs, 2 its tyres), the gear (aircraftDetail.js: buildGearGeometry) merged in when the manifest says the model
 * has none. A new geometry the caller owns.
 */
export function instancedModelGeometry(three, model, spec, code = null) {
  const airframe = model.geometry.getIndex() === null ? model.geometry.clone() : model.geometry.toNonIndexed();
  for (const name of Object.keys(airframe.attributes)) {
    if (name !== 'position' && name !== 'normal') airframe.deleteAttribute(name);
  }
  airframe.setAttribute('liveryPart', partAttribute(three, airframe.getAttribute('position').count, 0));
  const gear = model.entry?.hasGear === true ? null : buildGearGeometry(three, spec, code);
  if (gear === null) return airframe;
  gear.metal.setAttribute('liveryPart', partAttribute(three, gear.metal.getAttribute('position').count, 1));
  gear.tyres.setAttribute('liveryPart', partAttribute(three, gear.tyres.getAttribute('position').count, 2));
  const merged = three.mergeGeometries([airframe, gear.metal, gear.tyres], false);
  airframe.dispose();
  gear.metal.dispose();
  gear.tyres.dispose();
  return merged;
}

/**
 * Writes the per-instance attributes of a livery mesh's geometry for `capacity` instances: `liveryIndex` (the
 * palette's row, −1 for the plain instance colour), `liveryGear` (1 down, 0 up) and `liveryRegistration` (Modelos 3D
 * v2, PR 3: the cell of the registration atlas, registrationAtlas.js, −1 none), from `liveries` (livery ids, or null),
 * `gear` (0 or 1 each) and `slots` (cells, or null); what is not given takes −1, 1 and −1.
 */
export function writeLiveryInstances(three, geometry, { capacity, count, liveries = null, gear = null, slots = null }) {
  let index = geometry.getAttribute('liveryIndex');
  let down = geometry.getAttribute('liveryGear');
  let registration = geometry.getAttribute('liveryRegistration');
  if (!index || !down || !registration || index.count < capacity) {
    const attribute = name => {
      const made = new three.InstancedBufferAttribute(new Float32Array(capacity), 1);
      made.setUsage(three.DynamicDrawUsage);
      geometry.setAttribute(name, made);
      return made;
    };
    index = attribute('liveryIndex');
    down = attribute('liveryGear');
    registration = attribute('liveryRegistration');
  }
  for (let at = 0; at < count; at += 1) {
    const id = liveries?.[at] ?? null;
    index.array[at] = id === null ? -1 : liveryRow(id);
    down.array[at] = gear && !(gear[at] > 0.5) ? 0 : 1;
    registration.array[at] = slots?.[at] ?? -1;
  }
  index.needsUpdate = true;
  down.needsUpdate = true;
  registration.needsUpdate = true;
}

/**
 * Writes the registration cells (registrationAtlas.js) of a livery mesh's first `count` instances, `slotOf(at)` each
 * (−1 none), and answers whether one changed (then only is it uploaded again).
 */
export function writeRegistrationSlots(geometry, count, slotOf) {
  const attribute = geometry.getAttribute('liveryRegistration');
  if (!attribute) return false;
  let changed = false;
  for (let at = 0; at < count && at < attribute.count; at += 1) {
    const slot = slotOf(at);
    if (attribute.array[at] !== slot) {
      attribute.array[at] = slot;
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
 * The key of the detailed aircraft's body material (buildModelAirframe), per tier. Its own, never the instanced
 * traffic's (modelMaterialKey): the airframe's one-instance body has no instance colour, so three compiles it to
 * another program, and a material shared with the traffic would count as compiled when only the traffic's was.
 */
export const airframeMaterialKey = (model, tier = 'pbr') => `${modelMaterialKey(model, tier)}:airframe`;

/** The key of a plain surface's material (glass, dark) of the L2 models in a cache of shared materials, per tier. */
export const plainMaterialKey = (surface, tier = 'pbr') => `model:plain:${surface}:${tier}`;

/**
 * The airframe of the detailed aircraft from a type's L2 model, in `livery`: `{ meshes, frame, shading, setShading,
 * setRegistration, dispose, refreshLogo }`; `setRegistration(slot)` (Modelos 3D v2, PR 3) paints the registration of
 * that cell of the shared atlas (registrationAtlas.js; −1 none) on its body. The body is a one-instance mesh with the livery material (its row of the shared
 * `textures`), the glass and dark parts plain meshes, all in the shading tier `shading` ('pbr' or 'lambert') with the
 * layer's shared `uniforms` (liveryMaterial.js: createModelUniforms); `setShading(tier)` puts every part in the
 * materials of another tier (made the first time). The model's own geometries are shared with its cache and never
 * disposed here.
 */
export function buildModelAirframe(three, model, { spec, livery, textures, materials: shared = null, shading = 'pbr',
  uniforms = null }) {
  const frame = modelFrame(model, spec);
  const materials = [];
  const own = new Map();
  // HOTFIX-3D: with a cache of shared materials (`materials(key, make)`), every part's material is the cache's: a
  // detailed aircraft built again makes none, and dispose() leaves them. Without one, each tier's are its own.
  const materialOf = (key, make) => {
    if (typeof shared === 'function') return shared(key, make);
    let made = own.get(key);
    if (made === undefined) {
      made = make();
      own.set(key, made);
      materials.push(made);
    }
    return made;
  };
  const geometries = [];
  const meshes = [];
  // The body's geometry, whose one instance carries the registration's cell.
  let bodyGeometry = null;
  // Each mesh and the material of its part in a tier.
  const parts = [];
  for (const part of model.parts) {
    if (part.name === 'body') {
      const geometry = part.geometry.clone();
      geometry.setAttribute('liveryPart', partAttribute(three, geometry.getAttribute('position').count, 0));
      writeLiveryInstances(three, geometry, { capacity: 1, count: 1, liveries: [livery.id], gear: [1] });
      geometries.push(geometry);
      bodyGeometry = geometry;
      const material = tier => materialOf(airframeMaterialKey(model, tier),
        () => createModelMaterial(three, { tier, frame, textures, uniforms, type: model.code, spec,
          cabinWindows: !modelHasCabinWindows(model, frame) }));
      const mesh = new three.InstancedMesh(geometry, material(shading), 1);
      mesh.instanceMatrix.array.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      mesh.name = 'fuselage';
      meshes.push(mesh);
      parts.push({ mesh, material });
    } else {
      const surface = PLAIN_SURFACES.includes(part.name) ? part.name : 'dark';
      const material = tier => materialOf(plainMaterialKey(surface, tier),
        () => createModelMaterial(three, { tier, surface, textures, uniforms }));
      const mesh = new three.Mesh(part.geometry, material(shading));
      mesh.name = part.name;
      meshes.push(mesh);
      parts.push({ mesh, material });
    }
  }
  for (const mesh of meshes) mesh.frustumCulled = false;
  const airframe = {
    meshes,
    frame,
    shading,
    setShading(tier) {
      if (tier === airframe.shading) return;
      for (const part of parts) part.mesh.material = part.material(tier);
      airframe.shading = tier;
    },
    setRegistration(slot) {
      return bodyGeometry === null ? false : writeRegistrationSlots(bodyGeometry, 1, () => (slot >= 0 ? slot : -1));
    },
    // The lettering lives in the shared atlas: the layer paints it again when a logo loads.
    refreshLogo: () => false,
    dispose() {
      for (const mesh of meshes) mesh.removeFromParent();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
  return airframe;
}
