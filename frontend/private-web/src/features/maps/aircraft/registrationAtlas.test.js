// @vitest-environment node
import { BufferGeometry, DataTexture, Float32BufferAttribute, ShaderLib } from 'three';
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { cabinLayoutFor } from './cabinLayouts';
import { CABIN_TEXELS, cabinTexels } from './cabinPaint';
import {
  LIVERY_BANDS, createLiveryTextures, createModelMaterial, injectModel, liveryBodyZone, liveryFrame,
} from './liveryMaterial';
import { writeInstanceState, writeRegistrationSlots } from './modelAircraft';
import {
  REGISTRATION_ATLAS, REGISTRATION_GLSL, REGISTRATION_LOOK, createRegistrationAtlas, createRegistrationSlots,
  normalizeRegistration, paintRegistrationCell, registrationAtlasUv, registrationInkOn, registrationSample, slotRect,
} from './registrationAtlas';
import { AIRCRAFT_TYPES } from './types';

// The flight's registration painted on the 3D models (Modelos 3D v2, PR 3): the text as the atlas writes it, the
// lending of its cells (least recently used, one new per frame), the cell written and uploaded alone, and where a point
// of a model reads in its cell, from both sides, through the shader's twin in JS (registrationSample).

const A320 = cabinLayoutFor('A320');
const PLACE = A320.registration;
const LENGTH = AIRCRAFT_TYPES.A320.lengthM;
const RADIUS = 2;
const CLOSE = [0.004, 0.004];

// A 2D context that records the text it writes and whose image is cover 255 on its top row only.
function fakeContext(width, height) {
  const written = [];
  const context = {
    written,
    clearRect() {},
    fillText(text, x, y, maxWidth) {
      written.push({ text, x, y, maxWidth, font: context.font });
    },
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(4 * w * h);
      for (let column = 0; column < w; column += 1) data[4 * column + 3] = 255;
      return { data, width: w, height: h };
    },
  };
  return { width, height, getContext: () => context, context };
}

describe('the registration as the atlas writes it', () => {
  it('keeps capitals, digits and single hyphens, at most eight characters; nothing readable is no registration', () => {
    expect(normalizeRegistration('zz-cmp1')).toBe('ZZ-CMP1');
    expect(normalizeRegistration('  n123ab ')).toBe('N123AB');
    expect(normalizeRegistration('HK–4955')).toBe('HK4955');
    expect(normalizeRegistration('ñ-abc')).toBe('N-ABC');
    expect(normalizeRegistration('--x--y--')).toBe('X-Y');
    expect(normalizeRegistration('ABCDEFGHIJ')).toBe('ABCDEFGH');
    // Cut at eight, a hyphen left at the end goes.
    expect(normalizeRegistration('ABCDEFG-H')).toBe('ABCDEFG');
    for (const text of [null, undefined, '', '   ', '***', '-', 42, {}]) expect(normalizeRegistration(text)).toBeNull();
  });

  it('inks dark on a light paint and light on a dark one', () => {
    expect(registrationInkOn('#ffffff')).toBe(REGISTRATION_LOOK.dark);
    expect(registrationInkOn('#e9eef2')).toBe(REGISTRATION_LOOK.dark);
    expect(registrationInkOn('#0b2a5b')).toBe(REGISTRATION_LOOK.light);
    expect(registrationInkOn('#1d2833')).toBe(REGISTRATION_LOOK.light);
  });
});

describe('the cells of the atlas', () => {
  it('is 1024 × 1024 texels of 128 cells, each its own rectangle', () => {
    const { size, columns, rows, cellWidth, cellHeight, capacity } = REGISTRATION_ATLAS;
    expect([size, capacity]).toEqual([1024, 128]);
    expect(columns * cellWidth).toBe(size);
    expect(rows * cellHeight).toBe(size);
    expect(columns * rows).toBe(capacity);
    const seen = new Set();
    for (let slot = 0; slot < capacity; slot += 1) {
      const { x, y } = slotRect(slot);
      expect(x + cellWidth <= size && y + cellHeight <= size).toBe(true);
      seen.add(`${x},${y}`);
    }
    expect(seen.size).toBe(capacity);
  });

  it('writes at most one new registration a frame: the others wait with no cell', () => {
    const slots = createRegistrationSlots({ capacity: 4 });
    expect(slots.update(['A', 'B', 'C'], { frame: 1 })).toEqual({ written: { text: 'A', slot: 0 }, pending: true });
    expect(slots.slotOf('A')).toBe(0);
    expect(slots.slotOf('B')).toBe(-1);
    // The same frame again writes nothing more.
    expect(slots.update(['A', 'B', 'C'], { frame: 1 }).written).toBeNull();
    expect(slots.update(['A', 'B', 'C'], { frame: 2 }).written).toEqual({ text: 'B', slot: 1 });
    expect(slots.update(['A', 'B', 'C'], { frame: 3 })).toEqual({ written: { text: 'C', slot: 2 }, pending: false });
    expect(slots.used()).toBe(3);
    expect(slots.slotOf(null)).toBe(-1);
    // Nulls are no registration and ask for nothing.
    expect(slots.update([null, undefined], { frame: 4 })).toEqual({ written: null, pending: false });
  });

  it('lends a full atlas\'s least recently used cell, never one wanted now', () => {
    const slots = createRegistrationSlots({ capacity: 3 });
    ['A', 'B', 'C'].forEach((text, frame) => slots.update([text], { frame }));
    // A used again, then C: B is the least recently used.
    slots.update(['A'], { frame: 10 });
    slots.update(['C'], { frame: 11 });
    expect(slots.update(['D'], { frame: 12 }).written).toEqual({ text: 'D', slot: slots.slotOf('D') });
    expect(slots.slotOf('B')).toBe(-1);
    expect(slots.slotOf('D')).toBe(1);
    // Every cell wanted now: the fourth waits, and nothing can be lent, so nothing is pending.
    expect(slots.update(['A', 'C', 'D', 'E'], { frame: 13 })).toEqual({ written: null, pending: false });
    expect(slots.slotOf('E')).toBe(-1);
    expect(['A', 'C', 'D'].map(slots.slotOf)).toEqual([0, 2, 1]);
    // Once A is no longer wanted, E takes its cell.
    expect(slots.update(['C', 'D', 'E'], { frame: 14 }).written).toEqual({ text: 'E', slot: 0 });
  });

  it('writes the cell on its canvas, flips it into the texture and uploads only that cell, row by row', () => {
    const canvases = [];
    const atlas = createRegistrationAtlas(THREE_PARTS, {
      createCanvas: (width, height) => {
        const canvas = fakeContext(width, height);
        canvases.push(canvas);
        return canvas;
      },
    });
    expect(canvases.map(({ width, height }) => [width, height])).toEqual([[256, 32]]);
    expect(atlas.texture).toBeInstanceOf(DataTexture);
    expect([atlas.texture.image.width, atlas.texture.image.height]).toEqual([1024, 1024]);
    expect(atlas.texture.generateMipmaps).toBe(true);
    // Once on the GPU (three calls onUpdate after an upload), a cell written goes up alone.
    atlas.texture.onUpdate(atlas.texture);
    const version = atlas.texture.version;
    atlas.update(['ZZ-CMP1', 'N123AB', 'HK4955'], { frame: 1 });
    atlas.update(['ZZ-CMP1', 'N123AB', 'HK4955'], { frame: 1 });
    // One registration written in the frame, whatever asked.
    expect(canvases[0].context.written.map(item => item.text)).toEqual(['ZZ-CMP1']);
    expect(atlas.texture.version).toBe(version + 1);
    const ranges = atlas.texture.updateRanges;
    expect(ranges).toHaveLength(REGISTRATION_ATLAS.cellHeight);
    for (const range of ranges) expect(range.count).toBe(4 * REGISTRATION_ATLAS.cellWidth);
    // The canvas's top row (cover 255 here) is the cell's highest data row: v grows up the letters.
    const { size, cellHeight } = REGISTRATION_ATLAS;
    const top = 4 * (cellHeight - 1) * size;
    const bottom = 0;
    expect(atlas.texture.image.data[top + 3]).toBe(255);
    expect(atlas.texture.image.data[bottom + 3]).toBe(0);
    expect(atlas.used()).toBe(1);
    atlas.update(['ZZ-CMP1', 'N123AB'], { frame: 2 });
    expect(atlas.slotOf('N123AB')).toBe(1);
    // Slot 1 is the second column: its rows start 256 texels in.
    expect(atlas.texture.updateRanges.at(-1).start % (4 * size)).toBe(4 * 256);
    atlas.dispose();
  });

  it('uploads the whole atlas to a renderer that has none of it: first, and after a context restored', () => {
    const atlas = createRegistrationAtlas(THREE_PARTS, { createCanvas: (width, height) => fakeContext(width, height) });
    // Written before its first upload: no ranges, so that upload carries every cell.
    atlas.update(['ZZ-CMP1'], { frame: 1 });
    expect(atlas.texture.updateRanges).toHaveLength(0);
    atlas.texture.onUpdate(atlas.texture);
    atlas.update(['ZZ-CMP1', 'N123AB'], { frame: 2 });
    expect(atlas.texture.updateRanges).toHaveLength(REGISTRATION_ATLAS.cellHeight);
    // A new renderer (the context restored): its ranges dropped and the atlas uploaded whole, even with a cell written
    // before that upload; the cells written before keep their slots and their texels.
    const version = atlas.texture.version;
    atlas.restart();
    expect(atlas.texture.updateRanges).toHaveLength(0);
    expect(atlas.texture.version).toBeGreaterThan(version);
    atlas.update(['ZZ-CMP1', 'N123AB', 'HK4955'], { frame: 3 });
    expect(atlas.slotOf('HK4955')).toBe(2);
    expect(atlas.texture.updateRanges).toHaveLength(0);
    expect(atlas.texture.image.data[4 * (REGISTRATION_ATLAS.cellHeight - 1) * REGISTRATION_ATLAS.size + 3]).toBe(255);
    // Up again: a cell goes alone once more.
    atlas.texture.onUpdate(atlas.texture);
    atlas.update(['ZZ-CMP1', 'N123AB', 'HK4955', 'PT-MXA'], { frame: 4 });
    expect(atlas.texture.updateRanges).toHaveLength(REGISTRATION_ATLAS.cellHeight);
    atlas.dispose();
  });

  it('is no atlas without a 2D canvas', () => {
    expect(createRegistrationAtlas(THREE_PARTS)).toBeNull();
    expect(createRegistrationAtlas(THREE_PARTS, { createCanvas: () => ({ getContext: () => null }) })).toBeNull();
  });

  it('writes the letters centred, their capitals letterShare of the cell, within its width', () => {
    const { context } = fakeContext(256, 32);
    paintRegistrationCell(context, 'ZZ-CMP1');
    const [written] = context.written;
    expect(written.text).toBe('ZZ-CMP1');
    expect(written.x).toBe(REGISTRATION_ATLAS.cellWidth / 2);
    expect(written.maxWidth).toBeLessThan(REGISTRATION_ATLAS.cellWidth);
    expect(written.font).toMatch(/^600 31px /);
    paintRegistrationCell(context, null);
    expect(context.written).toHaveLength(1);
  });
});

describe('where a point of a model reads in its cell (the shader\'s twin)', () => {
  const centre = LENGTH - PLACE.fromTailM;
  const sample = (station, heightM, side, extra = {}) => registrationSample(PLACE,
    { station, heightM, side, radiusM: RADIUS, lengthM: LENGTH, pxM: CLOSE, ...extra });

  it('puts the middle of the cell at the table\'s place of the type', () => {
    const middle = sample(centre, PLACE.centreAboveAxisM, 'R');
    expect(middle.u).toBeCloseTo(0.5, 6);
    expect(middle.v).toBeCloseTo(0.5, 6);
    expect(middle.show).toBe(1);
    // The cell's height is the letters' over letterShare; outside it nothing is painted.
    const cellHeight = PLACE.heightM / REGISTRATION_ATLAS.letterShare;
    expect(sample(centre, PLACE.centreAboveAxisM + 0.6 * cellHeight, 'R')).toBeNull();
    expect(sample(centre + 5 * cellHeight, PLACE.centreAboveAxisM, 'L')).toBeNull();
  });

  it('is never mirrored: from either side, left to right on the viewer\'s screen is left to right in the cell', () => {
    // The model's frame: x to the right of the aircraft, y toward the nose, z up; a station from the nose is
    // (noseY − y). A viewer outside a side looks along −normal with z up; their right hand is forward × up.
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    for (const [side, normal] of [['R', [1, 0, 0]], ['L', [-1, 0, 0]]]) {
      const right = cross(normal.map(value => -value), [0, 0, 1]);
      expect(right[0]).toBe(0);
      // A step to the viewer's right moves the station by −right.y (y toward the nose).
      const step = 0.05;
      const here = sample(centre, PLACE.centreAboveAxisM, side);
      const there = sample(centre - right[1] * step, PLACE.centreAboveAxisM, side);
      expect(there.u, side).toBeGreaterThan(here.u);
      // Up the side is up the letters.
      expect(sample(centre, PLACE.centreAboveAxisM + step, side).v, side).toBeGreaterThan(here.v);
      // And in the atlas: a greater u is further right in the canvas the letters were written on (its x).
      const [u0, v0] = registrationAtlasUv(5, [here.u, here.v]);
      const [u1, v1] = registrationAtlasUv(5, [there.u, there.v]);
      expect(u1).toBeGreaterThan(u0);
      expect(v1).toBeCloseTo(v0, 9);
    }
  });

  it('reads the same letter at the same place of the cell from both sides', () => {
    // The first letters stand at the viewer's left on both sides: toward the tail on the right side, toward the nose
    // on the left.
    const cellWidth = (PLACE.heightM / REGISTRATION_ATLAS.letterShare) * (REGISTRATION_ATLAS.cellWidth
      / REGISTRATION_ATLAS.cellHeight);
    expect(sample(centre + 0.3 * cellWidth, PLACE.centreAboveAxisM, 'R').u).toBeCloseTo(0.2, 6);
    expect(sample(centre - 0.3 * cellWidth, PLACE.centreAboveAxisM, 'L').u).toBeCloseTo(0.2, 6);
  });

  it('paints nothing for an instance without a registration, nor for a type without a place', () => {
    expect(sample(centre, PLACE.centreAboveAxisM, 'R', { slot: -1 })).toBeNull();
    expect(registrationSample(null, { station: centre, heightM: PLACE.centreAboveAxisM, side: 'R', radiusM: RADIUS,
      lengthM: LENGTH })).toBeNull();
    // A geometry written without cells holds −1 for every instance, and a cell is written back only when it changes.
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3));
    writeInstanceState(THREE_PARTS, geometry, { capacity: 4, count: 4, liveries: ['CMP', 'CMP', null, 'DAL'] });
    // Modelos 3D v2 (PR 4): the cell is the z of each instance's occMisc.
    const cells = () => [0, 1, 2, 3].map(at => geometry.getAttribute('occMisc').getZ(at));
    expect(cells()).toEqual([-1, -1, -1, -1]);
    const slots = [3, -1, -1, 0];
    expect(writeRegistrationSlots(geometry, 4, at => slots[at])).toBe(true);
    expect(cells()).toEqual(slots);
    expect(writeRegistrationSlots(geometry, 4, at => slots[at])).toBe(false);
  });

  it('fades out by the size of its letters on screen, so it never shimmers far away', () => {
    const at = pxM => sample(centre, PLACE.centreAboveAxisM, 'R', { pxM });
    const [fadeOut, fadeIn] = REGISTRATION_LOOK.fadePx;
    expect(at([PLACE.heightM / (fadeIn + 1), PLACE.heightM / (fadeIn + 1)]).show).toBe(1);
    const half = at([PLACE.heightM / ((fadeOut + fadeIn) / 2), PLACE.heightM / ((fadeOut + fadeIn) / 2)]).show;
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
    expect(at([PLACE.heightM / (fadeOut - 1), PLACE.heightM / (fadeOut - 1)])).toBeNull();
  });
});

describe('the registration in the models\' material', () => {
  it('takes one ink for all its letters even where they cross a cheatline (the CRJ900\'s)', () => {
    const place = cabinLayoutFor('CRJ9').registration;
    const radius = AIRCRAFT_TYPES.CRJ9.fuselageDiaM / 2;
    const zoneAt = heightM => liveryBodyZone(heightM / radius);
    // Its letters' bottom and top fall in different zones of the side…
    const low = zoneAt(place.centreAboveAxisM - place.heightM / 2);
    const high = zoneAt(place.centreAboveAxisM + place.heightM / 2);
    expect(low).not.toBe(high);
    // …and the shader inks them by the zone at their centre alone, the same as liveryZone's on the side.
    expect(liveryBodyZone(place.centreAboveAxisM / radius)).toBe(zoneAt(place.centreAboveAxisM));
    expect(liveryBodyZone(LIVERY_BANDS.belly - 0.01)).toBe(3);
    expect(liveryBodyZone(LIVERY_BANDS.cheatline2 - 0.01)).toBe(1);
    expect(liveryBodyZone((LIVERY_BANDS.cheatlineLow + LIVERY_BANDS.cheatlineHigh) / 2)).toBe(2);
    expect(liveryBodyZone(0.5)).toBe(0);
  });

  it('packs every type\'s place in its cabin row', () => {
    const texels = cabinTexels(A320);
    const at = 4 * CABIN_TEXELS.registration;
    expect([...texels.subarray(at, at + 4)].map(value => +value.toFixed(3)))
      .toEqual([PLACE.fromTailM, PLACE.centreAboveAxisM, PLACE.heightM, 1].map(value => +Math.fround(value).toFixed(3)));
    expect([...cabinTexels(null).subarray(at, at + 4)]).toEqual([0, 0, 0, 0]);
  });

  it('paints it over the body under the name, reading the instance\'s cell, with the mip level set by hand', () => {
    const spec = AIRCRAFT_TYPES.A320;
    const textures = createLiveryTextures(THREE_PARTS, { createCanvas: (width, height) => fakeContext(width, height) });
    expect(textures.registrations).not.toBeNull();
    const material = createModelMaterial(THREE_PARTS, { frame: liveryFrame(null, spec), textures, type: 'A320', spec });
    expect(material.userData.liveryUniforms.occRegistrationAtlas.value).toBe(textures.registrations.texture);
    const shader = { vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader,
      uniforms: {} };
    material.onBeforeCompile(shader);
    expect(shader.vertexShader).toContain('attribute vec4 occMisc;');
    expect(shader.vertexShader).toContain('vLiveryRegistration = liveryEnabled > 0.5 ? occMisc.z : -1.0;');
    expect(shader.fragmentShader).toContain(REGISTRATION_GLSL);
    expect(shader.fragmentShader).toContain(`vec4 place = cabinTexel(${CABIN_TEXELS.registration});`);
    expect(shader.fragmentShader).toContain('registrationPaint(colour, vLiveryRegistration, p, liveryFin.w, place, under)');
    // No implicit derivatives inside the livery's branches: the atlas is read at an explicit level.
    expect(REGISTRATION_GLSL).toContain('textureLod(occRegistrationAtlas');
    expect(REGISTRATION_GLSL).not.toMatch(/\btexture\(/);
    expect(REGISTRATION_GLSL).toContain('if (slot < -0.5 || place.w < 0.5) return colour;');
    // One ink for the whole registration: chosen by the paint at its centre's height (liveryBodyZone of the place),
    // never by the paint under each of its letters.
    expect(REGISTRATION_GLSL).toContain('vec3 ink = dot(under, vec3(');
    expect(REGISTRATION_GLSL).not.toContain('dot(colour,');
    expect(shader.fragmentShader).toContain(
      'texelFetch(liveryPalette, ivec2(int(liveryBodyZone(place.y / max(liveryFin.w, 0.001))),');
    // The shader's own direction and flip, the twin's (never mirrored): u toward the tail on the left (x < 0), toward
    // the nose on the right; v up the side; the cell's rows from the bottom of the atlas, as slotRect lays them.
    expect(REGISTRATION_GLSL).toContain('float toward = p.x < 0.0 ? 1.0 : -1.0;');
    expect(REGISTRATION_GLSL).toContain('vec2 cell = vec2(0.5 + toward * (occCabinUv.x - (typeLength - place.x)) / cellW,');
    expect(REGISTRATION_GLSL).toContain('0.5 + (occCabinUv.y - cabinArc(place.y, radius)) / cellH);');
    expect(REGISTRATION_GLSL).toContain(`floor(s / ${REGISTRATION_ATLAS.columns}.0) * ${REGISTRATION_ATLAS.cellHeight}.0);`);
    expect(REGISTRATION_GLSL).toContain(`vec2 uv = (origin + cell * vec2(${REGISTRATION_ATLAS.cellWidth}.0, ${
      REGISTRATION_ATLAS.cellHeight}.0))`);
    // Lambert paints it too, in the same chain.
    expect(injectModel({ vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader },
      { tier: 'lambert' }).fragmentShader).toContain('registrationPaint(');
    textures.dispose();
  });
});
