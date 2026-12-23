// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { ShaderChunk, ShaderLib } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { MODELS_BASE_URL, createGltfModels } from './gltfModels';
import { DEFAULT_LIVERY, LIVERIES, PAINT_ZONES } from './liveries';
import {
  FIN_FACE_SIDE, FIXED_ZONES, LIVERY_ATLAS, LIVERY_BANDS, LIVERY_GLSL, LIVERY_ROWS, LOGO_MAX_PX, MODEL_ATTRIBUTES_GLSL, MODEL_HOOKS,
  MODEL_PROGRAM_KEYS, MODEL_SURFACES, NAME_PLACE, SHADING_TIERS, createLiveryTextures, createModelMaterial, createModelUniforms,
  frameUniforms, injectModel, letteringUv, liveryColours, liveryFrame, liveryHintZone, liveryPaletteData, liveryRow,
  liveryZone,
  nacelleSection, paintLiveryAtlas, sliceModel, tintLogo,
} from './liveryMaterial';
import { linearRgb } from './instancePlan';
import { AO_OPEN, SURFACE, ZONE_HINT } from './modelContract';
import { nacelles } from './silhouette';
import { SKY_GLSL } from './skyLight';
import { AIRCRAFT_TYPES } from './types';

// The liveries of the 3D models (PR M5): zones read from a model's own coordinates against its type's dimensions, the
// palette and lettering atlas every type shares, and the GLSL that does the same arithmetic per pixel.

const PUBLIC = path.resolve(process.cwd(), 'public');

// The vendored models, read from public/ as the browser would read them from the app's origin.
async function loadModel(code, level) {
  const fetchResource = async url => {
    const file = path.join(PUBLIC, url.replace(/^\//, ''));
    if (!fs.existsSync(file)) return { ok: false, status: 404 };
    const bytes = fs.readFileSync(file);
    return {
      ok: true,
      status: 200,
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

// Modelos 3D v2 (PR 4): a type's most detailed model (its L2, else its L1), with the livery frame its file gives
// (asset.extras.occ.frame, measured by the pipeline with liveryFrame), which is the one the runtime paints with.
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'models/aircraft/manifest.json'), 'utf8'));
const loadBest = code => loadModel(code, MANIFEST.aircraft[code].files.l2 ? 'l2' : 'l1');

// A model's whole geometry: its positions and triangles.
const positionsOf = model => model.geometry.getAttribute('position').array;
const indexOf = model => model.geometry.getIndex()?.array ?? null;

// Points of a model: those where `keep([x, y, z])` holds.
function pointsOf(positions, keep) {
  const points = [];
  for (let at = 0; at < positions.length; at += 3) {
    const point = [positions[at], positions[at + 1], positions[at + 2]];
    if (keep(point)) points.push(point);
  }
  return points;
}

// A frame by hand: a 40 m fuselage of radius 2 about z = 3, a fin from 5.2 m to 12 m, one nacelle per side at 6 m.
const FRAME = Object.freeze({
  halfLengthM: 20, yMinM: -20, axisZM: 3, radiusM: 2, halfWidthM: 2,
  fin: { rootZM: 3 + 1.08 * 2, topZM: 12, aftYM: -20, rootChordM: 6, markYM: -16, markZM: 8, markWidthM: 3 },
  name: { y0M: -2, lengthM: 14, z0M: 3.6, heightM: 1.2 },
  engines: [{ x: 6, z: 1.5, reachM: 1.2, y0M: 1, y1M: 5 }],
});

// Modelos 3D v2 (PR 2): the shaders of three r187 each shading tier's model chain goes into.
const SOURCES = Object.freeze({ pbr: ShaderLib.standard, lambert: ShaderLib.lambert });
const sourcesOf = tier => ({ vertexShader: SOURCES[tier].vertexShader, fragmentShader: SOURCES[tier].fragmentShader });
// A number as the GLSL writes it.
const glsl = value => (Number.isInteger(value) ? `${value}.0` : String(value));

describe('liveryZone (pure)', () => {
  it('classifies a fuselage by height over its axis: belly, second cheatline, cheatline, upper body', () => {
    const at = c => [0.5, 0, FRAME.axisZM + c * FRAME.radiusM];
    expect(PAINT_ZONES[liveryZone(at(-0.9), FRAME)]).toBe('belly');
    expect(PAINT_ZONES[liveryZone(at(-0.3), FRAME)]).toBe('cheatline2');
    expect(PAINT_ZONES[liveryZone(at(-0.1), FRAME)]).toBe('cheatline');
    expect(PAINT_ZONES[liveryZone(at(0.5), FRAME)]).toBe('fuselage');
    expect(PAINT_ZONES[liveryZone(at(1.0), FRAME)]).toBe('fuselage');
    // The bands' edges as LIVERY_BANDS sets them.
    expect(liveryZone(at(LIVERY_BANDS.belly - 0.001), FRAME)).toBe(3);
    expect(liveryZone(at(LIVERY_BANDS.cheatline2 - 0.001), FRAME)).toBe(1);
    expect(liveryZone(at(LIVERY_BANDS.cheatlineHigh + 0.001), FRAME)).toBe(0);
  });

  it('puts what stands out of the fuselage in the wing grey, the nacelles in the engine colour and the fin at the rear', () => {
    expect(PAINT_ZONES[liveryZone([10, 0, 2], FRAME)]).toBe('wing');
    expect(PAINT_ZONES[liveryZone([-10, -18, 5], FRAME)]).toBe('wing');
    // Within reach of the nacelle's axis, on both sides, along its length only.
    expect(PAINT_ZONES[liveryZone([6.5, 3, 1.2], FRAME)]).toBe('engine');
    expect(PAINT_ZONES[liveryZone([-6.5, 3, 1.2], FRAME)]).toBe('engine');
    expect(PAINT_ZONES[liveryZone([6.5, 8, 1.2], FRAME)]).toBe('wing');
    // Above the crown at the rear: the fin, its accent across the lower trailing corner.
    expect(PAINT_ZONES[liveryZone([0, -15, 11], FRAME)]).toBe('tail');
    expect(PAINT_ZONES[liveryZone([0, -19.5, 5.5], FRAME)]).toBe('tailAccent');
    // Above the crown but ahead of the rear: no fin (a fairing or an antenna keeps the body's colour).
    expect(PAINT_ZONES[liveryZone([0, 5, 5.3], FRAME)]).toBe('fuselage');
  });

  it('paints the cockpit\'s panes on the nose, above the axis', () => {
    const t = (LIVERY_BANDS.cockpitT0 + LIVERY_BANDS.cockpitT1) / 2;
    const c = (LIVERY_BANDS.cockpitC0 + LIVERY_BANDS.cockpitC1) / 2;
    const y = FRAME.yMinM + (t + 1) * FRAME.halfLengthM;
    expect(liveryZone([1, y, FRAME.axisZM + c * FRAME.radiusM], FRAME)).toBe(FIXED_ZONES.cockpit);
    expect(liveryZone([1, y, FRAME.axisZM - c * FRAME.radiusM], FRAME)).not.toBe(FIXED_ZONES.cockpit);
  });
});

describe('sliceModel and nacelleSection (pure)', () => {
  // A ring of `n` points of radius `r` about (x0, z0), extruded along y from y0 to y1 as quads of two triangles.
  function tube({ x0 = 0, z0 = 0, r = 1, y0 = -1, y1 = 1, n = 16 } = {}) {
    const positions = [];
    const index = [];
    for (const y of [y0, y1]) {
      for (let k = 0; k < n; k += 1) {
        const a = (2 * Math.PI * k) / n;
        positions.push(x0 + r * Math.cos(a), y, z0 + r * Math.sin(a));
      }
    }
    for (let k = 0; k < n; k += 1) {
      const next = (k + 1) % n;
      index.push(k, next, n + k, next, n + next, n + k);
    }
    return { positions, index };
  }

  it('cuts every triangle that crosses a plane, indexed or not, and nothing outside the mesh', () => {
    const { positions, index } = tube({ r: 2, n: 8 });
    const points = sliceModel(positions, index, 1, 0.25);
    expect(points.length).toBeGreaterThan(8);
    for (const [x, y, z] of points) {
      expect(y).toBeCloseTo(0.25, 9);
      // On the octagon's sides: between its apothem and its radius.
      expect(Math.hypot(x, z)).toBeLessThanOrEqual(2 + 1e-9);
      expect(Math.hypot(x, z)).toBeGreaterThan(2 * Math.cos(Math.PI / 8) - 1e-9);
    }
    const flat = index.flatMap(i => positions.slice(3 * i, 3 * i + 3));
    expect(sliceModel(flat, null, 1, 0.25)).toHaveLength(points.length);
    expect(sliceModel(positions, index, 1, 5)).toEqual([]);
    expect(sliceModel([], null, 1, 0)).toEqual([]);
  });

  it('finds a nacelle by its cross-section, beside a thin wing in the same cut', () => {
    const pod = tube({ x0: 6, z0: 1.4, r: 0.9, y0: 0, y1: 4, n: 24 });
    // A thin, wide slab at z 2.6 (a wing) from x 2 to x 14.
    const wing = { positions: [2, 0, 2.6, 14, 0, 2.6, 14, 4, 2.6, 2, 4, 2.6, 2, 0, 2.7, 14, 0, 2.7, 14, 4, 2.7, 2, 4, 2.7],
      index: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 2, 6, 3, 6, 7] };
    const offset = pod.positions.length / 3;
    const positions = [...pod.positions, ...wing.positions];
    const index = [...pod.index, ...wing.index.map(i => i + offset)];
    const slice = (axis, value) => sliceModel(positions, index, axis, value);
    const section = nacelleSection(slice, { x: 6.3, frontY: 4, backY: 0, diameterM: 1.8 });
    expect(section.x).toBeCloseTo(6, 1);
    expect(section.z).toBeCloseTo(1.4, 1);
    expect(section.width).toBeCloseTo(1.8, 1);
    // No nacelle where silhouette.js puts it: null, and liveryFrame falls back on the dimensions.
    expect(nacelleSection(slice, { x: 20, frontY: 4, backY: 0, diameterM: 1.8 })).toBeNull();
  });
});

describe('the livery frames of the models and their zones', () => {
  it('reads the A320\'s fuselage, fin and nacelles from its L2 model, close to types.js', async () => {
    const model = await loadModel('A320', 'l2');
    const spec = AIRCRAFT_TYPES.A320;
    const frame = model.frame;
    expect(2 * frame.halfLengthM).toBeCloseTo(spec.lengthM, 0);
    expect(2 * frame.radiusM).toBeGreaterThan(0.85 * spec.fuselageDiaM);
    expect(2 * frame.radiusM).toBeLessThan(1.15 * spec.fuselageDiaM);
    expect(frame.axisZM - frame.radiusM).toBeGreaterThan(0);
    expect(frame.fin.topZM).toBeGreaterThan(0.9 * model.entry.dims.heightM);
    expect(frame.fin.topZM).toBeLessThanOrEqual(model.entry.dims.heightM + 0.05);
    expect(frame.fin.rootChordM).toBeGreaterThan(2);
    expect(frame.engines).toHaveLength(1);
    expect(frame.engines[0].z).toBeLessThan(frame.axisZM);
    expect(Object.isFrozen(frame)).toBe(true);

    const positions = positionsOf(model);
    const zones = points => new Set(points.map(point => PAINT_ZONES[liveryZone(point, frame)] ?? 'fixed'));
    // The wingtips are wing, the fin's top is tail, the crown ahead of the wing is body and its keel is belly.
    const tips = pointsOf(positions, ([x]) => Math.abs(x) > 0.42 * spec.spanM);
    expect(tips.length).toBeGreaterThan(10);
    expect(zones(tips)).toEqual(new Set(['wing']));
    const finTop = pointsOf(positions, ([x, , z]) => Math.abs(x) < 0.3 && z > frame.fin.topZM - 0.6);
    expect(finTop.length).toBeGreaterThan(3);
    expect(zones(finTop)).toEqual(new Set(['tail']));
    // The constant section has few vertices: its surface is read where planes across it cut it.
    const sections = [0.7, 0.74, 0.78].flatMap(share => sliceModel(positions, indexOf(model), 1, frame.yMinM + share * spec.lengthM));
    const crown = sections.filter(([x, , z]) => Math.abs(x) < 0.4 && z > frame.axisZM + 0.95 * frame.radiusM);
    expect(crown.length).toBeGreaterThan(3);
    expect(zones(crown)).toEqual(new Set(['fuselage']));
    const keel = sections.filter(([x, , z]) => Math.abs(x) < 0.4 && z < frame.axisZM - 0.95 * frame.radiusM);
    expect(keel.length).toBeGreaterThan(3);
    expect(zones(keel)).toEqual(new Set(['belly']));
    // Most of the nacelle's skin (its lowest points along its length) is engine.
    const [engine] = frame.engines;
    const skin = pointsOf(positions, ([x, y, z]) => Math.abs(Math.abs(x) - engine.x) < 0.3 && y > engine.y0M + 0.5
      && y < engine.y1M - 0.5 && z < engine.z - 0.4 * engine.reachM);
    expect(skin.length).toBeGreaterThan(5);
    const engineShare = skin.filter(point => liveryZone(point, frame) === 6).length / skin.length;
    expect(engineShare).toBeGreaterThan(0.9);
  }, 30_000);

  // QA of 2026-11-28: Wingo's lime and Avianca's white marks vanished on an accent of their colour, and a swept leading
  // edge cut the mark's top corner.
  it.each(['A21N', 'B738', 'B789', 'CRJ9', 'AT76'])('sets the %s fin\'s mark above the accent and inside the fin', async icao => {
    const model = await loadBest(icao);
    const positions = positionsOf(model);
    const index = indexOf(model);
    const frame = model.frame;
    const { fin } = frame;
    const half = { y: fin.markWidthM / 2, z: (fin.markWidthM * LIVERY_ATLAS.rowHeight) / LIVERY_ATLAS.markWidth / 2 };
    expect(fin.markWidthM).toBeGreaterThan(0.25 * fin.rootChordM);
    expect(fin.markZM - half.z).toBeGreaterThanOrEqual(fin.rootZM + LIVERY_BANDS.accentV * (fin.topZM - fin.rootZM) - 1e-6);
    expect(fin.markZM + half.z).toBeLessThan(fin.topZM);
    for (const z of [fin.markZM - half.z, fin.markZM + half.z]) {
      const ys = sliceModel(positions, index, 2, z)
        .filter(([x, y]) => Math.abs(x) < 0.5 * frame.halfWidthM && y < fin.aftYM + 3 * fin.rootChordM).map(([, y]) => y);
      expect(Math.min(...ys), `${icao} aft edge at ${z.toFixed(2)} m`).toBeLessThan(fin.markYM - half.y);
      expect(Math.max(...ys), `${icao} leading edge at ${z.toFixed(2)} m`).toBeGreaterThan(fin.markYM + half.y);
      for (const y of [fin.markYM - half.y, fin.markYM + half.y]) expect(liveryZone([0.1, y, z], frame)).toBe(4);
    }
  }, 60_000);

  // QA of 2026-11-28: the A330's intakes stand ~3 m ahead of silhouette.js's nacelle and took the wing's grey.
  it('paints the A330\'s nacelle from its intake back, where the model has it', async () => {
    const model = await loadBest('A332');
    const positions = positionsOf(model);
    const spec = AIRCRAFT_TYPES.A332;
    const frame = model.frame;
    const [engine] = frame.engines;
    const [nacelle] = nacelles(spec);
    expect(engine.y1M).toBeGreaterThan(nacelle.frontY + 1);
    expect(engine.y1M - engine.y0M).toBeLessThan(2 * (nacelle.frontY - nacelle.backY));
    // PR 6 of Modelos 3D v2: JMaverick16's Trent 772 is 2.8 m across, wider than the section the frame measures; its
    // skin's zone hint (_DETAIL w, engine) paints it, as the material does (liveryHintZone).
    const hint = model.geometry.getAttribute('_detail');
    const intake = [];
    for (let v = 0; v < positions.length / 3; v += 1) {
      const [x, y, z] = [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]];
      if (Math.abs(Math.abs(x) - engine.x) < 0.3 && y > engine.y1M - 2.5 && y < engine.y1M
        && z < engine.z - 0.4 * engine.reachM) intake.push({ point: [x, y, z], hint: hint.getW(v) });
    }
    expect(intake.length).toBeGreaterThan(3);
    expect(intake.filter(({ point, hint: w }) => liveryHintZone(point, w, frame) === 6)).toHaveLength(intake.length);
  }, 30_000);

  // QA of 2026-11-28: the reach of the CRJ900's rear pods painted the fuselage beside them in the engine colour.
  it('paints the CRJ900\'s rear pods in the engine colour and not the fuselage beside them', async () => {
    const model = await loadBest('CRJ9');
    const positions = positionsOf(model);
    const frame = model.frame;
    const [engine] = frame.engines;
    const near = ([, y, z]) => y > engine.y0M && y < engine.y1M && Math.abs(z - engine.z) < engine.reachM;
    const side = pointsOf(positions, point => near(point) && Math.abs(point[0]) < frame.halfWidthM);
    expect(side.length).toBeGreaterThan(5);
    expect(side.filter(point => liveryZone(point, frame) === 6)).toEqual([]);
    const outer = pointsOf(positions, point => near(point) && Math.abs(point[0]) > engine.x + 0.3
      && Math.hypot(Math.abs(point[0]) - engine.x, point[2] - engine.z) < engine.reachM);
    expect(outer.length).toBeGreaterThan(5);
    expect(outer.filter(point => liveryZone(point, frame) === 6).length / outer.length).toBeGreaterThan(0.9);
  }, 30_000);

  // QA of 2026-11-28: the ATR 72's name stood behind its propeller.
  it('sets the name ahead of a nacelle at its height (ATR 72) and leaves it after the wing root of a jet', async () => {
    const atr = await loadBest('AT76');
    const frame = atr.frame;
    const length = 2 * frame.halfLengthM;
    for (const engine of frame.engines) expect(frame.name.y0M).toBeGreaterThan(engine.y1M);
    // The file's frame is rounded to the millimetre (modelContract.js: frameFromLivery).
    expect(frame.name.y0M + frame.name.lengthM).toBeLessThanOrEqual(frame.yMinM + NAME_PLACE.end * length + 2e-3);
    expect(frame.name.lengthM).toBeGreaterThan(0.1 * length);
    expect(frame.name.lengthM / frame.name.heightM).toBeCloseTo(LIVERY_ATLAS.nameWidth / LIVERY_ATLAS.rowHeight, 2);
    for (const icao of ['A320', 'CRJ9']) {
      const model = await loadModel(icao, 'l1');
      const jet = model.frame;
      expect(jet.name.y0M, icao).toBeCloseTo(jet.yMinM + NAME_PLACE.start * 2 * jet.halfLengthM, 2);
    }
  }, 30_000);

  // Modelos 3D v2 (PR 7): the H125's fin is under the height the frame looks for one at, so it took the accent whole;
  // the C172's was cut by that height, with a tooth where the rudder kept the fuselage's colour below it.
  it('sweeps the accent over the whole fin of the C172 and the H125, rudder and all', async () => {
    for (const [icao, aft] of [['C172', -2.9], ['AS50', -5.8]]) {
      const model = await loadBest(icao);
      const { frame } = model;
      const { fin } = frame;
      const hint = model.geometry.getAttribute('_detail');
      const surface = pointsOf(positionsOf(model), () => true).map((point, v) => ({ point, zone: hint.getW(v), paint: hint.getZ(v) === 0 }))
        .filter(({ point: [x, y, z], paint }) => paint && Math.abs(x) < 0.12 && y < aft && z > fin.rootZM + 0.05 && z <= fin.topZM);
      expect(surface.length, icao).toBeGreaterThan(20);
      const painted = surface.map(({ point, zone }) => ({ point, zone: liveryHintZone(point, zone, frame) }));
      // Nothing of the fin or its rudder keeps a colour of the fuselage.
      expect(painted.filter(({ zone }) => zone !== 4 && zone !== 5), icao).toEqual([]);
      // Its top is the fin's own colour, its lower trailing corner the accent.
      const height = fin.topZM - fin.rootZM;
      expect(painted.filter(({ point: [, , z], zone }) => z > fin.rootZM + 0.65 * height && zone !== 4), icao).toEqual([]);
      expect(liveryHintZone([0, fin.aftYM + 0.05, fin.rootZM + 0.1], 3, frame), icao).toBe(5);
      expect(fin.markZM, icao).toBeLessThan(fin.topZM);
    }
  }, 30_000);

  it('takes where the fin stands from the recipe that says it', () => {
    const measured = liveryFrame([], AIRCRAFT_TYPES.C172);
    const placed = liveryFrame([], AIRCRAFT_TYPES.C172, null,
      { rootZM: 1.3, topZM: 2.71, aftYM: -3.7, rootChordM: 1.35, why: 'x' });
    expect(placed.fin).toMatchObject({ rootZM: 1.3, topZM: 2.71, aftYM: -3.7 });
    expect(placed.fin.rootChordM).toBeCloseTo(1.35);
    expect(placed.name).toEqual(measured.name);
  });

  it('finds two nacelles a side on a four-engined type only, and the rear pods of a T-tail jet', () => {
    expect(liveryFrame([], AIRCRAFT_TYPES.A320).engines).toHaveLength(1);
    expect(liveryFrame([], AIRCRAFT_TYPES.CRJ9).engines.length).toBeGreaterThan(0);
    // Without positions the frame comes from the dimensions alone.
    const empty = liveryFrame([], AIRCRAFT_TYPES.B738);
    expect(2 * empty.halfLengthM).toBeCloseTo(AIRCRAFT_TYPES.B738.lengthM, 6);
    expect(empty.fin.topZM).toBeGreaterThan(empty.fin.rootZM);
  });
});

describe('the palette and the GLSL', () => {
  it('holds one row per livery, the default first, eight zones each in linear colour', () => {
    expect(LIVERY_ROWS[0]).toBe(DEFAULT_LIVERY);
    expect(LIVERY_ROWS).toHaveLength(1 + Object.keys(LIVERIES).length);
    expect(liveryRow('DEFAULT')).toBe(0);
    expect(liveryRow(LIVERIES.CMP)).toBe(LIVERY_ROWS.indexOf(LIVERIES.CMP));
    expect(liveryRow('NOPE')).toBe(-1);
    expect(liveryRow(null)).toBe(-1);
    const data = liveryPaletteData();
    expect(data).toHaveLength(LIVERY_ROWS.length * PAINT_ZONES.length * 4);
    const row = liveryRow('CMP');
    const cheatline = 4 * (row * PAINT_ZONES.length + PAINT_ZONES.indexOf('cheatline'));
    expect([...data.slice(cheatline, cheatline + 4)].map(value => +value.toFixed(5)))
      .toEqual([...linearRgb(LIVERIES.CMP.cheatline), 1].map(value => +value.toFixed(5)));
    // A missing cheatline or accent takes its base colour.
    expect(liveryColours(LIVERIES.DAL)[2]).toBe(LIVERIES.DAL.fuselage);
    expect(liveryColours(LIVERIES.DAL)[3]).toBe(LIVERIES.DAL.belly);
    expect(liveryColours(LIVERIES.NKS)[5]).toBe(LIVERIES.NKS.tail);
  });

  it('injects the model chain into three\'s Standard and Lambert shaders: the livery and the eye in both, the surfaces and the sky in PBR', () => {
    expect(SHADING_TIERS).toEqual(['pbr', 'lambert']);
    for (const tier of SHADING_TIERS) {
      const shader = injectModel(sourcesOf(tier), { tier });
      // PR 4: _DETAIL per vertex and the instance's state (occLivery, occState, occMisc).
      expect(shader.vertexShader).toContain(MODEL_ATTRIBUTES_GLSL);
      expect(shader.vertexShader).toMatch(/attribute vec4 _detail;\s+attribute float occLivery;\s+attribute vec4 occState;/);
      expect(shader.vertexShader).toContain('vLiveryIndex = liveryEnabled > 0.5 ? occLivery : -1.0;');
      expect(shader.vertexShader).toContain('vLiveryRegistration = liveryEnabled > 0.5 ? occMisc.z : -1.0;');
      expect(shader.vertexShader).not.toMatch(/liveryPart|liveryGear|attribute float liveryIndex/);
      // PR 4: the moving parts pose the normal at <beginnormal_vertex> and the position after the livery read its place.
      expect(shader.vertexShader).toContain('uniform highp sampler2D occParts;');
      expect(shader.vertexShader).toMatch(/#include <beginnormal_vertex>\s+occPartPose\(_detail\.y, occState, occMisc\.x, occMisc\.w\);/);
      expect(shader.vertexShader.indexOf('transformed = occPartPoint(transformed);'))
        .toBeGreaterThan(shader.vertexShader.indexOf('vLiveryPos = transformed;'));
      expect(shader.fragmentShader).toContain(LIVERY_GLSL);
      // The class of the surface (_DETAIL z) picks the colour; only the paint wears the livery, by its zone hint (w).
      expect(shader.fragmentShader).toContain('float occSurface = floor(vOccDetail.z + 0.5);');
      expect(shader.fragmentShader).toContain(`float occAo = clamp(vOccDetail.x / ${glsl(AO_OPEN)}, 0.0, 1.0);`);
      expect(shader.fragmentShader).toMatch(/if \(occSurface > 0\.5\) \{\s+diffuseColor\.rgb = occSurfaceColour\(occSurface\);/);
      expect(shader.fragmentShader)
        .toContain('if (vLiveryIndex > -0.5) diffuseColor.rgb = liveryColour(vLiveryPos, vLiveryIndex, vOccDetail.w, occSurface);');
      // The baked occlusion on the indirect light, after three's own (aomap) place.
      expect(shader.fragmentShader).toMatch(/#include <aomap_fragment>\s+reflectedLight\.indirectDiffuse \*= occAo;/);
      expect(shader.fragmentShader).not.toContain('#include <color_fragment>');
      // Modelos 3D v2: the view vector toward the real eye (the layer's view is the identity), over three's own.
      expect(shader.vertexShader).toContain('uniform vec3 occEye;');
      const own = shader.vertexShader.indexOf('vViewPosition = - mvPosition.xyz;');
      expect(own).toBeGreaterThan(-1);
      expect(shader.vertexShader.indexOf('vViewPosition = occEye - mvPosition.xyz;')).toBeGreaterThan(own);
    }
    for (const value of [LIVERY_BANDS.outside, LIVERY_BANDS.finC, LIVERY_BANDS.belly, LIVERY_BANDS.cheatline2,
      LIVERY_BANDS.cheatlineLow, LIVERY_BANDS.cheatlineHigh, LIVERY_BANDS.accentV, LIVERY_BANDS.accentChord]) {
      expect(LIVERY_GLSL).toContain(glsl(value));
    }

    // PBR: each surface's roughness and metalness once three's are read, the sky's reflection after the environment's.
    const pbr = injectModel(sourcesOf('pbr'), { tier: 'pbr' });
    expect(pbr.fragmentShader).toContain(SKY_GLSL);
    expect(pbr.fragmentShader).toMatch(/#include <metalnessmap_fragment>\s+roughnessFactor = occSurfaceRoughness\(occSurface\);\s+metalnessFactor = occSurfaceMetalness\(occSurface\);/);
    // One table entry per class of the contract, in its order.
    const names = Object.keys(SURFACE).sort((a, b) => SURFACE[a] - SURFACE[b]);
    expect(Object.keys(MODEL_SURFACES).sort()).toEqual([...names].sort());
    expect(pbr.fragmentShader).toContain(`const float table[${names.length}] = float[${names.length}](${
      names.map(name => glsl(MODEL_SURFACES[name].roughness)).join(', ')});`);
    expect(pbr.fragmentShader).toContain(`const float table[${names.length}] = float[${names.length}](${
      names.map(name => glsl(MODEL_SURFACES[name].metalness)).join(', ')});`);
    expect(pbr.fragmentShader).toMatch(/reflectedLight\.indirectDiffuse \*= occAo;\s+#if defined\( RE_IndirectSpecular \)\s+reflectedLight\.indirectSpecular \*= occAo;/);
    expect(pbr.fragmentShader).toMatch(/#include <lights_fragment_maps>\s+#if defined\( RE_IndirectSpecular \)\s+radiance \+= occSkyRadiance\(reflect\(-geometryViewDir, geometryNormal\), material\.roughness\);\s+#endif/);
    // Lambert has neither: no roughness, no metalness, no specular term.
    const lambert = injectModel(sourcesOf('lambert'), { tier: 'lambert' });
    expect(lambert.fragmentShader).not.toContain('occSkyRadiance');
    expect(lambert.fragmentShader).not.toContain('roughnessFactor =');
    // A tier it does not know, or a shader without one of its hooks, is refused.
    expect(() => injectModel(sourcesOf('lambert'), { tier: 'pbr' })).toThrow(/metalnessmap_fragment/);
    expect(() => injectModel(sourcesOf('lambert'), { tier: 'phong' })).toThrow(RangeError);
    expect(() => injectModel({ vertexShader: 'void main() {}', fragmentShader: ShaderLib.lambert.fragmentShader },
      { tier: 'lambert' })).toThrow(/common/);

    const uniforms = frameUniforms(FRAME);
    expect(uniforms.liveryBody.value).toEqual([FRAME.yMinM, FRAME.halfLengthM, FRAME.axisZM, FRAME.halfWidthM]);
    expect([...uniforms.liveryEngines.value]).toEqual([6, 1.5, 1.2, 0, 0, 0, 0, 0].map(Math.fround));
    expect([...uniforms.liveryEngineY.value]).toEqual([1, 5, 0, 0]);
    // A plain material's frame paints nothing.
    expect(frameUniforms(null).liveryBody.value).toEqual([0, 1, 0, 1]);
  });

  it('maps each zone hint of _DETAIL w to the zone the livery paints, 0 to the geometric zones', () => {
    // The GLSL (liveryHintZone) in order: auto, the body by height (fuselage and nose), the belly, the fin's own zones,
    // the engine, the propellers dark and the rest (stabiliser, wing, pylon, control surfaces) in the wing grey.
    expect(LIVERY_GLSL).toContain('if (hint < 0.5) return liveryZone(p);');
    expect(LIVERY_GLSL).toContain(`if (hint < ${glsl(ZONE_HINT.belly - 0.5)} || abs(hint - ${glsl(ZONE_HINT.nose)}) < 0.5) {`);
    expect(LIVERY_GLSL).toContain(`if (hint < ${glsl(ZONE_HINT.fin - 0.5)}) return 1.0;`);
    expect(LIVERY_GLSL).toContain(`if (hint < ${glsl(ZONE_HINT.stabiliser - 0.5)}) return liveryFinZone(p);`);
    expect(LIVERY_GLSL).toContain(`if (abs(hint - ${glsl(ZONE_HINT.engine)}) < 0.5) return 6.0;`);
    expect(LIVERY_GLSL).toContain(`if (abs(hint - ${glsl(ZONE_HINT.propeller)}) < 0.5) return ${glsl(FIXED_ZONES.cockpit)};`);
    expect(LIVERY_GLSL).toContain(`if (abs(hint - ${glsl(ZONE_HINT.controlSurface)}) < 0.5) {\n`
      + `    if (abs(p.x) > ${glsl(LIVERY_BANDS.rudder)} * liveryBody.w) return 7.0;\n    float zone = liveryZone(p);\n`
      + `    return zone == ${glsl(FIXED_ZONES.cockpit)} ? 7.0 : zone;`);
    expect(PAINT_ZONES.indexOf('belly')).toBe(1);
    expect(PAINT_ZONES.indexOf('engine')).toBe(6);
    expect(PAINT_ZONES.indexOf('wing')).toBe(7);

    // What each hint paints (liveryHintZone, the GLSL's mirror), on the frame by hand.
    const zoneOf = (point, hint) => PAINT_ZONES[liveryHintZone(point, hint, FRAME)] ?? 'fixed';
    const crown = [0, 0, FRAME.axisZM + 0.9 * FRAME.radiusM];
    const keel = [0, 0, FRAME.axisZM - 0.9 * FRAME.radiusM];
    const finHigh = [0, -18, 11];
    const wingTip = [10, 0, 2];
    expect(liveryHintZone(keel, ZONE_HINT.auto, FRAME)).toBe(liveryZone(keel, FRAME));
    expect(zoneOf(crown, ZONE_HINT.fuselage)).toBe('fuselage');
    expect(zoneOf(keel, ZONE_HINT.nose)).toBe('belly');
    expect(zoneOf(crown, ZONE_HINT.belly)).toBe('belly');
    expect(zoneOf(finHigh, ZONE_HINT.fin)).toBe('tail');
    expect(zoneOf([0, -19.5, FRAME.fin.rootZM + 0.1], ZONE_HINT.fin)).toBe('tailAccent');
    expect(zoneOf(crown, ZONE_HINT.engine)).toBe('engine');
    expect(liveryHintZone(wingTip, ZONE_HINT.propeller, FRAME)).toBe(FIXED_ZONES.cockpit);
    for (const hint of [ZONE_HINT.stabiliser, ZONE_HINT.wing, ZONE_HINT.pylon]) expect(zoneOf(finHigh, hint)).toBe('wing');
    // A control surface paints where it hangs: the rudder high on the fin as the fin, an aileron in the wing grey, and
    // one by the cockpit's panes never as glass.
    expect(zoneOf(finHigh, ZONE_HINT.controlSurface)).toBe('tail');
    expect(zoneOf(wingTip, ZONE_HINT.controlSurface)).toBe('wing');
    // PR 6: an elevator's root beside the tail cone and a flap behind a nacelle are the wing's grey too, not the
    // fuselage's or the engine's colour (the A330's, the A350's and the A380's, lab review of 22 December).
    const elevatorRoot = [0.5 * FRAME.halfWidthM, -18, FRAME.axisZM];
    expect(zoneOf(elevatorRoot, ZONE_HINT.auto)).toBe('fuselage');
    expect(zoneOf(elevatorRoot, ZONE_HINT.controlSurface)).toBe('wing');
    const [engine] = FRAME.engines;
    const flap = [engine.x, (engine.y0M + engine.y1M) / 2, engine.z];
    expect(zoneOf(flap, ZONE_HINT.auto)).toBe('engine');
    expect(zoneOf(flap, ZONE_HINT.controlSurface)).toBe('wing');
    const pane = [0, FRAME.halfLengthM * (LIVERY_BANDS.cockpitT0 + LIVERY_BANDS.cockpitT1) / 2,
      FRAME.axisZM + FRAME.radiusM * (LIVERY_BANDS.cockpitC0 + LIVERY_BANDS.cockpitC1) / 2];
    expect(liveryZone(pane, FRAME)).toBe(FIXED_ZONES.cockpit);
    expect(zoneOf(pane, ZONE_HINT.controlSurface)).toBe('wing');
  });

  it('paints the real A320\'s rudder (its control surface high on the fin) as the fin, never the wing grey', async () => {
    const model = await loadModel('A320', 'l2');
    const { frame, geometry } = model;
    const positions = positionsOf(model);
    const detail = geometry.getAttribute('_detail');
    const rudder = [];
    for (let vertex = 0; vertex < detail.count; vertex += 1) {
      const point = [positions[3 * vertex], positions[3 * vertex + 1], positions[3 * vertex + 2]];
      if (detail.getZ(vertex) === SURFACE.paint && detail.getW(vertex) === ZONE_HINT.controlSurface
        && Math.abs(point[0]) < 0.5 && point[2] > frame.fin.rootZM + 1) rudder.push(point);
    }
    expect(rudder.length).toBeGreaterThan(50);
    const zones = new Set(rudder.map(point => PAINT_ZONES[liveryHintZone(point, ZONE_HINT.controlSurface, frame)]));
    expect([...zones].every(zone => zone === 'tail' || zone === 'tailAccent')).toBe(true);
  }, 30_000);

  it('hooks only into code three has, once each, and finds there what it builds on (a three upgrade fails here first)', () => {
    for (const tier of SHADING_TIERS) {
      const hooks = tier === 'pbr' ? [...MODEL_HOOKS.common, ...MODEL_HOOKS.pbr] : MODEL_HOOKS.common;
      for (const [stage, hook, how] of hooks) {
        expect(['after', 'replace']).toContain(how);
        expect(SOURCES[tier][`${stage}Shader`].split(hook).length - 1, `${tier} ${stage}: ${hook}`).toBe(1);
        expect(ShaderChunk[/^#include <(\w+)>$/.exec(hook)[1]], hook).toEqual(expect.any(String));
      }
    }
    // The eye: three's view vector, from the position project_vertex leaves in view space, set before the hook the
    // chain writes its own after.
    expect(ShaderChunk.project_vertex).toContain('vec4 mvPosition = vec4( transformed, 1.0 );');
    for (const tier of SHADING_TIERS) {
      const vertex = SOURCES[tier].vertexShader;
      const own = vertex.indexOf('vViewPosition = - mvPosition.xyz;');
      expect(own).toBeGreaterThan(vertex.indexOf('#include <project_vertex>'));
      expect(vertex.indexOf('#include <worldpos_vertex>')).toBeGreaterThan(own);
    }
    // PR 4: the baked occlusion, where three's aoMap darkens the indirect light, after the lights and in both tiers.
    expect(ShaderChunk.aomap_fragment).toContain('reflectedLight.indirectDiffuse *= ambientOcclusion;');
    for (const tier of SHADING_TIERS) {
      const fragment = SOURCES[tier].fragmentShader;
      expect(fragment.indexOf('#include <aomap_fragment>')).toBeGreaterThan(fragment.indexOf('#include <lights_fragment_end>'));
    }
    // The colours: three's colour chunk, which the chain replaces, multiplies by a vec4 vColor.
    expect(ShaderChunk.color_fragment).toContain('diffuseColor *= vColor;');
    expect(ShaderChunk.color_pars_fragment).toContain('varying vec4 vColor;');
    // PBR: the factors the surfaces set, declared by their chunks before lights_physical_fragment reads them (and
    // widens a bent normal's roughness: no second filter here); the view direction and the radiance the sky's
    // reflection uses, declared by lights_fragment_begin and read by lights_fragment_end.
    expect(ShaderChunk.roughnessmap_fragment).toContain('float roughnessFactor = roughness;');
    expect(ShaderChunk.metalnessmap_fragment).toContain('float metalnessFactor = metalness;');
    expect(ShaderChunk.lights_physical_fragment).toContain('material.roughness = max( roughnessFactor, 0.045 );');
    expect(ShaderChunk.lights_physical_fragment).toContain('material.roughness += geometryRoughness;');
    expect(ShaderChunk.lights_fragment_begin)
      .toContain('vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );');
    expect(ShaderChunk.lights_fragment_begin).toContain('vec3 radiance = vec3( 0.0 );');
    expect(ShaderChunk.lights_fragment_end).toContain('RE_IndirectSpecular( radiance, iblIrradiance,');
    const fragment = SOURCES.pbr.fragmentShader;
    const order = ['color_fragment', 'roughnessmap_fragment', 'metalnessmap_fragment', 'lights_physical_fragment',
      'lights_fragment_begin', 'lights_fragment_maps', 'lights_fragment_end'].map(name => fragment.indexOf(`#include <${name}>`));
    expect(order.every((at, index) => at > -1 && (index === 0 || at > order[index - 1])), String(order)).toBe(true);
  });

  it('makes one material per tier for a whole model, both sides, one program per tier, sharing the layer\'s eye and sky', () => {
    const textures = createLiveryTextures(THREE_PARTS);
    expect(textures.atlas).toBeNull();
    expect(textures.refresh(new Map())).toBe(false);
    expect(textures.palette.image.width).toBe(PAINT_ZONES.length);
    expect(textures.palette.image.height).toBe(LIVERY_ROWS.length);
    const uniforms = createModelUniforms(THREE_PARTS);
    expect(Object.keys(uniforms).sort()).toEqual(['occCabinLight', 'occEye', 'occSkyGround', 'occSkyHorizon', 'occSkyZenith', 'occTime']);

    const pbr = createModelMaterial(THREE_PARTS, { frame: FRAME, textures, uniforms });
    expect(pbr.isMeshStandardMaterial).toBe(true);
    expect(pbr).toMatchObject({ name: 'livery', side: THREE_PARTS.DoubleSide, toneMapped: true,
      roughness: MODEL_SURFACES.paint.roughness, metalness: MODEL_SURFACES.paint.metalness });
    expect(pbr.userData).toMatchObject({ shading: 'pbr' });
    expect(pbr.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS.pbr);
    const shader = { uniforms: {}, ...sourcesOf('pbr') };
    pbr.onBeforeCompile(shader);
    expect(shader.uniforms.liveryPalette.value).toBe(textures.palette);
    expect(shader.uniforms.liveryHasAtlas.value).toBe(0);
    expect(shader.uniforms.liveryRows.value).toBe(LIVERY_ROWS.length);
    expect(shader.uniforms.liveryEnabled.value).toBe(1);
    // The layer's eye and sky by reference: written once before each draw, read by every material.
    expect(shader.uniforms.occEye).toBe(uniforms.occEye);
    expect(shader.uniforms.occSkyZenith).toBe(uniforms.occSkyZenith);
    expect(shader.fragmentShader).toContain('occSkyRadiance');

    // Lambert: the same livery in its own program, out of the tone mapping (nothing balances Neutral's toe there).
    const lambert = createModelMaterial(THREE_PARTS, { tier: 'lambert', frame: FRAME, textures, uniforms });
    expect(lambert.isMeshLambertMaterial).toBe(true);
    expect(lambert).toMatchObject({ name: 'livery', side: THREE_PARTS.DoubleSide, toneMapped: false });
    expect(lambert.userData.shading).toBe('lambert');
    expect(lambert.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS.lambert);
    const flat = { uniforms: {}, ...sourcesOf('lambert') };
    lambert.onBeforeCompile(flat);
    expect(flat.uniforms.occEye).toBe(uniforms.occEye);
    expect(flat.fragmentShader).not.toContain('occSkyRadiance');

    // Without a frame: no livery, the same program of the tier.
    const plain = createModelMaterial(THREE_PARTS, { uniforms });
    expect(plain.name).toBe('model');
    expect(plain.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS.pbr);
    const plainShader = { uniforms: {}, ...sourcesOf('pbr') };
    plain.onBeforeCompile(plainShader);
    expect(plainShader.uniforms.liveryEnabled.value).toBe(0);
    plain.dispose();
    // The glass and the lenses near mirrors, the paint a glossy clear coat, the dark parts worn metal, the tyres rubber,
    // bare metal metallic: every class but the paint with its own colour.
    expect(MODEL_SURFACES.glass.roughness).toBeLessThan(MODEL_SURFACES.paint.roughness);
    expect(MODEL_SURFACES.lens.roughness).toBeLessThan(MODEL_SURFACES.paint.roughness);
    expect(MODEL_SURFACES.paint.roughness).toBeLessThan(MODEL_SURFACES.dark.roughness);
    expect(MODEL_SURFACES.tyre.roughness).toBeGreaterThan(MODEL_SURFACES.dark.roughness);
    expect(MODEL_SURFACES.metal.metalness).toBeGreaterThan(0.5);
    for (const [name, look] of Object.entries(MODEL_SURFACES)) {
      if (name !== 'paint') expect(look.color, name).toMatch(/^#[0-9a-f]{6}$/);
    }
    // Without the layer's uniforms, a material has its own.
    const alone = createModelMaterial(THREE_PARTS, { tier: 'lambert' });
    expect(alone.userData.liveryUniforms.occEye.value.toArray()).toEqual([0, 0, 1e5]);
    expect(() => createModelMaterial(THREE_PARTS, { tier: 'phong' })).toThrow(RangeError);
    for (const material of [pbr, lambert, alone]) material.dispose();
    textures.dispose();
  });
});

describe('the lettering', () => {
  it('reads the name from tail to nose on the right side and mirrored on the left, inside its row of the atlas', () => {
    const rows = LIVERY_ROWS.length;
    const row = 3;
    const point = [2, FRAME.name.y0M + 0.25 * FRAME.name.lengthM, FRAME.name.z0M + 0.5 * FRAME.name.heightM];
    const [u, v] = letteringUv(point, 0, FRAME, row, rows);
    expect(u).toBeCloseTo((0.25 * LIVERY_ATLAS.nameWidth) / LIVERY_ATLAS.width, 6);
    expect(v).toBeCloseTo(1 - (row + 0.5) / rows, 6);
    const [uLeft] = letteringUv([-2, point[1], point[2]], 0, FRAME, row, rows);
    expect(uLeft).toBeCloseTo((0.75 * LIVERY_ATLAS.nameWidth) / LIVERY_ATLAS.width, 6);
    // The fin's mark reads from its own cell; outside the cells, and on other zones, nothing.
    const [uMark] = letteringUv([0.2, FRAME.fin.markYM, FRAME.fin.markZM], 4, FRAME, row, rows);
    expect(uMark).toBeCloseTo((LIVERY_ATLAS.nameWidth + 0.5 * LIVERY_ATLAS.markWidth) / LIVERY_ATLAS.width, 6);
    expect(letteringUv([2, FRAME.name.y0M - 1, point[2]], 0, FRAME, row, rows)).toBeNull();
    expect(letteringUv(point, 1, FRAME, row, rows)).toBeNull();
  });

  it('reads the fin\'s mark by the side its face looks to, so a fin off the centre line is never mirrored (PR 6)', () => {
    const rows = LIVERY_ROWS.length;
    const at = side => [side, FRAME.fin.markYM + 0.1 * FRAME.fin.markWidthM, FRAME.fin.markZM];
    const [uRight] = letteringUv(at(0.2), 4, FRAME, 0, rows);
    const [uLeft] = letteringUv(at(-0.2), 4, FRAME, 0, rows);
    // The H135's fin stands wholly at x < 0: its right face (normal +x) reads as the right side does, and the body's
    // name keeps its side by place.
    expect(letteringUv(at(-0.05), 4, FRAME, 0, rows, 0.98)[0]).toBeCloseTo(uRight, 9);
    expect(letteringUv(at(-0.05), 4, FRAME, 0, rows, -0.98)[0]).toBeCloseTo(uLeft, 9);
    expect(letteringUv(at(-0.05), 4, FRAME, 0, rows, FIN_FACE_SIDE / 2)[0]).toBeCloseTo(uLeft, 9);
    const name = [-2, FRAME.name.y0M + 0.25 * FRAME.name.lengthM, FRAME.name.z0M + 0.5 * FRAME.name.heightM];
    expect(letteringUv(name, 0, FRAME, 0, rows, 0.98)).toEqual(letteringUv(name, 0, FRAME, 0, rows));
    expect(LIVERY_GLSL).toContain(`abs(vOccFaceX) > ${FIN_FACE_SIDE}`);
  });

  it('paints each row\'s name and, on the fin, its logo when loaded or else its IATA code', () => {
    const calls = [];
    const context = new Proxy({}, {
      get: (target, name) => (name in target ? target[name] : (...args) => calls.push([name, ...args])),
      set: (target, name, value) => {
        target[name] = value;
        calls.push(['set', name, value]);
        return true;
      },
    });
    const logo = { naturalWidth: 400, naturalHeight: 100 };
    const rows = [DEFAULT_LIVERY, LIVERIES.DAL, LIVERIES.CMP];
    paintLiveryAtlas(context, { rows, logos: new Map([[LIVERIES.DAL.logoTexture, logo]]) });
    const texts = calls.filter(([name]) => name === 'fillText').map(([, text]) => text);
    // The default writes nothing; Delta its name and its logo; Copa its name and its code.
    expect(texts).toEqual(['DELTA', 'COPA', 'CM']);
    const drawn = calls.filter(([name]) => name === 'drawImage');
    expect(drawn).toHaveLength(1);
    const [, image, x, y, w, h] = drawn[0];
    expect(image).toBe(logo);
    expect(x).toBeGreaterThanOrEqual(LIVERY_ATLAS.nameWidth);
    expect(w / h).toBeCloseTo(4, 6);
    expect(y).toBeGreaterThanOrEqual(LIVERY_ATLAS.rowHeight);
    expect(y + h).toBeLessThanOrEqual(2 * LIVERY_ATLAS.rowHeight);
  });

  it('tints a logo in one colour on its own canvas, at most LOGO_MAX_PX, and keeps the image without a canvas', () => {
    const image = { naturalWidth: 2758, naturalHeight: 435 };
    const operations = [];
    const context = {
      clearRect: vi.fn(),
      drawImage: vi.fn((...args) => operations.push(['drawImage', ...args.slice(1)])),
      fillRect: vi.fn(() => operations.push(['fillRect', context.globalCompositeOperation, context.fillStyle])),
      globalCompositeOperation: 'source-over',
      fillStyle: '#000000',
    };
    const createCanvas = vi.fn((width, height) => ({ width, height, getContext: () => context }));
    const tinted = tintLogo(image, '#ffffff', createCanvas);
    expect(createCanvas).toHaveBeenCalledWith(LOGO_MAX_PX, Math.round((435 * LOGO_MAX_PX) / 2758));
    expect(tinted.width).toBe(LOGO_MAX_PX);
    expect(operations).toEqual([['drawImage', 0, 0, tinted.width, tinted.height], ['fillRect', 'source-in', '#ffffff']]);
    expect(context.globalCompositeOperation).toBe('source-over');
    expect(tintLogo(image, '#ffffff', () => null)).toBe(image);
    expect(tintLogo(image, '#ffffff', null)).toBe(image);
    expect(tintLogo({ naturalWidth: 0, naturalHeight: 0 }, '#ffffff', createCanvas).naturalWidth).toBe(0);
  });
});
