import { CIVIL_TWILIGHT_DEG } from '../traffic/solar';
import { CABIN_TYPES, cabinLayoutFor, doorsOnSide, windowRuns } from './cabinLayouts';
import { linearRgb } from './instancePlan';
import { DOOR_KINDS } from './modelContract';

// The cabin painted on the 3D models (plan «Modelos 3D v2», PR 3): the windows, the doors and their seams, the
// overwing exits, the hold doors and soft panel joints, drawn per pixel by the models' shader with signed distances and
// fwidth instead of a texture, so they stay sharp up close and fade out cleanly far away: a window narrower than a
// couple of pixels melts into a dark band of the share of glass of its row, and the band itself fades out below a
// pixel, so neither moiré nor shimmer. By night the windows glow warm (cabin lights on: the sun below the horizon, see
// cabinLightLevel; nothing here asks AeroDataBox).
//
// Where: in the fuselage's own space, from liveryMaterial.js's liveryFrame. A point of a model is read as its station
// from the nose (in the type's metres: the model's length stretched to the type's, as cabinDoorsInFrame does) and its
// arc above the fuselage's axis (the radius times the angle whose sine is its height over the radius), so a window
// keeps its size on the curved skin. Which side: x < 0 is the left (L), the rest the right (R).
//
// What: aircraft/cabinLayouts.js's table, packed in one small float texture every model material shares, one row per
// type with a cabin (CABIN_TYPES, its order): every L1 and L2 material of a type reads its row (`cabinRow`, a uniform of
// the type's material), so there is no new draw call and no program per type. Types without a cabin (the C172, the
// helicopters) have no row and paint nothing. Hooks kept for what comes next: the cabin is only painted on the
// livery's paint zones (and, once the v2 models carry _DETAIL, only on its «paint» surface: CABIN_SURFACES); the doors
// of a model that brings its own (asset.extras.occ.cabin, source «modelo») replace the table's with
// cabinLayoutFromModel and writeCabinRow. `three` is a parameter of createCabinTexture; the rest is pure.

/** The most doors, window runs (windowRuns) and window rows (decks) a side of a type packs. */
export const CABIN_LIMITS = Object.freeze({ doors: 12, runs: 12, rows: 2 });

/** The surfaces of a model (modelContract.js: _DETAIL) the cabin is painted on: only the paint. */
export const CABIN_SURFACES = Object.freeze(['paint']);

// The texels of a type's row: the header, the window rows, the counts of each side, then each side's block (its
// doors' boxes, its doors' kinds, its runs).
const HEADER = 0;
const ROWS = 1;
const COUNTS = ROWS + CABIN_LIMITS.rows;
const SIDE0 = COUNTS + 2;
const BLOCK = 2 * CABIN_LIMITS.doors + CABIN_LIMITS.runs;
const REGISTRATION = SIDE0 + 2 * BLOCK;

/**
 * The layout of a type's row in the cabin texture, in texels: `header` (window rows, joints from, joints to, first
 * joint: stations in metres from the nose), `rows` (pitch, half width, half height, centre above the axis), `counts`
 * (per side: doors, runs), `side0` and `block` (side s starts at side0 + s · block: its doors' boxes (station, centre
 * above the axis, half width, half height), their kinds (index of DOOR_KINDS), its runs (first window's station,
 * windows, window row)), `registration` (where the type's registration reads, cabinLayouts.js: from the tail, centre
 * above the axis, letters' height, 1; zeros for none: registrationAtlas.js); `width` the row's texels.
 */
export const CABIN_TEXELS = Object.freeze({ header: HEADER, rows: ROWS, counts: COUNTS, side0: SIDE0, block: BLOCK,
  registration: REGISTRATION, width: REGISTRATION + 1 });

/** The sides in the order of the texture: L (x < 0) then R. */
export const CABIN_SIDES = Object.freeze(['L', 'R']);

/**
 * How the cabin looks, in metres and pixels. Corners as shares of a shape's smaller half size; a seam, a rim and a joint
 * darken the paint by their share; each fades by the size it has on screen (pixels) or the metres a pixel covers.
 */
export const CABIN_LOOK = Object.freeze({
  windowCorner: 0.45,
  doorCorner: 0.18,
  // A door's seam (its gap), a window's rim around the glass, a panel joint.
  seamM: 0.02, seamDark: 0.55,
  rimM: 0.025, rimDark: 0.22,
  jointM: 0.012, jointDark: 0.12,
  // A window between these widths in pixels turns from its shape into its row's band; the band fades out between these
  // heights in pixels; a door's seam and window fade in between these heights of the door in pixels.
  windowDetailPx: Object.freeze([1.5, 3]),
  bandPx: Object.freeze([0.4, 1]),
  doorPx: Object.freeze([4, 10]),
  // The share of a window's box its rounded glass fills (the band's darkness is this share of the row's).
  bandShare: 0.85,
  // The joints show while a pixel covers less than the first of these metres and are gone from the second.
  jointFadeM: Object.freeze([0.02, 0.045]),
  // A circumferential joint every this many window pitches, between two windows; the lap joints this far above and
  // under the window row, and one at this share of the radius under the axis.
  jointFrames: 4, beltGapM: 0.2, lowerLapC: -0.5,
  // A door's window (half sizes) this share of its half height above its centre; an overwing exit's at its centre.
  doorWindow: Object.freeze([0.1, 0.13]), doorWindowRise: 0.35,
  overwingWindow: Object.freeze([0.11, 0.15]),
  // The glass, its roughness in PBR, and the warm cabin light by night (an emissive radiance).
  glass: '#121922', glassRoughness: 0.08,
  glow: '#ffc98a', glowStrength: 0.9,
  // A model's own glass glows as cabin windows within this share of the fuselage's radius of its axis (cabinOwnGlass).
  ownGlassReach: 1.25,
  // The joints run from this far ahead of the first door or window to this far behind the last window.
  jointMarginM: 0.5,
});

// The sine of the highest arc read: the crown and the belly are never painted on.
const ARC_LIMIT = 0.995;

const KIND = Object.freeze(Object.fromEntries(DOOR_KINDS.map((kind, index) => [kind, index])));

/** The row of a type in the cabin texture (CABIN_TYPES' order), or −1 for a type without a cabin. */
export function cabinRow(type) {
  return typeof type === 'string' ? CABIN_TYPES.indexOf(type) : -1;
}

/**
 * A cabin (cabinLayouts.js's shape) packed as a row of the texture (CABIN_TEXELS): `CABIN_TEXELS.width` RGBA floats.
 * Throws a RangeError when a side has more doors or runs, or the cabin more window rows, than CABIN_LIMITS. No cabin:
 * zeros (no rows, no doors, no runs).
 */
export function cabinTexels(layout) {
  const data = new Float32Array(4 * CABIN_TEXELS.width);
  if (!layout) return data;
  const set = (texel, values) => data.set(values, 4 * texel);
  if (layout.windows.length > CABIN_LIMITS.rows) throw new RangeError(`A cabin of ${layout.windows.length} window rows`);
  layout.windows.forEach((row, r) => set(ROWS + r, [row.pitchM, row.widthM / 2, row.heightM / 2, row.centreAboveAxisM]));
  let first = Infinity;
  let last = -Infinity;
  let origin = null;
  CABIN_SIDES.forEach((side, s) => {
    const base = SIDE0 + s * BLOCK;
    const doors = doorsOnSide(layout, side);
    const runs = windowRuns(layout, side).flatMap((row, r) => row.runs.map(run => ({ ...run, row: r })));
    if (doors.length > CABIN_LIMITS.doors || runs.length > CABIN_LIMITS.runs) {
      throw new RangeError(`A cabin side ${side} of ${doors.length} doors and ${runs.length} window runs`);
    }
    set(COUNTS + s, [doors.length, runs.length, 0, 0]);
    doors.forEach((door, i) => {
      set(base + i, [door.fromNoseM, door.centreAboveAxisM, door.widthM / 2, door.heightM / 2]);
      set(base + CABIN_LIMITS.doors + i, [KIND[door.kind] ?? KIND.pax, 0, 0, 0]);
      first = Math.min(first, door.fromNoseM - door.widthM / 2);
    });
    runs.forEach((run, i) => {
      set(base + 2 * CABIN_LIMITS.doors + i, [run.fromNoseM, run.count, run.row, 0]);
      first = Math.min(first, run.fromNoseM);
      last = Math.max(last, run.toNoseM);
      if (run.row === 0 && (origin === null || run.fromNoseM < origin)) origin = run.fromNoseM;
    });
  });
  const place = layout.registration;
  if (place && place.heightM > 0) set(REGISTRATION, [place.fromTailM, place.centreAboveAxisM, place.heightM, 1]);
  if (layout.windows.length > 0 && Number.isFinite(first) && Number.isFinite(last)) {
    const pitch = layout.windows[0].pitchM;
    set(HEADER, [layout.windows.length, first - CABIN_LOOK.jointMarginM, last + CABIN_LOOK.jointMarginM,
      (origin ?? first) + pitch / 2]);
  }
  return data;
}

/** The whole cabin texture's texels: one row (cabinTexels) per type of CABIN_TYPES, in order. */
export function cabinTextureData(types = CABIN_TYPES) {
  const data = new Float32Array(4 * CABIN_TEXELS.width * types.length);
  types.forEach((type, row) => data.set(cabinTexels(cabinLayoutFor(type)), 4 * CABIN_TEXELS.width * row));
  return data;
}

/** The cabin texture every model material shares: a DataTexture of cabinTextureData, read with texelFetch. */
export function createCabinTexture(three) {
  const texture = new three.DataTexture(cabinTextureData(), CABIN_TEXELS.width, CABIN_TYPES.length, three.RGBAFormat,
    three.FloatType);
  texture.magFilter = three.NearestFilter;
  texture.minFilter = three.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Writes a type's row of the cabin texture again from `layout` (a model with its own doors: cabinLayoutFromModel) and
 * answers whether it did (false for a type without a row).
 */
export function writeCabinRow(texture, type, layout) {
  const row = cabinRow(type);
  if (row < 0 || !texture?.image?.data) return false;
  texture.image.data.set(cabinTexels(layout), 4 * CABIN_TEXELS.width * row);
  texture.needsUpdate = true;
  return true;
}

const millimetres = value => Math.round(value * 1000) / 1000;

/**
 * Hook for the v2 models (asset.extras.occ.cabin, modelContract.js): a cabin whose doors are the model's own when its
 * source is «modelo», in the table's shape (fromNoseM, centreAboveAxisM), its windows and registration the table's.
 * `cabin` `{ source, doors: [{ side, kind, yM, zM, widthM, heightM }] }`, `fuselage` `{ noseYM, tailYM, axisZM }`,
 * `lengthM` the type's length (the stations shrink back from the model's length to it). Any other source: `layout`.
 */
export function cabinLayoutFromModel(layout, cabin, fuselage, { lengthM } = {}) {
  if (!layout || cabin?.source !== 'modelo' || !Array.isArray(cabin.doors) || !fuselage) return layout;
  const modelLength = fuselage.noseYM - fuselage.tailYM;
  const scale = Number.isFinite(lengthM) && lengthM > 0 && modelLength > 0 ? modelLength / lengthM : 1;
  const doors = cabin.doors.map((door, index) => ({
    id: `M${index + 1}`,
    sides: door.side,
    kind: door.kind,
    fromNoseM: millimetres((fuselage.noseYM - door.yM) / scale),
    widthM: door.widthM,
    heightM: door.heightM,
    centreAboveAxisM: millimetres(door.zM - fuselage.axisZM),
  }));
  return { ...layout, doors };
}

/**
 * The cabin's uniforms of a type's model material: `cabinRow` (its row, −1 none or no texture), `cabinScale` (the
 * model's length over the type's, from the livery frame), `cabinData` (the shared texture, or `fallback` so the
 * sampler is bound) and `cabinWindows` (1, or 0 with `windows` false: a model whose own glass already holds its cabin
 * windows, modelAircraft.js: modelHasCabinWindows, gets its doors, exits and joints painted but none of the windows).
 */
export function cabinUniforms({ type = null, frame = null, spec = null, texture = null, fallback = null,
  windows = true } = {}) {
  const row = texture && frame ? cabinRow(type) : -1;
  const modelLength = 2 * (frame?.halfLengthM ?? 0);
  const scale = spec?.lengthM > 0 && modelLength > 0 ? modelLength / spec.lengthM : 1;
  return { cabinData: { value: texture ?? fallback }, cabinRow: { value: row }, cabinScale: { value: scale },
    cabinWindows: { value: windows === false ? 0 : 1 } };
}

/**
 * How lit the cabins look from outside for a sun `{ elevationDeg }` (traffic/solar.js; null or anything else, the
 * night's): their lights are on, and they show from the sun's setting through the civil twilight, fully once it ends.
 * 0 by day, 1 by night.
 */
export function cabinLightLevel(sun) {
  const elevation = sun?.elevationDeg;
  if (typeof elevation !== 'number' || !Number.isFinite(elevation)) return 1;
  return Math.min(1, Math.max(0, elevation / CIVIL_TWILIGHT_DEG));
}

// ------------------------------------------------------------------------------------------------- the twin in JS

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const fract = value => value - Math.floor(value);
const arcOf = (height, radius) => radius * Math.asin(clamp(height / radius, -ARC_LIMIT, ARC_LIMIT));
const box = ([px, py], [hx, hy], r) => {
  const qx = Math.abs(px) - hx + r;
  const qy = Math.abs(py) - hy + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const fill = (d, aa) => clamp(0.5 - d / aa, 0, 1);
const line = (d, width, aa) => {
  const w = Math.max(width, aa);
  return clamp(0.5 + (0.5 * w - Math.abs(d)) / aa, 0, 1) * (width / w);
};

/**
 * The cabin at one point, the same arithmetic as the shader's cabinPaint (CABIN_GLSL), for the tests: `texels` a row
 * (cabinTexels), the point by its `station` from the nose and its `heightM` above the axis on a `side` (L or R) of a
 * fuselage of `radiusM`, a pixel covering `pxM` `[along, around]` metres; `windows` false paints no window (the
 * cabinWindows uniform at 0). Answers `{ glass, rim, seam, joint, door }` (each 0 to 1; `door` the kind of the door
 * the point is on, or null).
 */
export function cabinSample(texels, { station, heightM, side, radiusM, pxM = [0.001, 0.001], windows = true }) {
  const texel = i => texels.subarray(4 * i, 4 * i + 4);
  const radius = Math.max(radiusM, 1e-3);
  const uv = [station, arcOf(heightM, radius)];
  const s = side === 'L' ? 0 : 1;
  const base = SIDE0 + s * BLOCK;
  const head = texel(HEADER);
  const counts = texel(COUNTS + s);
  const aa = Math.max(pxM[0], pxM[1], 1e-4);
  let doorD = 1e5;
  let doorAt = -1;
  let door = null;
  for (let i = 0; i < CABIN_LIMITS.doors && i < counts[0]; i += 1) {
    const d = texel(base + i);
    // As the shader: a door farther along the fuselage alone than the nearest so far is never the nearest.
    if (Math.abs(uv[0] - d[0]) - d[2] >= doorD) continue;
    const shape = [d[0], arcOf(d[1], radius), d[2], d[3]];
    const dist = box([uv[0] - shape[0], uv[1] - shape[1]], [shape[2], shape[3]],
      Math.min(shape[2], shape[3]) * CABIN_LOOK.doorCorner);
    if (dist < doorD) {
      doorD = dist;
      doorAt = i;
      door = shape;
    }
  }
  const doorShow = doorAt < 0 ? 0 : smoothstep(...CABIN_LOOK.doorPx, (2 * door[3]) / aa);
  const seam = line(doorD, CABIN_LOOK.seamM, aa) * doorShow;
  let glass = 0;
  let rim = 0;
  let kind = null;
  if (doorAt >= 0 && doorD < 0) {
    const code = texel(base + CABIN_LIMITS.doors + doorAt)[0];
    kind = DOOR_KINDS[Math.round(code)] ?? null;
    if (windows && code < KIND.cargo - 0.5) {
      const overwing = code > KIND.overwing - 0.5;
      const size = overwing ? CABIN_LOOK.overwingWindow : CABIN_LOOK.doorWindow;
      const centre = [door[0], door[1] + (overwing ? 0 : CABIN_LOOK.doorWindowRise * door[3])];
      const wd = box([uv[0] - centre[0], uv[1] - centre[1]], size, Math.min(...size) * CABIN_LOOK.windowCorner);
      glass = fill(wd, aa) * doorShow;
    }
  }
  for (let i = 0; windows && i < CABIN_LIMITS.runs && i < counts[1]; i += 1) {
    const run = texel(base + 2 * CABIN_LIMITS.doors + i);
    const row = texel(ROWS + Math.round(run[2]));
    const centre = arcOf(row[3], radius);
    const dv = Math.abs(uv[1] - centre) - row[2];
    if (dv > aa + CABIN_LOOK.rimM) continue;
    const k = clamp(Math.floor((uv[0] - run[0]) / row[0] + 0.5), 0, run[1] - 1);
    const d = box([uv[0] - (run[0] + k * row[0]), uv[1] - centre], [row[1], row[2]],
      Math.min(row[1], row[2]) * CABIN_LOOK.windowCorner);
    const detail = smoothstep(...CABIN_LOOK.windowDetailPx, (2 * row[1]) / Math.max(pxM[0], 1e-4))
      * smoothstep(...CABIN_LOOK.windowDetailPx, (2 * row[2]) / Math.max(pxM[1], 1e-4));
    const along = Math.max(run[0] - 0.5 * row[0] - uv[0], uv[0] - run[0] - (run[1] - 0.5) * row[0]);
    const band = fill(Math.max(along, dv), aa) * CABIN_LOOK.bandShare * Math.min(1, (2 * row[1]) / row[0]);
    const shown = smoothstep(...CABIN_LOOK.bandPx, (2 * row[2]) / Math.max(pxM[1], 1e-4));
    glass = Math.max(glass, (band + (fill(d, aa) - band) * detail) * shown);
    rim = Math.max(rim, line(d - 0.5 * CABIN_LOOK.rimM, CABIN_LOOK.rimM, aa) * detail * shown);
  }
  let joint = 0;
  const fade = 1 - smoothstep(...CABIN_LOOK.jointFadeM, aa);
  if (fade > 0 && head[0] > 0.5 && uv[0] > head[1] && uv[0] < head[2]) {
    const row = texel(ROWS);
    const pitch = row[0] * CABIN_LOOK.jointFrames;
    const dj = Math.abs(fract((uv[0] - head[3]) / pitch + 0.5) - 0.5) * pitch;
    const centre = arcOf(row[3], radius);
    const dl = Math.min(Math.abs(uv[1] - centre - row[2] - CABIN_LOOK.beltGapM),
      Math.abs(uv[1] - centre + row[2] + CABIN_LOOK.beltGapM), Math.abs(uv[1] - arcOf(CABIN_LOOK.lowerLapC * radius, radius)));
    joint = Math.max(line(dj, CABIN_LOOK.jointM, aa), line(dl, CABIN_LOOK.jointM, aa)) * fade
      * (doorD >= CABIN_LOOK.seamM ? 1 : 0);
  }
  return { glass, rim, seam, joint: joint * (1 - glass), door: kind };
}

/**
 * How much of a model's own glass at a point is cabin window glowing by night, the same arithmetic as the shader's
 * cabinOwnGlass (CABIN_GLSL), for the tests (PR 5, the lab review of 21 December: the 737s and the 757 model their
 * cabin windows in their glass, so the painted cabin leaves its windows out and, until then, nothing lit them).
 * `texels` a row (cabinTexels), the point by its `station` from the nose, its `xM` across and `heightM` above the axis
 * of a fuselage of `radiusM`; `windows` the cabinWindows uniform (true: the cabin's windows are painted, so the
 * model's glass is only its cockpit's and never glows). 1 on the fuselage's sides from half a pitch ahead of the first
 * window to past the last (the cockpit's glass lies ahead of it), else 0.
 */
export function cabinOwnGlass(texels, { station, xM, heightM, radiusM, windows = true }) {
  if (windows) return 0;
  const head = texels.subarray(4 * HEADER, 4 * HEADER + 4);
  if (head[0] < 0.5) return 0;
  const from = head[3] - texels[4 * ROWS];
  const onSide = Math.hypot(xM, heightM) < CABIN_LOOK.ownGlassReach * Math.max(radiusM, 1e-3);
  return station > from && station < head[2] && onSide ? 1 : 0;
}

// --------------------------------------------------------------------------------------------------------------- GLSL

const f = value => (Number.isInteger(value) ? `${value}.0` : String(value));
const vec2 = ([x, y]) => `vec2(${f(x)}, ${f(y)})`;
const glslColour = hex => `vec3(${linearRgb(hex).map(value => value.toFixed(5)).join(', ')})`;

/**
 * The cabin's GLSL (the same arithmetic as cabinSample): its uniforms, `occCabinUv` and `occCabinPx` (the point's
 * station and arc and the metres a pixel covers along each, written at the top of main by CABIN_COORDS, where the
 * derivatives are defined), and `cabinPaint(colour, p, radius)`, which paints the cabin over the paint of a point `p`
 * and leaves its glass's share in `occCabinGlass` and its glow in `occCabinGlow`. Needs liveryMaterial.js's
 * liveryBody (the frame) declared before.
 */
export const CABIN_GLSL = `
uniform sampler2D cabinData;
uniform float cabinRow;
uniform float cabinScale;
uniform float cabinWindows;
uniform float occCabinLight;
float occCabinGlass = 0.0;
vec3 occCabinGlow = vec3(0.0);
vec2 occCabinUv = vec2(0.0);
vec2 occCabinPx = vec2(1.0);

vec4 cabinTexel(int i) {
  return texelFetch(cabinData, ivec2(i, int(cabinRow + 0.5)), 0);
}

float cabinArc(float h, float radius) {
  return radius * asin(clamp(h / radius, -${f(ARC_LIMIT)}, ${f(ARC_LIMIT)}));
}

vec2 cabinUv(vec3 p, vec4 body, float radius) {
  float noseY = body.x + 2.0 * body.y;
  return vec2((noseY - p.y) / max(cabinScale, 0.001), cabinArc(p.z - body.z, max(radius, 0.001)));
}

float cabinBox(vec2 p, vec2 size, float r) {
  vec2 q = abs(p) - size + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float cabinFill(float d, float aa) {
  return clamp(0.5 - d / aa, 0.0, 1.0);
}

float cabinLine(float d, float width, float aa) {
  float w = max(width, aa);
  return clamp(0.5 + (0.5 * w - abs(d)) / aa, 0.0, 1.0) * (width / w);
}

vec3 cabinPaint(vec3 colour, vec3 p, float radius) {
  occCabinGlass = 0.0;
  occCabinGlow = vec3(0.0);
  if (cabinRow < -0.5) return colour;
  vec2 uv = occCabinUv;
  vec2 px = occCabinPx;
  radius = max(radius, 0.001);
  int side = p.x < 0.0 ? 0 : 1;
  int base = ${SIDE0} + side * ${BLOCK};
  vec4 head = cabinTexel(${HEADER});
  vec4 counts = cabinTexel(${COUNTS} + side);
  float aa = max(max(px.x, px.y), 0.0001);
  float doorD = 100000.0;
  int doorAt = -1;
  vec4 door = vec4(0.0);
  for (int i = 0; i < ${CABIN_LIMITS.doors}; i++) {
    if (float(i) >= counts.x) break;
    vec4 d = cabinTexel(base + i);
    // A box is never nearer than its distance along the fuselage alone: a door that far cannot be the nearest, so
    // most fragments skip the asin and the box of all but one or two doors (the same door wins either way).
    if (abs(uv.x - d.x) - d.z >= doorD) continue;
    vec4 shape = vec4(d.x, cabinArc(d.y, radius), d.z, d.w);
    float dist = cabinBox(uv - shape.xy, shape.zw, min(shape.z, shape.w) * ${f(CABIN_LOOK.doorCorner)});
    if (dist < doorD) {
      doorD = dist;
      doorAt = i;
      door = shape;
    }
  }
  float doorShow = doorAt < 0 ? 0.0 : smoothstep(${f(CABIN_LOOK.doorPx[0])}, ${f(CABIN_LOOK.doorPx[1])}, 2.0 * door.w / aa);
  float seam = cabinLine(doorD, ${f(CABIN_LOOK.seamM)}, aa) * doorShow;
  float glass = 0.0;
  float rim = 0.0;
  if (doorAt >= 0 && doorD < 0.0) {
    float kind = cabinTexel(base + ${CABIN_LIMITS.doors} + doorAt).x;
    if (cabinWindows > 0.5 && kind < ${f(KIND.cargo - 0.5)}) {
      bool overwing = kind > ${f(KIND.overwing - 0.5)};
      vec2 size = overwing ? ${vec2(CABIN_LOOK.overwingWindow)} : ${vec2(CABIN_LOOK.doorWindow)};
      vec2 centre = door.xy + vec2(0.0, overwing ? 0.0 : ${f(CABIN_LOOK.doorWindowRise)} * door.w);
      float wd = cabinBox(uv - centre, size, min(size.x, size.y) * ${f(CABIN_LOOK.windowCorner)});
      glass = cabinFill(wd, aa) * doorShow;
    }
  }
  for (int i = 0; i < ${CABIN_LIMITS.runs}; i++) {
    if (cabinWindows < 0.5 || float(i) >= counts.y) break;
    vec4 run = cabinTexel(base + ${2 * CABIN_LIMITS.doors} + i);
    vec4 row = cabinTexel(${ROWS} + int(run.z + 0.5));
    float centre = cabinArc(row.w, radius);
    float dv = abs(uv.y - centre) - row.z;
    if (dv > aa + ${f(CABIN_LOOK.rimM)}) continue;
    float k = clamp(floor((uv.x - run.x) / row.x + 0.5), 0.0, run.y - 1.0);
    float d = cabinBox(uv - vec2(run.x + k * row.x, centre), row.yz, min(row.y, row.z) * ${f(CABIN_LOOK.windowCorner)});
    float detail = smoothstep(${f(CABIN_LOOK.windowDetailPx[0])}, ${f(CABIN_LOOK.windowDetailPx[1])}, 2.0 * row.y / max(px.x, 0.0001))
      * smoothstep(${f(CABIN_LOOK.windowDetailPx[0])}, ${f(CABIN_LOOK.windowDetailPx[1])}, 2.0 * row.z / max(px.y, 0.0001));
    float along = max(run.x - 0.5 * row.x - uv.x, uv.x - run.x - (run.y - 0.5) * row.x);
    float band = cabinFill(max(along, dv), aa) * ${f(CABIN_LOOK.bandShare)} * min(1.0, 2.0 * row.y / row.x);
    float shown = smoothstep(${f(CABIN_LOOK.bandPx[0])}, ${f(CABIN_LOOK.bandPx[1])}, 2.0 * row.z / max(px.y, 0.0001));
    glass = max(glass, mix(band, cabinFill(d, aa), detail) * shown);
    rim = max(rim, cabinLine(d - ${f(0.5 * CABIN_LOOK.rimM)}, ${f(CABIN_LOOK.rimM)}, aa) * detail * shown);
  }
  float joint = 0.0;
  float fade = 1.0 - smoothstep(${f(CABIN_LOOK.jointFadeM[0])}, ${f(CABIN_LOOK.jointFadeM[1])}, aa);
  if (fade > 0.0 && head.x > 0.5 && uv.x > head.y && uv.x < head.z) {
    vec4 row = cabinTexel(${ROWS});
    float pitch = row.x * ${f(CABIN_LOOK.jointFrames)};
    float dj = abs(fract((uv.x - head.w) / pitch + 0.5) - 0.5) * pitch;
    float centre = cabinArc(row.w, radius);
    float dl = min(min(abs(uv.y - centre - row.z - ${f(CABIN_LOOK.beltGapM)}), abs(uv.y - centre + row.z + ${
  f(CABIN_LOOK.beltGapM)})), abs(uv.y - cabinArc(${f(CABIN_LOOK.lowerLapC)} * radius, radius)));
    joint = max(cabinLine(dj, ${f(CABIN_LOOK.jointM)}, aa), cabinLine(dl, ${f(CABIN_LOOK.jointM)}, aa)) * fade
      * step(${f(CABIN_LOOK.seamM)}, doorD);
  }
  joint *= 1.0 - glass;
  colour *= 1.0 - ${f(CABIN_LOOK.jointDark)} * joint;
  colour *= 1.0 - ${f(CABIN_LOOK.seamDark)} * seam;
  colour *= 1.0 - ${f(CABIN_LOOK.rimDark)} * rim * (1.0 - glass);
  colour = mix(colour, ${glslColour(CABIN_LOOK.glass)}, glass);
  occCabinGlass = glass;
  occCabinGlow = ${glslColour(CABIN_LOOK.glow)} * (${f(CABIN_LOOK.glowStrength)} * occCabinLight * glass);
  return colour;
}

// A model's own glass (cabinWindows 0) on the fuselage's sides, from a window's width ahead of the first window to
// past the last: its cabin windows, which glow by night as the painted ones do (cabinOwnGlass, the twin in JS).
float cabinOwnGlass(vec3 p, float radius) {
  if (cabinRow < -0.5 || cabinWindows > 0.5) return 0.0;
  vec4 head = cabinTexel(${HEADER});
  if (head.x < 0.5) return 0.0;
  float from = head.w - cabinTexel(${ROWS}).x;
  bool onSide = length(vec2(p.x, p.z - liveryBody.z)) < ${f(CABIN_LOOK.ownGlassReach)} * max(radius, 0.001);
  return occCabinUv.x > from && occCabinUv.x < head.z && onSide ? 1.0 : 0.0;
}

// The glow by night of a model's own cabin glass.
void cabinOwnGlow(vec3 p, float radius) {
  occCabinGlow = ${glslColour(CABIN_LOOK.glow)} * (${f(CABIN_LOOK.glowStrength)} * occCabinLight * cabinOwnGlass(p, radius));
}
`;

/**
 * The top of main's cabin code (before any branch, so the derivatives are defined): the point's station and arc, and
 * the metres a pixel covers along each.
 */
export const CABIN_COORDS = `
occCabinUv = cabinUv(vLiveryPos, liveryBody, liveryFin.w);
occCabinPx = fwidth(occCabinUv);
`;

/** PBR: the glass of the cabin is smooth (CABIN_LOOK.glassRoughness), after the surface's own roughness. */
export const CABIN_ROUGHNESS = `roughnessFactor = mix(roughnessFactor, ${f(CABIN_LOOK.glassRoughness)}, occCabinGlass);`;

/** Both tiers: the cabin's glow by night, added to three's emissive radiance. */
export const CABIN_EMISSIVE = `
totalEmissiveRadiance += occCabinGlow;
`;
