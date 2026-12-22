// Panes for the holes a source leaves in its skin (Modelos 3D v2, PR 6): FGData's A380 cuts its six cockpit windows
// out of the nose and has the file of their glass commented out, so the holes show the inside of the skin. A recipe's
// `panes: [{ object, material, count, name, note }]` closes them: the open edges of the piece named `object` with the
// material `material` make its outline (the longest loop) and its holes (the others, `count` of them), and each hole
// gets a fan of triangles about its middle, facing as the skin does. The panes are `locked`: the levels keep every
// point of theirs (lib/levels.mjs). Pure.

const WELD_M = 1e-3;

/** The open edges of a piece as closed loops of points `[x, y, z]`, each in the direction its triangles run. */
export function openLoops(piece) {
  const ids = new Map();
  const points = [];
  const idOf = vertex => {
    const point = [0, 1, 2].map(k => piece.positions[3 * vertex + k]);
    const key = point.map(v => Math.round(v / WELD_M)).join(',');
    if (!ids.has(key)) {
      ids.set(key, points.length);
      points.push(point);
    }
    return ids.get(key);
  };
  const edges = new Set();
  for (let i = 0; i < piece.indices.length; i += 3) {
    const corners = [0, 1, 2].map(k => idOf(piece.indices[i + k]));
    if (new Set(corners).size < 3) continue;
    corners.forEach((from, k) => edges.add(`${from},${corners[(k + 1) % 3]}`));
  }
  const next = new Map();
  for (const edge of edges) {
    const [from, to] = edge.split(',').map(Number);
    if (!edges.has(`${to},${from}`)) next.set(from, to);
  }
  const loops = [];
  const seen = new Set();
  for (const start of next.keys()) {
    const loop = [];
    let at = start;
    while (at !== undefined && !seen.has(at)) {
      seen.add(at);
      loop.push(at);
      at = next.get(at);
    }
    if (at === start && loop.length >= 3) loops.push(loop.map(id => points[id]));
  }
  return loops;
}

const lengthOf = loop => loop.reduce((sum, point, i) => {
  const to = loop[(i + 1) % loop.length];
  return sum + Math.hypot(to[0] - point[0], to[1] - point[1], to[2] - point[2]);
}, 0);

/**
 * The panes of a recipe, `[{ piece, of }]`: each new piece (one per rule, all its panes) and the index of the piece
 * whose holes it closes. Throws when no single piece answers a rule or its holes are not `count`.
 */
export function makePanes(pieces, rules = []) {
  return rules.map(rule => {
    const of = pieces.findIndex(piece => piece.name === rule.object && piece.material?.name === rule.material);
    if (of < 0) throw new Error(`panes: no piece ${rule.object} of ${rule.material}`);
    const holes = openLoops(pieces[of]).sort((a, b) => lengthOf(b) - lengthOf(a)).slice(1);
    if (holes.length !== rule.count) {
      throw new Error(`panes: ${rule.object} of ${rule.material} has ${holes.length} holes, not ${rule.count}`);
    }
    const positions = [];
    const indices = [];
    for (const hole of holes) {
      const base = positions.length / 3;
      const middle = [0, 1, 2].map(k => hole.reduce((sum, point) => sum + point[k], 0) / hole.length);
      positions.push(...middle, ...hole.flat());
      // Against the direction of the skin's own edge, so both face the same way.
      hole.forEach((_, i) => indices.push(base, base + 1 + ((i + 1) % hole.length), base + 1 + i));
    }
    return {
      of,
      piece: {
        ...pieces[of], name: rule.name, path: rule.name,
        material: { ...pieces[of].material, name: rule.name },
        positions: Float32Array.from(positions), indices: Uint32Array.from(indices), locked: true,
      },
    };
  });
}
