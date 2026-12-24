import { TUBE_FRAMES, buildAircraftGeometry } from './aircraftGeometry';
import { cabinLayoutFor, doorsOnSide, windowRuns } from './cabinLayouts';
import { CABIN_LOOK } from './cabinPaint';
import { GEAR_TOP_INSET_M, anchorLegs, createUndersideProbe } from './gearAnchor';
import { liveryName } from './liveries';
import { REGISTRATION_ATLAS, REGISTRATION_FONT, normalizeRegistration, registrationInkOn } from './registrationAtlas';
import { fuselageHalfWidth, fuselageProfile, nacelles, tailplanePlanform, wingPlanform } from './silhouette';

// The detailed 3D model of one aircraft (CN-30): the one the map follows, or the one chosen up close. The instanced
// models of aircraft/aircraftGeometry.js stay for everything else (one draw call per type); this one is built per
// aircraft, with its airline's livery (aircraft/liveries.js) painted on generated textures, and costs a dozen draw
// calls. Procedural, like the instanced models, from the same dimensions and planforms (aircraft/types.js,
// aircraft/silhouette.js): an oval fuselage with a drooped nose and an upswept tail cone; lofted wings with an airfoil,
// dihedral, the trailing-edge kink of an airliner and the wingtip of its family (sharklet, blended or split winglet,
// raked tip, small winglet); a lofted tailplane and fin; nacelles with their intake lip, fan and exhaust cone on
// pylons (or on the rear fuselage), propellers for a turboprop; the landing gear with its wheels, shown or hidden; the
// navigation lights, the red beacons and the white strobes. Cockpit and cabin windows, doors, the cheatline, the
// airline's name, its code on the fin and the registration are painted on canvases, never taken from artwork.
//
// `three` is a parameter (aircraft/aircraft3dChunk.js: THREE_PARTS), as for the instanced models; the canvases come
// from `createCanvas(width, height)` (none in Node: the model then wears the livery's plain colours). The frame is the
// instanced models': x to the right, y toward the nose, z up, the wheels on the ground at z = 0.

/** The wingtip of each type: its kind and its height as a share of the span (types.js holds the span with it). */
export const WINGTIPS = Object.freeze({
  A319: 'sharklet', A320: 'sharklet', A321: 'sharklet', A20N: 'sharklet', A21N: 'sharklet', A339: 'sharklet',
  A359: 'sharklet', B737: 'blended', B738: 'blended', B739: 'blended', B752: 'blended', B763: 'blended', B38M: 'split',
  B39M: 'split', B772: 'raked', B77W: 'raked', B788: 'raked', B789: 'raked', A332: 'small', A333: 'small', B744: 'small',
  A388: 'small', E190: 'small', E195: 'small', CRJ9: 'small', CL35: 'small', GLF5: 'small', BCS3: 'none',
  AT76: 'none', DH8D: 'none', B350: 'small', B190: 'none',
});

/** The blades of a turboprop's propeller by type (six on the ATR 72-600 and the Dash 8-400). */
export const PROPELLER_BLADES = Object.freeze({ AT76: 6, DH8D: 6, B350: 4, B190: 4 });

// The winglets: height over the span, cant from the horizontal, the radius of the blend into the wing (share of the
// height), the sweep of the leading edge and the tip chord over the root chord.
const WINGLET_SHAPES = Object.freeze({
  sharklet: { height: 0.068, cantDeg: 78, blend: 0.3, sweepDeg: 38, taper: 0.32 },
  blended: { height: 0.07, cantDeg: 72, blend: 0.55, sweepDeg: 40, taper: 0.3 },
  split: { height: 0.068, cantDeg: 75, blend: 0.25, sweepDeg: 40, taper: 0.28 },
  small: { height: 0.045, cantDeg: 82, blend: 0.05, sweepDeg: 35, taper: 0.4 },
});

// Wheels: the main wheel's radius over the fuselage diameter by size, and the nose wheel's over the main one.
const WHEEL = Object.freeze({ narrow: 0.145, wide: 0.12, nose: 0.62, minM: 0.28, maxM: 0.72 });
// The fuselage's section is this much taller than wide; the nose drops its tip this share of the radius below the axis;
// the tail cone's roof drops this share of what the cone loses of its radius.
export const SECTION_TALL = 1.04;
const NOSE_DROOP = 0.42;
const TAIL_ROOF_DROP = 0.1;
// The textures: the fuselage's two sides stacked (crown to belly each), the fin's two sides side by side.
export const FUSELAGE_TEXTURE = Object.freeze({ width: 2048, height: 512 });
export const TAIL_TEXTURE = Object.freeze({ width: 1024, height: 512 });

/** The blink of the beacons and strobes (ms): a beacon flashes every second, a strobe twice every 1.2 s. */
export const BLINK = Object.freeze({
  beaconPeriodMs: 1000, beaconOnMs: 120,
  strobePeriodMs: 1200, strobeFlashes: Object.freeze([[0, 60], [160, 220]]),
});

const SEGMENTS = Object.freeze({ fuselage: 40, nacelle: 28, wheel: 18, airfoil: 12 });
const deg = value => (value * Math.PI) / 180;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The size of an airframe for its wheels and gear: wide bodies have bogies. */
const isWide = spec => spec.iconCategory === 'wide2' || spec.iconCategory === 'heavy4';

/** How many wheels each main gear leg carries: two on a narrow body, four on a wide one, six on a 777. */
export function mainWheelsOf(code, spec) {
  if (code === 'B772' || code === 'B77W') return 6;
  return isWide(spec) ? 4 : 2;
}

// ---------------------------------------------------------------------------------------------------------- geometry

// A geometry without an index, with `position`, `normal` and, when `uv` is true and it has one, `uv`.
function flat(three, geometry, { uv = false } = {}) {
  const source = geometry.getIndex() === null ? geometry : geometry.toNonIndexed();
  const part = new three.BufferGeometry();
  part.setAttribute('position', new three.Float32BufferAttribute(Array.from(source.getAttribute('position').array), 3));
  part.setAttribute('normal', new three.Float32BufferAttribute(Array.from(source.getAttribute('normal').array), 3));
  if (uv && source.getAttribute('uv')) {
    part.setAttribute('uv', new three.Float32BufferAttribute(Array.from(source.getAttribute('uv').array), 2));
  }
  return part;
}

// The mirror image of a part across x = 0, still facing outward (the corners of each triangle swap).
function mirrored(three, part) {
  const copy = part.clone();
  copy.applyMatrix4(new three.Matrix4().makeScale(-1, 1, 1));
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = copy.getAttribute(name);
    if (!attribute) continue;
    const size = attribute.itemSize;
    const array = attribute.array;
    for (let at = 0; at < array.length; at += 3 * size) {
      for (let k = 0; k < size; k += 1) {
        const second = array[at + size + k];
        array[at + size + k] = array[at + 2 * size + k];
        array[at + 2 * size + k] = second;
      }
    }
  }
  return copy;
}

const translate = (three, x, y, z) => new three.Matrix4().makeTranslation(x, y, z);

function cylinder(three, { radius, back = radius, length, x = 0, y = 0, z = 0, axis = 'y', segments = 16 }) {
  const geometry = new three.CylinderGeometry(radius, back, length, segments, 1, false);
  if (axis === 'x') geometry.applyMatrix4(new three.Matrix4().makeRotationZ(-Math.PI / 2));
  if (axis === 'z') geometry.applyMatrix4(new three.Matrix4().makeRotationX(Math.PI / 2));
  geometry.applyMatrix4(translate(three, x, y, z));
  return flat(three, geometry);
}

function box(three, { width, depth, height, x = 0, y = 0, z = 0 }) {
  const geometry = new three.BoxGeometry(width, depth, height);
  geometry.applyMatrix4(translate(three, x, y, z));
  return flat(three, geometry);
}

// A NACA four-digit symmetric half thickness at x (0 to 1 of the chord) for a thickness ratio t, closed trailing edge.
const halfThickness = (x, t) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3
  - 0.1036 * x ** 4);

/**
 * A lifting surface lofted through `stations` (`{ lead: [x, y, z], chord, thickness, span: [sx, sz] }`: the leading
 * edge, the chord running toward −y, the thickness ratio and the direction the surface spans in the x–z plane), with an
 * airfoil of `upper` and `lower` shares of the symmetric thickness, a cap on its last station. Outward normals.
 */
function loft(three, stations, { upper = 1.1, lower = 0.9, points = SEGMENTS.airfoil, capEnd = true } = {}) {
  const xs = Array.from({ length: points + 1 }, (_, k) => 0.5 * (1 - Math.cos((Math.PI * k) / points)));
  // The ring: the upper surface from the leading to the trailing edge, then the lower one back.
  const ring = [...xs.map(x => [x, upper]), ...xs.slice(1, -1).reverse().map(x => [x, -lower])];
  const size = ring.length;
  const positions = [];
  for (const station of stations) {
    const [sx, sz] = station.span;
    const normal = [-sz, sx];
    for (const [x, side] of ring) {
      const offset = side * station.chord * halfThickness(x, station.thickness);
      positions.push(station.lead[0] + normal[0] * offset, station.lead[1] - station.chord * x,
        station.lead[2] + normal[1] * offset);
    }
  }
  const index = [];
  for (let s = 0; s < stations.length - 1; s += 1) {
    for (let k = 0; k < size; k += 1) {
      const a = s * size + k;
      const b = s * size + ((k + 1) % size);
      const c = (s + 1) * size + k;
      const d = (s + 1) * size + ((k + 1) % size);
      index.push(a, c, b, b, c, d);
    }
  }
  if (capEnd) {
    const last = stations[stations.length - 1];
    const centre = positions.length / 3;
    positions.push(last.lead[0], last.lead[1] - last.chord * 0.4, last.lead[2]);
    const base = (stations.length - 1) * size;
    for (let k = 0; k < size; k += 1) index.push(base + k, centre, base + ((k + 1) % size));
  }
  const geometry = new three.BufferGeometry();
  geometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  // The upper surface must face along the station's normal: flip the winding when it does not.
  const p = i => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
  const k = Math.floor(points / 2);
  const [a, b, c] = [p(k), p(size + k), p(k + 1)];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const [sx, sz] = stations[0].span;
  if (face[0] * -sz + face[2] * sx < 0) {
    for (let at = 0; at < index.length; at += 3) [index[at + 1], index[at + 2]] = [index[at + 2], index[at + 1]];
    geometry.setIndex(index);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// The leading edge, the trailing edge and the chord of a planform half at station x (straight between its corners).
function edgesAt(planform, x) {
  const [rootLeading, tipLeading, tipTrailing, rootTrailing] = planform;
  const along = (from, to) => from[1] + (to[1] - from[1]) * clamp((x - from[0]) / (to[0] - from[0]), 0, 1);
  const leading = along(rootLeading, tipLeading);
  const trailing = along(rootTrailing, tipTrailing);
  return { leading, trailing, chord: leading - trailing };
}

// ---------------------------------------------------------------------------------------------------------- airframe

/** Everything of the airframe that two parts share: its frame, its heights and where its parts stand. */
function airframeOf(spec) {
  const frame = TUBE_FRAMES[spec.family];
  const L = spec.lengthM;
  const D = spec.fuselageDiaM;
  const R = D / 2;
  const top = L / 2;
  const bottom = -L / 2;
  const belly = frame.belly * D;
  const axisZ = belly + SECTION_TALL * R;
  const profile = fuselageProfile(spec);
  const taperStart = profile[profile.length - 2][1];
  const noseEnd = profile[profile.length - 3][1];
  const width = y => fuselageHalfWidth(spec, y);
  const rise = y => (y < taperStart ? (1 - TAIL_ROOF_DROP) * (R - width(y)) : 0);
  const droop = y => (y > noseEnd ? -NOSE_DROOP * R * (1 - width(y) / R) : 0);
  const axisAt = y => axisZ + rise(y) + droop(y);
  const roofAt = y => axisAt(y) + SECTION_TALL * width(y);
  const floorAt = y => axisAt(y) - SECTION_TALL * width(y);
  return { frame, L, D, R, top, bottom, belly, axisZ, taperStart, noseEnd, width, axisAt, roofAt, floorAt };
}

// The fuselage as two half lathes (right, then left), so each side carries its own half of the texture: u along the
// body (toward the nose on the right side, toward the tail on the left, so words read on both), v around it.
function fuselageGeometry(three, spec, air) {
  const { L, bottom, top, taperStart, noseEnd, width } = air;
  const ys = new Set([bottom, taperStart, noseEnd, top]);
  for (let k = 1; k < 16; k += 1) ys.add(bottom + ((taperStart - bottom) * k) / 16);
  for (let k = 1; k < 6; k += 1) ys.add(taperStart + ((noseEnd - taperStart) * k) / 6);
  for (let k = 1; k < 22; k += 1) ys.add(noseEnd + (top - noseEnd) * (1 - (1 - k / 22) ** 1.6));
  const rows = [...ys].sort((a, b) => a - b).map(y => [y >= top ? 0 : width(y), y]);
  rows.unshift([0, bottom]);
  const halves = [];
  for (const [phiStart, right] of [[0, true], [Math.PI, false]]) {
    const geometry = new three.LatheGeometry(rows.map(([r, y]) => new three.Vector2(r, y)), SEGMENTS.fuselage / 2,
      phiStart, Math.PI);
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    for (let index = 0; index < position.count; index += 1) {
      const row = index % rows.length;
      const segment = Math.floor(index / rows.length);
      const phi = phiStart + (Math.PI * segment) / (SEGMENTS.fuselage / 2);
      const [r, y] = rows[row];
      position.setXYZ(index, r * Math.sin(phi), y, air.axisAt(y) + SECTION_TALL * r * Math.cos(phi));
      const along = (y - bottom) / L;
      const around = (Math.cos(phi) + 1) / 2;
      uv.setXY(index, right ? along : 1 - along, right ? 0.5 + 0.5 * around : 0.5 * around);
    }
    geometry.computeVertexNormals();
    halves.push(flat(three, geometry, { uv: true }));
  }
  return three.mergeGeometries(halves, false);
}

// The wing's stations: root inside the fuselage, the kink of an airliner's trailing edge, the tip and its wingtip.
function wingParts(three, spec, air, code) {
  const { frame, R } = air;
  const planform = wingPlanform(spec);
  const halfSpan = spec.spanM / 2;
  const tip = WINGTIPS[code] ?? (spec.family === 'twinUnderwing' || spec.family === 'quadUnderwing' ? 'small' : 'none');
  const winglet = WINGLET_SHAPES[tip] ?? null;
  const wingletHeight = winglet ? winglet.height * spec.spanM : 0;
  // The winglet leans out: the wing ends short of the span by what the winglet and its blend reach sideways.
  const reach = winglet ? wingletHeight * (Math.cos(deg(winglet.cantDeg)) + winglet.blend * 0.4) : 0;
  const tipX = halfSpan - reach;
  const turboprop = spec.family === 'turbopropHigh' || spec.family === 'turbopropLow';
  const rootThickness = turboprop ? 0.17 : 0.145;
  const tipThickness = turboprop ? 0.13 : 0.105;
  const dihedral = deg(frame.dihedral);
  const rootChord = edgesAt(planform, 0).chord;
  const wingZ = frame.wing === 'high' ? air.roofAt(planform[0][1]) - 0.25 * rootThickness * rootChord
    : air.belly + 0.22 * air.D;
  const kinked = !turboprop && (spec.family === 'twinUnderwing' || spec.family === 'quadUnderwing');
  const kinkX = R + 0.33 * (halfSpan - R);
  const trailingAt = x => {
    if (kinked && x < kinkX) return edgesAt(planform, kinkX).trailing;
    return edgesAt(planform, x).trailing;
  };
  const station = (x, { chordScale = 1, leadShift = 0 } = {}) => {
    const leading = edgesAt(planform, x).leading - leadShift;
    const chord = (leading + leadShift - trailingAt(x)) * chordScale;
    const share = clamp(x / halfSpan, 0, 1);
    return {
      lead: [x, leading, wingZ + x * Math.tan(dihedral)], chord,
      thickness: rootThickness + (tipThickness - rootThickness) * share, span: [Math.cos(dihedral), Math.sin(dihedral)],
    };
  };
  const xs = [0, 0.7 * R, R, kinked ? kinkX : (R + tipX) / 2, ...[0.5, 0.65, 0.8, 0.92].map(s => R + s * (tipX - R)), tipX];
  const stations = [...new Set(xs)].sort((a, b) => a - b).map(x => station(x));
  if (tip === 'raked') {
    // A raked tip: the last tenth of the span sweeps its leading edge back and narrows to a point-like tip.
    const last = stations[stations.length - 1];
    const before = station(halfSpan - 0.1 * halfSpan);
    stations.splice(stations.length - 1, 1, before, {
      ...last, lead: [last.lead[0], last.lead[1] - 0.55 * last.chord, last.lead[2]], chord: 0.4 * last.chord,
    });
  }
  const parts = [loft(three, stations, { capEnd: winglet === null })];
  const tipStation = stations[stations.length - 1];
  let wingletTop = null;
  if (winglet) {
    // The blend turns the surface from the wing's dihedral up to the winglet's cant over a few stations, then the
    // winglet rises straight to its tip, swept back and narrowing.
    const blendR = Math.max(0.05, winglet.blend * wingletHeight);
    const start = Math.atan2(tipStation.span[1], tipStation.span[0]);
    const end = deg(winglet.cantDeg);
    const sections = [tipStation];
    let point = [...tipStation.lead];
    const steps = 4;
    for (let k = 1; k <= steps; k += 1) {
      const angle = start + ((end - start) * k) / steps;
      const arc = (blendR * (end - start)) / steps;
      point = [point[0] + arc * Math.cos(angle), point[1] - arc * Math.tan(deg(winglet.sweepDeg)) * 0.5,
        point[2] + arc * Math.sin(angle)];
      sections.push({ lead: [...point], chord: tipStation.chord * (1 - (0.25 * k) / steps), thickness: 0.1,
        span: [Math.cos(angle), Math.sin(angle)] });
    }
    const rest = Math.max(0.1, wingletHeight - blendR * (end - start));
    const tipLead = [point[0] + rest * Math.cos(end), point[1] - rest * Math.tan(deg(winglet.sweepDeg)),
      point[2] + rest * Math.sin(end)];
    sections.push({ lead: tipLead, chord: tipStation.chord * winglet.taper, thickness: 0.09,
      span: [Math.cos(end), Math.sin(end)] });
    parts.push(loft(three, sections));
    wingletTop = tipLead;
    if (tip === 'split') {
      // The 737 MAX's lower blade: down and out under the tip.
      const down = deg(-58);
      const lowerLength = 0.032 * spec.spanM;
      parts.push(loft(three, [
        { ...tipStation, chord: tipStation.chord * 0.7, span: [Math.cos(down), Math.sin(down)] },
        { lead: [tipStation.lead[0] + lowerLength * Math.cos(down), tipStation.lead[1] - 0.25 * tipStation.chord,
          tipStation.lead[2] + lowerLength * Math.sin(down)], chord: tipStation.chord * 0.3, thickness: 0.09,
        span: [Math.cos(down), Math.sin(down)] },
      ]));
    }
  }
  const wing = three.mergeGeometries(parts.map(part => flat(three, part)), false);
  const middleAt = x => wingZ + x * Math.tan(dihedral);
  const chordAt = x => edgesAt(planform, x).leading - trailingAt(x);
  const thicknessAt = x => rootThickness + (tipThickness - rootThickness) * clamp(x / halfSpan, 0, 1);
  return {
    geometry: wing,
    tip: { x: tipStation.lead[0], y: tipStation.lead[1] - 0.35 * tipStation.chord, z: tipStation.lead[2],
      wingletTop, kind: tip },
    undersideAt: x => middleAt(x) - 0.45 * thicknessAt(x) * chordAt(x),
    leadingAt: x => edgesAt(planform, x).leading,
    chordAt,
  };
}

function tailParts(three, spec, air) {
  const { frame, L, D, bottom } = air;
  const planform = tailplanePlanform(spec);
  const stabRoot = edgesAt(planform, 0);
  const sink = 0.06 * D;
  let stabZ;
  const finRootTrailing = bottom + 0.012 * L;
  const roofAtFin = air.roofAt(finRootTrailing + 0.02 * L);
  let finProfile;
  if (frame.tTail) {
    stabZ = spec.heightM - 0.06 * stabRoot.chord;
    const [stabLeading, , , stabTrailing] = planform;
    finProfile = {
      rootTrailing: finRootTrailing, rootLeading: stabLeading[1] + (stabZ - roofAtFin) * Math.tan(deg(frame.finSweep)),
      tipLeading: stabLeading[1] + 0.05 * stabRoot.chord, tipTrailing: stabTrailing[1] + 0.05 * stabRoot.chord,
      rootZ: roofAtFin - sink, tipZ: stabZ,
    };
  } else {
    stabZ = air.axisAt((planform[0][1] + planform[3][1]) / 2) + 0.05 * D;
    const rise = spec.heightM - roofAtFin;
    const tipTrailing = Math.max(bottom + 0.004 * L, finRootTrailing - rise * Math.tan(deg(15)));
    const tipLeading = tipTrailing + frame.finTip * L;
    finProfile = {
      rootTrailing: finRootTrailing, rootLeading: tipLeading + rise * Math.tan(deg(frame.finSweep)), tipLeading,
      tipTrailing, rootZ: roofAtFin - sink, tipZ: spec.heightM,
    };
  }
  const stabDihedral = deg(frame.tTail ? 0 : frame.stabDihedral);
  const halfSpan = planform[1][0];
  const stabStations = [0, 0.35, 0.7, 1].map(share => {
    const x = share * halfSpan;
    const edges = edgesAt(planform, x);
    return { lead: [x, edges.leading, stabZ + x * Math.tan(stabDihedral)], chord: edges.chord,
      thickness: 0.11 - 0.02 * share, span: [Math.cos(stabDihedral), Math.sin(stabDihedral)] };
  });
  const stab = flat(three, loft(three, stabStations, { upper: 1, lower: 1 }));
  const tailplane = three.mergeGeometries([stab, mirrored(three, stab)], false);

  // The fin, vertical: its stations climb from inside the tail cone to its tip.
  const { rootTrailing, rootLeading, tipLeading, tipTrailing, rootZ, tipZ } = finProfile;
  const finStations = [0, 0.3, 0.65, 1].map(share => {
    const lead = rootLeading + (tipLeading - rootLeading) * share;
    const trail = rootTrailing + (tipTrailing - rootTrailing) * share;
    return { lead: [0, lead, rootZ + (tipZ - rootZ) * share], chord: lead - trail, thickness: 0.11 - 0.02 * share,
      span: [0, 1] };
  });
  const finGeometry = flat(three, loft(three, finStations, { upper: 1, lower: 1 }), {});
  // The fin's texture: the right side on the left half, the left side on the right half, each with u along the chord
  // toward the nose on its own side, so the code reads on both.
  const yMin = Math.min(rootTrailing, tipTrailing);
  const yMax = Math.max(rootLeading, tipLeading);
  const position = finGeometry.getAttribute('position');
  const normal = finGeometry.getAttribute('normal');
  const uvs = new Float32Array(2 * position.count);
  for (let at = 0; at < position.count; at += 3) {
    const right = normal.getX(at) + normal.getX(at + 1) + normal.getX(at + 2) >= 0;
    for (let k = 0; k < 3; k += 1) {
      const u = (position.getY(at + k) - yMin) / (yMax - yMin);
      const v = clamp((position.getZ(at + k) - rootZ) / (tipZ - rootZ), 0, 1);
      uvs[2 * (at + k)] = right ? 0.5 * u : 1 - 0.5 * u;
      uvs[2 * (at + k) + 1] = v;
    }
  }
  finGeometry.setAttribute('uv', new three.Float32BufferAttribute(uvs, 2));
  const shape = {
    // Where the fin's leading and trailing edges are, in its u (0 to 1 of its chord range), at a height v (0 to 1).
    leading: v => (rootLeading + (tipLeading - rootLeading) * v - yMin) / (yMax - yMin),
    trailing: v => (rootTrailing + (tipTrailing - rootTrailing) * v - yMin) / (yMax - yMin),
    chordRangeM: yMax - yMin, heightM: tipZ - rootZ,
  };
  return {
    tailplane, fin: finGeometry, shape, finTop: { y: tipTrailing + 0.1 * (tipLeading - tipTrailing), z: tipZ },
    tailTip: { y: bottom, z: air.axisAt(bottom + 0.01 * L) },
  };
}

// A turbofan nacelle around the y axis, its front at `frontY`: the skin with its intake lip, the dark fan and intake,
// the exhaust cone. Three geometries, merged later per material.
function turbofan(three, { x, z, frontY, lengthM, radius }) {
  const backY = frontY - lengthM;
  const skin = [
    [0.62 * radius, backY + 0.02 * lengthM], [0.72 * radius, backY + 0.08 * lengthM], [0.9 * radius, backY + 0.3 * lengthM],
    [radius, backY + 0.62 * lengthM], [0.99 * radius, frontY - 0.08 * lengthM], [0.95 * radius, frontY - 0.015 * lengthM],
    [0.88 * radius, frontY], [0.82 * radius, frontY - 0.01 * lengthM], [0.8 * radius, frontY - 0.06 * lengthM],
  ];
  const fan = [[0.8 * radius, frontY - 0.06 * lengthM], [0.78 * radius, frontY - 0.13 * lengthM],
    [0.22 * radius, frontY - 0.14 * lengthM], [0.2 * radius, frontY - 0.12 * lengthM], [0.06 * radius, frontY - 0.06 * lengthM],
    [0, frontY - 0.045 * lengthM]];
  const exhaust = [[0, backY - 0.18 * lengthM], [0.18 * radius, backY - 0.12 * lengthM], [0.38 * radius, backY],
    [0.46 * radius, backY + 0.06 * lengthM], [0.6 * radius, backY + 0.05 * lengthM], [0.62 * radius, backY + 0.02 * lengthM]];
  const turned = (rows, reverse) => {
    const ordered = reverse ? [...rows].reverse() : rows;
    const geometry = new three.LatheGeometry(ordered.map(([r, y]) => new three.Vector2(r, y)), SEGMENTS.nacelle);
    geometry.computeVertexNormals();
    geometry.applyMatrix4(translate(three, x, 0, z));
    return flat(three, geometry);
  };
  // A lathe's normal faces outward while its rows run toward +y and forward while they run toward the axis: the skin
  // folds back into the intake, the fan face runs inward to its spinner.
  return { skin: turned(skin, false), dark: turned(fan, false), metal: turned(exhaust, false) };
}

// A turboprop nacelle: long, with its spinner in front and the propeller's blades on a hub that turns.
function turboprop(three, { x, z, frontY, lengthM, radius }) {
  const backY = frontY - lengthM;
  const skin = [[0.05 * radius, backY], [0.45 * radius, backY + 0.12 * lengthM], [0.95 * radius, backY + 0.55 * lengthM],
    [radius, backY + 0.8 * lengthM], [0.78 * radius, frontY - 0.03 * lengthM], [0.55 * radius, frontY]];
  const spinner = [[0.55 * radius, frontY], [0.5 * radius, frontY + 0.05 * lengthM], [0.3 * radius, frontY + 0.11 * lengthM],
    [0, frontY + 0.15 * lengthM]];
  const turned = rows => {
    const geometry = new three.LatheGeometry(rows.map(([r, y]) => new three.Vector2(r, y)), SEGMENTS.nacelle);
    geometry.computeVertexNormals();
    geometry.applyMatrix4(translate(three, x, 0, z));
    return flat(three, geometry);
  };
  return { skin: turned(skin), spinner: turned(spinner), hub: { x, y: frontY + 0.04 * lengthM, z } };
}

// The blades of a propeller around its hub (its own origin): `blades` thin twisted blades of `radius`.
function propellerGeometry(three, { blades, radius }) {
  const parts = [];
  for (let k = 0; k < blades; k += 1) {
    const blade = new three.BoxGeometry(0.06 * radius + 0.12, 0.05, radius * 0.92);
    blade.applyMatrix4(translate(three, 0, 0, radius * 0.5));
    blade.applyMatrix4(new three.Matrix4().makeRotationZ(deg(18)));
    blade.applyMatrix4(new three.Matrix4().makeRotationY((2 * Math.PI * k) / blades));
    parts.push(flat(three, blade));
  }
  return three.mergeGeometries(parts, false);
}

// The gear's proportions, from the type's dimensions (fuselage diameter D and the main wheel's radius r): the lowest a
// leg's top may be (over its wheel's radius: the axle under the surface it hangs from, as a high wing's sponson), the
// shock absorber's body and its chrome piston (the piston's share of the leg below the body), the side stay's and the
// drag brace's radius and where they leave the leg, the hub's disc on each wheel and the axle.
export const GEAR_LOOK = Object.freeze({
  above: 1.4, strut: 0.045, strutMinM: 0.1, noseStrut: 0.75, piston: 0.6, pistonShare: 0.42, brace: 0.42, braceAt: 0.66,
  braceReach: 0.55, hub: 0.58, axle: 0.38, tyreWidth: 0.32, tyreWidthM: 0.1,
});

// The places a leg may move to when it is anchored to the mesh it hangs from (gearAnchor.js: anchorLegs), nearest
// first: its own, then a little fore and aft, then step by step toward `rootX` (the wing's root over the wheel well).
function legCandidates({ x, y, rootX = x, spanY, yAt = () => y }) {
  const offsets = [0, -0.08, 0.08, -0.16, 0.16, -0.25, 0.25];
  const xs = rootX < x ? [0, 0.25, 0.5, 0.75, 1].map(share => x + (rootX - x) * share) : [x];
  return xs.flatMap(at => offsets.map(offset => [at, yAt(at) + offset * spanY]));
}

// The legs of the gear where the type's dimensions put them: the nose leg on the axis, the main legs (the right one;
// mirrored) under the wing or under the fuselage (a high wing), the body gear of a 747 or an A380, each with its
// wheels' radius, its procedural top and what anchorLegs needs to move it under a real mesh.
function gearLegs(spec, air, wing) {
  const { frame, D, L, R, top } = air;
  const wide = isWide(spec);
  const main = clamp((wide ? WHEEL.wide : WHEEL.narrow) * D, WHEEL.minM, WHEEL.maxM);
  const nose = main * WHEEL.nose;
  const legs = [];
  const noseY = top - frame.noseGear * L;
  legs.push({ kind: 'nose', x: 0, y: noseY, top: air.floorAt(noseY) + 0.05 * D, wheel: nose,
    candidates: legCandidates({ x: 0, y: noseY, spanY: 0.25 * L }), above: GEAR_LOOK.above * nose, below: air.axisAt(noseY) });
  if (typeof frame.mainGear === 'number') {
    const x = frame.mainGear * (spec.spanM / 2);
    const yAt = at => wing.leadingAt(at) - 0.62 * wing.chordAt(at);
    const rootX = Math.min(x, R + 0.5 * main + 0.25);
    legs.push({ kind: 'main', x, y: yAt(x), top: wing.undersideAt(x) + 0.05 * D, wheel: main,
      candidates: legCandidates({ x, y: yAt(x), rootX, spanY: wing.chordAt(x), yAt }), above: GEAR_LOOK.above * main,
      below: air.axisAt(yAt(x)) });
  } else {
    const y = -0.04 * L;
    legs.push({ kind: 'main', x: 0.75 * R, y, top: air.floorAt(y) + 0.1 * D, wheel: main,
      candidates: legCandidates({ x: 0.75 * R, y, rootX: 0.45 * R, spanY: 0.25 * L }), above: GEAR_LOOK.above * main,
      below: air.axisAt(y) });
  }
  if (spec.family === 'quadUnderwing') {
    // The body gear of a 747 or an A380, under the fuselage behind the wing gear.
    const y = legs[1].y - 0.06 * L;
    legs.push({ kind: 'body', x: 0.28 * D, y, top: air.floorAt(legs[1].y) + 0.05 * D, wheel: main,
      candidates: legCandidates({ x: 0.28 * D, y, spanY: 0.25 * L }), above: GEAR_LOOK.above * main, below: air.axisAt(y) });
  }
  return { legs, main };
}

// A round strut from point `a` to point `b` (`[x, y, z]` each) of `radius`.
function strut(three, a, b, radius, segments = 10) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = Math.hypot(...d);
  const axis = d.map(value => value / length);
  const ref = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const side = cross(ref, axis);
  const sideLength = Math.hypot(...side);
  const across = side.map(value => value / sideLength);
  const up = cross(across, axis);
  const geometry = new three.CylinderGeometry(radius, radius, length, segments, 1, false);
  const basis = new three.Matrix4().makeBasis(new three.Vector3(...across), new three.Vector3(...axis),
    new three.Vector3(...up));
  basis.setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  geometry.applyMatrix4(basis);
  return flat(three, geometry);
}

// The landing gear: the nose leg with two wheels and the main legs, on bogies for a wide body, each wheel on the
// ground. Modelos 3D v2 (PR 4): given `underside` (gearAnchor.js: a probe of the mesh it hangs from, the type's 3D model
// or the procedural wing and fuselage), each leg's top is anchored to that mesh straight above it, moved toward the
// wing's root where the real wing is not above its own place, and its side stay (the main legs) or drag brace (the
// nose leg) reaches the mesh too. Each leg is a shock absorber's body with its chrome piston below; each wheel has its
// hub's disc. `{ metal, chrome, tyres, mainWheelM, pivotY, legs }`: `legs` where each leg stands (`{ kind, x, y, top,
// underside, anchored }`, the right side's) for the tests.
function gearParts(three, spec, air, wing, code, underside = null) {
  const { D } = air;
  const layout = gearLegs(spec, air, wing);
  const { main } = layout;
  const legs = underside === null ? layout.legs.map(leg => ({ ...leg, anchored: false }))
    : anchorLegs(layout.legs, underside);
  const strutRadius = Math.max(GEAR_LOOK.strutMinM, GEAR_LOOK.strut * D);
  // The braces' upper ends: inboard of a main leg (toward the fuselage), ahead of the nose leg; on the mesh when there
  // is one, else at the leg's own top.
  const braces = legs.map(leg => {
    const h = leg.top - leg.wheel;
    const at = leg.wheel + GEAR_LOOK.braceAt * h;
    const reach = clamp(GEAR_LOOK.braceReach * h, 0.3, leg.kind === 'nose' ? 0.05 * air.L : Math.max(0.3, 0.6 * leg.x));
    const end = leg.kind === 'nose' ? [leg.x, leg.y + reach] : [leg.x - reach, leg.y];
    return { from: at, end, top: leg.top };
  });
  if (underside !== null) {
    const found = underside(braces.map(brace => ({ x: brace.end[0], y: brace.end[1], above: brace.from + 0.05 })));
    braces.forEach((brace, at) => {
      if (found[at] !== null && found[at] <= brace.top + 0.5) brace.top = found[at] + GEAR_TOP_INSET_M;
    });
  }
  const metal = [];
  const chrome = [];
  const tyres = [];
  const wheel = (x, y, radius) => {
    const width = GEAR_LOOK.tyreWidth * radius + GEAR_LOOK.tyreWidthM;
    tyres.push(cylinder(three, { radius, length: width, x, y, z: radius, axis: 'x', segments: SEGMENTS.wheel }));
    metal.push(cylinder(three, { radius: GEAR_LOOK.hub * radius, length: width + 0.03, x, y, z: radius, axis: 'x',
      segments: SEGMENTS.wheel }));
  };
  const wheels = mainWheelsOf(code, spec);
  legs.forEach((leg, at) => {
    const isNose = leg.kind === 'nose';
    const radius = isNose ? GEAR_LOOK.noseStrut * strutRadius : strutRadius;
    const rows = isNose ? 1 : wheels / 2;
    const pitch = 2.3 * main;
    const brace = braces[at];
    for (const side of isNose ? [1] : [-1, 1]) {
      const x = side * leg.x;
      const r = leg.wheel;
      const h = leg.top - r;
      const split = r + GEAR_LOOK.pistonShare * h;
      // The shock absorber's body from the top, its chrome piston down to the axle (or the bogie's beam).
      metal.push(cylinder(three, { radius, length: leg.top - split, x, y: leg.y, z: (leg.top + split) / 2, axis: 'z',
        segments: 12 }));
      chrome.push(cylinder(three, { radius: GEAR_LOOK.piston * radius, length: split + 0.08 - r, x, y: leg.y,
        z: (split + 0.08 + r) / 2, axis: 'z', segments: 12 }));
      // Its side stay (a main leg, toward the fuselage) or its drag brace (the nose leg, forward).
      const endX = isNose ? brace.end[0] : side * brace.end[0];
      metal.push(strut(three, [x, leg.y, brace.from], [endX, brace.end[1], brace.top], GEAR_LOOK.brace * radius, 8));
      // The wheels, on an axle; a bogie's beam under a wide body's leg.
      const across = isNose ? 0.045 * D + 0.1 : 0.28 * main + 0.12;
      for (let row = 0; row < rows; row += 1) {
        const y = leg.y + (row - (rows - 1) / 2) * pitch;
        for (const way of [-1, 1]) wheel(x + way * across, y, r);
        metal.push(cylinder(three, { radius: GEAR_LOOK.axle * radius, length: 2 * across, x, y, z: r, axis: 'x',
          segments: 8 }));
      }
      if (rows > 1) {
        metal.push(box(three, { width: 0.12, depth: (rows - 1) * pitch + 0.3, height: 0.14, x, y: leg.y, z: main }));
      }
    }
  });
  const mainLeg = legs.find(leg => leg.kind === 'main');
  return {
    metal: three.mergeGeometries(metal, false), chrome: three.mergeGeometries(chrome, false),
    tyres: three.mergeGeometries(tyres, false), mainWheelM: main, pivotY: mainLeg.y,
    legs: legs.map(({ kind, x, y, top, underside: under = null, anchored }) => ({ kind, x, y, top, underside: under,
      anchored })),
  };
}

/**
 * The landing gear of a type on its own (PR M5), for a 3D model that has none (public/models/aircraft/manifest.json:
 * the entry's `gear: "app"`): `{ metal, chrome, tyres, mainWheelM, pivotY, legs }`, the legs and their hubs, their
 * pistons and the tyres as three geometries in the models' frame, the wheels on the ground at z = 0, sized and placed
 * from the type's dimensions as the detailed model's own gear; null for a family without a tube (helicopters, light
 * singles, the dart). Modelos 3D v2 (PR 4): `underside` (gearAnchor.js: createUndersideProbe of the model) anchors each
 * leg to the model's own wing or belly (gearParts).
 */
export function buildGearGeometry(three, spec, code = null, { underside = null } = {}) {
  if (!(spec?.lengthM > 0) || !(spec?.spanM > 0) || !(spec?.fuselageDiaM > 0)) return null;
  if (!Object.hasOwn(TUBE_FRAMES, spec.family) || spec.family === 'pistonSingle') return null;
  const air = airframeOf(spec);
  const wing = wingParts(three, spec, air, code);
  const gear = gearParts(three, spec, air, wing, code, underside);
  wing.geometry.dispose();
  return gear;
}

// --------------------------------------------------------------------------------------------------------- textures

const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';

function roundedRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

/**
 * Paints a fuselage texture (FUSELAGE_TEXTURE): the right side on the upper half, the left side on the lower half,
 * each from the crown (its top row) to the belly; along the body toward the nose on the right side and toward the tail
 * on the left. The livery's body and belly colours, its cheatlines, the cabin windows and the doors, the cockpit
 * windows, the airline's name and the registration near the tail. Pure drawing on the given 2D context. Modelos 3D
 * v2 (PR 3): with its type's `cabin` (aircraft/cabinLayouts.js) the windows, doors, exits, hold doors and joints are
 * the table's (paintCabin), as the models' shader paints them; without one, the generic ones of before.
 */
export function paintFuselage(context, { width, height, livery, registration = null, spec, wingRootAlong = 0.6,
  cabin = null }) {
  const panel = height / 2;
  const L = spec.lengthM;
  const R = spec.fuselageDiaM / 2;
  // Metres per pixel along the body and around it (the side of the half circumference).
  const along = L / width;
  const around = (Math.PI * R * SECTION_TALL) / panel;
  // A height on the side (−1 belly to 1 crown, the cosine of the angle around the body) as a row of the panel.
  const rowOf = c => ((1 - c) / 2) * panel;
  const name = liveryName(livery);
  // Modelos 3D v2 (PR 3): the registration as the models paint it (registrationAtlas.js), where its type's table puts
  // it (cabinLayouts.js), else near the tail as before.
  const letters = normalizeRegistration(registration);
  const place = cabin?.registration ?? null;
  for (const right of [true, false]) {
    const offset = right ? 0 : panel;
    const xOf = a => (right ? a : 1 - a) * width;
    context.save();
    context.beginPath();
    context.rect(0, offset, width, panel);
    context.clip();
    context.fillStyle = livery.fuselage;
    context.fillRect(0, offset, width, panel);
    context.fillStyle = livery.belly;
    context.fillRect(0, offset + rowOf(-0.22), width, panel - rowOf(-0.22));
    if (livery.cheatline) {
      context.fillStyle = livery.cheatline;
      context.fillRect(0, offset + rowOf(-0.05), width, rowOf(-0.2) - rowOf(-0.05));
    }
    if (livery.cheatline2) {
      context.fillStyle = livery.cheatline2;
      context.fillRect(0, offset + rowOf(-0.22), width, rowOf(-0.34) - rowOf(-0.22));
    }
    if (cabin) paintCabin(context, { cabin, right, offset, xOf, rowOf, panel, width, spec });
    else paintGenericCabin(context, { width, offset, xOf, rowOf, along, around, wingRootAlong });
    // The cockpit windows: four dark panes over the nose, the front pair raked.
    context.fillStyle = '#141a21';
    const paneTop = offset + rowOf(0.66);
    const paneBottom = offset + rowOf(0.38);
    const panes = [[0.944, 0.954], [0.932, 0.942], [0.92, 0.93]];
    for (const [from, to] of panes) {
      context.beginPath();
      context.moveTo(xOf(from), paneBottom);
      context.lineTo(xOf(to), paneBottom);
      context.lineTo(xOf(to - 0.002), paneTop);
      context.lineTo(xOf(from + 0.002), paneTop);
      context.closePath();
      context.fill();
    }
    // The airline's name above the windows, ahead of the wing, set in our own type: compensated for the texture's
    // metres per pixel so the letters keep their shape on the body.
    if (name !== '') {
      const letterM = Math.min(1.8, 0.42 * spec.fuselageDiaM);
      const rows = letterM / around;
      context.save();
      context.translate(xOf(0.47), offset + rowOf(0.6));
      context.scale(around / along, 1);
      context.font = `800 ${Math.round(rows)}px ${FONT}`;
      context.textBaseline = 'middle';
      context.textAlign = right ? 'left' : 'right';
      context.fillStyle = livery.text;
      // On the left side the name still runs from 0.47 of the body toward the nose: drawn from its right end.
      context.fillText(name, 0, 0);
      context.restore();
    }
    if (letters !== null) paintRegistration(context, { letters, place, right, offset, xOf, rowOf, panel, along, spec, livery });
    context.restore();
  }
}

/** Where the registration stands on a fuselage texture without a table's place: shares of the length and height. */
export const GENERIC_REGISTRATION = Object.freeze({ along: 0.1, c: 0.36, heightM: 0.42 });

// The colour of the livery's paint at a height on the side (`c`, −1 belly to 1 crown), as paintFuselage lays it.
function paintAt(livery, c) {
  if (c < -0.22) return c > -0.34 && livery.cheatline2 ? livery.cheatline2 : livery.belly ?? livery.fuselage;
  if (c > -0.2 && c < -0.05 && livery.cheatline) return livery.cheatline;
  return livery.fuselage;
}

/**
 * Paints the registration on a side of the fuselage texture: its capitals `place.heightM` high along the skin (the
 * table's, else GENERIC_REGISTRATION; the rows are the cosine of the angle around the body, so a metre of skin at a
 * height `c` is `√(1 − c²) · panel / (2 · tall)` rows, as paintCabin measures its windows) and as wide as they would be
 * in metres, centred `place.fromTailM` from the tail at `place.centreAboveAxisM` over the axis, in the models'
 * condensed sans and in their ink for the paint under it (registrationAtlas.js: registrationInkOn). The canvas
 * is never flipped: each side's panel already runs so that text written left to right reads so from outside, as the
 * airline's name does.
 */
function paintRegistration(context, { letters, place, right, offset, xOf, rowOf, panel, along, spec, livery }) {
  const tall = (SECTION_TALL * spec.fuselageDiaM) / 2;
  const c = place ? Math.min(0.99, Math.max(-0.99, place.centreAboveAxisM / tall)) : GENERIC_REGISTRATION.c;
  const a = place ? place.fromTailM / spec.lengthM : GENERIC_REGISTRATION.along;
  const heightM = place?.heightM ?? GENERIC_REGISTRATION.heightM;
  // The letters' height in rows where they stand (the slope of the cosine rows there), and the metres of a row there.
  const caps = (heightM * Math.sqrt(1 - c * c) * panel) / (2 * tall);
  const rowM = heightM / caps;
  context.save();
  context.translate(xOf(a), offset + rowOf(c) + caps / 2);
  context.scale(rowM / along, 1);
  context.font = `600 ${Math.round(caps / 0.72)}px ${REGISTRATION_FONT}`;
  if ('fontStretch' in context) context.fontStretch = 'condensed';
  context.textBaseline = 'alphabetic';
  context.textAlign = 'center';
  context.fillStyle = registrationInkOn(paintAt(livery, c));
  // No wider than the atlas's cell would be on the models (its width in rows, here where a row is `rowM` metres).
  context.fillText(letters, 0, 0, (REGISTRATION_ATLAS.cellWidth / REGISTRATION_ATLAS.cellHeight)
    * (caps / REGISTRATION_ATLAS.letterShare));
  context.restore();
}

// Without a cabin of the table (aircraft/cabinLayouts.js): cabin windows about 0.25 m × 0.36 m every 0.53 m, from
// behind the forward door to before the aft one, and two doors and two exits, as before.
function paintGenericCabin(context, { width, offset, xOf, rowOf, along, around, wingRootAlong }) {
  const windowRow = offset + rowOf(0.3);
  const windowH = 0.36 / around;
  const windowW = 0.25 / along;
  const pitch = 0.53 / along;
  context.fillStyle = '#1b222b';
  const doors = [0.875, 0.115];
  const exits = [wingRootAlong - 0.07, wingRootAlong - 0.03];
  for (let a = 0.15; a < 0.86; a += pitch / width) {
    if (doors.some(door => Math.abs(a - door) < 0.025) || exits.some(exit => Math.abs(a - exit) < 0.01)) continue;
    roundedRect(context, xOf(a) - windowW / 2, windowRow - windowH / 2, windowW, windowH, windowW * 0.45);
    context.fill();
  }
  // Doors and over-wing exits: outlines.
  context.strokeStyle = 'rgba(30, 38, 48, 0.55)';
  context.lineWidth = 2;
  for (const door of doors) {
    const w = 0.82 / along;
    const h = 1.85 / around;
    roundedRect(context, xOf(door) - w / 2, offset + rowOf(0.48), w, h, w * 0.12);
    context.stroke();
  }
  for (const exit of exits) {
    const w = 0.5 / along;
    const h = 0.95 / around;
    roundedRect(context, xOf(exit) - w / 2, offset + rowOf(0.42), w, h, w * 0.15);
    context.stroke();
  }
}

/**
 * Paints a side's cabin of the table (aircraft/cabinLayouts.js) on the fuselage texture: soft panel joints, the
 * windows of windowRuns as dark rounded panes, the doors' and exits' seams with their windows (none on a hold door),
 * at the stations and heights of the table (a height above the axis is the cosine row of the texture; a size along the
 * skin shrinks by the slope there). The look of the models' shader (cabinPaint.js: CABIN_LOOK).
 */
function paintCabin(context, { cabin, right, offset, xOf, rowOf, panel, width, spec }) {
  const side = right ? 'R' : 'L';
  const L = spec.lengthM;
  const tall = (SECTION_TALL * spec.fuselageDiaM) / 2;
  const cOf = h => Math.min(0.99, Math.max(-0.99, h / tall));
  const yOf = h => offset + rowOf(cOf(h));
  // Half a size along the skin at a height, in rows; along the body, in columns.
  const rowsOf = (h, halfM) => (((halfM * Math.sqrt(1 - cOf(h) ** 2)) / tall) * panel) / 2;
  const columnsOf = halfM => (halfM * width) / L;
  const xAt = station => xOf(1 - station / L);
  const doors = doorsOnSide(cabin, side);
  const rows = windowRuns(cabin, side);
  const pane = (x, y, hw, hh) => {
    // Corners as the shader's (cabinPaint.js: a share of the smaller half size).
    roundedRect(context, x - hw, y - hh, 2 * hw, 2 * hh, CABIN_LOOK.windowCorner * Math.min(hw, hh));
    context.fill();
  };
  // The joints, under everything: a ring every few frames between two windows, laps above and under the windows.
  const first = rows[0]?.runs[0];
  if (first) {
    const row = rows[0];
    const pitch = row.pitchM * CABIN_LOOK.jointFrames;
    const last = Math.max(...rows.flatMap(item => item.runs.map(run => run.toNoseM)));
    context.strokeStyle = `rgba(0, 0, 0, ${CABIN_LOOK.jointDark})`;
    context.lineWidth = 1;
    context.beginPath();
    for (let station = first.fromNoseM + row.pitchM / 2; station < last; station += pitch) {
      if (doors.some(door => Math.abs(station - door.fromNoseM) < door.widthM / 2 + CABIN_LOOK.seamM)) continue;
      context.moveTo(xAt(station), offset);
      context.lineTo(xAt(station), offset + panel);
    }
    for (const h of [row.centreAboveAxisM + row.heightM / 2 + CABIN_LOOK.beltGapM,
      row.centreAboveAxisM - row.heightM / 2 - CABIN_LOOK.beltGapM, CABIN_LOOK.lowerLapC * tall]) {
      context.moveTo(xAt(first.fromNoseM - CABIN_LOOK.jointMarginM), yOf(h));
      context.lineTo(xAt(last + CABIN_LOOK.jointMarginM), yOf(h));
    }
    context.stroke();
  }
  context.fillStyle = CABIN_LOOK.glass;
  for (const row of rows) {
    const y = yOf(row.centreAboveAxisM);
    const hw = columnsOf(row.widthM / 2);
    const hh = rowsOf(row.centreAboveAxisM, row.heightM / 2);
    for (const run of row.runs) {
      for (let k = 0; k < run.count; k += 1) pane(xAt(run.fromNoseM + k * row.pitchM), y, hw, hh);
    }
  }
  context.strokeStyle = `rgba(20, 26, 34, ${CABIN_LOOK.seamDark})`;
  context.lineWidth = Math.max(1.5, columnsOf(CABIN_LOOK.seamM));
  for (const door of doors) {
    const x = xAt(door.fromNoseM);
    const y = yOf(door.centreAboveAxisM);
    const hw = columnsOf(door.widthM / 2);
    const hh = rowsOf(door.centreAboveAxisM, door.heightM / 2);
    roundedRect(context, x - hw, y - hh, 2 * hw, 2 * hh, CABIN_LOOK.doorCorner * Math.min(hw, hh));
    context.stroke();
    if (door.kind === 'cargo') continue;
    const overwing = door.kind === 'overwing';
    const [wx, wy] = overwing ? CABIN_LOOK.overwingWindow : CABIN_LOOK.doorWindow;
    const centre = door.centreAboveAxisM + (overwing ? 0 : (CABIN_LOOK.doorWindowRise * door.heightM) / 2);
    pane(x, yOf(centre), columnsOf(wx), rowsOf(centre, wy));
  }
}

/**
 * Paints a fin texture (TAIL_TEXTURE): the right side on the left half and the left side on the right half, each with
 * u along the chord toward the nose of its side and v up the fin: the livery's fin colour, its accent swept across the
 * lower trailing corner and the airline's IATA code (or the owner's licensed logo, `logo`) at the fin's middle.
 */
export function paintTail(context, { width, height, livery, shape, logo = null }) {
  const half = width / 2;
  const sx = shape.chordRangeM / half;
  const sy = shape.heightM / height;
  for (const right of [true, false]) {
    const x0 = right ? 0 : half;
    const xOf = u => (right ? u : 1 - u) * half + x0;
    const yOf = v => (1 - v) * height;
    context.save();
    context.beginPath();
    context.rect(x0, 0, half, height);
    context.clip();
    context.fillStyle = livery.tail;
    context.fillRect(x0, 0, half, height);
    if (livery.tailAccent) {
      context.fillStyle = livery.tailAccent;
      context.beginPath();
      context.moveTo(xOf(shape.trailing(0) - 0.05), yOf(0));
      context.lineTo(xOf(shape.leading(0) * 0.55 + shape.trailing(0) * 0.45), yOf(0));
      context.lineTo(xOf(shape.trailing(0.55) + 0.02), yOf(0.55));
      context.lineTo(xOf(shape.trailing(0.55) - 0.05), yOf(0.55));
      context.closePath();
      context.fill();
    }
    const v = 0.55;
    const middle = (shape.leading(v) + shape.trailing(v)) / 2;
    if (logo) {
      const size = 0.42 * shape.heightM;
      const w = size / sx;
      const h = size / sy;
      context.drawImage(logo, xOf(middle) - w / 2, yOf(v) - h / 2, w, h);
    } else if (livery.iata) {
      const letterM = 0.3 * shape.heightM;
      context.save();
      context.translate(xOf(middle), yOf(v));
      context.scale(sy / sx, 1);
      context.font = `800 ${Math.round(letterM / sy)}px ${FONT}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = livery.tailText;
      context.fillText(livery.iata, 0, 0);
      context.restore();
    }
    context.restore();
  }
}

function canvasTexture(three, createCanvas, { width, height }, paint) {
  const canvas = typeof createCanvas === 'function' ? createCanvas(width, height) : null;
  const context = canvas?.getContext?.('2d') ?? null;
  if (!canvas || !context) return null;
  paint(context);
  const texture = new three.CanvasTexture(canvas);
  texture.colorSpace = three.SRGBColorSpace;
  texture.anisotropy = 2;
  return { texture, canvas, context };
}

// ------------------------------------------------------------------------------------------------------------ lights

const LIGHT_COLOURS = Object.freeze({ red: '#ff2a1f', green: '#1fff5a', white: '#ffffff', beacon: '#ff3b2e' });

/**
 * SEG-12 (QA-SEGUIR3D, 2026-11-29): how large the lights look. A lamp is a sphere of `lightRadius` metres and its halo
 * `haloFactor` times that, at `haloOpacity` by day or by night (it was 5 times, at 0.28 and 0.5: a white ball some 90 px
 * across over the tail cone in «Muy cerca»). Close to the camera both shrink so a lamp never looks wider than
 * `lampAngleRad` and its halo than `haloAngleRad` (radius over distance: some 5 and 12 px at 1440 × 900), a point of
 * light and not a sphere; from farther they keep their size in metres.
 */
export const LIGHT_LOOK = Object.freeze({
  haloFactor: 2.5,
  haloOpacity: Object.freeze({ day: 0.2, night: 0.35 }),
  lampAngleRad: 0.0035,
  haloAngleRad: 0.009,
});

/**
 * The scales of a lamp of `lightRadius` metres and of its halo seen from `distanceM` metres (in the model's own metres),
 * `{ lamp, halo }`, each at most 1; both 1 when the distance is unknown.
 */
export function lightScales(distanceM, lightRadius) {
  if (!(distanceM > 0) || !(lightRadius > 0) || !Number.isFinite(distanceM)) return { lamp: 1, halo: 1 };
  return {
    lamp: Math.min(1, (distanceM * LIGHT_LOOK.lampAngleRad) / lightRadius),
    halo: Math.min(1, (distanceM * LIGHT_LOOK.haloAngleRad) / (lightRadius * LIGHT_LOOK.haloFactor)),
  };
}

/** Whether a beacon flashes at `timeMs` (the bottom one half a period after the top one). */
export function beaconOn(timeMs, phase = 0) {
  const t = (((timeMs + phase * BLINK.beaconPeriodMs) % BLINK.beaconPeriodMs) + BLINK.beaconPeriodMs) % BLINK.beaconPeriodMs;
  return t < BLINK.beaconOnMs;
}

/** Whether the strobes flash at `timeMs` (twice in each period). */
export function strobeOn(timeMs) {
  const t = ((timeMs % BLINK.strobePeriodMs) + BLINK.strobePeriodMs) % BLINK.strobePeriodMs;
  return BLINK.strobeFlashes.some(([from, to]) => t >= from && t < to);
}

/** How long until the next blink starts or ends after `timeMs`, for the lights that are on: Infinity for none. */
export function nextBlinkInMs(timeMs, { beacon = false, strobes = false } = {}) {
  const changes = [];
  if (beacon) {
    for (const phase of [0, 0.5]) {
      const t = (((timeMs + phase * BLINK.beaconPeriodMs) % BLINK.beaconPeriodMs) + BLINK.beaconPeriodMs) % BLINK.beaconPeriodMs;
      changes.push(t < BLINK.beaconOnMs ? BLINK.beaconOnMs - t : BLINK.beaconPeriodMs - t);
    }
  }
  if (strobes) {
    const t = ((timeMs % BLINK.strobePeriodMs) + BLINK.strobePeriodMs) % BLINK.strobePeriodMs;
    const edges = [...BLINK.strobeFlashes.flat(), BLINK.strobePeriodMs].filter(edge => edge > t);
    changes.push(Math.min(...edges) - t);
  }
  return changes.length === 0 ? Infinity : Math.max(1, Math.min(...changes));
}

// ------------------------------------------------------------------------------------------------------------- model

/**
 * The key of a detailed aircraft's plain material in a cache of shared materials (buildDetailedAircraft: `materials`):
 * its kind and its options, the same for the same part of the same livery, whatever the aircraft.
 */
export function detailMaterialKey(options, basic = false) {
  const entries = Object.entries(options ?? {}).sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
  return `detail:${basic ? 'basic' : 'standard'}:${JSON.stringify(entries)}`;
}

/**
 * The detailed model of one aircraft: `{ object, gear, lights, propellers, pivot, triangles, drawCalls, textured,
 * setState, refreshLogo, dispose }`.
 * - `spec` from aircraft/types.js, `code` its designator (its wingtip, wheels and propeller blades), `livery` from
 *   aircraft/liveries.js, `registration` painted near the tail, `createCanvas(width, height)` the canvases of the
 *   textures (without one the model wears the livery's colours), `logo` a loaded image for the fin, `night` for brighter
 *   light halos.
 * - `object` is a three Group in the frame of the instanced models; `gear` the landing gear's group; `pivot` `{ y, z }`
 *   where the model pitches (over its main wheels) and banks (its fuselage axis).
 * - `setState({ gearDown, lights: { beacon, strobes }, timeMs, propellerRpm, viewDistanceM })` shows or hides the gear,
 *   blinks the lights at `timeMs`, turns the propellers and, SEG-12, shrinks the lamps and their halos seen from
 *   `viewDistanceM` metres (lightScales), or, given `viewEye` (the eye `[x, y, z]` in the model's own frame and metres),
 *   each lamp and halo for its own distance to that eye.
 * - PR M5: `airframe` `{ meshes, gear, setState, dispose, refreshLogo }` (aircraft/modelAircraft.js) is the type's 3D
 *   model in its livery, drawn instead of the procedural airframe, without propellers of code; the lights stay the
 *   app's own, and the gear too unless the model has its own (`gear` 'model', PR 4: then setState drives it).
 * - HOTFIX-3D: `materials(key, make)` answers the shared material of a key (detailMaterialKey), made by `make()` the
 *   first time: the materials without a texture of their own come from it and dispose() leaves them to their cache.
 * A family without a tube (helicopters, light singles, the dart) is its instanced model in the livery's colour; PR 6:
 * or its 3D model, given one (`airframe`), with its own gear and lights and none of the app's.
 */
export function buildDetailedAircraft(three, spec, {
  code = null, livery, registration = null, createCanvas = null, logo = null, night = false, airframe = null,
  materials = null,
} = {}) {
  if (!(spec?.lengthM > 0) || !(spec?.spanM > 0) || !(spec?.fuselageDiaM > 0)) {
    throw new RangeError('A detailed aircraft needs the dimensions of its type');
  }
  const object = new three.Group();
  object.name = 'detailed-aircraft';
  const geometries = [];
  const owned = [];
  const textures = [];
  // A material without a texture of its own comes from the caller's cache when it gives one (`materials`), so a
  // detailed aircraft built again (another aircraft followed, its L2 model loaded) makes no new material and three keeps
  // its programs; a textured one (the painted fuselage and fin) is its own, freed with the model.
  // Modelos 3D v2: nothing of the procedural aircraft is tone mapped. Its lights and their halos (the basic materials)
  // keep their exact colours; its PBR parts keep their look of before, as they reflect no sky (only the models'
  // materials do, liveryMaterial.js: createModelMaterial) and Neutral's toe alone would darken their dark paints (up to
  // 9 in CIEDE2000).
  const material = (options, { basic = false } = {}) => {
    const make = () => (basic ? new three.MeshBasicMaterial({ ...options, toneMapped: false })
      : new three.MeshStandardMaterial({ ...options, toneMapped: false }));
    if (typeof materials === 'function' && options.map == null) return materials(detailMaterialKey(options, basic), make);
    const made = make();
    owned.push(made);
    return made;
  };
  const add = (parent, geometry, mat, name) => {
    geometries.push(geometry);
    const mesh = new three.Mesh(geometry, mat);
    mesh.name = name;
    mesh.matrixAutoUpdate = true;
    mesh.frustumCulled = false;
    parent.add(mesh);
    return mesh;
  };
  const gear = new three.Group();
  gear.name = 'gear';
  const lights = { nav: [], beacons: [], strobes: [], halos: [] };
  let lampRadiusM = 0;
  const propellers = [];

  if (!Object.hasOwn(TUBE_FRAMES, spec.family) || spec.family === 'pistonSingle') {
    // Modelos 3D v2 (PR 6): a type of such a family with a 3D model (the Cessna 172, the H125, the H135) draws that
    // model, its own gear and its own lights (the layer's flares), as a tube does; never the procedural one with the
    // model left unseen. Without a model, its instanced model in the livery's colour.
    if (airframe !== null) {
      for (const mesh of airframe.meshes) {
        mesh.frustumCulled = false;
        object.add(mesh);
      }
      object.add(gear);
      return finish();
    }
    add(object, buildAircraftGeometry(three, spec), material({ color: livery.fuselage, roughness: 0.5, metalness: 0.1 }),
      'airframe');
    return finish();
  }

  const air = airframeOf(spec);
  const wing = wingParts(three, spec, air, code);
  const tail = tailParts(three, spec, air);
  // Modelos 3D v2 (PR 4): the gear hangs from the airframe drawn, measured on its mesh (gearAnchor.js): the model's
  // (airframe.underside) or the procedural wing and fuselage; a model with its own gear needs none.
  const fuselage = airframe === null ? fuselageGeometry(three, spec, air) : null;
  const underside = airframe !== null ? airframe.underside ?? null : createUndersideProbe([
    { position: wing.geometry.getAttribute('position') }, { position: fuselage.getAttribute('position') }]);
  const gearGeometry = airframe?.gear === 'model'
    ? { pivotY: gearLegs(spec, air, wing).legs.find(leg => leg.kind === 'main').y, metal: null }
    : gearParts(three, spec, air, wing, code, underside);

  if (airframe !== null) {
    // PR M5: the type's 3D model (aircraft/modelAircraft.js) instead of the procedural airframe, and no code-made
    // propellers: a model draws its own (Modelos 3D v2). The lights stay the app's own, placed from the type's
    // dimensions as the model is, and so does the gear unless the model has its own (PR 4: its entry's gear "model").
    for (const part of [wing.geometry, tail.fin, tail.tailplane]) part.dispose();
    for (const mesh of airframe.meshes) {
      mesh.frustumCulled = false;
      object.add(mesh);
    }
    // PR 4: a model that places its own lights (asset.extras.occ.lights) shows those (the layer's flares,
    // aircraftLights.js); the lamps estimated here from the type's dimensions stay for the models without them.
    addGearAndLights({ withGear: airframe.gear !== 'model', withLights: !(airframe.lights?.length > 0) });
    return finish({ air, gearGeometry, engineCount: (nacelles(spec) ?? []).length * 2, refresh: null });
  }

  // The fuselage and the fin wear their painted textures; without a canvas, the livery's colours.
  const wingRootAlong = (wingPlanform(spec)[0][1] - air.bottom) / air.L;
  const body = canvasTexture(three, createCanvas, FUSELAGE_TEXTURE, context => paintFuselage(context, {
    ...FUSELAGE_TEXTURE, livery, registration, spec, wingRootAlong, cabin: cabinLayoutFor(code),
  }));
  const fin = canvasTexture(three, createCanvas, TAIL_TEXTURE, context => paintTail(context, {
    ...TAIL_TEXTURE, livery, shape: tail.shape, logo,
  }));
  if (body) textures.push(body.texture);
  if (fin) textures.push(fin.texture);
  // The fuselage and the fin are closed: their back faces never show. The wings, the tailplane and the nacelles are
  // open where they meet the fuselage or fold into their intakes: both sides.
  const paint = { roughness: 0.38, metalness: 0.08 };
  add(object, fuselage,
    material(body ? { ...paint, map: body.texture } : { ...paint, color: livery.fuselage }), 'fuselage');
  add(object, tail.fin, material(fin ? { ...paint, map: fin.texture } : { ...paint, color: livery.tail }), 'fin');
  const wingMaterial = material({ color: livery.wing, roughness: 0.5, metalness: 0.18, side: three.DoubleSide });
  const wingGeometry = wing.geometry;
  add(object, three.mergeGeometries([wingGeometry, mirrored(three, wingGeometry)], false), wingMaterial, 'wing');
  add(object, tail.tailplane, wingMaterial, 'tailplane');

  // The engines.
  const engineSkins = [];
  const darks = [];
  const metals = [];
  const pylons = [];
  const spinners = [];
  const isProp = spec.family === 'turbopropHigh' || spec.family === 'turbopropLow';
  let engineCount = 0;
  for (const nacelle of nacelles(spec)) {
    const radius = nacelle.diameterM / 2;
    const lengthM = (nacelle.frontY - nacelle.backY) * (isProp ? 1 : 1.05);
    let z;
    if (nacelle.mount === 'rear') {
      const middle = (nacelle.frontY + nacelle.backY) / 2;
      z = air.axisAt(middle) + 0.3 * air.width(middle);
    } else if (isProp) {
      z = spec.family === 'turbopropHigh' ? wing.undersideAt(nacelle.x) - 0.15 * nacelle.diameterM
        : wing.undersideAt(nacelle.x) + 0.35 * nacelle.diameterM;
    } else {
      z = Math.max(wing.undersideAt(nacelle.x) - 0.55 * nacelle.diameterM, radius + 0.42);
    }
    for (const side of [1, -1]) {
      const x = side * nacelle.x;
      engineCount += 1;
      if (isProp) {
        const made = turboprop(three, { x, z, frontY: nacelle.frontY, lengthM, radius });
        engineSkins.push(made.skin);
        spinners.push(made.spinner);
        const blades = PROPELLER_BLADES[code] ?? 4;
        const discRadius = 0.145 * spec.spanM / 2;
        const propeller = new three.Mesh(propellerGeometry(three, { blades, radius: discRadius }),
          owned.find(item => item.name === 'propeller') ?? Object.assign(material({ color: '#22262b', roughness: 0.6,
            metalness: 0.3 }), { name: 'propeller' }));
        geometries.push(propeller.geometry);
        propeller.position.set(made.hub.x, made.hub.y, made.hub.z);
        propeller.frustumCulled = false;
        propeller.name = 'propeller';
        object.add(propeller);
        propellers.push({ mesh: propeller, direction: side });
      } else {
        const made = turbofan(three, { x, z, frontY: nacelle.frontY, lengthM, radius });
        engineSkins.push(made.skin);
        darks.push(made.dark);
        metals.push(made.metal);
      }
      if (nacelle.mount === 'rear') {
        const middle = (nacelle.frontY + nacelle.backY) / 2;
        const inner = side * 0.6 * air.width(middle);
        const outer = x - side * 0.4 * radius;
        pylons.push(box(three, { width: Math.abs(outer - inner), depth: 0.45 * lengthM, height: 0.35 * radius,
          x: (inner + outer) / 2, y: middle, z }));
      } else if (!isProp) {
        const pylonTop = wing.undersideAt(nacelle.x) + 0.1;
        const pylonBottom = z + 0.75 * radius;
        pylons.push(box(three, { width: Math.max(0.18, 0.1 * nacelle.diameterM), depth: 0.7 * lengthM,
          height: Math.max(0.2, pylonTop - pylonBottom), x, y: nacelle.frontY - 0.55 * lengthM,
          z: (pylonTop + pylonBottom) / 2 }));
      }
    }
  }
  const engineMaterial = material({ color: livery.engine, roughness: 0.35, metalness: 0.2, side: three.DoubleSide });
  if (engineSkins.length) add(object, three.mergeGeometries(engineSkins, false), engineMaterial, 'nacelle');
  if (spinners.length) add(object, three.mergeGeometries(spinners, false), material({ color: '#d9dce0', roughness: 0.4,
    metalness: 0.3 }), 'spinner');
  if (darks.length) add(object, three.mergeGeometries(darks, false), material({ color: '#15181c', roughness: 0.7,
    metalness: 0.4 }), 'fan');
  if (metals.length) add(object, three.mergeGeometries(metals, false), material({ color: '#6c7178', roughness: 0.45,
    metalness: 0.7 }), 'exhaust');
  if (pylons.length) add(object, three.mergeGeometries(pylons, false), wingMaterial, 'pylon');

  addGearAndLights();
  return finish({ air, gearGeometry, engineCount, refresh: { fin, tail, livery } });

  function addGearAndLights({ withGear = true, withLights = true } = {}) {
    // The gear.
    if (withGear && gearGeometry.metal !== null) {
      add(gear, gearGeometry.metal, material({ color: '#8a9099', roughness: 0.45, metalness: 0.6 }), 'gear');
      add(gear, gearGeometry.chrome, material({ color: '#c9ced4', roughness: 0.18, metalness: 0.95 }), 'gear-piston');
      add(gear, gearGeometry.tyres, material({ color: '#141414', roughness: 0.9, metalness: 0 }), 'tyres');
    } else if (gearGeometry.metal !== null) {
      for (const part of [gearGeometry.metal, gearGeometry.chrome, gearGeometry.tyres]) part.dispose();
    }
    object.add(gear);
    if (!withLights) return;

    // The lights: steady red and green at the wingtips and white at the tail, red beacons on the crown and the belly,
    // white strobes at the wingtips and the tail; each with a faint halo while it shines (LIGHT_LOOK), but for the tail
    // strobe, 0.15 m from the tail light, whose halo would stack on the light's (SEG-12).
    const lightRadius = Math.max(0.12, 0.04 * air.D);
    lampRadiusM = lightRadius;
    const sphere = new three.SphereGeometry(lightRadius, 10, 8);
    const halo = new three.SphereGeometry(lightRadius * LIGHT_LOOK.haloFactor, 12, 10);
    geometries.push(sphere, halo);
    const lamp = (colour, [x, y, z], kind, phase = 0, { glows = true } = {}) => {
      const mesh = new three.Mesh(sphere, material({ color: colour }, { basic: true }));
      mesh.name = 'light';
      mesh.position.set(x, y, z);
      mesh.frustumCulled = false;
      object.add(mesh);
      let glow = null;
      if (glows) {
        glow = new three.Mesh(halo, material({ color: colour, transparent: true,
          opacity: night ? LIGHT_LOOK.haloOpacity.night : LIGHT_LOOK.haloOpacity.day, blending: three.AdditiveBlending,
          depthWrite: false }, { basic: true }));
        glow.name = 'halo';
        glow.position.set(x, y, z);
        glow.frustumCulled = false;
        object.add(glow);
        lights.halos.push(glow);
      }
      lights[kind].push({ mesh, glow, phase });
      return mesh;
    };
    const tipPoint = side => [side * (wing.tip.x + 0.05), wing.tip.y, wing.tip.z + 0.05];
    lamp(LIGHT_COLOURS.green, tipPoint(1), 'nav');
    lamp(LIGHT_COLOURS.red, tipPoint(-1), 'nav');
    lamp(LIGHT_COLOURS.white, [0, tail.tailTip.y - 0.1, tail.tailTip.z], 'nav');
    lamp(LIGHT_COLOURS.beacon, [0, -0.08 * air.L, air.roofAt(-0.08 * air.L) + lightRadius], 'beacons', 0);
    lamp(LIGHT_COLOURS.beacon, [0, 0.04 * air.L, air.floorAt(0.04 * air.L) - lightRadius], 'beacons', 0.5);
    for (const side of [1, -1]) {
      const [x, y, z] = tipPoint(side);
      lamp(LIGHT_COLOURS.white, [x, y - 0.5, z], 'strobes');
    }
    lamp(LIGHT_COLOURS.white, [0, tail.tailTip.y - 0.25, tail.tailTip.z + 0.1], 'strobes', 0, { glows: false });
  }

  function finish({ air: frame = null, gearGeometry: gearInfo = null, engineCount: engines = 0, refresh = null } = {}) {
    let triangles = 0;
    let drawCalls = 0;
    object.traverse(node => {
      if (node.isMesh) {
        const position = node.geometry.getAttribute('position');
        const index = node.geometry.getIndex();
        triangles += (index === null ? position.count : index.count) / 3;
        drawCalls += 1;
      }
    });
    let propellerAngle = 0;
    let lastTimeMs = null;
    return {
      object,
      gear,
      lights,
      propellers,
      engines,
      pivot: { y: gearInfo?.pivotY ?? -0.08 * spec.lengthM, z: frame?.axisZ ?? 0.9 * spec.fuselageDiaM },
      triangles,
      drawCalls,
      textured: textures.length > 0,
      modelled: airframe !== null,
      /** Modelos 3D v2 (PR 4): where the app's gear's legs stand (gearParts' `legs`), empty when it draws none. */
      gearLegs: gearInfo?.legs ?? [],
      setState({ gearDown: down = true, lights: on = {}, timeMs = 0, propellerRpm = 0, night: dark = night,
        viewDistanceM = null, viewEye = null, parts = null } = {}) {
        // PR 4: a model's own gear and its fans or propellers are moving parts, driven by its instance's state
        // (modelAircraft.js: writeInstanceState): `parts` the drivers (attitude.js: partsAt, with `spinPhase`), else
        // the gear down or up and the spin on or off as before. The app's gear follows the drivers' gear.
        const drivers = parts ?? { gear: down !== false ? 1 : 0, spin: finite(propellerRpm) && propellerRpm > 0 ? 1 : 0 };
        gear.visible = parts === null ? down !== false : parts.gear >= 0.5;
        airframe?.setState?.(drivers);
        const whole = lightScales(viewDistanceM, lampRadiusM);
        // SEG-12 (1-dic): with the eye in the model's own frame each lamp shrinks for its own distance (the tail light
        // seen from behind the tail is much nearer than the model's origin).
        const eye = Array.isArray(viewEye) && viewEye.length === 3 && viewEye.every(finite) ? viewEye : null;
        const show = ({ mesh, glow }, lamp, halo) => {
          const scales = eye === null ? whole : lightScales(Math.hypot(eye[0] - mesh.position.x,
            eye[1] - mesh.position.y, eye[2] - mesh.position.z), lampRadiusM);
          mesh.visible = lamp;
          mesh.scale.setScalar(scales.lamp);
          if (glow === null) return;
          glow.visible = halo;
          glow.scale.setScalar(scales.halo);
        };
        for (const light of lights.nav) show(light, true, dark === true);
        for (const light of lights.beacons) {
          const shining = on.beacon === true && beaconOn(timeMs, light.phase);
          show(light, shining, shining);
        }
        for (const light of lights.strobes) {
          const shining = on.strobes === true && strobeOn(timeMs);
          show(light, shining, shining);
        }
        if (propellers.length > 0 && finite(timeMs)) {
          const dt = lastTimeMs === null ? 0 : Math.max(0, Math.min(0.2, (timeMs - lastTimeMs) / 1000));
          propellerAngle = (propellerAngle + (2 * Math.PI * (finite(propellerRpm) ? propellerRpm : 0) * dt) / 60) % (2 * Math.PI);
          for (const { mesh, direction } of propellers) mesh.rotation.y = direction * propellerAngle;
        }
        lastTimeMs = timeMs;
      },
      /** PR 4: the model's own lights (asset.extras.occ.lights), shown by the layer's flares; empty for the others. */
      modelLights: airframe?.lights ?? [],
      /** Paints the fin again with a logo that loaded after the model was built. */
      refreshLogo(image) {
        if (airframe !== null) return airframe.refreshLogo?.(image) === true;
        if (!refresh?.fin || !image) return false;
        paintTail(refresh.fin.context, { ...TAIL_TEXTURE, livery: refresh.livery, shape: refresh.tail.shape, logo: image });
        refresh.fin.texture.needsUpdate = true;
        return true;
      },
      dispose() {
        object.removeFromParent();
        airframe?.dispose?.();
        for (const geometry of new Set(geometries)) geometry.dispose();
        for (const item of owned) item.dispose();
        for (const texture of textures) texture.dispose();
      },
    };
  }
}
