// Where the app's own landing gear (aircraft/aircraftDetail.js: buildGearGeometry) meets the airframe it hangs from
// (Modelos 3D v2, PR 4): the underside of a mesh straight above a point, measured on the geometry itself (the type's
// 3D model, or the procedural wing and fuselage), so each leg's top is anchored to the real wing or belly and never
// floats under an estimated one. No three: it reads the attributes' getX/getY/getZ (quantized or not) and the index.

/**
 * A probe of the undersides of a mesh: `probe(points)` answers, for each `{ x, y, above }`, the lowest z of the mesh
 * straight above the point (on the vertical through x, y) that is higher than `above`, or null where the vertical
 * misses it. `sources` are `{ position, index = null, keep = null }`: a position attribute, its index (null: a
 * triangle every three vertices) and `keep(vertex)` whether a triangle whose first vertex is that one counts (the
 * model's moving parts, engines and gear stay out). The triangles kept are copied once; each call is one pass over
 * them, a few milliseconds for a model of the budget's 50 000 triangles and a few dozen points.
 */
export function createUndersideProbe(sources) {
  const kept = [];
  for (const { position, index = null, keep = null } of sources) {
    if (!position) continue;
    const count = index === null ? position.count : index.count;
    const vertexOf = index === null ? at => at : at => index.getX(at);
    for (let at = 0; at + 2 < count; at += 3) {
      const a = vertexOf(at);
      if (keep !== null && !keep(a)) continue;
      const b = vertexOf(at + 1);
      const c = vertexOf(at + 2);
      kept.push(position.getX(a), position.getY(a), position.getZ(a), position.getX(b), position.getY(b),
        position.getZ(b), position.getX(c), position.getY(c), position.getZ(c));
    }
  }
  const triangles = Float32Array.from(kept);
  return function probe(points) {
    const found = points.map(() => null);
    for (let t = 0; t < triangles.length; t += 9) {
      const ax = triangles[t];
      const ay = triangles[t + 1];
      const bx = triangles[t + 3];
      const by = triangles[t + 4];
      const cx = triangles[t + 6];
      const cy = triangles[t + 7];
      const minX = Math.min(ax, bx, cx);
      const maxX = Math.max(ax, bx, cx);
      const minY = Math.min(ay, by, cy);
      const maxY = Math.max(ay, by, cy);
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) continue;
      for (let p = 0; p < points.length; p += 1) {
        const { x, y, above = -Infinity } = points[p];
        if (x < minX || x > maxX || y < minY || y > maxY) continue;
        const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area;
        const v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
        const w = 1 - u - v;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        const z = u * triangles[t + 2] + v * triangles[t + 5] + w * triangles[t + 8];
        if (z > above && (found[p] === null || z < found[p])) found[p] = z;
      }
    }
    return found;
  };
}

/** How far (m) the top of a leg reaches into the surface it hangs from, so no seam shows where the surface slopes. */
export const GEAR_TOP_INSET_M = 0.03;

/**
 * Anchors the legs of a gear (`{ kind, x, y, top, candidates, above, below }` each: `candidates` the places `[x, y]`
 * it may stand, nearest first, `above` the lowest a top may be, `below` the highest) to the undersides `probe` measures:
 * each leg moves to its first candidate under the mesh within those heights, its top GEAR_TOP_INSET_M into it, and
 * says `anchored`; a leg with none keeps its place (`anchored` false). One pass of the probe for all of them.
 */
export function anchorLegs(legs, probe) {
  const points = [];
  for (const leg of legs) {
    for (const [x, y] of leg.candidates) points.push({ x, y, above: leg.above });
  }
  const found = probe(points);
  let at = 0;
  return legs.map(leg => {
    let placed = null;
    for (const [x, y] of leg.candidates) {
      const z = found[at];
      at += 1;
      if (placed === null && z !== null && z <= leg.below) placed = { x, y, top: z + GEAR_TOP_INSET_M, underside: z };
    }
    const rest = { ...leg };
    delete rest.candidates;
    delete rest.above;
    delete rest.below;
    return placed === null ? { ...rest, anchored: false } : { ...rest, ...placed, anchored: true };
  });
}
