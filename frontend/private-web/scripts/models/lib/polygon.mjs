// Triangles of a concave polygon (plan «Modelos 3D v2», PR 6), for the AC3D reader (lib/ac3d.mjs). AC3D writes a
// surface as one ring of vertices; a skin cut by windows is a ring that runs round each hole along a bridge edge and
// back. Fanned from its first vertex, such a ring covers its holes and folds back over itself (the 777's cabin windows
// showed only in scraps); OpenSceneGraph tessellates it, and so does this: ears cut one by one, every triangle turning
// as the ring does, so together they cover the ring's inside exactly once. Pure and deterministic.

const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** The ring's points (`[x, y, z]` each) on the plane it faces most (Newell's normal), turning counterclockwise. */
export function flattenRing(ring) {
  const n = [0, 0, 0];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  });
  const size = Math.hypot(...n);
  if (!(size > 0)) return null;
  const w = n.map(v => v / size);
  const away = Math.abs(w[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0];
  const u = [w[1] * away[2] - w[2] * away[1], w[2] * away[0] - w[0] * away[2], w[0] * away[1] - w[1] * away[0]];
  const length = Math.hypot(...u);
  const a = u.map(v => v / length);
  const b = [w[1] * a[2] - w[2] * a[1], w[2] * a[0] - w[0] * a[2], w[0] * a[1] - w[1] * a[0]];
  const o = ring[0];
  const dot = (v, p) => v[0] * (p[0] - o[0]) + v[1] * (p[1] - o[1]) + v[2] * (p[2] - o[2]);
  return ring.map(p => [dot(a, p), dot(b, p)]);
}

/**
 * The triangles of a ring of points `[x, y, z]`, as indices into it (three per triangle, `ring.length − 2` triangles),
 * or null when a fan from its first vertex already does (a convex ring, a ring without area) or no clean cut exists
 * (a ring that crosses itself): the caller keeps its fan.
 */
export function concaveTriangles(ring) {
  if (ring.length < 4) return null;
  const flat = flattenRing(ring);
  if (!flat) return null;
  let area = 0;
  let extent = 0;
  for (let t = 1; t < flat.length - 1; t += 1) area += cross(flat[0], flat[t], flat[t + 1]);
  for (const p of flat) extent = Math.max(extent, Math.abs(p[0]), Math.abs(p[1]));
  const epsilon = 1e-9 * Math.max(extent * extent, area);
  let folded = false;
  for (let t = 1; t < flat.length - 1; t += 1) if (cross(flat[0], flat[t], flat[t + 1]) < -1e-4 * area) folded = true;
  if (!folded) return null;

  const same = (p, q) => Math.abs(p[0] - q[0]) <= 1e-7 && Math.abs(p[1] - q[1]) <= 1e-7;
  const left = ring.map((_, i) => i);
  const triangles = [];
  while (left.length > 3) {
    let best = -1;
    let bestShape = -1;
    for (let i = 0; i < left.length; i += 1) {
      const a = flat[left[(i + left.length - 1) % left.length]];
      const b = flat[left[i]];
      const c = flat[left[(i + 1) % left.length]];
      const turn = cross(a, b, c);
      if (turn < -epsilon) continue;
      // The roundest ear first; one without area (a bridge walked twice, three points in line) only when none is left.
      const shape = turn <= epsilon ? 0
        : turn / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 + (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2
          + (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2);
      if (shape <= bestShape) continue;
      if (turn > epsilon && left.some(k => {
        const p = flat[k];
        return !same(p, a) && !same(p, b) && !same(p, c)
          && cross(a, b, p) >= -epsilon && cross(b, c, p) >= -epsilon && cross(c, a, p) >= -epsilon;
      })) continue;
      best = i;
      bestShape = shape;
    }
    if (best < 0) return null;
    triangles.push(left[(best + left.length - 1) % left.length], left[best], left[(best + 1) % left.length]);
    left.splice(best, 1);
  }
  if (cross(flat[left[0]], flat[left[1]], flat[left[2]]) < -1e-6 * area) return null;
  triangles.push(...left);
  return triangles;
}
