// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import {
  AIRCRAFT_LIGHTS, FLARE_FRAGMENT, FLARE_VERTEX, LIGHT_PROGRAM_KEYS, POOL_LIMIT, createFlareMaterial, createLightFlares,
  createLightPools, flareOn, lampGlow, lightOn, lightStyle, modelFlareRows, nearestPools, poolOf, posedLight,
} from './aircraftLights';
import { BLINK } from './aircraftDetail';
import { createModelUniforms } from './liveryMaterial';
import { LIGHT_BITS, lightBits, lightsOfAttitude } from './modelAircraft';
import { LIGHT_KINDS } from './modelContract';

// Modelos 3D v2 (PR 4): the lights of the models where the models place them (asset.extras.occ.lights).
const A320_LIGHTS = [
  { kind: 'beacon-bottom', pos: [0, 3.97, 1.866], part: 0 },
  { kind: 'beacon-top', pos: [0, 3.586, 6.34], part: 0 },
  { kind: 'landing-left', pos: [-2.219, 2.08, 2.699], dir: [-0.1716, 0.9807, -0.0932], coneDeg: 43, part: 0 },
  { kind: 'landing-right', pos: [2.221, 2.08, 2.699], dir: [0.1716, 0.9807, -0.0932], coneDeg: 43, part: 0 },
  { kind: 'taxi', pos: [0.205, 13.461, 2.102], dir: [0, 0.9806, -0.1961], coneDeg: 50, part: 0 },
  { kind: 'nav-left', pos: [-16.379, -1.544, 4.707], part: 0 },
  { kind: 'nav-right', pos: [16.381, -1.544, 4.707], part: 0 },
  { kind: 'nav-tail', pos: [0.051, -18.803, 5.06], part: 0 },
  { kind: 'strobe-left', pos: [-17.099, -2.31, 5.08], part: 0 },
];

describe('the lights of the aircraft models (Modelos 3D v2, PR 4)', () => {
  it('gives every kind of the contract a colour, a blink and the bits that turn it on', () => {
    for (const kind of LIGHT_KINDS) {
      const style = lightStyle(kind);
      expect(style.colour, kind).toHaveLength(3);
      expect(['steady', 'beacon', 'strobe']).toContain(style.blink);
      expect(style.bits).toBeGreaterThan(0);
    }
    expect(lightStyle('nav-left').colour).toEqual(AIRCRAFT_LIGHTS.colours.red);
    expect(lightStyle('nav-right').colour).toEqual(AIRCRAFT_LIGHTS.colours.green);
    expect(lightStyle('beacon-top').blink).toBe('beacon');
    expect(lightStyle('strobe-tail').blink).toBe('strobe');
    expect(lightStyle('landing-left').lamp).toBe(true);
    expect(lightOn('taxi', LIGHT_BITS.taxi)).toBe(true);
    expect(lightOn('landing-nose', LIGHT_BITS.landing)).toBe(true);
    expect(lightOn('landing-left', LIGHT_BITS.taxi)).toBe(false);
  });

  it('blinks as the procedural model does, and a lamp glows inside its cone only', () => {
    expect(flareOn('beacon', 0)).toBe(true);
    expect(flareOn('beacon', BLINK.beaconOnMs + 1)).toBe(false);
    expect(flareOn('beacon', 0, 0.5)).toBe(false);
    expect(flareOn('strobe', 10)).toBe(true);
    expect(flareOn('strobe', 100)).toBe(false);
    expect(flareOn('steady', 123)).toBe(true);
    const pos = [0, 0, 2];
    expect(lampGlow(pos, [0, 1, 0], 40, [0, 100, 2])).toBe(1);
    expect(lampGlow(pos, [0, 1, 0], 40, [0, -100, 2])).toBeCloseTo(AIRCRAFT_LIGHTS.offAxis, 6);
    expect(lampGlow(pos, null, 0, [0, -100, 2])).toBe(1);
  });

  it('places the flares where the model puts its lights, those its phase turns on, through the instance matrix', () => {
    const bits = lightBits(lightsOfAttitude({ nav: true, beacon: true, strobes: false, landing: true }));
    const rows = modelFlareRows(A320_LIGHTS, bits);
    expect(rows.map(row => row.blink).sort()).toEqual(['beacon', 'beacon', 'steady', 'steady', 'steady', 'steady', 'steady']);
    expect(rows.find(row => row.colour === AIRCRAFT_LIGHTS.colours.red).pos).toEqual([-16.379, -1.544, 4.707]);
    expect(rows.filter(row => row.dir !== null)).toHaveLength(2);
    // The bottom beacon flashes half a period after the top one.
    expect(rows.filter(row => row.blink === 'beacon').map(row => row.phase).sort()).toEqual([0, 0.5]);
    // Moved 100 m east and turned to face east: the left wingtip is now north of the aircraft.
    const matrix = [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1];
    const moved = modelFlareRows(A320_LIGHTS, LIGHT_BITS.nav, { matrix });
    const left = moved.find(row => row.colour === AIRCRAFT_LIGHTS.colours.red).pos;
    expect(left[0]).toBeCloseTo(100 - 1.544, 6);
    expect(left[1]).toBeCloseTo(16.379, 6);
    // A light on a moving part follows the part's pose.
    const part = { id: 3, name: 'NoseGear', kind: 'gear-leg', driver: 'gear',
      chain: [{ op: 'rotate', pivot: [0, 13, 2], axis: [1, 0, 0], keys: [[0, -90], [1, 0]] }] };
    const onGear = { kind: 'taxi', pos: [0, 13, 1], dir: [0, 1, 0], coneDeg: 50, part: 3 };
    expect(posedLight(onGear, [part], { gear: 1 }).pos.map(value => +value.toFixed(6))).toEqual([0, 13, 1]);
    const up = posedLight(onGear, [part], { gear: 0 });
    expect(up.pos[2]).toBeCloseTo(2, 6);
  });

  it('draws the flares in one Points object with an additive material out of tone mapping', () => {
    const uniforms = createModelUniforms(THREE_PARTS);
    const material = createFlareMaterial(THREE_PARTS, uniforms);
    expect(material.toneMapped).toBe(false);
    expect(material.blending).toBe(THREE_PARTS.AdditiveBlending);
    expect(material.depthWrite).toBe(false);
    expect(material.uniforms.occTime).toBe(uniforms.occTime);
    expect(material.customProgramCacheKey()).toBe(LIGHT_PROGRAM_KEYS.flares);
    expect(FLARE_VERTEX).toContain(`mod(ms, ${BLINK.strobePeriodMs}.0)`);
    expect(FLARE_FRAGMENT).toContain('gl_PointCoord');
    const flares = createLightFlares(THREE_PARTS, { capacity: 2, material });
    expect(flares.object).toBeInstanceOf(THREE_PARTS.Points);
    expect(flares.write(modelFlareRows(A320_LIGHTS, 0xff))).toBe(9);
    expect(flares.object.geometry.drawRange.count).toBe(9);
    expect(flares.object.geometry.getAttribute('occLightDir').getW(2)).toBeCloseTo(Math.cos((43 * Math.PI) / 360), 6);
    expect(flares.write([])).toBe(0);
    expect(flares.object.visible).toBe(false);
    flares.dispose();
  });

  it('throws pools of light ahead of the lamps, for the nearest aircraft only', () => {
    const taxi = poolOf([0, 13, 2], [0, 0.98, -0.196], 50);
    expect(taxi.y).toBeGreaterThan(13 + 6);
    expect(taxi.x).toBeCloseTo(0, 6);
    expect(taxi.strength).toBeGreaterThan(0.9);
    expect(poolOf([0, 0, 500], [0, 1, -0.1], 40)).toBeNull();
    expect(poolOf([0, 0, 2], [0, 0, -1], 40)).toBeNull();
    const aircraft = Array.from({ length: POOL_LIMIT + 3 }, (_, index) => ({ eyeDistanceM: 100 * (index + 1),
      lamps: [{ kind: 'taxi', pos: [index * 50, 13, 2], dir: [0, 0.98, -0.196], coneDeg: 50 },
        { kind: 'landing-left', pos: [index * 50 - 2, 2, 2.7], dir: [-0.17, 0.98, -0.09], coneDeg: 43 }] }));
    const pools = nearestPools(aircraft);
    expect(pools).toHaveLength(2 * POOL_LIMIT);
    expect(Math.max(...pools.map(pool => pool.x))).toBeLessThan(POOL_LIMIT * 50);
    const mesh = createLightPools(THREE_PARTS);
    expect(mesh.write(pools)).toBe(2 * POOL_LIMIT);
    expect(mesh.object.count).toBe(2 * POOL_LIMIT);
    expect(mesh.material.toneMapped).toBe(false);
    expect(mesh.material.customProgramCacheKey()).toBe(LIGHT_PROGRAM_KEYS.pools);
    mesh.dispose();
  });
});
