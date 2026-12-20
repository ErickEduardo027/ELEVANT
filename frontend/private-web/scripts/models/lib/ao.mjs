// Ambient occlusion baked into the vertices of the aircraft models (plan «Modelos 3D v2»): _DETAIL.x of the contract,
// 0 closed … 255 open. Per vertex, 96 rays over the hemisphere around its normal (a Fibonacci spiral, turned about the
// normal by an angle hashed from the vertex's index, so neighbours do not band), each weighted by its cosine, and
// short: clamp(0.5 × the fuselage's diameter, 0.6 m, 3.0 m), so it darkens the wing root, the gear bay and the space
// under the engine, not the whole belly. No ground plane: the app darkens the belly by its height. The caller hands
// the mesh in the pose to bake (gear down, flaps 0).
//
// Deterministic: the tree (lib/bvh.mjs), the rays and their order depend only on the mesh, and every vertex is
// computed alone, so worker threads (one chunk of vertices at a time, in any order) give the same bytes as one thread.

import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { buildBvh, occluded } from './bvh.mjs';

/** The rays per vertex. */
export const AO_RAYS = 96;
/** How far a ray looks, from the fuselage's diameter: clamp(0.5 × d, 0.6 m, 3.0 m). */
export const AO_RAY_LENGTH = Object.freeze({ share: 0.5, minM: 0.6, maxM: 3.0 });
/** How far above its vertex a ray starts, along the normal, in metres (off its own surface). */
export const AO_BIAS_M = 0.002;
// Below this many vertices a worker costs more than it saves.
const WORKER_MIN_VERTICES = 20000;
const CHUNK = 4096;

/** The length of the rays for a fuselage of `diameterM` metres. */
export function aoRayLength(diameterM) {
  if (!(diameterM > 0)) throw new Error(`ao: the fuselage diameter ${diameterM} is not a length`);
  return Math.min(AO_RAY_LENGTH.maxM, Math.max(AO_RAY_LENGTH.minM, AO_RAY_LENGTH.share * diameterM));
}

/**
 * `count` directions over the hemisphere z ≥ 0 (a Fibonacci spiral: even in area) with their cosine weights: x, y, z,
 * w per ray.
 */
export function hemisphere(count = AO_RAYS) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const rays = new Float64Array(count * 4);
  for (let k = 0; k < count; k += 1) {
    const z = 1 - (k + 0.5) / count;
    const r = Math.sqrt(1 - z * z);
    const phi = k * golden;
    rays[k * 4] = r * Math.cos(phi);
    rays[k * 4 + 1] = r * Math.sin(phi);
    rays[k * 4 + 2] = z;
    rays[k * 4 + 3] = z;
  }
  return rays;
}

/** A 32-bit hash of a vertex index (lowbias32): the turn of its rays about the normal. */
export function hash32(value) {
  let x = value >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * The occlusion of the vertices [start, end) of `positions` and `normals` (x, y, z each) against `bvh`: one byte per
 * vertex, 255 when every ray is open. A vertex without a normal is open.
 */
export function bakeAoRange(bvh, positions, normals, start, end, { rayLength, rays = AO_RAYS, bias = AO_BIAS_M } = {}) {
  if (!(rayLength > 0)) throw new Error('ao: rayLength is required');
  const dirs = hemisphere(rays);
  let total = 0;
  for (let k = 0; k < rays; k += 1) total += dirs[k * 4 + 3];
  const out = new Uint8Array(end - start);
  for (let v = start; v < end; v += 1) {
    let nx = normals[v * 3];
    let ny = normals[v * 3 + 1];
    let nz = normals[v * 3 + 2];
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 1e-12)) {
      out[v - start] = 255;
      continue;
    }
    nx /= length;
    ny /= length;
    nz /= length;
    // An orthonormal basis (t, b, n) without branches but the sign (Duff et al. 2017).
    const sign = nz >= 0 ? 1 : -1;
    const a = -1 / (sign + nz);
    const c = nx * ny * a;
    const tx = 1 + sign * nx * nx * a; const ty = sign * c; const tz = -sign * nx;
    const bx = c; const by = sign + ny * ny * a; const bz = -ny;
    const angle = (hash32(v) / 4294967296) * 2 * Math.PI;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const ox = positions[v * 3] + nx * bias;
    const oy = positions[v * 3 + 1] + ny * bias;
    const oz = positions[v * 3 + 2] + nz * bias;
    let blocked = 0;
    for (let k = 0; k < rays; k += 1) {
      const lx = dirs[k * 4] * cos - dirs[k * 4 + 1] * sin;
      const ly = dirs[k * 4] * sin + dirs[k * 4 + 1] * cos;
      const lz = dirs[k * 4 + 2];
      const dx = tx * lx + bx * ly + nx * lz;
      const dy = ty * lx + by * ly + ny * lz;
      const dz = tz * lx + bz * ly + nz * lz;
      if (occluded(bvh, ox, oy, oz, dx, dy, dz, 0, rayLength)) blocked += dirs[k * 4 + 3];
    }
    out[v - start] = Math.round(255 * (1 - blocked / total));
  }
  return out;
}

// A typed array copied onto shared memory, so the workers read it without a copy each.
function shared(array) {
  const copy = new array.constructor(new SharedArrayBuffer(array.byteLength));
  copy.set(array);
  return copy;
}

/** The worker threads bakeAo uses by default: the machine's cores, at most 8. */
export const defaultAoWorkers = () => Math.max(1, Math.min(8, os.availableParallelism?.() ?? os.cpus().length));

/**
 * Bake the occlusion of every vertex of a mesh: `positions` and `normals` (x, y, z per vertex), `indices` (three per
 * triangle), all in metres in the pose to bake. Returns a Uint8Array, one byte per vertex. `workers`: how many threads
 * (1 traces on this one); the result does not depend on it.
 */
export async function bakeAo({ positions, normals, indices, rayLength, rays = AO_RAYS, bias = AO_BIAS_M,
  workers = defaultAoWorkers(), chunkSize = CHUNK, minWorkerVertices = WORKER_MIN_VERTICES }) {
  const vertexCount = positions.length / 3;
  if (normals.length !== positions.length) throw new Error('ao: normals and positions differ in length');
  const bvh = buildBvh(positions, indices);
  const options = { rayLength, rays, bias };
  const threads = Math.min(workers, Math.ceil(vertexCount / chunkSize));
  if (threads <= 1 || vertexCount < minWorkerVertices) return bakeAoRange(bvh, positions, normals, 0, vertexCount, options);

  const data = {
    bvh: { ...bvh, boxes: shared(bvh.boxes), meta: shared(bvh.meta), order: shared(bvh.order), tris: shared(bvh.tris) },
    positions: shared(positions),
    normals: shared(normals),
    options,
  };
  const out = new Uint8Array(vertexCount);
  let next = 0;
  const chunk = () => {
    if (next >= vertexCount) return null;
    const start = next;
    next = Math.min(vertexCount, next + chunkSize);
    return { start, end: next };
  };
  await Promise.all(Array.from({ length: threads }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./ao-worker.mjs', import.meta.url), { workerData: data });
    let done = false;
    const feed = () => {
      const job = chunk();
      if (job) {
        worker.postMessage(job);
        return;
      }
      done = true;
      resolve();
      worker.terminate();
    };
    worker.on('message', ({ start, ao }) => {
      out.set(ao, start);
      feed();
    });
    worker.on('error', error => {
      done = true;
      reject(error);
    });
    worker.on('exit', code => {
      if (!done) reject(new Error(`ao: a worker stopped with code ${code}`));
    });
    feed();
  })));
  return out;
}

// ── From the hero to L1 ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The occlusion of each vertex of `to` taken from the nearest vertex of `from` that belongs to the same part (a uniform
 * grid): ties go to the vertex whose normal agrees best, then to the lower index. A vertex whose part `from` lacks
 * takes the nearest vertex of any part. `from` = { positions, normals, parts, ao }, `to` = { positions, normals,
 * parts }: x, y, z per vertex, one part id and one occlusion byte per vertex.
 */
export function transferAo(from, to) {
  const count = from.positions.length / 3;
  const targets = to.positions.length / 3;
  const out = new Uint8Array(targets).fill(255);
  if (count === 0 || targets === 0) return out;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < count; v += 1) {
    for (let k = 0; k < 3; k += 1) {
      const value = from.positions[v * 3 + k];
      if (value < min[k]) min[k] = value;
      if (value > max[k]) max[k] = value;
    }
  }
  const span = max.map((value, k) => value - min[k]);
  const volume = Math.max(span[0], 1e-3) * Math.max(span[1], 1e-3) * Math.max(span[2], 1e-3);
  let cell = Math.max(1e-3, Math.cbrt(volume / count));
  const dims = () => span.map(value => Math.max(1, Math.ceil(value / cell) + 1));
  let [nx, ny, nz] = dims();
  while (nx * ny * nz > 4_000_000) {
    cell *= 1.5;
    [nx, ny, nz] = dims();
  }
  const cellOf = (value, k, n) => Math.min(n - 1, Math.max(0, Math.floor((value - min[k]) / cell)));
  // Counting sort of the vertices by cell (compressed rows), in index order inside each cell.
  const cells = nx * ny * nz;
  const start = new Uint32Array(cells + 1);
  const home = new Uint32Array(count);
  for (let v = 0; v < count; v += 1) {
    const p = from.positions;
    const id = cellOf(p[v * 3], 0, nx) + nx * (cellOf(p[v * 3 + 1], 1, ny) + ny * cellOf(p[v * 3 + 2], 2, nz));
    home[v] = id;
    start[id + 1] += 1;
  }
  for (let c = 0; c < cells; c += 1) start[c + 1] += start[c];
  const fill = start.slice(0, cells);
  const items = new Uint32Array(count);
  for (let v = 0; v < count; v += 1) {
    items[fill[home[v]]] = v;
    fill[home[v]] += 1;
  }
  const parts = new Set(from.parts);
  const reach = Math.max(nx, ny, nz);
  for (let t = 0; t < targets; t += 1) {
    const qx = to.positions[t * 3]; const qy = to.positions[t * 3 + 1]; const qz = to.positions[t * 3 + 2];
    const mx = to.normals[t * 3]; const my = to.normals[t * 3 + 1]; const mz = to.normals[t * 3 + 2];
    const part = parts.has(to.parts[t]) ? to.parts[t] : -1;
    const cx = cellOf(qx, 0, nx); const cy = cellOf(qy, 1, ny); const cz = cellOf(qz, 2, nz);
    let best = -1;
    let bestD = Infinity;
    let bestDot = -Infinity;
    // The candidates of one cell; the order is (distance, then the normal that agrees best, then the lower index).
    const visit = id => {
      for (let i = start[id]; i < start[id + 1]; i += 1) {
        const v = items[i];
        if (part >= 0 && from.parts[v] !== part) continue;
        const dx = from.positions[v * 3] - qx;
        const dy = from.positions[v * 3 + 1] - qy;
        const dz = from.positions[v * 3 + 2] - qz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d > bestD) continue;
        const dot = from.normals[v * 3] * mx + from.normals[v * 3 + 1] * my + from.normals[v * 3 + 2] * mz;
        if (d < bestD || dot > bestDot || (dot === bestDot && v < best)) {
          best = v;
          bestD = d;
          bestDot = dot;
        }
      }
    };
    for (let r = 0; r <= reach; r += 1) {
      // The cells at Chebyshev distance r: whole rows on the shell's faces, the two ends of the rows inside it.
      for (let z = Math.max(0, cz - r); z <= Math.min(nz - 1, cz + r); z += 1) {
        for (let y = Math.max(0, cy - r); y <= Math.min(ny - 1, cy + r); y += 1) {
          const row = nx * (y + ny * z);
          if (Math.abs(z - cz) === r || Math.abs(y - cy) === r) {
            for (let x = Math.max(0, cx - r); x <= Math.min(nx - 1, cx + r); x += 1) visit(row + x);
          } else {
            if (cx - r >= 0) visit(row + cx - r);
            if (r > 0 && cx + r <= nx - 1) visit(row + cx + r);
          }
        }
      }
      // Every vertex of the next ring lies at least r cells away.
      if (best >= 0 && bestD <= (r * cell) ** 2) break;
    }
    out[t] = best >= 0 ? from.ao[best] : 255;
  }
  return out;
}
