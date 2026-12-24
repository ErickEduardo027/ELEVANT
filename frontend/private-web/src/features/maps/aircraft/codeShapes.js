// The shapes of the aircraft drawn by code (Modelos 3D v2, PR 7; aircraft/codeAirframe.js): an indexed mesh with the
// attributes of the contract v2 (position, normal and the four bytes of `_detail`) grown from grids of points, and the
// curves the airframes are made of: a body lofted through measured stations, a lifting surface with an airfoil, a
// lathe, a tube. Pure numbers, without three or the DOM, so a build runs in slices of idle time and in Node.
//
// Frame: the models' (x to the right, y toward the nose, z up, metres).
import { AO_OPEN, chainMatrixAt, encodeDetail, transformPoint } from './modelContract';

const EPSILON_AREA_SQUARED = 1e-14;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const radians = degrees => (degrees * Math.PI) / 180;

/** A unit vector along `v`. */
export function unit(v) {
  const length = Math.hypot(...v) || 1;
  return v.map(value => value / length);
}

/**
 * An indexed mesh that grows: `grid(…)` adds a surface of `rows` × `cols` points `at(i, j)`, smooth within itself and
 * creased against every other; `wrap` closes its columns (a tube). Each surface faces outward by itself: by the sign of
 * the volume it encloses about its own middle, or toward `face` ([x, y, z]) for a plate. `look` is what its vertices
 * are (`{ part, surface, zone, ao }`, encodeDetail's; `ao` a share from 0 closed to 1 open, or a function of the
 * point). `move(point)` poses every point first. Triangles without area (the poles of a nose or a cone) are left out.
 */
export function createMeshBuilder() {
  const positions = [];
  const normals = [];
  const detail = [];
  const index = [];
  function grid({ rows, cols, at, wrap = false, face = null, look = {}, move = null }) {
    const base = positions.length / 3;
    const count = rows * cols;
    const p = new Float64Array(3 * count);
    let [mx, my, mz] = [0, 0, 0];
    for (let i = 0; i < rows; i += 1) {
      for (let j = 0; j < cols; j += 1) {
        const raw = at(i, j);
        const point = move === null ? raw : move(raw);
        const k = 3 * (i * cols + j);
        [p[k], p[k + 1], p[k + 2]] = point;
        mx += point[0];
        my += point[1];
        mz += point[2];
      }
    }
    mx /= count;
    my /= count;
    mz /= count;
    const n = new Float64Array(3 * count);
    const triangles = [];
    let outward = 0;
    if (face !== null && move !== null) {
      const origin = move([0, 0, 0]);
      face = move(face).map((value, axis) => value - origin[axis]);
    }
    const triangle = (a, b, c) => {
      const [ax, ay, az] = [p[3 * a], p[3 * a + 1], p[3 * a + 2]];
      const [ux, uy, uz] = [p[3 * b] - ax, p[3 * b + 1] - ay, p[3 * b + 2] - az];
      const [vx, vy, vz] = [p[3 * c] - ax, p[3 * c + 1] - ay, p[3 * c + 2] - az];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      if (nx * nx + ny * ny + nz * nz <= EPSILON_AREA_SQUARED) return;
      triangles.push(a, b, c);
      for (const corner of [a, b, c]) {
        n[3 * corner] += nx;
        n[3 * corner + 1] += ny;
        n[3 * corner + 2] += nz;
      }
      outward += face === null ? (ax - mx) * nx + (ay - my) * ny + (az - mz) * nz
        : face[0] * nx + face[1] * ny + face[2] * nz;
    };
    const across = wrap ? cols : cols - 1;
    for (let i = 0; i + 1 < rows; i += 1) {
      for (let j = 0; j < across; j += 1) {
        const next = (j + 1) % cols;
        const [a, b, c, d] = [i * cols + j, i * cols + next, (i + 1) * cols + j, (i + 1) * cols + next];
        triangle(a, c, b);
        triangle(b, c, d);
      }
    }
    const sign = outward < 0 ? -1 : 1;
    for (let t = 0; t < triangles.length; t += 3) {
      if (sign > 0) index.push(base + triangles[t], base + triangles[t + 1], base + triangles[t + 2]);
      else index.push(base + triangles[t], base + triangles[t + 2], base + triangles[t + 1]);
    }
    const { ao = 1, ...rest } = look;
    const bytes = encodeDetail(rest);
    for (let v = 0; v < count; v += 1) {
      const point = [p[3 * v], p[3 * v + 1], p[3 * v + 2]];
      positions.push(...point);
      const length = Math.hypot(n[3 * v], n[3 * v + 1], n[3 * v + 2]);
      if (length > 0) normals.push((sign * n[3 * v]) / length, (sign * n[3 * v + 1]) / length, (sign * n[3 * v + 2]) / length);
      else normals.push(0, 0, 1);
      const open = typeof ao === 'function' ? ao(point) : ao;
      detail.push(Math.round(AO_OPEN * clamp(open, 0, 1)), bytes[1], bytes[2], bytes[3]);
    }
  }
  return {
    grid,
    triangles: () => index.length / 3,
    vertices: () => positions.length / 3,
    /** The mesh so far as typed arrays: `{ positions, normals, detail, index }`. */
    result() {
      const vertices = positions.length / 3;
      return {
        positions: Float32Array.from(positions), normals: Float32Array.from(normals), detail: Uint8Array.from(detail),
        index: vertices > 65_535 ? Uint32Array.from(index) : Uint16Array.from(index),
      };
    },
  };
}

/**
 * A curve through `[x, value…]` knots (x increasing) that never overshoots them (Fritsch and Carlson's monotone cubic):
 * answers the values at an x, held beyond the ends.
 */
export function monotoneCurve(knots) {
  const xs = knots.map(knot => knot[0]);
  const width = knots[0].length - 1;
  const tangents = Array.from({ length: width }, (_, c) => {
    const slopes = knots.slice(1).map((knot, i) => (knot[c + 1] - knots[i][c + 1]) / (xs[i + 1] - xs[i]));
    const m = knots.map((_knot, i) => {
      if (i === 0) return slopes[0];
      if (i === knots.length - 1) return slopes[i - 1];
      return slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
    });
    slopes.forEach((slope, i) => {
      if (slope === 0) {
        m[i] = 0;
        m[i + 1] = 0;
        return;
      }
      const [a, b] = [m[i] / slope, m[i + 1] / slope];
      const length = Math.hypot(a, b);
      if (length > 3) {
        m[i] = (3 * a * slope) / length;
        m[i + 1] = (3 * b * slope) / length;
      }
    });
    return m;
  });
  return x => {
    const at = clamp(x, xs[0], xs[xs.length - 1]);
    let i = 0;
    while (i + 2 < xs.length && at > xs[i + 1]) i += 1;
    const h = xs[i + 1] - xs[i];
    const t = (at - xs[i]) / h;
    return tangents.map((m, c) => (2 * t ** 3 - 3 * t ** 2 + 1) * knots[i][c + 1] + (t ** 3 - 2 * t ** 2 + t) * h * m[i]
      + (3 * t ** 2 - 2 * t ** 3) * knots[i + 1][c + 1] + (t ** 3 - t ** 2) * h * m[i + 1]);
  };
}

/**
 * A body lofted along y from `stations` of `[s, top, bottom, middle, halfWidth]`: `s` metres behind the nose, the
 * heights of its crown, its keel and its widest line, and its half width there. Its section is half an ellipse over the
 * widest line and half under it (`power` 2; a squarer superellipse above that, for a fairing), about `x0`. Between
 * stations it follows a monotone curve in √s, so a nose of a few stations is blunt and smooth.
 * - `section(s)` → `{ s, top, bottom, middle, half }`;
 * - `point(section, phi, offset)` the skin at `phi` radians around from the crown (positive to the right), moved
 *   `offset` metres outward;
 * - `heightAngle(section, z)` the phi (0 to π) where the skin is at height z;
 * - `ahead(x, z)` the s where the nose's skin meets the line x, z along y (its forward projection);
 * - `holds(point, margin)` whether a point is inside the body grown by `margin` metres.
 */
export function createBody({ stations, noseY, x0 = 0, power = 2 }) {
  const curve = monotoneCurve(stations.map(([s, ...rest]) => [Math.sqrt(s - stations[0][0]), ...rest]));
  const first = stations[0][0];
  const last = stations[stations.length - 1][0];
  const section = s => {
    const [top, bottom, middle, half] = curve(Math.sqrt(clamp(s, first, last) - first));
    return { s, top, bottom, middle, half };
  };
  const shape = value => Math.sign(value) * Math.abs(value) ** (2 / power);
  const point = ({ s, top, bottom, middle, half }, phi, offset = 0) => {
    const c = shape(Math.cos(phi));
    const rise = c >= 0 ? top - middle : middle - bottom;
    return [x0 + (half + offset) * shape(Math.sin(phi)), noseY - s, middle + (rise + offset) * c];
  };
  const reach = ({ top, bottom, middle, half }, x, z, margin = 0) => {
    const rise = (z >= middle ? top - middle : middle - bottom) + margin;
    if (!(rise > 0) || !(half + margin > 0)) return Infinity;
    return Math.abs((x - x0) / (half + margin)) ** power + Math.abs((z - middle) / rise) ** power;
  };
  return {
    first, last, section, point,
    heightAngle({ top, bottom, middle }, z) {
      const c = z >= middle ? (z - middle) / Math.max(1e-6, top - middle) : (z - middle) / Math.max(1e-6, middle - bottom);
      const share = clamp(c, -1, 1);
      return Math.acos(Math.sign(share) * Math.abs(share) ** (power / 2));
    },
    ahead(x, z, until = first + 0.35 * (last - first)) {
      let [near, far] = [first, until];
      for (let step = 0; step < 24; step += 1) {
        const s = (near + far) / 2;
        if (reach(section(s), x, z) > 1) near = s;
        else far = s;
      }
      return (near + far) / 2;
    },
    holds([x, y, z], margin = 0) {
      const s = noseY - y;
      if (s < first - margin || s > last + margin) return false;
      return reach(section(s), x, z, margin) <= 1;
    },
  };
}

/** The rows `s` of a body: `spans` of `[from, to, count]`, one after another, each evenly spaced in √s from `first`. */
export function bodyRows(first, spans) {
  const rows = [];
  for (const [from, to, count] of spans) {
    const [a, b] = [Math.sqrt(from - first), Math.sqrt(to - first)];
    for (let k = rows.length === 0 ? 0 : 1; k <= count; k += 1) rows.push(first + lerp(a, b, k / count) ** 2);
  }
  return rows;
}

// ------------------------------------------------------------------------------------------------ lifting surfaces

// Half the thickness (for a thickness ratio of 1) and the camber line of the airfoil at x of the chord: a NACA four
// digit thickness with a closed trailing edge, its thickest a little further aft on a jet's (`aft` over 1).
const halfThickness = x => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4);

/**
 * A lifting surface through `stations` of `{ x, z, s, chord, thick, cantDeg, twistDeg }` (from its root outward: where
 * its leading edge is, `s` metres behind the nose, its chord and thickness ratio, the angle its span climbs there and
 * its incidence), on the side `side` (1 right, −1 left). `camber` a share of the chord (0 for a tail).
 * - `at(u)` the station at `u` (0 the root to 1 the tip), linear between them by arc length;
 * - `u(value, key)` where the span reaches an x (or a z, for a fin);
 * - `point(station, c, upper, offset)` the skin at `c` of the chord, on the upper or the lower side, `offset` metres off
 *   it; `middle(station, c, lift)` the mean line, `lift` metres over it.
 */
export function createSurface({ stations, noseY, side = 1, camber = 0 }) {
  const arcs = [0];
  for (let i = 1; i < stations.length; i += 1) {
    const [a, b] = [stations[i - 1], stations[i]];
    arcs.push(arcs[i - 1] + Math.max(1e-6, Math.hypot((b.x ?? 0) - (a.x ?? 0), b.z - a.z)));
  }
  const total = arcs[arcs.length - 1];
  const at = u => {
    const arc = clamp(u, 0, 1) * total;
    let i = 0;
    while (i + 2 < arcs.length && arc > arcs[i + 1]) i += 1;
    const t = (arc - arcs[i]) / (arcs[i + 1] - arcs[i]);
    const [a, b] = [stations[i], stations[i + 1]];
    const mix = (key, fallback = 0) => lerp(a[key] ?? fallback, b[key] ?? fallback, t);
    return { x: mix('x'), z: mix('z'), s: mix('s'), chord: mix('chord'), thick: mix('thick', 0.1), cant: radians(mix('cantDeg')),
      twist: radians(mix('twistDeg')) };
  };
  const place = (station, c, lift) => {
    const mean = camber * station.chord * 4 * c * (1 - c) + (0.3 - c) * station.chord * Math.tan(station.twist);
    const up = mean + lift;
    return [side * (station.x - Math.sin(station.cant) * up), noseY - station.s - c * station.chord,
      station.z + Math.cos(station.cant) * up];
  };
  return {
    side, at,
    knots: () => arcs.map(arc => arc / total),
    u(value, key = 'x') {
      for (let i = 1; i < stations.length; i += 1) {
        const [a, b] = [stations[i - 1][key], stations[i][key]];
        if (value <= b || i === stations.length - 1) {
          return clamp(lerp(arcs[i - 1], arcs[i], (value - a) / (b - a || 1)) / total, 0, 1);
        }
      }
      return 1;
    },
    point(station, c, upper, offset = 0) {
      const half = station.thick * station.chord * halfThickness(clamp(c, 0, 1));
      return place(station, c, upper ? half + offset : -half - offset);
    },
    middle: (station, c, lift = 0) => place(station, c, lift),
    thicknessAt: (station, c) => 2 * station.thick * station.chord * halfThickness(clamp(c, 0, 1)),
  };
}

/** `count` + 1 shares of the chord from `from` to `to`, closer together near the leading edge. */
export function chordShares(from, to, count) {
  const open = value => 1 - Math.cos(value);
  const [a, b] = [Math.acos(1 - clamp(from, 0, 1)), Math.acos(1 - clamp(to, 0, 1))];
  return Array.from({ length: count + 1 }, (_, k) => open(lerp(a, b, k / count)));
}

// ------------------------------------------------------------------------------------------------- lathes and tubes

/**
 * Adds a lathe to `builder`: `profile` `[radius, along]` turned about the axis through `centre` along `axis` ('x' or
 * 'y', `along` measured from the centre toward +axis). `phase` turns its first segment.
 */
export function addLathe(builder, { profile, centre, axis = 'y', segments, look, face = null, move = null }) {
  const [cx, cy, cz] = centre;
  builder.grid({ rows: profile.length, cols: segments, wrap: true, look, face, move, at(i, j) {
    const [r, along] = profile[i];
    const angle = (2 * Math.PI * j) / segments;
    const [a, b] = [r * Math.sin(angle), r * Math.cos(angle)];
    return axis === 'x' ? [cx + along, cy + a, cz + b] : [cx + a, cy + along, cz + b];
  } });
}

/** Adds a flat or domed disc: a lathe from its rim to its middle. */
export const addDisc = (builder, { radius, dome = 0, ...rest }) => addLathe(builder, {
  profile: [[radius, 0], [0.5 * radius, 0.75 * dome], [0, dome]], ...rest });

/** Adds a round tube through `points` (`[x, y, z]` each) of `radius` (a number, or one per point), its ends closed. */
export function addTube(builder, { points, radius, segments = 10, look, move = null, capped = true }) {
  const radiusAt = i => (Array.isArray(radius) ? radius[i] : radius);
  const directions = points.map((point, i) => {
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(points.length - 1, i + 1)];
    return unit(after.map((value, c) => value - before[c]));
  });
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const first = directions[0];
  let side = unit(cross(Math.abs(first[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], first));
  const frames = directions.map(direction => {
    const up = unit(cross(direction, side));
    side = unit(cross(up, direction));
    return [side, up];
  });
  const rings = points.map((point, i) => ({ point, frame: frames[i], radius: radiusAt(i) }));
  if (capped) {
    rings.unshift({ ...rings[0], radius: 0 });
    rings.push({ ...rings[rings.length - 1], radius: 0 });
  }
  builder.grid({ rows: rings.length, cols: segments, wrap: true, look, move, at(i, j) {
    const { point, frame: [a, b], radius: r } = rings[i];
    const angle = (2 * Math.PI * j) / segments;
    const [c, s] = [r * Math.cos(angle), r * Math.sin(angle)];
    return point.map((value, k) => value + a[k] * c + b[k] * s);
  } });
}

/** Adds a box between two opposite corners, each face flat. */
export function addBox(builder, { from, to, look, move = null }) {
  for (const axis of [0, 1, 2]) {
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    for (const end of [from, to]) {
      const face = [0, 0, 0];
      face[axis] = end === from ? Math.sign(from[axis] - to[axis]) : Math.sign(to[axis] - from[axis]);
      builder.grid({ rows: 2, cols: 2, look, move, face, at(i, j) {
        const point = [0, 0, 0];
        point[axis] = end[axis];
        point[u] = i === 0 ? from[u] : to[u];
        point[v] = j === 0 ? from[v] : to[v];
        return point;
      } });
    }
  }
}

/** The function that poses a point by `chain` (modelContract.js) at `t`. */
export function poser(chain, t) {
  const matrix = chainMatrixAt(chain, t);
  return point => transformPoint(matrix, point);
}

/** A chain's step (modelContract.js): a turn of degrees about an axis through a pivot, or a slide of metres. */
export const turn = (pivot, axis, keys) => ({ op: 'rotate', pivot, axis: unit(axis), keys });
export const slide = (axis, keys) => ({ op: 'translate', pivot: [0, 0, 0], axis: unit(axis), keys });
