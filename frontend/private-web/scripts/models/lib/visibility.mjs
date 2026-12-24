// Which pieces of an aircraft model v2 can be seen from outside at all (plan «Modelos 3D v2»). A piece is hidden when
// no ray from it reaches open space on either of its sides: compressor stages deep in a nacelle, cabin walls and doors
// behind the skin, a floor inside a closed fuselage. Such a piece costs triangles in both levels, darkens nothing a
// viewer sees and shows nothing; the curation may drop it with this as its reason. A piece with an opening to the
// outside (a fan behind its intake, a gear bay, a wheel well) is seen and stays.
//
// The rays: from up to `samples` triangles of the piece, evenly spaced, on both of its sides, a Fibonacci hemisphere
// of `rays` directions (lib/ao.mjs hemisphere) turned about the face normal by a hash of the triangle, unbounded,
// against one BVH of every live piece (lib/bvh.mjs). Deterministic: the same pieces give the same counts.

import { hash32, hemisphere } from './ao.mjs';
import { buildBvh, occluded } from './bvh.mjs';

/** How a piece is looked at: triangles sampled, rays per side of each, and how far off its face a ray starts. */
export const VISIBILITY_SETTINGS = Object.freeze({ samples: 48, rays: 32, biasM: 0.002 });

/**
 * How much of each of `pieces` (lib/model.mjs, in one frame) is seen from outside, in their order: `{ triangles,
 * sampled, rays, escapes, hidden }` (`escapes`: the rays that met nothing; `hidden`: none did), or null for a piece
 * dropped (keep false) or without triangles. Options: VISIBILITY_SETTINGS.
 */
export function pieceVisibility(pieces, { samples = VISIBILITY_SETTINGS.samples, rays = VISIBILITY_SETTINGS.rays,
  biasM = VISIBILITY_SETTINGS.biasM } = {}) {
  const live = pieces.map((piece, index) => ({ piece, index }))
    .filter(({ piece }) => piece.keep !== false && piece.indices.length > 0);
  const vertexCount = live.reduce((sum, { piece }) => sum + piece.positions.length / 3, 0);
  const indexCount = live.reduce((sum, { piece }) => sum + piece.indices.length, 0);
  const positions = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(indexCount);
  let v = 0;
  let t = 0;
  for (const { piece } of live) {
    positions.set(piece.positions, v * 3);
    for (let i = 0; i < piece.indices.length; i += 1) indices[t + i] = piece.indices[i] + v;
    v += piece.positions.length / 3;
    t += piece.indices.length;
  }
  const result = pieces.map(() => null);
  if (live.length === 0) return result;
  const bvh = buildBvh(positions, indices);
  const dirs = hemisphere(rays);
  for (const { piece, index } of live) {
    const P = piece.positions;
    const triangles = piece.indices.length / 3;
    const count = Math.min(samples, triangles);
    let sampled = 0;
    let cast = 0;
    let escapes = 0;
    for (let s = 0; s < count; s += 1) {
      const f = Math.floor((s * triangles) / count);
      const a = piece.indices[f * 3] * 3; const b = piece.indices[f * 3 + 1] * 3; const c = piece.indices[f * 3 + 2] * 3;
      const ux = P[b] - P[a]; const uy = P[b + 1] - P[a + 1]; const uz = P[b + 2] - P[a + 2];
      const wx = P[c] - P[a]; const wy = P[c + 1] - P[a + 1]; const wz = P[c + 2] - P[a + 2];
      const fx = uy * wz - uz * wy; const fy = uz * wx - ux * wz; const fz = ux * wy - uy * wx;
      const length = Math.hypot(fx, fy, fz);
      if (!(length > 0)) continue;
      sampled += 1;
      const cx = (P[a] + P[b] + P[c]) / 3; const cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3;
      const cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
      const angle = (hash32(f) / 4294967296) * 2 * Math.PI;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (const side of [1, -1]) {
        const nx = (side * fx) / length; const ny = (side * fy) / length; const nz = (side * fz) / length;
        // The orthonormal basis of lib/ao.mjs (Duff et al. 2017).
        const sign = nz >= 0 ? 1 : -1;
        const k = -1 / (sign + nz);
        const m = nx * ny * k;
        const tx = 1 + sign * nx * nx * k; const ty = sign * m; const tz = -sign * nx;
        const bx = m; const by = sign + ny * ny * k; const bz = -ny;
        const ox = cx + nx * biasM; const oy = cy + ny * biasM; const oz = cz + nz * biasM;
        for (let r = 0; r < rays; r += 1) {
          const lx = dirs[r * 4] * cos - dirs[r * 4 + 1] * sin;
          const ly = dirs[r * 4] * sin + dirs[r * 4 + 1] * cos;
          const lz = dirs[r * 4 + 2];
          cast += 1;
          if (!occluded(bvh, ox, oy, oz, tx * lx + bx * ly + nx * lz, ty * lx + by * ly + ny * lz,
            tz * lx + bz * ly + nz * lz, 0, Infinity)) escapes += 1;
        }
      }
    }
    result[index] = { triangles, sampled, rays: cast, escapes, hidden: sampled > 0 && escapes === 0 };
  }
  return result;
}
