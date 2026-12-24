// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { MODELS_BASE_URL, createGltfModels } from './gltfModels';
import { LIVERIES } from './liveries';
import { APP_GEAR_CHROME_ZONE, MODEL_PROGRAM_KEYS, createLiveryTextures, createModelUniforms, liveryRow } from './liveryMaterial';
import {
  GROUND_BIT, INSTANCE_REST, LIGHT_BITS, airframeMaterialKey, modelAppGear, modelUndersides, createSpinPhases, modelPartsTexture, modelSpins, buildModelAirframe, instancedModelGeometry, lightBits, modelFrame,
  modelHasAppGear, modelHasCabinWindows, modelMaterialKey, writeInstanceState, writeRegistrationSlots,
} from './modelAircraft';
import { cabinLayoutFor } from './cabinLayouts';
import { cabinOwnGlass, cabinTexels } from './cabinPaint';
import { DETAIL_THREE_ATTRIBUTE, SURFACE, liveryFrameOf } from './modelContract';
import {
  DRIVER_REST, chainPivot, interpolateSamples, partMatrix, sampleChain, sampleTimes, transformPoint,
} from './partsMath';
import { SPIN_PHASE_WRAP_S, applyPose, partPoseFromTexture, partTextureData } from './partsTexture';
import { buildDetailedAircraft } from './aircraftDetail';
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

// A model without its own gear that asks for the app's, as an entry with gear "app": since lote 2 (PR 6) every published
// type carries its own, so the app's gear (the contract still allows it) is proved on a real airframe with its moving
// parts and its gear taken out.
async function loadAppGearModel(code, level) {
  const model = await loadModel(code, level);
  const { geometry } = model;
  const detail = geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
  const index = geometry.getIndex();
  const airframe = at => detail.getY(at) === 0 && detail.getZ(at) !== SURFACE.gear && detail.getZ(at) !== SURFACE.tyre;
  const vertexOf = new Map();
  const corners = [];
  for (let at = 0; at < index.count; at += 3) {
    const triangle = [index.getX(at), index.getX(at + 1), index.getX(at + 2)];
    if (!triangle.every(airframe)) continue;
    for (const vertex of triangle) {
      if (!vertexOf.has(vertex)) vertexOf.set(vertex, vertexOf.size);
      corners.push(vertexOf.get(vertex));
    }
  }
  const bare = new THREE_PARTS.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const { itemSize, normalized } = attribute;
    const array = new attribute.array.constructor(vertexOf.size * itemSize);
    const copy = new THREE_PARTS.BufferAttribute(array, itemSize, normalized);
    for (const [from, to] of vertexOf) {
      for (let k = 0; k < itemSize; k += 1) copy.setComponent(to, k, attribute.getComponent(from, k));
    }
    bare.setAttribute(name, copy);
  }
  bare.setIndex(new THREE_PARTS.BufferAttribute(Uint32Array.from(corners), 1));
  return {
    ...model, geometry: bare, vertices: vertexOf.size, triangles: corners.length / 3, entry: { ...model.entry, gear: 'app' },
  };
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
    const model = await loadAppGearModel('A332', 'l1');
    expect(model.entry.gear).toBe('app');
    expect(modelHasAppGear(model)).toBe(true);
    const spec = AIRCRAFT_TYPES.A332;
    const geometry = instancedModelGeometry(THREE_PARTS, model, spec, 'A332');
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

  // Modelos 3D v2 (PR 4): the app's gear hangs from the model's own wing and belly, never from the procedural wing
  // estimated from the type's dimensions, so no leg floats under a real model.
  it('anchors the top of every leg of the app\'s gear within 5 cm of the model\'s own mesh, which no published type needs any more', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'models/aircraft/manifest.json'), 'utf8'));
    // PR 5 and 6: every type carries its own gear (a type that turns to the app's shows here).
    expect(Object.entries(manifest.aircraft).filter(([, entry]) => entry.gear !== 'model').map(([code]) => code)).toEqual([]);
    const material = new THREE_PARTS.MeshBasicMaterial({ side: THREE_PARTS.DoubleSide });
    for (const code of ['A320', 'A332', 'B788']) {
      for (const level of ['l1', 'l2']) {
        const model = await loadAppGearModel(code, level);
        const gear = modelAppGear(THREE_PARTS, model, AIRCRAFT_TYPES[code], code);
        const mesh = new THREE_PARTS.Mesh(model.geometry, material);
        const raycaster = new THREE_PARTS.Raycaster();
        expect(gear.legs.map(leg => leg.kind)).toContain('nose');
        expect(gear.legs.map(leg => leg.kind)).toContain('main');
        for (const leg of gear.legs) {
          expect(leg.anchored, `${code} ${level} ${leg.kind}`).toBe(true);
          for (const side of leg.x === 0 ? [1] : [-1, 1]) {
            // The model straight above the leg, from the height of its wheels up: its first surface is where the leg
            // ends.
            raycaster.set(new THREE_PARTS.Vector3(side * leg.x, leg.y, 0.05), new THREE_PARTS.Vector3(0, 0, 1));
            const hits = raycaster.intersectObject(mesh, false);
            expect(hits.length, `${code} ${level} ${leg.kind} ${side}`).toBeGreaterThan(0);
            const surface = Math.min(...hits.map(hit => hit.point.z));
            expect(Math.abs(leg.top - surface), `${code} ${level} ${leg.kind} ${side}`).toBeLessThan(0.05);
          }
        }
        for (const part of [gear.metal, gear.chrome, gear.tyres]) part.dispose();
      }
    }
    material.dispose();
  }, 120_000);

  it('gives the app\'s gear chrome pistons (metal of the zone the material folds with the gear) and hub discs', async () => {
    const model = await loadAppGearModel('A332', 'l1');
    const geometry = instancedModelGeometry(THREE_PARTS, model, AIRCRAFT_TYPES.A332, 'A332');
    const detail = geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
    let chrome = 0;
    for (let at = model.vertices; at < detail.count; at += 1) {
      if (detail.getZ(at) === SURFACE.metal) {
        expect(detail.getW(at)).toBe(APP_GEAR_CHROME_ZONE);
        chrome += 1;
      }
    }
    expect(chrome).toBeGreaterThan(0);
    // No vertex of the model itself carries the chrome's zone.
    for (let at = 0; at < model.vertices; at += 1) expect(detail.getW(at)).not.toBe(APP_GEAR_CHROME_ZONE);
    geometry.dispose();
    // The measurement is remembered with the model: asked again, the same answers.
    const points = [{ x: 3, y: 0, above: 0.5 }];
    expect(modelUndersides(model, points)).toEqual(modelUndersides(model, points));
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
      1, LIGHT_BITS.nav + LIGHT_BITS.beacon, 7, 0, 0, GROUND_BIT, -1, 0, 0, GROUND_BIT, 2, 0]);
    const attribute = geometry.getAttribute('occLivery');
    expect(attribute.isInstancedBufferAttribute && geometry.getAttribute('occState').itemSize).toBe(4);
    writeInstanceState(THREE_PARTS, geometry, { capacity: 2, count: 2 });
    expect(geometry.getAttribute('occLivery')).toBe(attribute);
    expect([...attribute.array].slice(0, 2)).toEqual([-1, -1]);
    // Nothing said: gear down, everything in, on the ground, no registration.
    expect([...geometry.getAttribute('occState').array].slice(0, 4)).toEqual([INSTANCE_REST.gear, 0, 0, 0]);
    expect([...geometry.getAttribute('occMisc').array].slice(0, 4)).toEqual([0, GROUND_BIT, -1, 0]);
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

  // Modelos 3D v2 (PR 6): the light single and the helicopters, families without a tube, draw their model up close.
  it.each(['C172', 'AS50', 'EC35'])('%s: the detailed aircraft draws its 3D model, not the procedural airframe', async code => {
    const model = await loadModel(code, 'l2');
    const spec = AIRCRAFT_TYPES[code];
    const textures = createLiveryTextures(THREE_PARTS);
    const airframe = buildModelAirframe(THREE_PARTS, model, { spec, livery: LIVERIES.CMP, textures });
    const detail = buildDetailedAircraft(THREE_PARTS, spec, { code, livery: LIVERIES.CMP, airframe });
    const meshes = [];
    detail.object.traverse(node => {
      if (node.isMesh) meshes.push(node);
    });
    expect(meshes).toEqual(airframe.meshes);
    expect(detail.modelled).toBe(true);
    expect(detail.modelLights.length).toBeGreaterThan(0);
    expect(detail.triangles).toBe(model.triangles);
    detail.setState({ parts: { gear: 1, flap: 0, spoiler: 0, reverser: 0, spin: 1 } });
    detail.dispose();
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
    // Since the PR 5, the A320 family of legoboyvdlp (A319, A20N, A321, A21N) paints its cabin windows like the A320.
    // PR 5: the 737-900's windows are holes in its skin over one glass strip a side (few vertices, the whole cabin long);
    // the 737 MAX models have only the cockpit's. The E-jets and the A220-300 from FlightGear leave out their passenger
    // windows (inside or on the skin, they showed only in scraps), so the app paints them.
    // PR 6: the 777s and 787s of FlightGear model theirs; the low-detail 747-400 has none.
    const modelled = [['B752', 'l2'], ['B77W', 'l1'], ['CRJ9', 'l1'], ['B738', 'l1'], ['B739', 'l2'], ['B739', 'l1'],
      ['B772', 'l2'], ['B788', 'l1'], ['B789', 'l2']];
    const cockpitOnly = [['A320', 'l2'], ['A320', 'l1'], ['A319', 'l2'], ['A20N', 'l1'], ['A321', 'l2'], ['A21N', 'l1'],
      ['E190', 'l2'], ['E195', 'l2'], ['BCS3', 'l2'], ['B744', 'l2'], ['A332', 'l1'], ['B38M', 'l2'], ['B39M', 'l2']];
    for (const [code, level] of [...modelled, ...cockpitOnly]) {
      const model = await loadModel(code, level);
      expect(modelHasCabinWindows(model, modelFrame(model)), `${code} ${level}`)
        .toBe(modelled.some(([item]) => item === code));
    }
    const textures = createLiveryTextures(THREE_PARTS);
    for (const [code, level, windows] of [['B752', 'l2', 0], ['A320', 'l2', 1]]) {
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

  // PR 5 (the lab review of 21 December): the 737s and the 757 model their cabin windows in their glass, so the painted
  // cabin leaves its windows out; by night that glass glows as the painted windows do, and the cockpit's never.
  it('lights by night the cabin glass of the models that hold their own windows, never the cockpit\'s', async () => {
    for (const [code, level] of [['B737', 'l2'], ['B738', 'l2'], ['B739', 'l2'], ['B752', 'l2'], ['CRJ9', 'l2']]) {
      const model = await loadModel(code, level);
      const frame = modelFrame(model);
      expect(modelHasCabinWindows(model, frame), code).toBe(true);
      const texels = cabinTexels(cabinLayoutFor(code));
      const position = model.geometry.getAttribute('position');
      const detail = model.geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
      const scale = (2 * frame.halfLengthM) / AIRCRAFT_TYPES[code].lengthM;
      const noseY = frame.yMinM + 2 * frame.halfLengthM;
      let cabin = 0;
      let lit = 0;
      let cockpit = 0;
      for (let i = 0; i < position.count; i += 1) {
        if (detail.getZ(i) !== SURFACE.glass) continue;
        const station = (noseY - position.getY(i)) / scale;
        const glow = cabinOwnGlass(texels, { station, xM: position.getX(i), heightM: position.getZ(i) - frame.axisZM,
          radiusM: frame.radiusM, windows: false });
        // The cockpit's glass: the first 4 m of the nose. The cabin's: on the fuselage's sides (a wing's glass, a
        // light's cover, lies farther out).
        const across = Math.abs(position.getX(i));
        if (station < 4) cockpit += glow;
        else if (across > 0.5 * frame.halfWidthM && across < 1.2 * frame.halfWidthM) {
          cabin += 1;
          lit += glow;
        }
      }
      expect(cockpit, code).toBe(0);
      expect(cabin, code).toBeGreaterThan(0);
      expect(lit / cabin, code).toBeGreaterThan(0.9);
    }
  }, 120_000);

  // PR 4: the moving parts of the real A320 on the GPU, against the pipeline's exact arithmetic (partsMath.js).
  it('poses every part of the A320 within 1 mm of the pipeline\'s chain, and the rest pose is the identity', async () => {
    const model = await loadModel('A320', 'l2');
    const { parts } = model.extras;
    expect(parts.length).toBeGreaterThan(0);
    const texture = partTextureData(parts);
    const position = model.geometry.getAttribute('position');
    const detail = model.geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
    // Up to 24 vertices of each part, spread over its vertices.
    const vertices = new Map(parts.map(part => [part.id, []]));
    const all = new Map(parts.map(part => [part.id, 0]));
    for (let i = 0; i < position.count; i += 1) {
      const id = detail.getY(i);
      if (all.has(id)) all.set(id, all.get(id) + 1);
    }
    const seen = new Map(parts.map(part => [part.id, 0]));
    for (let i = 0; i < position.count; i += 1) {
      const id = detail.getY(i);
      if (!vertices.has(id)) continue;
      const k = seen.get(id);
      seen.set(id, k + 1);
      if (k % Math.max(1, Math.floor(all.get(id) / 24)) === 0 && vertices.get(id).length < 24) {
        vertices.get(id).push([position.getX(i), position.getY(i), position.getZ(i)]);
      }
    }
    const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let worst = 0;
    let mirror = 0;
    let between = 0;
    let posed = 0;
    for (const part of parts) {
      const points = vertices.get(part.id);
      if (points.length === 0) continue;
      posed += 1;
      // The rest pose (the geometry as modelled): no vertex moves.
      const rest = partPoseFromTexture(texture, part.id, DRIVER_REST, 0);
      for (const point of points) expect(distance(applyPose(rest, point), point), part.name).toBeLessThan(0.001);
      const states = part.driver === 'spin'
        ? [0.4, 3.3, 17.9].map(seconds => [{ spin: 1 }, seconds])
        : sampleTimes().map(t => [{ ...DRIVER_REST, [part.driver]: t }, 0]);
      for (const [state, seconds] of states) {
        const pose = partPoseFromTexture(texture, part.id, state, seconds);
        const exact = partMatrix(part, state, seconds);
        for (const point of points) worst = Math.max(worst, distance(applyPose(pose, point), transformPoint(exact, point)));
        if (part.driver === 'spin') continue;
        // The pipeline's own arithmetic of the browser (interpolateSamples) everywhere, within a tenth of a millimetre.
        const { pivot } = chainPivot(part.chain);
        const browser = interpolateSamples(sampleChain(part.chain), state[part.driver], pivot);
        for (const point of points) {
          mirror = Math.max(mirror, distance(applyPose(pose, point), transformPoint(browser, point)));
        }
      }
    }
    expect(posed).toBeGreaterThan(parts.length / 2);
    // At the 32 sample times: the exact chain, within 1 mm (and the spin at any time).
    expect(worst).toBeLessThan(0.001);
    expect(mirror).toBeLessThan(1e-4);
    // Between two samples a key's corner (a flap's stage at t 0.5, say) is rounded by the sampling: a few millimetres.
    for (const part of parts) {
      if (part.driver === 'spin' || vertices.get(part.id).length === 0) continue;
      for (const t of [0.13, 0.31, 0.5, 0.66, 0.87]) {
        const state = { ...DRIVER_REST, [part.driver]: t };
        const pose = partPoseFromTexture(texture, part.id, state, 0);
        for (const point of vertices.get(part.id)) {
          between = Math.max(between, distance(applyPose(pose, point), transformPoint(partMatrix(part, state, 0), point)));
        }
      }
    }
    expect(between).toBeLessThan(0.005);
    // One texture per model, shared; none for a model without parts.
    expect(modelPartsTexture(THREE_PARTS, model)).toBe(modelPartsTexture(THREE_PARTS, model));
    // The texels the loader computed in its idle task, only wrapped: the same array, nothing sampled again.
    expect(model.partsData).not.toBeNull();
    expect(modelPartsTexture(THREE_PARTS, model).image.data).toBe(model.partsData.data);
    expect(modelPartsTexture(THREE_PARTS, { extras: { parts: [] } })).toBeNull();
    expect(modelSpins(model)).toBe(true);
  }, 30_000);

  it('keeps a spinning part\'s angle continuous when its speed changes (createSpinPhases)', () => {
    const phases = createSpinPhases();
    // The shader's turns: occTime · spin + phase. Change the speed at 100 s: the same phase just before and after.
    const turnsAt = (clock, spin, phase) => clock * spin + phase;
    let phase = phases.phase('a', 0.2, 90);
    expect(phase).toBe(0);
    const before = turnsAt(100, 0.2, phase);
    phase = phases.phase('a', 0.7, 100);
    const after = turnsAt(100, 0.7, phase);
    // Equal modulo the wrap of the offset (a whole number of blade angles at any blade count it divides).
    const gap = ((after - before) % SPIN_PHASE_WRAP_S + SPIN_PHASE_WRAP_S) % SPIN_PHASE_WRAP_S;
    expect(Math.min(gap, SPIN_PHASE_WRAP_S - gap)).toBeLessThan(1e-9);
    // A steady speed keeps its offset; retain forgets the others.
    expect(phases.phase('a', 0.7, 500)).toBe(phase);
    phases.phase('b', 1, 0);
    phases.retain(new Set(['b']));
    expect(phases.size()).toBe(1);
  });
});
