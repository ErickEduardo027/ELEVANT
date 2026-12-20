// The flight's registration painted on the 3D models (plan «Modelos 3D v2», PR 3): one shared atlas of 1024 × 1024
// texels with REGISTRATION_ATLAS.capacity cells, each holding one registration written once on a small 2D canvas in a
// sober, condensed sans in capitals (the way a registration is painted on an aircraft). The cells are lent least
// recently used first, and at most ONE new registration is written per frame (rule «Siempre fluido»): the others wait
// with no cell, so nothing shows on their aircraft until their turn. Each cell written goes up to the GPU alone, row by
// row (three r187: DataTexture.addUpdateRange, 32 texSubImage2D calls of 256 texels, 32 KiB), never the whole atlas;
// three then rebuilds the atlas's mipmaps on the GPU (glGenerateMipmap of 4 MiB, a fraction of a millisecond).
//
// Where it reads on a model: the type's registration of aircraft/cabinLayouts.js (its centre from the tail, the height
// of its letters, its height above the fuselage's axis), in the cabin's space (cabinPaint.js: station from the nose and
// arc above the axis). The cell's u runs toward the nose on the right side (x ≥ 0) and toward the tail on the left, so
// the letters read left to right from both sides, never mirrored. The ink is dark or light by the paint under it. It
// fades out by the size of its letters on screen, as the cabin does, so it never shimmers far away. `three` is a
// parameter of createRegistrationAtlas; the rest is pure.

/**
 * The atlas: `size` × `size` texels, `columns` × `rows` cells of `cellWidth` × `cellHeight`, `capacity` cells; the
 * letters' height a `letterShare` of a cell's height, at most `maxLength` characters.
 */
export const REGISTRATION_ATLAS = Object.freeze({
  size: 1024, columns: 4, rows: 32, cellWidth: 256, cellHeight: 32, capacity: 128, letterShare: 0.7, maxLength: 8,
});

/** The registration's typeface: a sober condensed sans, as aircraft are lettered; the browser's sans at the end. */
export const REGISTRATION_FONT = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';

/**
 * The ink of the letters: dark on a paint lighter than `threshold` (its linear luminance), else light. The letters
 * fade in between `fadePx` heights of them on screen, in pixels.
 */
export const REGISTRATION_LOOK = Object.freeze({
  dark: '#1d2833', light: '#f4f6f8', threshold: 0.18, fadePx: Object.freeze([4, 8]),
});

const LUMA = Object.freeze([0.2126, 0.7152, 0.0722]);

// A `#rrggbb` colour in linear RGB (instancePlan.js's linearRgb, which imports this module).
const linearOf = hex => [1, 3, 5].map(start => {
  const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

/**
 * A registration as the atlas writes it: capitals, digits and hyphens (accents dropped, anything else out, hyphens
 * not doubled nor at the ends), at most REGISTRATION_ATLAS.maxLength characters; null when nothing is left.
 */
export function normalizeRegistration(text) {
  if (typeof text !== 'string') return null;
  const clean = text.normalize('NFD').toUpperCase().replace(/[^A-Z0-9-]/g, '').replace(/-+/g, '-')
    .replace(/^-|-$/g, '').slice(0, REGISTRATION_ATLAS.maxLength).replace(/-$/, '');
  return clean === '' ? null : clean;
}

/** The ink (`#rrggbb`) of letters painted over a `colour` in linear RGB `[r, g, b]` (REGISTRATION_LOOK). */
export function registrationInk(colour) {
  const luminance = LUMA[0] * colour[0] + LUMA[1] * colour[1] + LUMA[2] * colour[2];
  return luminance > REGISTRATION_LOOK.threshold ? REGISTRATION_LOOK.dark : REGISTRATION_LOOK.light;
}

/** The ink (`#rrggbb`) of letters painted over a `#rrggbb` paint (registrationInk). */
export const registrationInkOn = hex => registrationInk(linearOf(hex));

/**
 * A cell's texels in the atlas: `{ x, y, width, height }`, `y` the first data row (the texture's v grows with it).
 * Slot s is column s mod columns of row ⌊s / columns⌋.
 */
export function slotRect(slot) {
  const { columns, cellWidth, cellHeight } = REGISTRATION_ATLAS;
  return { x: (slot % columns) * cellWidth, y: Math.floor(slot / columns) * cellHeight, width: cellWidth,
    height: cellHeight };
}

/** The texture coordinates of a point `[u, v]` of a slot's cell (u to the right of its letters, v up). */
export function registrationAtlasUv(slot, [u, v]) {
  const { x, y, width, height } = slotRect(slot);
  return [(x + u * width) / REGISTRATION_ATLAS.size, (y + v * height) / REGISTRATION_ATLAS.size];
}

/**
 * The lending of the atlas's cells (pure, no canvas): `update(wanted, { frame })` takes the registrations wanted now
 * (an iterable of normalised texts, the most wanted first), keeps their cells, and lends a cell to at most one that has
 * none (a free one, else the least recently used of those not wanted now), and none if one was lent already in this
 * `frame`; it answers `{ written: { text, slot } | null, pending }`, `pending` whether some wanted text still waits for
 * a cell it could have. `slotOf(text)` its cell or −1; `used()` the cells lent.
 */
export function createRegistrationSlots({ capacity = REGISTRATION_ATLAS.capacity } = {}) {
  const texts = new Array(capacity).fill(null);
  const lastUsed = new Array(capacity).fill(-1);
  const slots = new Map();
  let tick = 0;
  let lastFrame;
  let pending = false;

  // A free cell, else the least recently used of those not wanted now (−1: none).
  function freeSlot() {
    let best = -1;
    for (let slot = 0; slot < capacity; slot += 1) {
      if (texts[slot] === null) return slot;
      if (lastUsed[slot] < tick && (best < 0 || lastUsed[slot] < lastUsed[best])) best = slot;
    }
    return best;
  }

  return {
    update(wanted, { frame } = {}) {
      tick += 1;
      const missing = [];
      for (const text of wanted ?? []) {
        if (text === null || text === undefined) continue;
        const slot = slots.get(text);
        if (slot === undefined) {
          if (!missing.includes(text)) missing.push(text);
        } else {
          lastUsed[slot] = tick;
        }
      }
      let written = null;
      const canWrite = frame === undefined || !Object.is(frame, lastFrame);
      if (missing.length > 0 && canWrite) {
        const slot = freeSlot();
        if (slot >= 0) {
          const text = missing.shift();
          if (texts[slot] !== null) slots.delete(texts[slot]);
          texts[slot] = text;
          lastUsed[slot] = tick;
          slots.set(text, slot);
          written = { text, slot };
          lastFrame = frame;
        }
      }
      pending = missing.length > 0 && freeSlot() >= 0;
      return { written, pending };
    },
    slotOf: text => (text == null ? -1 : slots.get(text) ?? -1),
    used: () => slots.size,
    get pending() {
      return pending;
    },
  };
}

/**
 * Writes `text` in a cell-sized 2D context (REGISTRATION_ATLAS.cellWidth × cellHeight): white letters on transparent,
 * centred, their capitals letterShare of the cell high, squeezed to fit its width with a margin. Pure drawing.
 */
export function paintRegistrationCell(context, text, { font = REGISTRATION_FONT } = {}) {
  const { cellWidth, cellHeight, letterShare } = REGISTRATION_ATLAS;
  context.clearRect(0, 0, cellWidth, cellHeight);
  if (!text) return;
  const caps = letterShare * cellHeight;
  // A sans's capitals stand about 0.72 of its size.
  context.font = `600 ${Math.round(caps / 0.72)}px ${font}`;
  if ('fontStretch' in context) context.fontStretch = 'condensed';
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillStyle = '#ffffff';
  context.fillText(text, cellWidth / 2, cellHeight / 2 + caps / 2, cellWidth - 16);
}

/**
 * The registration atlas of a layer: `{ texture, update(wanted, { frame }), slotOf, used, pending, restart, dispose }`,
 * or null without a 2D canvas (Node: no registration is painted). `texture` a DataTexture (RGBA8, mipmapped) whose
 * alpha is the letters' cover; `update` lends the cells (createRegistrationSlots) and writes the one new registration
 * of the frame, if any, uploading only its cell once the atlas is on the GPU (before its first upload to a renderer the
 * whole atlas goes up, every cell written so far with it). `restart()` says a new renderer (a context restored) has
 * none of it: the next upload carries the whole atlas again, never only the cells written since.
 */
export function createRegistrationAtlas(three, { createCanvas = null, font = REGISTRATION_FONT } = {}) {
  const { size, cellWidth, cellHeight } = REGISTRATION_ATLAS;
  const canvas = typeof createCanvas === 'function' ? createCanvas(cellWidth, cellHeight) : null;
  const context = canvas?.getContext?.('2d', { willReadFrequently: true }) ?? null;
  if (!context) return null;
  const data = new Uint8Array(4 * size * size);
  const texture = new three.DataTexture(data, size, size, three.RGBAFormat, three.UnsignedByteType);
  texture.magFilter = three.LinearFilter;
  texture.minFilter = three.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.name = 'occ-registrations';
  texture.needsUpdate = true;
  // Whether the atlas is on the current renderer's GPU (three r187 calls onUpdate after each upload). Until it is, the
  // first upload must be the whole atlas: with update ranges three would upload only those rows into a texture it has
  // just allocated empty (texStorage2D), and the cells written before would never come back.
  let uploaded = false;
  texture.onUpdate = () => {
    uploaded = true;
  };
  const slots = createRegistrationSlots();

  function write(text, slot) {
    paintRegistrationCell(context, text, { font });
    const pixels = context.getImageData(0, 0, cellWidth, cellHeight).data;
    const { x, y } = slotRect(slot);
    for (let row = 0; row < cellHeight; row += 1) {
      // The canvas's top row is the cell's top: the highest data row of the cell.
      const start = 4 * ((y + cellHeight - 1 - row) * size + x);
      for (let column = 0; column < cellWidth; column += 1) {
        const at = start + 4 * column;
        data[at] = 255;
        data[at + 1] = 255;
        data[at + 2] = 255;
        data[at + 3] = pixels[4 * (row * cellWidth + column) + 3];
      }
      if (uploaded) texture.addUpdateRange(start, 4 * cellWidth);
    }
    texture.needsUpdate = true;
  }

  return {
    texture,
    update(wanted, options) {
      const answer = slots.update(wanted, options);
      if (answer.written !== null) write(answer.written.text, answer.written.slot);
      return answer;
    },
    slotOf: slots.slotOf,
    used: slots.used,
    restart() {
      uploaded = false;
      texture.clearUpdateRanges();
      texture.needsUpdate = true;
    },
    get pending() {
      return slots.pending;
    },
    dispose() {
      texture.dispose();
    },
  };
}

// ------------------------------------------------------------------------------------------------- the twin in JS

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
// cabinPaint.js's arc (the same ARC_LIMIT).
const arcOf = (height, radius) => radius * Math.asin(clamp(height / radius, -0.995, 0.995));

/**
 * Where a point of a model falls in its registration's cell, the same arithmetic as the shader's registrationPaint,
 * for the tests: `place` the type's registration (cabinLayouts.js: `{ fromTailM, heightM, centreAboveAxisM }`), the
 * point by its `station` from the nose and its `heightM` above the axis on a `side` (L or R) of a fuselage of
 * `radiusM` and `lengthM`, a pixel covering `pxM` `[along, around]` metres; `slot` the instance's cell (−1 none).
 * Answers `{ u, v, show }` (u, v in the cell, 0 to 1; show its fade by distance) or null where nothing is painted.
 */
export function registrationSample(place, { station, heightM, side, radiusM, lengthM, pxM = [0.001, 0.001], slot = 0 }) {
  if (!place || !(slot >= 0)) return null;
  const radius = Math.max(radiusM, 1e-3);
  const cellHeight = place.heightM / REGISTRATION_ATLAS.letterShare;
  const cellWidth = cellHeight * (REGISTRATION_ATLAS.cellWidth / REGISTRATION_ATLAS.cellHeight);
  const toward = side === 'L' ? 1 : -1;
  const u = 0.5 + (toward * (station - (lengthM - place.fromTailM))) / cellWidth;
  const v = 0.5 + (arcOf(heightM, radius) - arcOf(place.centreAboveAxisM, radius)) / cellHeight;
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
  const show = smoothstep(...REGISTRATION_LOOK.fadePx, place.heightM / Math.max(pxM[1], 1e-4));
  return show > 0 ? { u, v, show } : null;
}

// --------------------------------------------------------------------------------------------------------------- GLSL

const f = value => (Number.isInteger(value) ? `${value}.0` : String(value));
const glslColour = hex => `vec3(${linearOf(hex).map(value => value.toFixed(5)).join(', ')})`;

/**
 * The registration's GLSL (the same arithmetic as registrationSample): the shared atlas `occRegistrationAtlas`, and
 * `registrationPaint(colour, slot, p, radius, place, under)`, which paints the letters of the instance's cell `slot`
 * (−1: none) over the colour of a point `p` at the type's `place` (`[fromTailM, centreAboveAxisM, heightM, has]`, the
 * cabin texture's), in the ink for `under` (the paint at the registration's centre, so one ink for all its letters, as
 * the procedural aircraft's paintAt), leaving their cover in `occRegistrationCover`. Needs cabinPaint.js's CABIN_GLSL (occCabinUv, occCabinPx,
 * cabinArc, cabinScale) and liveryMaterial.js's liveryBody declared before. The mip level is set from occCabinPx
 * (textureLod), since derivatives are not defined inside the livery's branches.
 */
export const REGISTRATION_GLSL = `
uniform sampler2D occRegistrationAtlas;
float occRegistrationCover = 0.0;

vec3 registrationPaint(vec3 colour, float slot, vec3 p, float radius, vec4 place, vec3 under) {
  occRegistrationCover = 0.0;
  if (slot < -0.5 || place.w < 0.5) return colour;
  radius = max(radius, 0.001);
  float typeLength = 2.0 * liveryBody.y / max(cabinScale, 0.001);
  float cellH = place.z / ${f(REGISTRATION_ATLAS.letterShare)};
  float cellW = cellH * ${f(REGISTRATION_ATLAS.cellWidth / REGISTRATION_ATLAS.cellHeight)};
  float toward = p.x < 0.0 ? 1.0 : -1.0;
  vec2 cell = vec2(0.5 + toward * (occCabinUv.x - (typeLength - place.x)) / cellW,
    0.5 + (occCabinUv.y - cabinArc(place.y, radius)) / cellH);
  if (cell.x < 0.0 || cell.x > 1.0 || cell.y < 0.0 || cell.y > 1.0) return colour;
  float show = smoothstep(${f(REGISTRATION_LOOK.fadePx[0])}, ${f(REGISTRATION_LOOK.fadePx[1])},
    place.z / max(occCabinPx.y, 0.0001));
  if (show <= 0.0) return colour;
  float s = floor(slot + 0.5);
  vec2 origin = vec2(mod(s, ${f(REGISTRATION_ATLAS.columns)}) * ${f(REGISTRATION_ATLAS.cellWidth)},
    floor(s / ${f(REGISTRATION_ATLAS.columns)}) * ${f(REGISTRATION_ATLAS.cellHeight)});
  vec2 uv = (origin + cell * vec2(${f(REGISTRATION_ATLAS.cellWidth)}, ${f(REGISTRATION_ATLAS.cellHeight)}))
    / ${f(REGISTRATION_ATLAS.size)};
  float texels = max(occCabinPx.x * ${f(REGISTRATION_ATLAS.cellWidth)} / cellW,
    occCabinPx.y * ${f(REGISTRATION_ATLAS.cellHeight)} / cellH);
  float cover = textureLod(occRegistrationAtlas, uv, max(log2(max(texels, 0.0001)), 0.0)).a * show;
  vec3 ink = dot(under, vec3(${LUMA.map(f).join(', ')})) > ${f(REGISTRATION_LOOK.threshold)}
    ? ${glslColour(REGISTRATION_LOOK.dark)} : ${glslColour(REGISTRATION_LOOK.light)};
  occRegistrationCover = cover;
  return mix(colour, ink, cover);
}
`;
