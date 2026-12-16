// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OCC_PALETTE, OCC_PALETTES } from '../../occ-ui/occPalette';
import { occSkyTokens } from '../core/mapSky';
import { THREE_PARTS } from './aircraft3dChunk';
import { linearRgb } from './instancePlan';
import {
  SKY_BLUR, SKY_CHROMA, SKY_GLSL, SKY_RADIANCE, createSkyUniforms, skyRadiance, skyUniforms, writeSkyUniforms,
} from './skyLight';

// Modelos 3D v2 (PR 2): the sky the 3D models reflect, three bands tinted from the map's own sky (core/mapSky.js) and
// as bright as the hour.
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
// A colour's chromaticity: its channels over its luminance.
const chromaticity = colour => colour.map(value => value / luminance(colour));
const BANDS = Object.freeze({ zenith: 'sky', horizon: 'horizon', ground: 'fog' });
const DAY = { azimuthDeg: 120, elevationDeg: 45 };
const NIGHT = { azimuthDeg: 300, elevationDeg: -30 };

describe('the sky the 3D models reflect (Modelos 3D v2)', () => {
  it('wears the colours of the map\'s sky at the hour, at half their chroma, as bright as SKY_RADIANCE says', () => {
    expect(SKY_CHROMA).toBe(0.5);
    for (const theme of ['dark', 'light']) {
      for (const [sun, phase] of [[DAY, 'day'], [NIGHT, 'night'], [{ azimuthDeg: 250, elevationDeg: -3 }, 'twilight']]) {
        const sky = skyUniforms(sun, OCC_PALETTES[theme], { theme });
        expect(sky.phase).toBe(phase);
        expect(Object.isFrozen(sky) && Object.isFrozen(sky.zenith)).toBe(true);
        const tokens = occSkyTokens(theme, phase);
        for (const [band, token] of Object.entries(BANDS)) {
          // Half way from a neutral grey to the token's own chromaticity.
          const own = chromaticity(linearRgb(OCC_PALETTES[theme][tokens[token]]));
          chromaticity(sky[band]).forEach((value, channel) => expect(value).toBeCloseTo(1 + (own[channel] - 1) * SKY_CHROMA, 9));
          // The radiance of the hour: the night's, the day's, half way between in the middle of the civil twilight.
          const expected = phase === 'twilight' ? (SKY_RADIANCE.night[band] + SKY_RADIANCE.day[band]) / 2
            : SKY_RADIANCE[phase][band];
          expect(luminance(sky[band])).toBeCloseTo(expected, 9);
        }
      }
    }
    // A haze: by day the horizon is the brightest band and the ground the dimmest; the night is far dimmer.
    expect(SKY_RADIANCE.day.horizon).toBeGreaterThan(SKY_RADIANCE.day.zenith);
    expect(SKY_RADIANCE.day.zenith).toBeGreaterThan(SKY_RADIANCE.day.ground);
    for (const band of Object.keys(BANDS)) expect(SKY_RADIANCE.night[band]).toBeLessThan(SKY_RADIANCE.day[band] / 2);
  });

  it('takes the night\'s sky without a sun and the dark theme by default, and refuses a palette without its tokens', () => {
    const night = skyUniforms(NIGHT);
    expect(skyUniforms(null)).toEqual(night);
    expect(skyUniforms({ azimuthDeg: 'east', elevationDeg: 20 })).toEqual(night);
    expect(skyUniforms(NIGHT, OCC_PALETTE, { theme: 'dark' })).toEqual(night);
    expect(skyUniforms(DAY, OCC_PALETTES.light, { theme: 'light' }))
      .not.toEqual(skyUniforms(DAY, OCC_PALETTES.dark, { theme: 'dark' }));
    expect(() => skyUniforms(DAY, {}, { theme: 'dark' })).toThrow(RangeError);
  });

  it('reflects the zenith straight up, the ground straight down and the horizon level, blurred by roughness', () => {
    const sky = { zenith: [0.1, 0.2, 0.3], horizon: [0.6, 0.6, 0.6], ground: [0.2, 0.1, 0.05] };
    const close = (actual, expected) => actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 9));
    close(skyRadiance(sky, [0, 0, 1], 0), sky.zenith);
    close(skyRadiance(sky, [0, 0, -1], 0), sky.ground);
    close(skyRadiance(sky, [1, 0, 0], 0), sky.horizon);
    close(skyRadiance(sky, [0, -1, 0], 1), sky.horizon);
    // A sharp surface sees the ground's side of the horizon just under it; a rough one blends both sides.
    const under = [Math.cos(0.05), 0, -Math.sin(0.05)];
    expect(SKY_BLUR.sharp).toBeLessThan(0.05);
    const sharp = skyRadiance(sky, under, 0.05);
    const rough = skyRadiance(sky, under, 0.8);
    expect(sharp[2]).toBeLessThan(sky.horizon[2]);
    expect(rough[2]).toBeGreaterThan(sharp[2]);
    // Continuous across the horizon, whatever the roughness.
    for (const roughness of [0.045, 0.32, 1]) {
      const below = skyRadiance(sky, [1, 0, -1e-6], roughness);
      const above = skyRadiance(sky, [1, 0, 1e-6], roughness);
      below.forEach((value, index) => expect(Math.abs(value - above[index])).toBeLessThan(1e-3));
    }
  });

  it('has the same arithmetic in its GLSL, read from three uniforms the layer writes', () => {
    for (const name of ['occSkyZenith', 'occSkyHorizon', 'occSkyGround']) expect(SKY_GLSL).toContain(`uniform vec3 ${name};`);
    expect(SKY_GLSL).toContain('vec3 occSkyRadiance(const in vec3 direction, const in float roughness) {');
    expect(SKY_GLSL).toContain(`float width = ${SKY_BLUR.sharp} + roughness * roughness;`);
    expect(SKY_GLSL).toContain('vec3 above = mix(occSkyHorizon, occSkyZenith, sqrt(max(up, 0.0)));');
    expect(SKY_GLSL).toContain('vec3 below = mix(occSkyHorizon, occSkyGround, sqrt(max(-up, 0.0)));');
    expect(SKY_GLSL).toContain('return mix(below, above, smoothstep(-width, width, up));');
    const uniforms = createSkyUniforms(THREE_PARTS);
    expect(Object.keys(uniforms)).toEqual(['occSkyZenith', 'occSkyHorizon', 'occSkyGround']);
    expect(uniforms.occSkyZenith.value.isVector3).toBe(true);
    const sky = skyUniforms(DAY, OCC_PALETTES.light, { theme: 'light' });
    writeSkyUniforms(uniforms, sky);
    expect(uniforms.occSkyZenith.value.toArray()).toEqual([...sky.zenith]);
    expect(uniforms.occSkyHorizon.value.toArray()).toEqual([...sky.horizon]);
    expect(uniforms.occSkyGround.value.toArray()).toEqual([...sky.ground]);
  });
});
