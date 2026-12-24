// The GLB file of one level of an aircraft model v2 (src/features/maps/aircraft/modelContract.js), from a level mesh
// of lib/levels.mjs: positions in metres and unit normals as floats, _DETAIL four bytes per vertex, indices global and
// primitives as consecutive runs of vertices and indices. One material «occ» and one mesh (a primitive per run, its
// indices made local and uint16) in the only node of the only scene; POSITION and NORMAL quantized by glTF-Transform
// (14 and 8 bits, the dequantization in the node's translation and uniform scale), _DETAIL and the indices left as
// they are; the model's metadata in asset.extras.occ. Every file is checked against the contract (inspectModelGlb)
// before it is returned, and named by its SHA-256. Deterministic: the same mesh and extras give the same bytes (with
// the same glTF-Transform; upgrading it may change them).

import { createHash } from 'node:crypto';
import { Document, Logger, NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import {
  EXTRAS_KEY, MATERIAL_NAME, MODEL_ATTRIBUTES, MODEL_BUDGETS, MODEL_LEVELS, inspectModelGlb, modelFileName,
} from '../../../src/features/maps/aircraft/modelContract.js';

/** The `asset.generator` of every model file (fixed, so the bytes do not follow glTF-Transform's version string). */
export const GLB_GENERATOR = 'ELEVANT scripts/models/lib/glb.mjs (contrato v2)';

/** How far from 1 the length of a normal may be before it is written. */
const UNIT_TOLERANCE = 1e-3;

// The mesh as the writer needs it, or a TypeError/RangeError naming what is wrong.
function checkMesh({ positions, normals, indices, detail, primitives }, level) {
  const vertexCount = positions?.length / 3;
  if (!(Number.isInteger(vertexCount) && vertexCount > 0)) throw new TypeError('glb: positions hold whole vertices');
  if (normals?.length !== positions.length) throw new TypeError('glb: one normal per vertex');
  if (!(detail instanceof Uint8Array) || detail.length !== vertexCount * 4) {
    throw new TypeError('glb: _DETAIL is a Uint8Array of four bytes per vertex');
  }
  if (!(indices?.length > 0 && indices.length % 3 === 0)) throw new TypeError('glb: indices hold whole triangles');
  if (!Array.isArray(primitives) || primitives.length === 0) throw new TypeError('glb: a mesh has primitives');
  if (level === 'l1' && primitives.length !== MODEL_BUDGETS.l1.primitives) {
    throw new RangeError(`glb: an l1 model has exactly ${MODEL_BUDGETS.l1.primitives} primitive, not ${primitives.length}`);
  }
  let vertex = 0;
  let index = 0;
  primitives.forEach((primitive, p) => {
    const { vertexStart, vertexCount: count, indexStart, indexCount } = primitive;
    if (vertexStart !== vertex || indexStart !== index) {
      throw new RangeError(`glb: primitive ${p} does not start where the one before it ends`);
    }
    if (!(Number.isInteger(count) && count >= 1 && count <= MODEL_BUDGETS.maxVerticesPerPrimitive)) {
      throw new RangeError(`glb: primitive ${p} has ${count} vertices (1 to ${MODEL_BUDGETS.maxVerticesPerPrimitive})`);
    }
    if (!(Number.isInteger(indexCount) && indexCount >= 3 && indexCount % 3 === 0)) {
      throw new RangeError(`glb: primitive ${p} does not hold whole triangles`);
    }
    for (let i = indexStart; i < indexStart + indexCount; i += 1) {
      if (!(indices[i] >= vertexStart && indices[i] < vertexStart + count)) {
        throw new RangeError(`glb: index ${i} (${indices[i]}) is outside primitive ${p}`);
      }
    }
    vertex += count;
    index += indexCount;
  });
  if (vertex !== vertexCount || index !== indices.length) throw new RangeError('glb: the primitives cover the mesh');
  for (let i = 0; i < positions.length; i += 1) {
    if (!Number.isFinite(positions[i])) throw new RangeError(`glb: vertex ${Math.floor(i / 3)} has no finite position`);
  }
  for (let v = 0; v < vertexCount; v += 1) {
    const length = Math.hypot(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
    if (!(Math.abs(length - 1) <= UNIT_TOLERANCE)) throw new RangeError(`glb: the normal of vertex ${v} is not a unit vector`);
  }
}

/**
 * The GLB of a level mesh (lib/levels.mjs: `{ positions, normals, indices, detail, primitives }`) with `extras`, the
 * model's asset.extras.occ (its `type` and `level` name the file). Returns `{ bytes: Uint8Array, sha256, name, stats:
 * { bytes, triangles, vertices, primitives } }`, `name` being `l1|l2.<first 12 hex of sha256>.glb`. Throws a
 * TypeError or RangeError for a mesh it cannot write, and an Error with `errors` (the contract's list) and `stats`
 * when the file breaks the contract or its level's budgets.
 */
export async function writeModelGlb({ positions, normals, indices, detail, primitives, extras,
  generator = GLB_GENERATOR }) {
  const level = extras?.level;
  if (!MODEL_LEVELS.includes(level)) throw new TypeError('glb: extras.level is l1 or l2');
  checkMesh({ positions, normals, indices, detail, primitives }, level);
  const document = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
  const root = document.getRoot();
  const buffer = document.createBuffer();
  const material = document.createMaterial(MATERIAL_NAME).setMetallicFactor(0).setRoughnessFactor(1);
  const mesh = document.createMesh(MATERIAL_NAME);
  const accessor = (name, type, array) => document.createAccessor(name).setType(type).setArray(array).setBuffer(buffer);
  for (const { vertexStart, vertexCount, indexStart, indexCount } of primitives) {
    const end = vertexStart + vertexCount;
    const local = new Uint16Array(indexCount);
    for (let i = 0; i < indexCount; i += 1) local[i] = indices[indexStart + i] - vertexStart;
    const primitive = document.createPrimitive()
      .setAttribute('POSITION', accessor('POSITION', 'VEC3', Float32Array.from(positions.slice(vertexStart * 3, end * 3))))
      .setAttribute('NORMAL', accessor('NORMAL', 'VEC3', Float32Array.from(normals.slice(vertexStart * 3, end * 3))))
      .setAttribute('_DETAIL', accessor('_DETAIL', MODEL_ATTRIBUTES._DETAIL.type,
        Uint8Array.from(detail.subarray(vertexStart * 4, end * 4))).setNormalized(false))
      .setIndices(accessor('indices', 'SCALAR', local))
      .setMaterial(material);
    mesh.addPrimitive(primitive);
  }
  const node = document.createNode(MATERIAL_NAME).setMesh(mesh);
  root.setDefaultScene(document.createScene(MATERIAL_NAME).addChild(node));
  await document.transform(quantize({
    pattern: /^(POSITION|NORMAL)$/,
    quantizePosition: MODEL_ATTRIBUTES.POSITION.bits,
    quantizeNormal: MODEL_ATTRIBUTES.NORMAL.bits,
  }));
  const asset = root.getAsset();
  asset.generator = generator;
  asset.extras = { [EXTRAS_KEY]: JSON.parse(JSON.stringify(extras)) };
  const bytes = await new NodeIO().registerExtensions([KHRMeshQuantization]).writeBinary(document);
  const { errors, stats } = inspectModelGlb(bytes, { type: extras.type, level });
  if (errors.length > 0) {
    const error = new Error(`glb: the ${extras.type} ${level} breaks the contract: ${errors.join('; ')}`);
    error.errors = errors;
    error.stats = stats;
    throw error;
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { bytes, sha256, name: modelFileName(level, sha256), stats };
}
