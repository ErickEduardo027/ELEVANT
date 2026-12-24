// Pure geometry for the aircraft model build (lib/normals.mjs), over plain typed arrays: x, y, z per vertex and three
// vertex indices per triangle. Deterministic, so the same inputs give the same bytes.

/**
 * Merge the vertices that share a position (to `epsilon` metres). Returns `{ pos: Float32Array, tri: Uint32Array }`;
 * the triangles that collapse are dropped.
 */
export function weldPositions(pos, tri, epsilon = 1e-4) {
  const key = i => [0, 1, 2].map(k => Math.round(pos[i * 3 + k] / epsilon)).join(',');
  const ids = new Map();
  const out = [];
  const remap = new Uint32Array(pos.length / 3);
  for (let i = 0; i < pos.length / 3; i += 1) {
    const k = key(i);
    if (!ids.has(k)) {
      ids.set(k, ids.size);
      out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    }
    remap[i] = ids.get(k);
  }
  const nextTri = [];
  for (let t = 0; t < tri.length; t += 3) {
    const a = remap[tri[t]]; const b = remap[tri[t + 1]]; const c = remap[tri[t + 2]];
    if (a !== b && b !== c && a !== c) nextTri.push(a, b, c);
  }
  return { pos: Float32Array.from(out), tri: Uint32Array.from(nextTri) };
}
