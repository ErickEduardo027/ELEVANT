// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { MODELS_BASE_URL, createGltfModels } from './gltfModels';
import { LIVERIES } from './liveries';
import { MODEL_PROGRAM_KEYS, MODEL_SURFACES, createLiveryTextures, createModelUniforms, liveryRow } from './liveryMaterial';
import {
  airframeMaterialKey, buildModelAirframe, instancedModelGeometry, modelFrame, modelHasCabinWindows, modelMaterialKey,
  plainMaterialKey, writeLiveryInstances,
} from './modelAircraft';
import { AIRCRAFT_TYPES } from './types';

// The 3D models made ready to draw (PR M5): L1 with the app's gear for the instanced meshes, L2 as the detailed
// aircraft's airframe, both from the vendored files in public/models/aircraft.
const PUBLIC = path.resolve(process.cwd(), 'public');

async function loadModel(code, level) {
  const fetchResource = async url => {
    const file = path.join(PUBLIC, url.replace(/^\//, ''));
    if (!fs.existsSync(file)) return { ok: false, status: 404 };
    const bytes = fs.readFileSync(file);
    return {
      ok: true,
      json: async () => JSON.parse(bytes.toString('utf8')),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  let resolve;
  const loaded = new Promise(done => {
    resolve = done;
  });
  const models = createGltfModels({ three: THREE_PARTS, baseUrl: MODELS_BASE_URL, fetchResource, onLoad: resolve });
  await models.ready();
  models.get(code, level);
  await loaded;
  return models.get(code, level);
}

const partCounts = geometry => {
  const counts = [0, 0, 0];
  for (const value of geometry.getAttribute('liveryPart').array) counts[value] += 1;
  return counts;
};

describe('modelAircraft', () => {
  it('gives the L1 model of a type without gear the app\'s gear, its parts marked for the livery', async () => {
    const model = await loadModel('B738', 'l1');
    expect(model.entry.hasGear).toBe(false);
    const spec = AIRCRAFT_TYPES.B738;
    const geometry = instancedModelGeometry(THREE_PARTS, model, spec, 'B738');
    expect(Object.keys(geometry.attributes).sort()).toEqual(['liveryPart', 'normal', 'position']);
    const [airframe, legs, tyres] = partCounts(geometry);
    expect(airframe).toBe(3 * model.triangles);
    expect(legs).toBeGreaterThan(0);
    expect(tyres).toBeGreaterThan(0);
    // The wheels stand on the ground, the model above it at its clearance.
    geometry.computeBoundingBox();
    expect(geometry.boundingBox.min.z).toBeCloseTo(0, 1);
    model.geometry.computeBoundingBox();
    expect(model.geometry.boundingBox.min.z).toBeCloseTo(model.entry.groundClearanceM, 1);
    // A model that has its own gear keeps it alone.
    const withGear = instancedModelGeometry(THREE_PARTS, { ...model, entry: { ...model.entry, hasGear: true } }, spec, 'B738');
    expect(partCounts(withGear)).toEqual([3 * model.triangles, 0, 0]);
    // The model's own geometry is not touched.
    expect(model.geometry.getAttribute('liveryPart')).toBeUndefined();
    geometry.dispose();
    withGear.dispose();
  }, 30_000);

  it('writes each instance\'s livery row and gear, −1 and down for what is not given, growing with the capacity', () => {
    const geometry = new THREE_PARTS.BufferGeometry();
    writeLiveryInstances(THREE_PARTS, geometry, { capacity: 4, count: 3, liveries: ['CMP', null, 'NOPE'], gear: [1, 0, 1] });
    expect([...geometry.getAttribute('liveryIndex').array]).toEqual([liveryRow('CMP'), -1, -1, 0]);
    expect([...geometry.getAttribute('liveryGear').array]).toEqual([1, 0, 1, 0]);
    const attribute = geometry.getAttribute('liveryIndex');
    writeLiveryInstances(THREE_PARTS, geometry, { capacity: 2, count: 2 });
    expect(geometry.getAttribute('liveryIndex')).toBe(attribute);
    expect([...attribute.array].slice(0, 2)).toEqual([-1, -1]);
    expect([...geometry.getAttribute('liveryGear').array].slice(0, 2)).toEqual([1, 1]);
    writeLiveryInstances(THREE_PARTS, geometry, { capacity: 8, count: 1, liveries: ['DAL'] });
    expect(geometry.getAttribute('liveryIndex').count).toBe(8);
    expect(geometry.getAttribute('liveryIndex').array[0]).toBe(liveryRow('DAL'));
  });

  it('makes the detailed airframe from L2: the body in its livery, the glass and dark parts plain; disposes its own only', async () => {
    const model = await loadModel('A320', 'l2');
    const spec = AIRCRAFT_TYPES.A320;
    const textures = createLiveryTextures(THREE_PARTS);
    const airframe = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.CMP, textures });
    expect(airframe.meshes.map(mesh => mesh.name)).toEqual(['fuselage', ...model.parts.slice(1).map(part => part.name)]);
    const [body, ...plain] = airframe.meshes;
    expect(body.isInstancedMesh).toBe(true);
    expect(body.material.name).toBe('livery');
    expect(body.geometry.getAttribute('liveryIndex').array[0]).toBe(liveryRow('CMP'));
    for (const mesh of plain) expect(mesh.material.isMeshStandardMaterial).toBe(true);
    expect(airframe.frame).toBe(modelFrame(model, spec));
    expect(airframe.refreshLogo()).toBe(false);
    let disposed = 0;
    model.parts[0].geometry.addEventListener('dispose', () => {
      disposed += 1;
    });
    airframe.dispose();
    expect(disposed).toBe(0);
    textures.dispose();
  }, 30_000);

  it('puts every part of the airframe in the shading tier asked for, the materials of each tier made once (Modelos 3D v2)', async () => {
    const model = await loadModel('A320', 'l2');
    const spec = AIRCRAFT_TYPES.A320;
    const textures = createLiveryTextures(THREE_PARTS);
    const uniforms = createModelUniforms(THREE_PARTS);
    const cache = new Map();
    const materials = (key, make) => {
      if (!cache.has(key)) cache.set(key, make());
      return cache.get(key);
    };
    const airframe = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.CMP, textures, materials, uniforms });
    expect(airframe.shading).toBe('pbr');
    const [body, ...plain] = airframe.meshes;
    expect(body.material).toBe(cache.get(airframeMaterialKey(model, 'pbr')));
    expect(body.material.isMeshStandardMaterial && body.material.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS.pbr);
    // The glass is glass, any other part dark: each a model material of its surface.
    for (const mesh of plain) {
      const surface = mesh.name === 'glass' ? 'glass' : 'dark';
      expect(mesh.material).toBe(cache.get(plainMaterialKey(surface, 'pbr')));
      expect(mesh.material.roughness).toBe(MODEL_SURFACES[surface].roughness);
      expect(mesh.material.userData.liveryUniforms.occEye).toBe(uniforms.occEye);
    }
    expect(plain.some(mesh => mesh.name === 'glass')).toBe(true);

    airframe.setShading('lambert');
    expect(airframe.shading).toBe('lambert');
    // The same meshes, each in its part's material of the tier.
    expect(airframe.meshes.every((mesh, index) => mesh === [body, ...plain][index])).toBe(true);
    expect(body.material).toBe(cache.get(airframeMaterialKey(model, 'lambert')));
    for (const mesh of airframe.meshes) {
      expect(mesh.material.isMeshLambertMaterial && mesh.material.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS.lambert);
    }
    const made = cache.size;
    // Back and forth: the same materials, none made again; built in Lambert, it starts there.
    airframe.setShading('pbr');
    airframe.setShading('lambert');
    expect(cache.size).toBe(made);
    const again = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.DAL, textures, materials, uniforms,
      shading: 'lambert' });
    expect(again.meshes[0].material).toBe(body.material);
    expect(cache.size).toBe(made);
    expect([modelMaterialKey(model), plainMaterialKey('glass')]).toEqual(['model:livery:A320:l2:pbr', 'model:plain:glass:pbr']);
    // The body's material is the airframe's own, never the instanced traffic's of the same model: the one-instance
    // body has no instance colour, another program than the traffic's.
    expect(airframeMaterialKey(model)).toBe('model:livery:A320:l2:pbr:airframe');
    expect(cache.has(modelMaterialKey(model, 'pbr'))).toBe(false);
    expect(body.instanceColor).toBeNull();
    // Without a cache, the airframe's own materials of every tier it was put in, disposed with it.
    const alone = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.CMP, textures });
    const own = new Set(alone.meshes.map(mesh => mesh.material));
    alone.setShading('lambert');
    for (const mesh of alone.meshes) own.add(mesh.material);
    let freed = 0;
    for (const material of own) material.addEventListener('dispose', () => { freed += 1; });
    alone.dispose();
    expect(freed).toBe(own.size);
    textures.dispose();
  }, 30_000);

  it('leaves the painted cabin windows out of an L2 whose own glass holds them, never doubled (Modelos 3D v2, PR 3)', async () => {
    // The vendored L2 models: some model their cabin windows in their glass, others only the cockpit's.
    const modelled = ['A319', 'A320', 'A321', 'A20N', 'A21N', 'B752', 'B772', 'B77W', 'B788', 'B789', 'CRJ9'];
    const cockpitOnly = ['B737', 'B738', 'B739', 'B38M', 'E190', 'A332'];
    for (const code of [...modelled, ...cockpitOnly]) {
      const model = await loadModel(code, 'l2');
      expect(modelHasCabinWindows(model, modelFrame(model, AIRCRAFT_TYPES[code])), code).toBe(modelled.includes(code));
    }
    const textures = createLiveryTextures(THREE_PARTS);
    for (const [code, windows] of [['A320', 0], ['B739', 1]]) {
      const model = await loadModel(code, 'l2');
      const airframe = buildModelAirframe(THREE_PARTS, model, { spec: AIRCRAFT_TYPES[code], livery: LIVERIES.CMP, textures });
      // The doors, exits and joints are still painted: the cabin's row stays, only its windows go.
      const uniforms = airframe.meshes[0].material.userData.liveryUniforms;
      expect(uniforms.cabinWindows.value, code).toBe(windows);
      airframe.dispose();
    }
    // The L1 models have no glass: the traffic paints every window.
    const l1 = await loadModel('A320', 'l1');
    expect(modelHasCabinWindows(l1, modelFrame(l1, AIRCRAFT_TYPES.A320))).toBe(false);
    expect(modelHasCabinWindows(null, null)).toBe(false);
    textures.dispose();
  }, 120_000);
});
