// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { MODELS_BASE_URL, createGltfModels } from './gltfModels';
import { LIVERIES } from './liveries';
import { MODEL_PROGRAM_KEYS, createLiveryTextures, createModelUniforms, liveryRow } from './liveryMaterial';
import {
  INSTANCE_REST, LIGHT_BITS, airframeMaterialKey, buildModelAirframe, instancedModelGeometry, lightBits, modelFrame,
  modelHasAppGear, modelHasCabinWindows, modelMaterialKey, writeInstanceState, writeRegistrationSlots,
} from './modelAircraft';
import { DETAIL_THREE_ATTRIBUTE, SURFACE, liveryFrameOf } from './modelContract';
import { AIRCRAFT_TYPES } from './types';

// The 3D models made ready to draw (PR M5; Modelos 3D v2, PR 4): L1 for the instanced meshes, with the app's gear only
// where the manifest says so, and the detailed aircraft's airframe, both from the GLB files in public/models/aircraft.
const PUBLIC = path.resolve(process.cwd(), 'public');

const cache = new Map();
async function loadModel(code, level) {
  const key = `${code}:${level}`;
  if (cache.has(key)) return cache.get(key);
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
  const model = models.get(code, level);
  cache.set(key, model);
  return model;
}

// How many vertices of a geometry are of each surface class (_detail z).
const surfaceCounts = geometry => {
  const counts = {};
  const detail = geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
  for (let at = 0; at < detail.count; at += 1) counts[detail.getZ(at)] = (counts[detail.getZ(at)] ?? 0) + 1;
  return counts;
};

describe('modelAircraft', () => {
  it('gives an L1 model whose entry says gear "app" the app\'s gear, indexed, as rigid gear and tyre surfaces', async () => {
    const model = await loadModel('B738', 'l1');
    expect(model.entry.gear).toBe('app');
    expect(modelHasAppGear(model)).toBe(true);
    const spec = AIRCRAFT_TYPES.B738;
    const geometry = instancedModelGeometry(THREE_PARTS, model, spec, 'B738');
    expect(Object.keys(geometry.attributes).sort()).toEqual(['_detail', 'normal', 'position']);
    expect(geometry.getIndex()).not.toBeNull();
    const own = surfaceCounts(model.geometry);
    const merged = surfaceCounts(geometry);
    expect(own[SURFACE.gear] ?? 0).toBe(0);
    expect(merged[SURFACE.gear]).toBeGreaterThan(0);
    expect(merged[SURFACE.tyre]).toBeGreaterThan(0);
    expect(merged[SURFACE.paint]).toBe(own[SURFACE.paint]);
    // The app's gear is rigid (part 0) and open (no occlusion).
    const detail = geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
    const last = detail.count - 1;
    expect([detail.getX(last), detail.getY(last), detail.getW(last)]).toEqual([255, 0, 0]);
    // The wheels stand on the ground.
    geometry.computeBoundingBox();
    expect(Math.abs(geometry.boundingBox.min.z)).toBeLessThan(0.1);
    // The model's own geometry is not touched, and a copy is the caller's.
    expect(model.geometry.getAttribute('position').count).toBe(model.vertices);
    expect(geometry.getAttribute('position').array).not.toBe(model.geometry.getAttribute('position').array);
    geometry.dispose();
  }, 30_000);

  it('keeps the model alone when its entry says gear "model" (the A320\'s gear is its own moving parts)', async () => {
    const model = await loadModel('A320', 'l1');
    expect(model.entry.gear).toBe('model');
    expect(modelHasAppGear(model)).toBe(false);
    const geometry = instancedModelGeometry(THREE_PARTS, model, AIRCRAFT_TYPES.A320, 'A320');
    expect(geometry.getAttribute('position').count).toBe(model.vertices);
    expect(geometry.getIndex().count).toBe(3 * model.triangles);
    expect([...geometry.getAttribute(DETAIL_THREE_ATTRIBUTE).array])
      .toEqual([...model.geometry.getAttribute(DETAIL_THREE_ATTRIBUTE).array]);
    geometry.dispose();
  }, 30_000);

  it('reads the livery\'s frame from the file\'s extras, never from the mesh', async () => {
    const model = await loadModel('A320', 'l1');
    expect(modelFrame(model)).toBe(model.frame);
    expect(modelFrame({ extras: model.extras })).toEqual(liveryFrameOf(model.extras.frame));
  }, 30_000);

  it('writes each instance\'s livery, drivers and state, the rest for what is not given, growing with the capacity', () => {
    const geometry = new THREE_PARTS.BufferGeometry();
    writeInstanceState(THREE_PARTS, geometry, { capacity: 4, count: 3, liveries: ['CMP', null, 'NOPE'], gear: [1, 0, 1],
      states: [{ flap: 0.5, spin: 1, lights: lightBits({ nav: true, beacon: true }), ground: false }, null, { flap: 9 }],
      slots: [7, null, 2] });
    expect([...geometry.getAttribute('occLivery').array]).toEqual([liveryRow('CMP'), -1, -1, 0]);
    expect([...geometry.getAttribute('occState').array].slice(0, 12)).toEqual([1, 0.5, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0]);
    expect([...geometry.getAttribute('occMisc').array].slice(0, 12)).toEqual([
      1, LIGHT_BITS.nav + LIGHT_BITS.beacon, 7, 0, 0, 0, -1, 1, 0, 0, 2, 1]);
    const attribute = geometry.getAttribute('occLivery');
    expect(attribute.isInstancedBufferAttribute && geometry.getAttribute('occState').itemSize).toBe(4);
    writeInstanceState(THREE_PARTS, geometry, { capacity: 2, count: 2 });
    expect(geometry.getAttribute('occLivery')).toBe(attribute);
    expect([...attribute.array].slice(0, 2)).toEqual([-1, -1]);
    // Nothing said: gear down, everything in, on the ground, no registration.
    expect([...geometry.getAttribute('occState').array].slice(0, 4)).toEqual([INSTANCE_REST.gear, 0, 0, 0]);
    expect([...geometry.getAttribute('occMisc').array].slice(0, 4)).toEqual([0, 0, -1, 1]);
    writeInstanceState(THREE_PARTS, geometry, { capacity: 8, count: 1, liveries: ['DAL'] });
    expect(geometry.getAttribute('occLivery').count).toBe(8);
    expect(geometry.getAttribute('occLivery').array[0]).toBe(liveryRow('DAL'));
    // The registration cells alone, uploaded only when one changed.
    expect(writeRegistrationSlots(geometry, 2, at => at + 3)).toBe(true);
    expect([geometry.getAttribute('occMisc').getZ(0), geometry.getAttribute('occMisc').getZ(1)]).toEqual([3, 4]);
    expect(writeRegistrationSlots(geometry, 2, at => at + 3)).toBe(false);
    expect(writeRegistrationSlots(new THREE_PARTS.BufferGeometry(), 2, () => 1)).toBe(false);
  });

  it('makes the detailed airframe one instanced mesh with one material, its glass and dark parts by their surface', async () => {
    const model = await loadModel('A320', 'l2');
    const spec = AIRCRAFT_TYPES.A320;
    const textures = createLiveryTextures(THREE_PARTS);
    const airframe = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.CMP, textures });
    expect(airframe.meshes.map(mesh => mesh.name)).toEqual(['fuselage']);
    const [body] = airframe.meshes;
    expect(body.isInstancedMesh).toBe(true);
    expect(body.count).toBe(1);
    expect(body.material.name).toBe('livery');
    expect(body.geometry.getIndex().count).toBe(3 * model.triangles);
    expect(body.geometry.getAttribute('occLivery').array[0]).toBe(liveryRow('CMP'));
    // Every surface of the model in that one geometry: glass, dark, metal, gear, tyres…
    const surfaces = surfaceCounts(body.geometry);
    for (const name of ['paint', 'glass', 'dark', 'metal', 'gear', 'tyre']) {
      expect(surfaces[SURFACE[name]], name).toBeGreaterThan(0);
    }
    expect(airframe.frame).toBe(modelFrame(model));
    expect(airframe.gear).toBe('model');
    expect(airframe.refreshLogo()).toBe(false);
    // Its drivers: the gear up, the fans turning; written only when they change.
    expect(airframe.setState({ gear: 0, spin: 1 })).toBe(true);
    expect([...body.geometry.getAttribute('occState').array]).toEqual([0, 0, 0, 0]);
    expect(body.geometry.getAttribute('occMisc').getX(0)).toBe(1);
    expect(airframe.setState({ gear: 0, spin: 1 })).toBe(false);
    expect(airframe.setRegistration(5)).toBe(true);
    expect(body.geometry.getAttribute('occMisc').getZ(0)).toBe(5);
    let disposed = 0;
    model.geometry.addEventListener('dispose', () => {
      disposed += 1;
    });
    airframe.dispose();
    expect(disposed).toBe(0);
    textures.dispose();
  }, 30_000);

  it('puts the airframe in the shading tier asked for, the material of each tier made once (Modelos 3D v2)', async () => {
    const model = await loadModel('A320', 'l2');
    const spec = AIRCRAFT_TYPES.A320;
    const textures = createLiveryTextures(THREE_PARTS);
    const uniforms = createModelUniforms(THREE_PARTS);
    const shared = new Map();
    const materials = (key, make) => {
      if (!shared.has(key)) shared.set(key, make());
      return shared.get(key);
    };
    const airframe = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.CMP, textures, materials, uniforms });
    expect(airframe.shading).toBe('pbr');
    const [body] = airframe.meshes;
    expect(body.material).toBe(shared.get(airframeMaterialKey(model, 'pbr')));
    expect(body.material.isMeshStandardMaterial && body.material.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS.pbr);
    expect(body.material.userData.liveryUniforms.occEye).toBe(uniforms.occEye);
    // The hero merges no app gear (aircraftDetail.js adds the app's own where the model has none).
    expect(body.material.userData.liveryUniforms.occAppGear.value).toBe(0);

    airframe.setShading('lambert');
    expect(airframe.shading).toBe('lambert');
    expect(airframe.meshes[0]).toBe(body);
    expect(body.material).toBe(shared.get(airframeMaterialKey(model, 'lambert')));
    expect(body.material.isMeshLambertMaterial && body.material.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS.lambert);
    const made = shared.size;
    expect(made).toBe(2);
    // Back and forth: the same materials, none made again; built in Lambert, it starts there.
    airframe.setShading('pbr');
    airframe.setShading('lambert');
    expect(shared.size).toBe(made);
    const again = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.DAL, textures, materials, uniforms,
      shading: 'lambert' });
    expect(again.meshes[0].material).toBe(body.material);
    expect(shared.size).toBe(made);
    expect(modelMaterialKey(model)).toBe('model:livery:A320:l2:pbr');
    // The material is the airframe's own, never the instanced traffic's of the same model: the one-instance body has no
    // instance colour, another program than the traffic's.
    expect(airframeMaterialKey(model)).toBe('model:livery:A320:l2:pbr:airframe');
    expect(shared.has(modelMaterialKey(model, 'pbr'))).toBe(false);
    expect(body.instanceColor).toBeNull();
    // Without a cache, the airframe's own materials of every tier it was put in, disposed with it.
    const alone = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.CMP, textures });
    const own = new Set([alone.meshes[0].material]);
    alone.setShading('lambert');
    own.add(alone.meshes[0].material);
    let freed = 0;
    for (const material of own) material.addEventListener('dispose', () => { freed += 1; });
    alone.dispose();
    expect(freed).toBe(2);
    again.dispose();
    airframe.dispose();
    textures.dispose();
  }, 30_000);

  it('leaves the painted cabin windows out of a model whose own glass holds them, never doubled (Modelos 3D v2, PR 3)', async () => {
    // The models v2: some model their cabin windows in their glass (_detail z glass along the cabin), others only the
    // cockpit's, and some have no glass at all.
    const modelled = [['A319', 'l2'], ['A20N', 'l1'], ['A321', 'l2'], ['B752', 'l2'], ['B77W', 'l1'], ['CRJ9', 'l1']];
    const cockpitOnly = [['A320', 'l2'], ['A320', 'l1'], ['B738', 'l1'], ['E190', 'l2'], ['B788', 'l1'], ['A332', 'l1']];
    for (const [code, level] of [...modelled, ...cockpitOnly]) {
      const model = await loadModel(code, level);
      expect(modelHasCabinWindows(model, modelFrame(model)), `${code} ${level}`)
        .toBe(modelled.some(([item]) => item === code));
    }
    const textures = createLiveryTextures(THREE_PARTS);
    for (const [code, level, windows] of [['A319', 'l2', 0], ['A320', 'l2', 1]]) {
      const model = await loadModel(code, level);
      const airframe = buildModelAirframe(THREE_PARTS, model, { spec: AIRCRAFT_TYPES[code], livery: LIVERIES.CMP,
        textures });
      // The doors, exits and joints are still painted: the cabin's row stays, only its windows go.
      const uniforms = airframe.meshes[0].material.userData.liveryUniforms;
      expect(uniforms.cabinWindows.value, code).toBe(windows);
      airframe.dispose();
    }
    expect(modelHasCabinWindows(null, null)).toBe(false);
    textures.dispose();
  }, 120_000);
});
