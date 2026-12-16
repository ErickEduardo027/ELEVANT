// The fixture of the 3D model contract v2 (src/features/maps/aircraft/modelContract.js): a small, deterministic GLB
// built the way the v2 pipeline builds a model (glTF-Transform; POSITION and NORMAL quantized, _DETAIL left as it is;
// asset.extras.occ), so the contract's checks and the loaders have a real file to read. A coarse A320-sized aircraft:
// fuselage, wings, tailplane, fin, two nacelles with a spinning fan each (parts 3 and 4), the left main gear's leg and
// wheel on a rotating chain (part 1), its bay door on a two-step chain (part 2), two navigation lights and the cabin's
// first pair of doors; its vertices carry several surfaces, zones and occlusions in _DETAIL.
//
//   node scripts/models/build-fixture.mjs   (from frontend/private-web) writes it to FIXTURE_PATH;
//   scripts/models/fixture.test.mjs builds it again in memory and compares the bytes.
//
// Determinism: no trigonometry (the circles are a table of 30° steps), only IEEE arithmetic and Math.sqrt, a fixed
// generator string and glTF-Transform's own deterministic writer. Upgrading glTF-Transform may change the bytes: then
// the test fails and the fixture is rebuilt with the script.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, Logger, NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import {
  EXTRAS_KEY, MANIFEST_SCHEMA, MATERIAL_NAME, MODEL_ATTRIBUTES, SURFACE, ZONE_HINT, encodeDetail,
} from '../../../src/features/maps/aircraft/modelContract.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Where the fixture is kept. */
export const FIXTURE_PATH = path.resolve(HERE, '../../../tests/fixtures/models/occ-v2-fixture.glb');

/** The type and level the fixture stands for. */
export const FIXTURE_TYPE = 'A320';
export const FIXTURE_LEVEL = 'l1';

/** The `asset.generator` of the fixture (fixed, so the bytes do not follow glTF-Transform's version string). */
export const FIXTURE_GENERATOR = 'ELEVANT scripts/models/lib/fixture.mjs (contrato v2)';

// The fixture's frame: the fuselage's axis and radius, its nose and tail (metres, the models' frame).
const AXIS_Z = 3.2;
const RADIUS = 1.975;
const NOSE_Y = 18.785;
const TAIL_Y = -18.785;

/** The fixture's asset.extras.occ. */
export const FIXTURE_EXTRAS = Object.freeze({
  schema: MANIFEST_SCHEMA,
  type: FIXTURE_TYPE,
  level: FIXTURE_LEVEL,
  frame: {
    fuselage: { axisZM: AXIS_Z, radiusM: RADIUS, halfWidthM: RADIUS, noseYM: NOSE_Y, tailYM: TAIL_Y },
    fin: { rootZM: 5, topZM: 11.89, aftYM: -17.9, rootChordM: 5.3, markYM: -16.6, markZM: 8.3, markWidthM: 2.4 },
    name: { y0M: -6, lengthM: 12, z0M: 3.9, heightM: 1 },
    engines: [{ xM: 5.75, zM: 1.9, reachM: 1.4, y0M: 3.3, y1M: 7.9 }],
  },
  parts: [
    {
      id: 1, name: 'left main gear leg', kind: 'gear-leg', driver: 'gear',
      chain: [{ op: 'rotate', pivot: [-2.5, -1.5, 2.4], axis: [0, 1, 0], keys: [[0, -90], [0.6, -25], [1, 0]] }],
    },
    {
      id: 2, name: 'left main gear door', kind: 'gear-door', driver: 'gear',
      chain: [
        {
          op: 'translate', pivot: [-1.7, -1.5, 1.28], axis: [0, 0, 1],
          keys: [[0, 0], [0.2, -0.05], [0.8, -0.05], [1, 0]],
        },
        { op: 'rotate', pivot: [-1.2, -1.5, 1.25], axis: [0, 1, 0], keys: [[0, 0], [0.2, 80], [0.8, 80], [1, 0]] },
      ],
    },
    { id: 3, name: 'left fan', kind: 'fan', driver: 'spin', pivot: [-5.75, 7.2, 1.9], axis: [0, 1, 0], blades: 18 },
    { id: 4, name: 'right fan', kind: 'fan', driver: 'spin', pivot: [5.75, 7.2, 1.9], axis: [0, 1, 0], blades: 18 },
  ],
  lights: [
    { kind: 'nav-left', pos: [-17.05, -7.2, 3.45], part: 0 },
    { kind: 'nav-right', pos: [17.05, -7.2, 3.45], part: 0 },
  ],
  cabin: {
    source: 'modelo',
    doors: [
      { side: 'L', kind: 'pax', yM: 13.745, zM: 3.575, widthM: 0.81, heightM: 1.85 },
      { side: 'R', kind: 'pax', yM: 13.745, zM: 3.575, widthM: 0.81, heightM: 1.85 },
    ],
  },
});

const HALF_ROOT3 = Math.sqrt(3) / 2;
// The unit circle in twelve 30° steps: [cos, sin].
const CIRCLE = [
  [1, 0], [HALF_ROOT3, 0.5], [0.5, HALF_ROOT3], [0, 1], [-0.5, HALF_ROOT3], [-HALF_ROOT3, 0.5],
  [-1, 0], [-HALF_ROOT3, -0.5], [-0.5, -HALF_ROOT3], [0, -1], [0.5, -HALF_ROOT3], [HALF_ROOT3, -0.5],
];

// A flat-shaded triangle soup with _DETAIL per triangle.
function createSoup() {
  const positions = [];
  const normals = [];
  const details = [];
  const indices = [];
  const triangle = (a, b, c, detail) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
    if (length === 0) return;
    const base = positions.length / 3;
    for (const point of [a, b, c]) {
      positions.push(...point);
      normals.push(n[0] / length, n[1] / length, n[2] / length);
      details.push(...detail);
    }
    indices.push(base, base + 1, base + 2);
  };
  const quad = (a, b, c, d, detail) => {
    triangle(a, b, c, detail);
    triangle(a, c, d, detail);
  };
  // Quads between two closed loops of points of the same length; `detailOf(k)` for the quad that starts at point k.
  const loft = (from, to, detailOf) => {
    for (let k = 0; k < from.length; k += 1) {
      const next = (k + 1) % from.length;
      quad(from[k], to[k], to[next], from[next], detailOf(k));
    }
  };
  // Triangles from a loop to a point.
  const fan = (loop, tip, detail) => {
    for (let k = 0; k < loop.length; k += 1) triangle(loop[(k + 1) % loop.length], tip, loop[k], detail);
  };
  return { positions, normals, details, indices, triangle, quad, loft, fan };
}

// A ring across y (the fuselage, a nacelle): centre (x, y, z), radius r; angles from +x toward +z.
const ringY = (x, y, z, r) => CIRCLE.map(([c, s]) => [x + r * c, y, z + r * s]);
// A ring across x (a wheel): centre (x, y, z), radius r; angles from +y toward +z.
const ringX = (x, y, z, r) => CIRCLE.map(([c, s]) => [x, y + r * c, z + r * s]);
// A rectangle across z (a gear leg's section): centre (x, y, z), half sizes hx and hy.
const boxZ = (x, y, z, hx, hy) => [[x - hx, y - hy, z], [x + hx, y - hy, z], [x + hx, y + hy, z], [x - hx, y + hy, z]];
// A box section across x (wings, tailplane): leading and trailing edge at height z, thickness t.
const sectionX = (x, lead, trail, z, t) => [[x, lead, z + t / 2], [x, trail, z + t / 2], [x, trail, z - t / 2],
  [x, lead, z - t / 2]];

/** The fixture's triangles: flat `positions`, `normals` (float metres and unit vectors), `details` and `indices`. */
export function fixtureGeometry() {
  const soup = createSoup();
  const { quad, loft, fan } = soup;
  const paint = (zone, ao = 255, part = 0) => encodeDetail({ ao, part, surface: SURFACE.paint, zone });
  // The fuselage: rings from the tail to the nose; the lower quads are belly, the ones ahead of 15 m the nose.
  const rings = [[-17.5, 0.6, 3.75], [-14, 1.45, 3.45], [-10, RADIUS, AXIS_Z], [12, RADIUS, AXIS_Z], [15.5, 1.75, 3.15],
    [17.6, 1, 3]].map(([y, r, z]) => ringY(0, y, z, r));
  for (let i = 0; i + 1 < rings.length; i += 1) {
    const nose = rings[i + 1][0][1] > 15;
    loft(rings[i], rings[i + 1], k => (CIRCLE[k][1] < 0 || CIRCLE[(k + 1) % 12][1] < 0
      ? paint(ZONE_HINT.belly, 220) : paint(nose ? ZONE_HINT.nose : ZONE_HINT.fuselage)));
  }
  fan(rings[0], [0, TAIL_Y, 3.9], encodeDetail({ surface: SURFACE.metal, zone: ZONE_HINT.fuselage }));
  fan([...rings[rings.length - 1]].reverse(), [0, NOSE_Y, 2.95], paint(ZONE_HINT.nose));
  // The cockpit's windshields and the dark frame below them.
  for (const side of [-1, 1]) {
    const x0 = side * 0.35;
    const x1 = side * 1.1;
    quad([x0, 16.6, 4.05], [x1, 16.4, 3.85], [x1, 17.1, 3.65], [x0, 17.3, 3.8],
      encodeDetail({ surface: SURFACE.glass, zone: ZONE_HINT.nose }));
    quad([x0, 17.3, 3.8], [x1, 17.1, 3.65], [x1, 17.2, 3.55], [x0, 17.4, 3.7],
      encodeDetail({ ao: 200, surface: SURFACE.dark, zone: ZONE_HINT.nose }));
  }
  // Wings, tailplane and fin.
  for (const side of [-1, 1]) {
    const wing = [sectionX(side * 1.9, 2, -4, 2.5, 0.3), sectionX(side * 17, -6.5, -8, 3.4, 0.1)];
    loft(wing[0], wing[1], k => paint(ZONE_HINT.wing, k === 2 ? 200 : 255));
    quad(...wing[1], paint(ZONE_HINT.wing));
    quad([side * 17.02, -7.3, 3.5], [side * 17.02, -7.1, 3.5], [side * 17.02, -7.1, 3.4], [side * 17.02, -7.3, 3.4],
      encodeDetail({ surface: SURFACE.lens, zone: ZONE_HINT.wing }));
    const tailplane = [sectionX(side * 0.6, -13.6, -16.9, 4, 0.15), sectionX(side * 6.2, -16.6, -18, 4.3, 0.05)];
    loft(tailplane[0], tailplane[1], () => paint(ZONE_HINT.stabiliser));
    quad(...tailplane[1], paint(ZONE_HINT.stabiliser));
  }
  const fin = [[[-0.15, -12.6, 5], [-0.15, -17.9, 5], [0.15, -17.9, 5], [0.15, -12.6, 5]],
    [[-0.05, -16.5, 11.89], [-0.05, -18.3, 11.89], [0.05, -18.3, 11.89], [0.05, -16.5, 11.89]]];
  loft(fin[0], fin[1], () => paint(ZONE_HINT.fin));
  quad(...fin[1], paint(ZONE_HINT.fin));
  // The nacelles (the aft ring metal: the exhaust) and their spinning fans (parts 3 and 4).
  for (const [side, part] of [[-1, 3], [1, 4]]) {
    const x = side * 5.75;
    const nacelle = [ringY(x, 7.6, 1.9, 1.1), ringY(x, 6, 1.9, 1.15), ringY(x, 3.6, 1.9, 0.8)];
    loft(nacelle[1], nacelle[0], () => paint(ZONE_HINT.engine));
    loft(nacelle[2], nacelle[1], () => encodeDetail({ ao: 230, surface: SURFACE.metal, zone: ZONE_HINT.engine }));
    const blades = encodeDetail({ ao: 120, part, surface: SURFACE.fan, zone: ZONE_HINT.engine });
    fan(ringY(x, 7.2, 1.9, 1), [x, 7.3, 1.9], blades);
  }
  // The left main gear (part 1): its leg and its wheel, the wheel resting on the ground (z = 0); its bay door (part 2).
  const leg = [boxZ(-2.5, -1.5, 0.6, 0.1, 0.1), boxZ(-2.5, -1.5, 2.4, 0.1, 0.1)];
  loft(leg[0], leg[1], () => encodeDetail({ ao: 160, part: 1, surface: SURFACE.gear }));
  const wheel = [ringX(-2.7, -1.5, 0.6, 0.6), ringX(-2.3, -1.5, 0.6, 0.6)];
  loft(wheel[0], wheel[1], () => encodeDetail({ ao: 140, part: 1, surface: SURFACE.tyre }));
  fan(wheel[0], [-2.7, -1.5, 0.6], encodeDetail({ ao: 140, part: 1, surface: SURFACE.metal }));
  fan([...wheel[1]].reverse(), [-2.3, -1.5, 0.6], encodeDetail({ ao: 140, part: 1, surface: SURFACE.metal }));
  const door = [sectionX(-2.2, -1.1, -1.9, 1.275, 0.05), sectionX(-1.2, -1.1, -1.9, 1.275, 0.05)];
  loft(door[0], door[1], () => paint(ZONE_HINT.belly, 180, 2));
  return soup;
}

/**
 * The fixture's GLB bytes (a Uint8Array): one mesh of one primitive with POSITION, NORMAL and _DETAIL, quantized with
 * glTF-Transform as the contract asks (POSITION 14 bits, NORMAL 8 bits, nothing else), FIXTURE_EXTRAS in
 * asset.extras.occ.
 */
export async function buildFixtureGlb() {
  const { positions, normals, details, indices } = fixtureGeometry();
  const document = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
  const root = document.getRoot();
  const buffer = document.createBuffer();
  const position = document.createAccessor('POSITION').setType('VEC3').setArray(new Float32Array(positions))
    .setBuffer(buffer);
  const normal = document.createAccessor('NORMAL').setType('VEC3').setArray(new Float32Array(normals))
    .setBuffer(buffer);
  const detail = document.createAccessor('_DETAIL').setType(MODEL_ATTRIBUTES._DETAIL.type)
    .setArray(new Uint8Array(details)).setNormalized(false).setBuffer(buffer);
  const index = document.createAccessor('indices').setType('SCALAR').setArray(new Uint16Array(indices))
    .setBuffer(buffer);
  const material = document.createMaterial(MATERIAL_NAME).setMetallicFactor(0).setRoughnessFactor(1);
  const primitive = document.createPrimitive().setAttribute('POSITION', position).setAttribute('NORMAL', normal)
    .setAttribute('_DETAIL', detail).setIndices(index).setMaterial(material);
  const mesh = document.createMesh('occ').addPrimitive(primitive);
  const node = document.createNode('occ').setMesh(mesh);
  root.setDefaultScene(document.createScene('occ').addChild(node));
  await document.transform(quantize({
    pattern: /^(POSITION|NORMAL)$/,
    quantizePosition: MODEL_ATTRIBUTES.POSITION.bits,
    quantizeNormal: MODEL_ATTRIBUTES.NORMAL.bits,
  }));
  const asset = root.getAsset();
  asset.generator = FIXTURE_GENERATOR;
  asset.extras = { [EXTRAS_KEY]: JSON.parse(JSON.stringify(FIXTURE_EXTRAS)) };
  return new NodeIO().registerExtensions([KHRMeshQuantization]).writeBinary(document);
}
