// Panes for the holes a source leaves in its skin (Modelos 3D v2, PR 6): FGData's A380 cuts its six cockpit windows
// out of the nose and has the file of their glass commented out, so the holes show the inside of the skin. A recipe's
// `panes: [{ object, material, count, name, note }]` closes them: the open edges of the piece named `object` with the
// material `material` make its outline (the longest loop) and its holes (the others, `count` of them), and each hole
// gets a fan of triangles about its middle, facing as the skin does. The panes are `locked`: the levels keep every
// point of theirs (lib/levels.mjs). Two more keys for the Boeings of batch 2: `box: { min, max }` (the app's frame of
// the source) takes as holes only the loops wholly inside it, whatever else the piece leaves open (the 777's skin has
// 200 loops, the 747's too); `band: true` closes a hole that wraps round the nose (the 777's windscreen, one hole
// behind its posts) with a strip between its lower and its upper edge, `insetM` inside the skin, so the posts stay in
// front of the glass. Pure.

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

const minus = (a, b) => a.map((v, k) => v - b[k]);
const cross = ([ax, ay, az], [bx, by, bz]) => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
const insideBox = (loop, { min, max }) => loop.every(point => point.every((v, k) => v >= min[k] && v <= max[k]));

// A fan about the hole's middle: its points and triangles, against the direction of the skin's own edge, so both face
// the same way.
function fanOf(hole) {
  const middle = [0, 1, 2].map(k => hole.reduce((sum, point) => sum + point[k], 0) / hole.length);
  return { points: [middle, ...hole], triangles: hole.map((_, i) => [0, 1 + ((i + 1) % hole.length), 1 + i]) };
}

// A strip across a hole that wraps round the nose: its loop is cut at its two outermost points (least and greatest x)
// into two edges, sewn by the shortest diagonals, and every point goes `insetM` in along the strip's own normal.
function bandOf(hole, insetM) {
  const n = hole.length;
  // The outermost point of a side, the lower one of an upright end: both ends the same corner, so no triangle lies flat
  // in one edge.
  const end = side => hole.reduce((best, point, i) => {
    const out = side * (point[0] - hole[best][0]);
    return out > WELD_M || (out > -WELD_M && point[2] < hole[best][2]) ? i : best;
  }, 0);
  const [from, to] = [end(-1), end(1)];
  const walk = (start, stop, step) => {
    const list = [start];
    for (let i = start; i !== stop; list.push(i)) i = (i + step + n) % n;
    return list;
  };
  const [along, back] = [walk(from, to, 1), walk(from, to, -1)];
  const gap = (a, b) => Math.hypot(...minus(hole[a], hole[b]));
  // The cheapest way from the first points to each pair (i, j), by the sum of its diagonals: from (i − 1, j) or
  // (i, j − 1). Both edges share their ends, so a triangle of an end and two more points of one edge could lie flat
  // in it: none is allowed.
  const width = back.length;
  const cost = new Float64Array(along.length * width);
  const viaAlong = new Uint8Array(cost.length);
  for (let i = 0; i < along.length; i += 1) {
    for (let j = 0; j < width; j += 1) {
      if (i + j === 0) continue;
      const [lastI, lastJ] = [along.length - 1, width - 1];
      const flat = (j === 0 && i > 1) || (i === 0 && j > 1) || (j === lastJ && i < lastI - 1) || (i === lastI && j < lastJ - 1);
      const [a, b] = [i > 0 ? cost[(i - 1) * width + j] : Infinity, j > 0 ? cost[i * width + j - 1] : Infinity];
      viaAlong[i * width + j] = a <= b ? 1 : 0;
      cost[i * width + j] = flat ? Infinity : Math.min(a, b) + gap(along[i], back[j]);
    }
  }
  const triangles = [];
  for (let i = along.length - 1, j = width - 1; i + j > 0;) {
    const onAlong = viaAlong[i * width + j] === 1;
    const triangle = onAlong ? [along[i], along[i - 1], back[j]] : [along[i], back[j - 1], back[j]];
    if (new Set(triangle).size === 3) triangles.push(triangle);
    if (onAlong) i -= 1;
    else j -= 1;
  }
  const normals = hole.map(() => [0, 0, 0]);
  for (const [a, b, c] of triangles) {
    const normal = cross(minus(hole[b], hole[a]), minus(hole[c], hole[a]));
    for (const v of [a, b, c]) normals[v] = normals[v].map((sum, k) => sum + normal[k]);
  }
  const points = hole.map((point, v) => {
    const length = Math.hypot(...normals[v]) || 1;
    return point.map((value, k) => value - (insetM * normals[v][k]) / length);
  });
  return { points, triangles };
}

/**
 * The panes of a recipe, `[{ piece, of }]`: each new piece (one per rule, all its panes) and the index of the piece
 * whose holes it closes. Throws when no single piece answers a rule or its holes are not `count`.
 */
export function makePanes(pieces, rules = []) {
  return rules.map(rule => {
    const of = pieces.findIndex(piece => piece.name === rule.object && piece.material?.name === rule.material);
    if (of < 0) throw new Error(`panes: no piece ${rule.object} of ${rule.material}`);
    const loops = openLoops(pieces[of]);
    const holes = rule.box ? loops.filter(loop => insideBox(loop, rule.box))
      : loops.sort((a, b) => lengthOf(b) - lengthOf(a)).slice(1);
    if (holes.length !== rule.count) {
      throw new Error(`panes: ${rule.object} of ${rule.material} has ${holes.length} holes, not ${rule.count}`);
    }
    const positions = [];
    const indices = [];
    for (const hole of holes) {
      const base = positions.length / 3;
      const { points, triangles } = rule.band ? bandOf(hole, rule.insetM ?? 0) : fanOf(hole);
      positions.push(...points.flat());
      indices.push(...triangles.flat().map(v => base + v));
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
