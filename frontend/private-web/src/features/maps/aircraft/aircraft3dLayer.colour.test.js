// @vitest-environment node
import { DataUtils, ShaderChunk } from 'three';
import { getDFGLUT } from 'three/src/renderers/shaders/DFGLUTData.js';
import { describe, expect, it } from 'vitest';
import { OCC_PALETTES } from '../../occ-ui/occPalette';
import { DAY_LIGHT, NIGHT_LIGHT, sceneLighting } from './aircraft3dLayer';
import { linearRgb } from './instancePlan';
import { PAINT_ZONES, liveryPaint } from './liveries';
import { LIVERY_ROWS, MODEL_SURFACES } from './liveryMaterial';
import { skyRadiance, skyUniforms } from './skyLight';

// Modelos 3D v2 (PR 2): the colour a livery takes on screen, along the path three r187 takes in the GPU: its
// MeshStandardMaterial lit by the layer's sun and hemisphere and by the sky the models reflect (skyLight.js), Neutral
// tone mapping, the sRGB display; and the Lambert models (the far procedural ones, a modest GPU's), out of the tone
// mapping. The port is checked against three's GLSL text, so a three that changes it fails here. The lights are tuned
// so the sunlit side of a livery keeps its palette colour, and the night the look it had before: CIEDE2000 under 6.

const DEG = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b) => a.map((value, index) => value + b[index]);
const scale = (a, s) => a.map(value => value * s);
const times = (a, b) => a.map((value, index) => value * b[index]);
const mixed = (a, b, t) => a.map((value, index) => value + (b[index] - value) * t);
const unit = a => scale(a, 1 / Math.hypot(...a));
const saturate = x => Math.min(1, Math.max(0, x));

// three's DFG lookup table (lights_fragment_begin: texture2D(dfgLUT, vec2(roughness, dotNV)).rg), 16 × 16 half floats
// read with its linear filter, clamped to its edges.
const LUT = getDFGLUT();
const LUT_SIZE = LUT.image.width;
const texel = (column, row) => {
  const at = 2 * (row * LUT_SIZE + column);
  return [DataUtils.fromHalfFloat(LUT.image.data[at]), DataUtils.fromHalfFloat(LUT.image.data[at + 1])];
};
function dfg(roughness, dotNV) {
  const x = Math.min(LUT_SIZE - 1, Math.max(0, roughness * LUT_SIZE - 0.5));
  const y = Math.min(LUT_SIZE - 1, Math.max(0, dotNV * LUT_SIZE - 0.5));
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [x1, y1] = [Math.min(LUT_SIZE - 1, x0 + 1), Math.min(LUT_SIZE - 1, y0 + 1)];
  const [fx, fy] = [x - x0, y - y0];
  const [a, b, c, d] = [texel(x0, y0), texel(x1, y0), texel(x0, y1), texel(x1, y1)];
  return [0, 1].map(k => (a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy);
}

// common: F_Schlick; lights_physical_pars_fragment: V_GGX_SmithCorrelated, D_GGX, computeMultiscattering.
const fresnel = (f0, f90, dotVH) => {
  const share = 2 ** ((-5.55473 * dotVH - 6.98316) * dotVH);
  return f0.map(value => value * (1 - share) + f90 * share);
};
const smith = (alpha, dotNL, dotNV) => {
  const a2 = alpha * alpha;
  const gv = dotNL * Math.sqrt(a2 + (1 - a2) * dotNV * dotNV);
  const gl = dotNV * Math.sqrt(a2 + (1 - a2) * dotNL * dotNL);
  return 0.5 / Math.max(gv + gl, 1e-6);
};
const ggx = (alpha, dotNH) => {
  const a2 = alpha * alpha;
  const denominator = dotNH * dotNH * (a2 - 1) + 1;
  return a2 / (Math.PI * denominator * denominator);
};
function multiscattering(fab, specular, f90) {
  const single = specular.map(value => value * fab[0] + f90 * fab[1]);
  const lost = 1 - (fab[0] + fab[1]);
  const average = specular.map(value => value + (1 - value) * 0.047619);
  const multi = single.map((value, index) => (value * average[index]) / (1 - lost * average[index]) * lost);
  return { single, multi };
}

/**
 * The linear colour three r187's MeshStandardMaterial (no maps, no IOR) gives a point of `albedo` (linear), lit by a
 * directional light and a hemisphere light as the layer sets them (sceneLighting), its specular reflection fed by
 * `sky` (skyUniforms) as liveryMaterial.js injects it. `normal` and `view` unit vectors of the frame (east, north, up).
 */
function standardColour({ albedo, roughness, metalness, normal, view, lighting, sky }) {
  const N = normal;
  const V = view;
  const specular = [0.04, 0.04, 0.04];
  const blended = mixed(specular, albedo, metalness);
  const diffuse = scale(albedo, 1 - metalness);
  // lights_physical_fragment: a flat panel bends no normal (geometryRoughness 0).
  const rough = Math.min(1, Math.max(roughness, 0.045));
  const dotNV = saturate(dot(N, V));
  const fab = dfg(rough, dotNV);
  const compensation = blended.map(value => 1 + value * (1 / (fab[0] + fab[1]) - 1));
  // RE_Direct_Physical.
  const L = lighting.directional.direction;
  const irradiance = scale(lighting.directional.color, lighting.directional.intensity * saturate(dot(N, L)));
  const H = unit(add(L, V));
  const alpha = Math.max(rough, 0.045) ** 2;
  const brdf = scale(fresnel(blended, 1, saturate(dot(V, H))),
    smith(alpha, saturate(dot(N, L)), dotNV) * ggx(alpha, saturate(dot(N, H))));
  const directSpecular = times(times(irradiance, brdf), compensation);
  const lost = fresnel(specular, 1, saturate(dot(V, H)));
  const directDiffuse = times(times(irradiance, scale(diffuse, 1 / Math.PI)), lost.map(value => 1 - value));
  // getHemisphereLightIrradiance and RE_IndirectDiffuse_Physical: the hemisphere light points up (+z).
  const { hemisphere } = lighting;
  const ambient = scale(mixed(hemisphere.groundColor, hemisphere.skyColor, 0.5 * N[2] + 0.5), hemisphere.intensity);
  const dielectric = multiscattering(fab, specular, 1);
  const indirectDiffuse = times(times(ambient, scale(diffuse, 1 / Math.PI)),
    dielectric.single.map((value, index) => 1 - value - dielectric.multi[index]));
  // RE_IndirectSpecular_Physical with the sky's radiance along the reflected ray and no image-based irradiance.
  const reflected = add(scale(N, 2 * dot(N, V)), scale(V, -1));
  const radiance = skyRadiance(sky, reflected, rough);
  const single = mixed(dielectric.single, multiscattering(fab, albedo, 1).single, metalness);
  const indirectSpecular = times(radiance, single);
  return add(add(directDiffuse, indirectDiffuse), add(directSpecular, indirectSpecular));
}

// RE_Direct_Lambert and RE_IndirectDiffuse_Lambert.
function lambertColour({ albedo, normal, lighting }) {
  const { directional, hemisphere } = lighting;
  const direct = scale(directional.color, directional.intensity * saturate(dot(normal, directional.direction)));
  const ambient = scale(mixed(hemisphere.groundColor, hemisphere.skyColor, 0.5 * normal[2] + 0.5), hemisphere.intensity);
  return times(add(direct, ambient), scale(albedo, 1 / Math.PI));
}

// tonemapping_pars_fragment: NeutralToneMapping at an exposure of 1.
function neutral(colour) {
  const start = 0.8 - 0.04;
  const desaturation = 0.15;
  const x = Math.min(...colour);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  let result = colour.map(value => value - offset);
  const peak = Math.max(...result);
  if (peak < start) return result;
  const d = 1 - start;
  const newPeak = 1 - (d * d) / (peak + d - start);
  result = result.map(value => (value * newPeak) / peak);
  const g = 1 - 1 / (desaturation * (peak - newPeak) + 1);
  return result.map(value => value + (newPeak - value) * g);
}

// A linear sRGB colour as the display shows it (clamped), in CIELAB (D65).
function lab(linear) {
  const [r, g, b] = linear.map(saturate);
  const xyz = [
    (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047,
    0.2126729 * r + 0.7151522 * g + 0.072175 * b,
    (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883,
  ].map(t => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116));
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
}

// CIEDE2000 (Sharma, Wu and Dalal 2005).
function deltaE2000([l1, a1, b1], [l2, a2, b2]) {
  const chroma = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const g = 0.5 * (1 - Math.sqrt(chroma ** 7 / (chroma ** 7 + 25 ** 7)));
  const [ap1, ap2] = [(1 + g) * a1, (1 + g) * a2];
  const [cp1, cp2] = [Math.hypot(ap1, b1), Math.hypot(ap2, b2)];
  const hue = (a, b) => (a === 0 && b === 0 ? 0 : (Math.atan2(b, a) / DEG + 360) % 360);
  const [hp1, hp2] = [hue(ap1, b1), hue(ap2, b2)];
  let dh = 0;
  if (cp1 * cp2 !== 0) dh = hp2 - hp1 > 180 ? hp2 - hp1 - 360 : hp2 - hp1 < -180 ? hp2 - hp1 + 360 : hp2 - hp1;
  const dH = 2 * Math.sqrt(cp1 * cp2) * Math.sin((dh / 2) * DEG);
  const meanL = (l1 + l2) / 2;
  const meanC = (cp1 + cp2) / 2;
  let meanH = hp1 + hp2;
  if (cp1 * cp2 !== 0) {
    if (Math.abs(hp1 - hp2) <= 180) meanH /= 2;
    else meanH = meanH < 360 ? (meanH + 360) / 2 : (meanH - 360) / 2;
  }
  const t = 1 - 0.17 * Math.cos((meanH - 30) * DEG) + 0.24 * Math.cos(2 * meanH * DEG)
    + 0.32 * Math.cos((3 * meanH + 6) * DEG) - 0.2 * Math.cos((4 * meanH - 63) * DEG);
  const sl = 1 + (0.015 * (meanL - 50) ** 2) / Math.sqrt(20 + (meanL - 50) ** 2);
  const sc = 1 + 0.045 * meanC;
  const sh = 1 + 0.015 * meanC * t;
  const rt = -Math.sin(2 * 30 * Math.exp(-(((meanH - 275) / 25) ** 2)) * DEG)
    * 2 * Math.sqrt(meanC ** 7 / (meanC ** 7 + 25 ** 7));
  const [dl, dc, dhs] = [(l2 - l1) / sl, (cp2 - cp1) / sc, dH / sh];
  return Math.sqrt(dl * dl + dc * dc + dhs * dhs + rt * dc * dhs);
}

// Every colour a livery paints (liveries.js: PAINT_ZONES of every row of the palette).
const PAINTS = [...new Set(LIVERY_ROWS.flatMap(livery => PAINT_ZONES.map(zone => liveryPaint(livery)[zone])))];

// A flat panel of a livery turned to the light it is lit by, seen 40° off its normal to one side: its colour, not a
// highlight (the mirror of the light is 40° away), with the sky reflected about as high as the light.
function litPanel(direction) {
  const across = unit([direction[1], -direction[0], 0]);
  return { normal: direction, view: unit(add(scale(direction, Math.cos(40 * DEG)), scale(across, Math.sin(40 * DEG)))) };
}

// The worst difference over every paint between what each path shows and what it should.
function worst(colourOf, targetOf) {
  return Math.max(...PAINTS.map(paint => deltaE2000(lab(targetOf(linearRgb(paint))), lab(colourOf(linearRgb(paint))))));
}

// The lights of before PR 2 (v1): the Lambert models' look the lights keep.
const V1 = Object.freeze({ day: { hemisphere: 1.1, directional: 2.1 } });
const withIntensities = (lighting, { hemisphere, directional }) => ({
  hemisphere: { ...lighting.hemisphere, intensity: hemisphere },
  directional: { ...lighting.directional, intensity: directional },
});

describe('the colour path of the models (Modelos 3D v2)', () => {
  it('follows three r187 as it is: its Neutral curve, its dielectric, its Fresnel, its roughness floor and its lights', () => {
    expect(ShaderChunk.tonemapping_pars_fragment).toContain('const float StartCompression = 0.8 - 0.04;');
    expect(ShaderChunk.tonemapping_pars_fragment).toContain('const float Desaturation = 0.15;');
    expect(ShaderChunk.tonemapping_pars_fragment).toContain('float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;');
    expect(ShaderChunk.lights_physical_fragment).toContain('material.specularColor = vec3( 0.04 );');
    expect(ShaderChunk.lights_physical_fragment).toContain('material.roughness = max( roughnessFactor, 0.045 );');
    expect(ShaderChunk.common).toContain('float fresnel = exp2( ( - 5.55473 * dotVH - 6.98316 ) * dotVH );');
    expect(ShaderChunk.lights_fragment_begin)
      .toContain('material.dfg = texture2D( dfgLUT, vec2( material.roughness, dotNVms ) ).rg;');
    expect(ShaderChunk.lights_fragment_begin)
      .toContain('material.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / EssMs - 1.0 );');
    expect(ShaderChunk.lights_physical_pars_fragment).toContain('vec3 indirectSpecular = radiance * singleScattering;');
    expect(ShaderChunk.lights_physical_pars_fragment).toContain('vec3 diffuse = irradiance * BRDF_Lambert( '
      + 'material.diffuseContribution ) * ( 1.0 - singleScattering - multiScattering );');
    expect(ShaderChunk.lights_pars_begin).toContain('float hemiDiffuseWeight = 0.5 * dotNL + 0.5;');
    // The lookup table: a smooth surface seen head-on reflects its F0 (scale 1, bias 0); no texel reflects more than
    // it receives (scale + bias at most 1).
    expect(LUT_SIZE).toBe(16);
    expect(dfg(0, 1)[0]).toBeCloseTo(1, 2);
    expect(dfg(0, 1)[1]).toBeCloseTo(0, 2);
    for (let row = 0; row < LUT_SIZE; row += 1) {
      for (let column = 0; column < LUT_SIZE; column += 1) {
        const [scaleOf, bias] = texel(column, row);
        expect(scaleOf + bias).toBeLessThanOrEqual(1.001);
      }
    }
    // Neutral leaves a mid grey nearly alone and compresses what is brighter than its start.
    expect(neutral([0.18, 0.18, 0.18])[0]).toBeCloseTo(0.14, 6);
    expect(neutral([2, 2, 2])[0]).toBeLessThan(1);
  });

  it('measures colour differences as CIEDE2000 does (the reference pairs of Sharma, Wu and Dalal)', () => {
    const pairs = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[50, 0, 0], [50, -1, 2], 2.3669],
      [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
      [[50, 2.5, 0], [56, -27, -3], 31.903],
      [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
      [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
    ];
    for (const [first, second, expected] of pairs) expect(deltaE2000(first, second)).toBeCloseTo(expected, 3);
    expect(deltaE2000(lab([1, 1, 1]), [100, 0, 0])).toBeCloseTo(0, 3);
  });

  it('by day keeps the sunlit side of every livery close to its palette colour, in PBR as in Lambert, in both themes', () => {
    // The day's lights are those of before PR 2: the Lambert level, out of the tone mapping, burns no more white.
    expect(DAY_LIGHT).toMatchObject({ hemisphere: V1.day.hemisphere, directional: V1.day.directional });
    for (const elevationDeg of [30, 45, 60]) {
      const sun = { azimuthDeg: 120, elevationDeg };
      const lighting = sceneLighting(sun);
      expect(lighting.phase).toBe('day');
      const { normal, view } = litPanel(lighting.directional.direction);
      for (const theme of ['dark', 'light']) {
        const sky = skyUniforms(sun, OCC_PALETTES[theme], { theme });
        const pbr = worst(albedo => neutral(standardColour({ albedo, ...MODEL_SURFACES.paint, normal, view, lighting, sky })),
          albedo => albedo);
        expect(pbr, `PBR, ${theme}, sun at ${elevationDeg}°`).toBeLessThan(6);
      }
      // Lambert is not tone mapped: its palette colour, and its look of before, almost untouched.
      expect(worst(albedo => lambertColour({ albedo, normal, lighting }), albedo => albedo)).toBeLessThan(2);
      const before = withIntensities(lighting, V1.day);
      expect(worst(albedo => lambertColour({ albedo, normal, lighting }),
        albedo => lambertColour({ albedo, normal, lighting: before }))).toBeLessThan(2);
    }
  });

  // 27 December 2026: the night's sky and ground light are stronger, so a dark fin turned from the light is no longer
  // black. The two tiers still look alike: a modest GPU's Lambert and the PBR of any other.
  it('at night looks the same in PBR as in Lambert, in both themes, and no dark paint sinks to black', () => {
    expect(NIGHT_LIGHT).toMatchObject({ hemisphere: 1.7, directional: 2 });
    const lighting = sceneLighting(null);
    expect(lighting.phase).toBe('night');
    const { normal, view } = litPanel(lighting.directional.direction);
    const lambert = albedo => lambertColour({ albedo, normal, lighting });
    for (const theme of ['dark', 'light']) {
      const sky = skyUniforms(null, OCC_PALETTES[theme], { theme });
      expect(sky.phase).toBe('night');
      const pbr = worst(albedo => neutral(standardColour({ albedo, ...MODEL_SURFACES.paint, normal, view, lighting, sky })), lambert);
      expect(pbr, `PBR, ${theme}`).toBeLessThan(6);
    }
    // A side turned from the light: a third or more lighter than with the night's light of before (sky line, ground nav).
    const ambient = NIGHT_LIGHT.hemisphere * lighting.hemisphere.groundColor[1];
    expect(ambient).toBeGreaterThan(1.33 * 1.4 * linearRgb(OCC_PALETTES.dark['--occ-nav'])[1]);
  });

  it('gives the sky a hand in it: without its reflection the darkest paints sink under Neutral\'s toe', () => {
    const sun = { azimuthDeg: 120, elevationDeg: 45 };
    const lighting = sceneLighting(sun);
    const { normal, view } = litPanel(lighting.directional.direction);
    const sky = skyUniforms(sun, OCC_PALETTES.dark, { theme: 'dark' });
    const dark = { zenith: [0, 0, 0], horizon: [0, 0, 0], ground: [0, 0, 0] };
    const colourWith = reflected => albedo => neutral(standardColour({ albedo, ...MODEL_SURFACES.paint, normal, view,
      lighting, sky: reflected }));
    expect(worst(colourWith(sky), albedo => albedo)).toBeLessThan(worst(colourWith(dark), albedo => albedo));
  });
});
