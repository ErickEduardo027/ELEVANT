// @vitest-environment node
import { ShaderLib } from 'three';
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import {
  DRIVER_CODES, PART_KINDS, PART_SAMPLES, chainPivot, interpolateSamples, partMatrix, sampleChain,
  spinRevolutionsPerSecond, transformPoint,
} from './partsMath';
import {
  MAX_PART_ID, PARTS_BEGIN_GLSL, PARTS_BEGINNORMAL_GLSL, PARTS_GLSL, ROW_HEAD, applyPose, buildPartTexture,
  injectParts, partPoseFromTexture, partTextureData,
} from './partsTexture';

// The moving parts on the GPU: one row of a float texture per part, read by the vertex shader for the part of each
// vertex, and its JavaScript mirror.

const leg = {
  id: 2, name: 'MLGFittingL', kind: 'gear-leg', driver: 'gear',
  chain: [
    { op: 'translate', axis: [0, 0, 1], keys: [[0, 0.3], [1, 0]] },
    { op: 'rotate', pivot: [-3.8, -1.2, -0.9], axis: [0, 1, 0], keys: [[0, -90], [0.2, -90], [0.8, 0], [1, 0]] },
  ],
};
const fan = { id: 5, name: 'n1.fan', kind: 'fan', driver: 'spin', pivot: [-5.1, 4.2, -1.3], axis: [0, -2, 0], blades: 18 };
const flap = {
  id: 1, name: 'FlapL1', kind: 'flap', driver: 'flap',
  chain: [{ op: 'rotate', pivot: [-2, -0.4, -1.5], axis: [0.97, 0.05, 0.24], keys: [[0, 0], [1, -40]] }],
};

// A texel of the data: row, column.
const texel = ({ data, width }, row, column) => Array.from(data.subarray((row * width + column) * 4,
  (row * width + column) * 4 + 4));
const f32 = values => values.map(Math.fround);

describe('partTextureData', () => {
  const texture = partTextureData([leg, fan]);

  it('keeps a row per id up to the largest, a header, pivot and axis and K samples of 3 texels', () => {
    expect(texture.width).toBe(ROW_HEAD + 3 * PART_SAMPLES);
    expect(texture.height).toBe(6);
    expect(texture.data).toBeInstanceOf(Float32Array);
    expect(texture.data).toHaveLength(texture.width * 6 * 4);
  });

  it('writes a chain\'s header, pivot, axis and the rows of its matrix at every sample', () => {
    expect(texel(texture, 2, 0)).toEqual([DRIVER_CODES.gear, PART_KINDS.indexOf('gear-leg'), 2, 0]);
    const { pivot, axis } = chainPivot(leg.chain);
    expect(texel(texture, 2, 1)).toEqual(f32([...pivot, 0]));
    expect(texel(texture, 2, 2)).toEqual(f32([...axis, 0]));
    sampleChain(leg.chain).forEach((m, k) => {
      for (let j = 0; j < 3; j += 1) {
        expect(texel(texture, 2, ROW_HEAD + 3 * k + j)).toEqual(f32([m[j], m[4 + j], m[8 + j], m[12 + j]]));
      }
    });
  });

  it('writes a spinning part\'s blades, its turns per second, its pivot and its unit axis', () => {
    expect(texel(texture, 5, 0)).toEqual(f32([DRIVER_CODES.spin, PART_KINDS.indexOf('fan'), 18,
      spinRevolutionsPerSecond(18)]));
    expect(texel(texture, 5, 1)).toEqual(f32([-5.1, 4.2, -1.3, 0]));
    expect(texel(texture, 5, 2)).toEqual([0, -1, 0, 0]);
  });

  it('leaves the rigid row and the unused ids as the identity', () => {
    for (const row of [0, 1, 3, 4]) {
      expect(texel(texture, row, 0)).toEqual([0, 0, 0, 0]);
      expect(texel(texture, row, 2)).toEqual([0, 0, 1, 0]);
      for (let k = 0; k < PART_SAMPLES; k += 1) {
        expect(texel(texture, row, ROW_HEAD + 3 * k)).toEqual([1, 0, 0, 0]);
        expect(texel(texture, row, ROW_HEAD + 3 * k + 1)).toEqual([0, 1, 0, 0]);
        expect(texel(texture, row, ROW_HEAD + 3 * k + 2)).toEqual([0, 0, 1, 0]);
      }
    }
  });

  it('refuses ids outside 1 … 63, repeated ids and drivers the shader does not know', () => {
    expect(() => partTextureData([{ ...flap, id: 0 }])).toThrow(/id 0/);
    expect(() => partTextureData([{ ...flap, id: MAX_PART_ID + 1 }])).toThrow(/id 64/);
    expect(() => partTextureData([flap, { ...leg, id: 1 }])).toThrow(/two parts have id 1/);
    expect(() => partTextureData([{ ...flap, driver: 'wing' }])).toThrow(/driver wing/);
    expect(partTextureData([]).height).toBe(1);
  });
});

describe('buildPartTexture', () => {
  it('makes an RGBA32F DataTexture read texel by texel, with the data of partTextureData', () => {
    const texture = buildPartTexture(THREE_PARTS, [leg, fan, flap]);
    expect(texture).toBeInstanceOf(THREE_PARTS.DataTexture);
    expect(texture.name).toBe('occ-parts');
    expect(texture.image.width).toBe(ROW_HEAD + 3 * PART_SAMPLES);
    expect(texture.image.height).toBe(6);
    expect(texture.image.data).toEqual(partTextureData([leg, fan, flap]).data);
    expect(texture.format).toBe(THREE_PARTS.RGBAFormat);
    expect(texture.type).toBe(THREE_PARTS.FloatType);
    expect(texture.magFilter).toBe(THREE_PARTS.NearestFilter);
    expect(texture.minFilter).toBe(THREE_PARTS.NearestFilter);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.flipY).toBe(false);
    expect(texture.version).toBeGreaterThan(0);
  });

  it('takes three as a parameter: a minimal three gets the same calls', () => {
    const made = [];
    const three = {
      RGBAFormat: 'rgba', FloatType: 'float', NearestFilter: 'nearest',
      DataTexture: class {
        constructor(...args) {
          made.push(args);
        }
      },
    };
    const texture = buildPartTexture(three, [flap], 4);
    expect(made).toHaveLength(1);
    expect(made[0].slice(1)).toEqual([ROW_HEAD + 12, 2, 'rgba', 'float']);
    expect(texture).toMatchObject({ magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false, needsUpdate: true });
  });
});

describe('the pose the shader reads (partPoseFromTexture, the mirror of PARTS_GLSL)', () => {
  const texture = partTextureData([leg, fan, flap]);
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('poses a chain as interpolateSamples does: at the samples and between two corners of its keys, the exact chain', () => {
    const samples = sampleChain(leg.chain);
    const { pivot } = chainPivot(leg.chain);
    const point = [-3.6, -1.1, -3.7];
    for (const gear of [0, 0.05, 0.2, 0.33, 0.5, 0.777, 0.8, 1]) {
      const fromTexture = applyPose(partPoseFromTexture(texture, 2, { gear }), point);
      expect(distance(fromTexture, transformPoint(interpolateSamples(samples, gear, pivot), point)), `gear ${gear}`)
        .toBeLessThan(2e-5);
    }
    // At the samples, and between the corners of the keys (0.2, 0.8; any sampling rounds a corner), within a
    // millimetre of the chain.
    for (const gear of [0, 6 / 31, 0.3, 0.45, 0.6, 0.75, 25 / 31, 1]) {
      expect(distance(applyPose(partPoseFromTexture(texture, 2, { gear }), point),
        transformPoint(partMatrix(leg, { gear }), point)), `gear ${gear}`).toBeLessThan(0.001);
    }
  });

  it('reads each chain\'s own driver, the rest pose for a missing one, and the identity for row 0', () => {
    const point = [-4, -0.4, -1.5];
    const at = state => applyPose(partPoseFromTexture(texture, 1, state), point);
    expect(distance(at({ flap: 1, gear: 0 }), transformPoint(partMatrix(flap, { flap: 1 }), point))).toBeLessThan(1e-4);
    expect(distance(at({ gear: 0 }), point)).toBeLessThan(1e-6);
    expect(partPoseFromTexture(texture, 0, { gear: 0.3 })).toEqual({ linear: [1, 0, 0, 0, 1, 0, 0, 0, 1], shift: [0, 0, 0] });
    expect(partPoseFromTexture(texture, 9, { gear: 0.3 }).shift).toEqual([0, 0, 0]);
  });

  it('spins a fan by the clock at its capped speed, still at spin 0', () => {
    const point = [-5.1 + 1.2, 4.2, -1.3];
    for (const seconds of [0, 0.1, 1.7, 33.3]) {
      const pose = partPoseFromTexture(texture, 5, { spin: 1 }, seconds);
      expect(distance(applyPose(pose, point), transformPoint(partMatrix(fan, { spin: 1 }, seconds), point)))
        .toBeLessThan(1e-4);
    }
    expect(distance(applyPose(partPoseFromTexture(texture, 5, { spin: 0 }, 12.3), point), point)).toBeLessThan(1e-6);
  });
});

describe('the GLSL of the parts', () => {
  it('goes into three\'s Lambert vertex shader after its hooks, with the attributes it reads', () => {
    const shader = injectParts(ShaderLib.lambert.vertexShader);
    const at = text => shader.indexOf(text);
    expect(at('attribute vec4 _detail;')).toBeGreaterThan(at('#include <common>'));
    expect(at('attribute vec4 occState;')).toBeGreaterThan(at('#include <common>'));
    expect(at('uniform highp sampler2D occParts;')).toBeGreaterThan(at('#include <common>'));
    expect(at(PARTS_BEGINNORMAL_GLSL)).toBe(at('#include <beginnormal_vertex>') + '#include <beginnormal_vertex>'.length);
    expect(at(PARTS_BEGIN_GLSL)).toBe(at('#include <begin_vertex>') + '#include <begin_vertex>'.length);
    // The row layout the GLSL reads is the one partTextureData writes.
    expect(PARTS_GLSL).toContain(`(textureSize(occParts, 0).x - ${ROW_HEAD}) / 3`);
    expect(PARTS_GLSL).toContain(`driver == ${DRIVER_CODES.spin}`);
  });

  it('declares only what the material does not, and refuses a shader without its hooks', () => {
    const shader = injectParts(ShaderLib.lambert.vertexShader, { declareDetail: false, declareState: false });
    expect(shader).not.toContain('attribute vec4 _detail;');
    expect(shader).not.toContain('attribute vec4 occState;');
    expect(() => injectParts('void main() {}')).toThrow(/#include <common>/);
  });
});
