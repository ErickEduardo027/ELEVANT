// @vitest-environment node
import { ShaderLib } from 'three';
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { CABIN_LAYOUTS, CABIN_TYPES, cabinDoorsInFrame, cabinLayoutFor, doorsOnSide, windowRuns } from './cabinLayouts';
import {
  CABIN_COORDS, CABIN_EMISSIVE, CABIN_GLSL, CABIN_LIMITS, CABIN_LOOK, CABIN_ROUGHNESS, CABIN_SIDES, CABIN_SURFACES,
  CABIN_TEXELS, cabinLayoutFromModel, cabinLightLevel, cabinOwnGlass, cabinRow, cabinSample, cabinTextureData, cabinTexels,
  cabinUniforms, createCabinTexture, writeCabinRow,
} from './cabinPaint';
import {
  MODEL_HOOKS, MODEL_PROGRAM_KEYS, SHADING_TIERS, createLiveryTextures, createModelMaterial, createModelUniforms,
  injectModel, liveryFrame,
} from './liveryMaterial';
import { DOOR_KINDS } from './modelContract';
import { AIRCRAFT_TYPES } from './types';

// The cabin painted by the models' shader (Modelos 3D v2, PR 3): the table packed in a texture, a row per type, and
// the shader's arithmetic checked through its twin in JS (cabinSample) at points whose answer is known.

const glsl = value => (Number.isInteger(value) ? `${value}.0` : String(value));
const A320 = cabinLayoutFor('A320');
const A320_TEXELS = cabinTexels(A320);
const RADIUS = 2;
const CLOSE = [0.004, 0.004];
const texel = (data, i) => [...data.subarray(4 * i, 4 * i + 4)];
const windowCentres = row => row.runs.flatMap(run => Array.from({ length: run.count },
  (_, k) => run.fromNoseM + k * row.pitchM));

describe('the cabin texture', () => {
  it('packs every type of the table within its limits, a row each in CABIN_TYPES\' order, none for the others', () => {
    for (const type of CABIN_TYPES) {
      const layout = cabinLayoutFor(type);
      expect(layout.windows.length, type).toBeLessThanOrEqual(CABIN_LIMITS.rows);
      for (const side of CABIN_SIDES) {
        expect(doorsOnSide(layout, side).length, `${type} ${side}`).toBeLessThanOrEqual(CABIN_LIMITS.doors);
        const runs = windowRuns(layout, side).reduce((sum, row) => sum + row.runs.length, 0);
        expect(runs, `${type} ${side}`).toBeLessThanOrEqual(CABIN_LIMITS.runs);
      }
    }
    expect(cabinRow('A319')).toBe(0);
    expect(cabinRow('GLF5')).toBe(CABIN_TYPES.indexOf('GLF5'));
    for (const type of ['C172', 'AS50', 'ZZZZ', null, undefined, 'toString']) expect(cabinRow(type), String(type)).toBe(-1);
    const data = cabinTextureData();
    expect(data).toHaveLength(4 * CABIN_TEXELS.width * CABIN_TYPES.length);
    const row = cabinRow('B744');
    expect([...data.subarray(4 * CABIN_TEXELS.width * row, 4 * CABIN_TEXELS.width * (row + 1))])
      .toEqual([...cabinTexels(CABIN_LAYOUTS.B744)]);
    expect(CABIN_TEXELS.registration).toBe(CABIN_TEXELS.side0 + 2 * CABIN_TEXELS.block);
    expect(CABIN_TEXELS.width).toBe(CABIN_TEXELS.registration + 1);
    expect(() => cabinTexels({ ...A320, windows: [...A320.windows, ...A320.windows, ...A320.windows] })).toThrow(RangeError);
    expect([...cabinTexels(null)].every(value => value === 0)).toBe(true);
  });

  it('holds per type its window rows, per side its doors (box and kind) and runs, and where the joints go', () => {
    const [row] = A320.windows;
    expect(texel(A320_TEXELS, CABIN_TEXELS.rows).map(value => +value.toFixed(4)))
      .toEqual([row.pitchM, row.widthM / 2, row.heightM / 2, row.centreAboveAxisM].map(value => +Math.fround(value).toFixed(4)));
    CABIN_SIDES.forEach((side, s) => {
      const doors = doorsOnSide(A320, side);
      const runs = windowRuns(A320, side)[0].runs;
      expect(texel(A320_TEXELS, CABIN_TEXELS.counts + s)).toEqual([doors.length, runs.length, 0, 0]);
      const base = CABIN_TEXELS.side0 + s * CABIN_TEXELS.block;
      doors.forEach((door, i) => {
        expect(texel(A320_TEXELS, base + i)[0]).toBeCloseTo(door.fromNoseM, 4);
        expect(texel(A320_TEXELS, base + CABIN_LIMITS.doors + i)[0]).toBe(DOOR_KINDS.indexOf(door.kind));
      });
      runs.forEach((run, i) => {
        expect(texel(A320_TEXELS, base + 2 * CABIN_LIMITS.doors + i).slice(0, 3).map(value => +value.toFixed(3)))
          .toEqual([run.fromNoseM, run.count, 0]);
      });
    });
    // The A320 has hold doors on the right only.
    expect(texel(A320_TEXELS, CABIN_TEXELS.counts)[0]).toBe(4);
    expect(texel(A320_TEXELS, CABIN_TEXELS.counts + 1)[0]).toBe(7);
    const [rows, from, to, origin] = texel(A320_TEXELS, CABIN_TEXELS.header);
    expect(rows).toBe(1);
    expect(from).toBeLessThan(5.04 - 0.81 / 2);
    expect(to).toBeGreaterThan(28.6);
    expect(origin).toBeCloseTo(6 + row.pitchM / 2, 4);
  });

  it('makes one float texture for every material, and writes a type\'s row again for a model\'s own doors', () => {
    const texture = createCabinTexture(THREE_PARTS);
    expect(texture.image.width).toBe(CABIN_TEXELS.width);
    expect(texture.image.height).toBe(CABIN_TYPES.length);
    expect(texture.type).toBe(THREE_PARTS.FloatType);
    expect(texture.magFilter).toBe(THREE_PARTS.NearestFilter);
    const version = texture.version;
    expect(writeCabinRow(texture, 'A320', { ...A320, doors: [] })).toBe(true);
    expect(texture.version).toBeGreaterThan(version);
    const at = 4 * CABIN_TEXELS.width * cabinRow('A320');
    expect(texture.image.data[at + 4 * CABIN_TEXELS.counts]).toBe(0);
    expect(writeCabinRow(texture, 'C172', A320)).toBe(false);
    texture.dispose();
  });

  it('takes a model\'s own doors (asset.extras.occ.cabin, source «modelo») back to the table\'s stations', () => {
    const fuselage = { noseYM: 18.9, tailYM: -18.6, axisZM: 2.9 };
    const lengthM = AIRCRAFT_TYPES.A320.lengthM;
    const doors = cabinDoorsInFrame(A320, fuselage, { lengthM });
    const back = cabinLayoutFromModel(A320, { source: 'modelo', doors }, fuselage, { lengthM });
    expect(back.windows).toBe(A320.windows);
    expect(back.doors).toHaveLength(doors.length);
    const firstLeft = back.doors.find(door => door.sides === 'L');
    expect(firstLeft.fromNoseM).toBeCloseTo(A320.doors[0].fromNoseM, 2);
    expect(firstLeft.centreAboveAxisM).toBeCloseTo(A320.doors[0].centreAboveAxisM, 3);
    expect(doorsOnSide(back, 'R')).toHaveLength(doorsOnSide(A320, 'R').length);
    // The table's own doors, or no cabin, stay as they are.
    expect(cabinLayoutFromModel(A320, { source: 'tabla', doors }, fuselage, { lengthM })).toBe(A320);
    expect(cabinLayoutFromModel(null, { source: 'modelo', doors }, fuselage)).toBeNull();
  });
});

describe('the cabin\'s distances (cabinSample, the shader\'s twin)', () => {
  const [row] = windowRuns(A320, 'R');
  const centres = windowCentres(row);
  const sample = (station, heightM, options = {}) => cabinSample(A320_TEXELS, { station, heightM, side: 'R',
    radiusM: RADIUS, pxM: CLOSE, ...options });

  it('up close: a window\'s centre is glass, between two windows the paint, a door\'s middle no window', () => {
    for (const station of centres.slice(0, 5)) {
      expect(sample(station, row.centreAboveAxisM).glass, String(station)).toBeCloseTo(1, 5);
      expect(sample(station + row.pitchM / 2, row.centreAboveAxisM).glass).toBe(0);
    }
    // Above and under the row: paint.
    expect(sample(centres[3], row.centreAboveAxisM + row.heightM).glass).toBe(0);
    // Door 1 (5.04 m): a passenger door, its window high in it, no cabin window in its lower half.
    const door = doorsOnSide(A320, 'R')[0];
    const low = sample(door.fromNoseM, door.centreAboveAxisM - 0.3 * door.heightM);
    expect(low).toMatchObject({ door: 'pax', glass: 0 });
    const high = sample(door.fromNoseM, door.centreAboveAxisM + (CABIN_LOOK.doorWindowRise * door.heightM) / 2);
    expect(high.door).toBe('pax');
    expect(high.glass).toBeCloseTo(1, 5);
    // Its seam: dark at its edge, nothing a hand's width inside.
    expect(sample(door.fromNoseM + door.widthM / 2, door.centreAboveAxisM).seam).toBeGreaterThan(0.9);
    expect(sample(door.fromNoseM + door.widthM / 2 - 0.1, door.centreAboveAxisM - 0.3).seam).toBe(0);
    // A hold door: its seam, no window.
    const hold = doorsOnSide(A320, 'R').find(item => item.kind === 'cargo');
    expect(sample(hold.fromNoseM, hold.centreAboveAxisM)).toMatchObject({ door: 'cargo', glass: 0 });
    // An overwing exit: its window at its centre, at the row's height.
    const exit = doorsOnSide(A320, 'R').find(item => item.kind === 'overwing');
    expect(sample(exit.fromNoseM, exit.centreAboveAxisM).glass).toBeCloseTo(1, 5);
    // On the left side there are no hold doors.
    expect(cabinSample(A320_TEXELS, { station: hold.fromNoseM, heightM: hold.centreAboveAxisM, side: 'L', radiusM: RADIUS,
      pxM: CLOSE }).door).toBeNull();
  });

  it('without its windows (a model whose own glass holds them) keeps the doors, seams and joints, no glass', () => {
    const plain = { windows: false };
    for (const station of centres.slice(0, 5)) expect(sample(station, row.centreAboveAxisM, plain).glass).toBe(0);
    const door = doorsOnSide(A320, 'R')[0];
    const high = sample(door.fromNoseM, door.centreAboveAxisM + (CABIN_LOOK.doorWindowRise * door.heightM) / 2, plain);
    expect(high).toMatchObject({ door: 'pax', glass: 0 });
    expect(sample(door.fromNoseM + door.widthM / 2, door.centreAboveAxisM, plain).seam).toBeGreaterThan(0.9);
    const exit = doorsOnSide(A320, 'R').find(item => item.kind === 'overwing');
    expect(sample(exit.fromNoseM, exit.centreAboveAxisM, plain)).toMatchObject({ door: 'overwing', glass: 0 });
    const [, , , origin] = texel(A320_TEXELS, CABIN_TEXELS.header);
    expect(sample(origin + 2 * row.pitchM * CABIN_LOOK.jointFrames, 0, plain).joint).toBeGreaterThan(0.5);
    expect(cabinUniforms({ type: 'A320', frame: { halfLengthM: 19 }, texture: 'cabin', windows: false }).cabinWindows.value)
      .toBe(0);
    expect(cabinUniforms({ type: 'A320', frame: { halfLengthM: 19 }, texture: 'cabin' }).cabinWindows.value).toBe(1);
  });

  it('never puts a cabin window on a door, in any type, on either side', () => {
    for (const type of CABIN_TYPES) {
      const layout = cabinLayoutFor(type);
      const texels = cabinTexels(layout);
      const radiusM = AIRCRAFT_TYPES[type].fuselageDiaM / 2;
      for (const side of CABIN_SIDES) {
        for (const door of doorsOnSide(layout, side)) {
          for (const deck of layout.windows) {
            const height = deck.centreAboveAxisM;
            if (Math.abs(height - door.centreAboveAxisM) > door.heightM / 2 - 0.05) continue;
            const doorWindow = door.kind === 'overwing' ? CABIN_LOOK.overwingWindow : CABIN_LOOK.doorWindow;
            const windowCentre = door.centreAboveAxisM + (door.kind === 'overwing' ? 0
              : (CABIN_LOOK.doorWindowRise * door.heightM) / 2);
            const inDoorWindow = door.kind !== 'cargo' && Math.abs(height - windowCentre) < doorWindow[1] + 0.05;
            for (const share of [-0.4, -0.2, 0.2, 0.4]) {
              const station = door.fromNoseM + share * door.widthM;
              if (inDoorWindow && Math.abs(station - door.fromNoseM) < doorWindow[0] + 0.05) continue;
              const at = cabinSample(texels, { station, heightM: height, side, radiusM, pxM: CLOSE });
              expect(at.glass, `${type} ${side} ${door.id} ${share}`).toBe(0);
            }
          }
        }
      }
    }
  });

  it('far away melts the windows into an even band, and farther still into nothing: no moiré', () => {
    const middle = centres[8];
    // 20 cm a pixel: a window a pixel wide; between two windows and on one, the same band.
    const far = { pxM: [0.2, 0.2] };
    const on = sample(middle, row.centreAboveAxisM, far).glass;
    const between = sample(middle + row.pitchM / 2, row.centreAboveAxisM, far).glass;
    expect(on).toBeGreaterThan(0.2);
    expect(on).toBeLessThan(0.5);
    expect(between).toBeCloseTo(on, 5);
    // The band covers the row's share of glass.
    expect(on).toBeCloseTo(CABIN_LOOK.bandShare * (row.widthM / row.pitchM), 2);
    // A metre a pixel: the row is a third of a pixel high, nothing.
    expect(sample(middle, row.centreAboveAxisM, { pxM: [1, 1] }).glass).toBe(0);
    // In between, the windows blend from their shapes to the band as they shrink: never brighter than up close.
    for (const px of [0.004, 0.05, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5, 0.8]) {
      const value = sample(middle, row.centreAboveAxisM, { pxM: [px, px] }).glass;
      expect(value, String(px)).toBeGreaterThanOrEqual(0);
      expect(value, String(px)).toBeLessThanOrEqual(1);
    }
  });

  it('draws soft joints between the windows up close only, and the door seams fade with the door', () => {
    const [, from, , origin] = texel(A320_TEXELS, CABIN_TEXELS.header);
    expect(from).toBeLessThan(origin);
    // The lap joint above the windows, along the skin from the row's centre (heights read as arcs, as the shader does).
    const belt = RADIUS * Math.sin((RADIUS * Math.asin(row.centreAboveAxisM / RADIUS) + row.heightM / 2
      + CABIN_LOOK.beltGapM) / RADIUS);
    const ring = origin + 2 * row.pitchM * CABIN_LOOK.jointFrames;
    expect(sample(ring, 0).joint).toBeGreaterThan(0.5);
    expect(sample(centres[6], belt).joint).toBeGreaterThan(0.5);
    // Off the joints, nothing; far away, nothing.
    expect(sample(ring + 0.3, 0).joint).toBe(0);
    expect(sample(ring, 0, { pxM: [0.05, 0.05] }).joint).toBe(0);
    // A joint never crosses a window: the rings fall between two of them.
    expect(sample(ring, row.centreAboveAxisM).glass).toBe(0);
    const door = doorsOnSide(A320, 'R')[0];
    const edge = [door.fromNoseM + door.widthM / 2, door.centreAboveAxisM];
    expect(sample(...edge, { pxM: [0.05, 0.05] }).seam).toBeGreaterThan(0.2);
    // A door 1.85 m high under 4 pixels: no seam.
    expect(sample(...edge, { pxM: [0.6, 0.6] }).seam).toBe(0);
  });
});

describe('the cabin in the models\' shader', () => {
  const SOURCES = Object.freeze({ pbr: ShaderLib.standard, lambert: ShaderLib.lambert });
  const sourcesOf = tier => ({ vertexShader: SOURCES[tier].vertexShader, fragmentShader: SOURCES[tier].fragmentShader });

  it('is the twin\'s arithmetic with the same constants, and the chain paints it under the name in both tiers', () => {
    for (const value of [CABIN_LOOK.windowCorner, CABIN_LOOK.doorCorner, CABIN_LOOK.seamM, CABIN_LOOK.rimM,
      CABIN_LOOK.jointM, CABIN_LOOK.bandShare, CABIN_LOOK.doorWindowRise, CABIN_LOOK.beltGapM, CABIN_LOOK.lowerLapC,
      ...CABIN_LOOK.windowDetailPx, ...CABIN_LOOK.bandPx, ...CABIN_LOOK.doorPx, ...CABIN_LOOK.jointFadeM]) {
      expect(CABIN_GLSL, String(value)).toContain(glsl(value));
    }
    expect(CABIN_GLSL).toContain(`for (int i = 0; i < ${CABIN_LIMITS.doors}; i++)`);
    expect(CABIN_GLSL).toContain(`for (int i = 0; i < ${CABIN_LIMITS.runs}; i++)`);
    expect(CABIN_GLSL).toContain(`int base = ${CABIN_TEXELS.side0} + side * ${CABIN_TEXELS.block};`);
    // A model whose own glass holds the windows (cabinWindows 0): no window run, no window in a door.
    // A door farther along the fuselage alone than the nearest so far is skipped before its asin and its box.
    expect(CABIN_GLSL).toContain('if (abs(uv.x - d.x) - d.z >= doorD) continue;');
    expect(CABIN_GLSL).toContain('uniform float cabinWindows;');
    expect(CABIN_GLSL).toContain('if (cabinWindows < 0.5 || float(i) >= counts.y) break;');
    expect(CABIN_GLSL).toContain('if (cabinWindows > 0.5 && kind < ');
    // The derivatives at the top of main, before any branch; the antialiasing by fwidth.
    expect(CABIN_COORDS).toContain('occCabinPx = fwidth(occCabinUv);');
    // No reserved word of GLSL ES 3.0 as a name.
    expect(CABIN_GLSL).not.toMatch(/\b(?:half|input|output|filter|sample|sizeof|cast|namespace)\b/);
    for (const tier of SHADING_TIERS) {
      const shader = injectModel(sourcesOf(tier), { tier });
      expect(shader.fragmentShader).toContain(CABIN_GLSL);
      const main = shader.fragmentShader.indexOf('void main()');
      const coords = shader.fragmentShader.indexOf('occCabinPx = fwidth(occCabinUv);');
      const colour = shader.fragmentShader.indexOf('diffuseColor.rgb = liveryColour(');
      expect(coords).toBeGreaterThan(main);
      expect(colour).toBeGreaterThan(coords);
      // The cabin over the body's paint zones only, before the lettering, which keeps its glass and glow off.
      expect(shader.fragmentShader).toMatch(/if \(zone < 3\.5\) \{\s+colour = cabinPaint\(colour, p, liveryFin\.w\);/);
      expect(shader.fragmentShader.indexOf('colour = cabinPaint(')).toBeLessThan(
        shader.fragmentShader.indexOf('vec4 letter = liveryLettering(p, zone, row);', shader.fragmentShader.indexOf('colour = cabinPaint(')));
      expect(shader.fragmentShader).toContain('occCabinGlow *= 1.0 - letter.a;');
      // The glow by night, after three's emissive map.
      expect(shader.fragmentShader).toMatch(/#include <emissivemap_fragment>\s+totalEmissiveRadiance \+= occCabinGlow;/);
      expect(shader.fragmentShader.indexOf(CABIN_EMISSIVE.trim()))
        .toBeLessThan(shader.fragmentShader.indexOf('#include <lights_fragment_begin>'));
    }
    expect(MODEL_HOOKS.common.map(([, hook]) => hook)).toContain('#include <emissivemap_fragment>');
    // PBR: the glass smooth, after the surface's own roughness.
    const pbr = injectModel(sourcesOf('pbr'), { tier: 'pbr' });
    expect(pbr.fragmentShader).toContain(CABIN_ROUGHNESS);
    expect(CABIN_ROUGHNESS).toContain(glsl(CABIN_LOOK.glassRoughness));
    expect(pbr.fragmentShader.indexOf(CABIN_ROUGHNESS)).toBeGreaterThan(pbr.fragmentShader.indexOf('metalnessFactor = occSurface'));
    expect(injectModel(sourcesOf('lambert'), { tier: 'lambert' }).fragmentShader).not.toContain(CABIN_ROUGHNESS);
    // Hook for _DETAIL: the cabin goes on the paint only.
    expect(CABIN_SURFACES).toEqual(['paint']);
  });

  it('keeps one program per tier: every type\'s material compiles the same shader, its row a uniform', () => {
    const textures = createLiveryTextures(THREE_PARTS);
    expect(textures.cabin.image.height).toBe(CABIN_TYPES.length);
    const uniforms = createModelUniforms(THREE_PARTS);
    expect(uniforms.occCabinLight.value).toBe(0);
    const frameOf = type => liveryFrame(new Float32Array(0), AIRCRAFT_TYPES[type]);
    for (const tier of SHADING_TIERS) {
      const compiled = ['A320', 'B744', 'C172', 'AT76'].map(type => {
        const material = createModelMaterial(THREE_PARTS, { tier, frame: frameOf(type), textures, uniforms, type,
          spec: AIRCRAFT_TYPES[type] });
        const shader = { uniforms: {}, ...sourcesOf(tier) };
        material.onBeforeCompile(shader);
        expect(material.customProgramCacheKey()).toBe(MODEL_PROGRAM_KEYS[tier]);
        material.dispose();
        return { type, shader };
      });
      const [first] = compiled;
      for (const { type, shader } of compiled) {
        expect(shader.fragmentShader, type).toBe(first.shader.fragmentShader);
        expect(shader.vertexShader, type).toBe(first.shader.vertexShader);
        expect(shader.uniforms.cabinRow.value, type).toBe(cabinRow(type));
        expect(shader.uniforms.cabinData.value, type).toBe(textures.cabin);
        expect(shader.uniforms.occCabinLight, type).toBe(uniforms.occCabinLight);
      }
      // C172: no cabin.
      expect(compiled[2].shader.uniforms.cabinRow.value).toBe(-1);
    }
    // A plain part (glass, dark) paints no cabin.
    const plain = createModelMaterial(THREE_PARTS, { surface: 'glass', textures, uniforms, type: 'A320',
      spec: AIRCRAFT_TYPES.A320 });
    expect(plain.userData.liveryUniforms.cabinRow.value).toBe(-1);
    plain.dispose();
    textures.dispose();
  });

  it('stretches the stations from the type\'s length to the model\'s, and binds a texture even without the cabin\'s', () => {
    const frame = { halfLengthM: 19, yMinM: -19 };
    expect(cabinUniforms({ type: 'A320', frame, spec: { lengthM: 37.57 }, texture: 'cabin' }))
      .toMatchObject({ cabinRow: { value: cabinRow('A320') }, cabinData: { value: 'cabin' } });
    expect(cabinUniforms({ type: 'A320', frame, spec: { lengthM: 37.57 }, texture: 'cabin' }).cabinScale.value)
      .toBeCloseTo(38 / 37.57, 6);
    expect(cabinUniforms({ type: 'A320', frame, spec: null, texture: null, fallback: 'palette' }))
      .toMatchObject({ cabinRow: { value: -1 }, cabinScale: { value: 1 }, cabinData: { value: 'palette' } });
  });

  // PR 5: a model whose own glass holds its cabin windows (cabinWindows 0) has that glass glow by night.
  it('glows a model\'s own glass along the cabin\'s windows on the fuselage, never the cockpit\'s, and only for those models', () => {
    const [row] = windowRuns(A320, 'R');
    const first = row.runs[0].fromNoseM;
    const own = (station, xM, heightM, windows = false) => cabinOwnGlass(A320_TEXELS, { station, xM, heightM,
      radiusM: RADIUS, windows });
    expect(own(first, RADIUS, row.centreAboveAxisM)).toBe(1);
    expect(own(first - row.pitchM / 2 + 0.01, -RADIUS, row.centreAboveAxisM)).toBe(1);
    expect(own(windowCentres(row).at(-1), RADIUS, row.centreAboveAxisM)).toBe(1);
    // The cockpit's glass, a wing's glass off the fuselage, and a model whose windows the cabin paints.
    expect(own(2, 1.5, 0.8)).toBe(0);
    expect(own(first + 3, 8, 0)).toBe(0);
    expect(own(first, RADIUS, row.centreAboveAxisM, true)).toBe(0);
    expect(cabinOwnGlass(cabinTexels(null), { station: first, xM: RADIUS, heightM: 0, radiusM: RADIUS, windows: false }))
      .toBe(0);
    // The shader: the same function, called for the glass surface of a livery's model, in both tiers.
    expect(CABIN_GLSL).toContain('float cabinOwnGlass(vec3 p, float radius) {');
    expect(CABIN_GLSL).toContain(glsl(CABIN_LOOK.ownGlassReach));
    for (const tier of SHADING_TIERS) {
      const shader = injectModel(sourcesOf(tier), { tier }).fragmentShader;
      expect(shader).toMatch(/diffuseColor\.rgb = occSurfaceColour\(occSurface\);\s+\/\/[^\n]*\n\s+if \(vLiveryIndex > -0\.5 && abs\(occSurface - 1\.0\) < 0\.5\) cabinOwnGlow\(vLiveryPos, liveryFin\.w\);/);
    }
  });

  it('lights the cabins from sunset to the end of the civil twilight, and at night without a sun', () => {
    expect(cabinLightLevel({ elevationDeg: 30 })).toBe(0);
    expect(cabinLightLevel({ elevationDeg: 0 })).toBe(0);
    expect(cabinLightLevel({ elevationDeg: -3 })).toBeCloseTo(0.5, 6);
    expect(cabinLightLevel({ elevationDeg: -6 })).toBe(1);
    expect(cabinLightLevel({ elevationDeg: -40 })).toBe(1);
    expect(cabinLightLevel(null)).toBe(1);
  });
});
