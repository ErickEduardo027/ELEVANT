import { DEFAULT_LIVERY, LIVERIES, PAINT_ZONES, liveryName, liveryPaint } from './liveries';
import { AO_OPEN, SURFACE, ZONE_HINT } from './modelContract';
import { nacelles } from './silhouette';
import { linearRgb } from './instancePlan';
import { CABIN_COORDS, CABIN_EMISSIVE, CABIN_GLSL, CABIN_ROUGHNESS, CABIN_TEXELS, cabinUniforms, createCabinTexture,
} from './cabinPaint';
import { REGISTRATION_GLSL, createRegistrationAtlas } from './registrationAtlas';
import { SKY_GLSL, createSkyUniforms } from './skyLight';
import { PARTS_BEGINNORMAL_GLSL, PARTS_BEGIN_GLSL, PARTS_GLSL } from './partsTexture';

// The liveries of the 3D models (PR M5) without a hand-made segmentation or a texture per airline: a material paints
// each point of a model by the zone it falls in, from its coordinates in the model's own frame (x to the right, y
// toward the nose, z up, metres), measured against the type's fuselage, fin and nacelles (liveryFrame). The colours
// are those of aircraft/liveries.js, one row per airline in a small palette texture; the airline's name in the app's
// typeface along both sides of the fuselage and its mark on the fin (its licensed or public-domain text logo, the
// `logoTexture` of its livery, else its IATA code) come from one canvas atlas with a row per airline. Every instance
// of a type picks its row with one attribute (`occLivery`), so a type is still one draw call; −1 keeps the plain
// instance colour (shadows, and the chosen aircraft in the selection's accent, contracts 2.4).
//
// The zones (liveryZone, and the same arithmetic in GLSL): the nacelles (within a reach of each nacelle's axis, from
// silhouette.js, at the height the model's own nacelle sits); whatever stands out of the fuselage's width (wings,
// tailplane, winglets, pylons) in the wing grey; above the crown at the rear, the fin with its accent swept across the
// lower trailing corner; on the fuselage, by height over its axis: the belly under the window line, the cheatlines and
// the upper body, and the cockpit's dark panes on the nose. `three` is a parameter of the factories, as for the other
// models; the rest is pure.

// The zones a livery colours, in the order of the palette's columns: aircraft/liveries.js: PAINT_ZONES, the zones the
// instanced procedural models paint (M9: LIVERY_ZONES) among them, all from the same liveryPaint.

/** Zones painted in fixed colours: the cockpit's panes, the gear's legs and its tyres. */
export const FIXED_ZONES = Object.freeze({ cockpit: 8, gearMetal: 9, tyre: 10 });
const FIXED_COLOURS = Object.freeze({ cockpit: '#141a21', gearMetal: '#8a9099', tyre: '#141414' });

/**
 * Modelos 3D v2: how each class of surface of a model (modelContract.js: SURFACE, its vertices' `_detail.z`) shines in
 * PBR, `{ roughness, metalness }`, and the colour of all but the paint (PR 4: the classes replace the L2 models' glass
 * and dark meshes). The livery's paint is a glossy clear coat; glass and the lights' lenses are smooth; the dark parts
 * (intakes, fairings) a worn dark metal; bare metal, the gear's legs and the fans' blades are metallic; tyres rubber.
 */
export const MODEL_SURFACES = Object.freeze({
  paint: Object.freeze({ roughness: 0.32, metalness: 0 }),
  glass: Object.freeze({ roughness: 0.06, metalness: 0, color: '#1b2530' }),
  dark: Object.freeze({ roughness: 0.6, metalness: 0.2, color: '#15181c' }),
  metal: Object.freeze({ roughness: 0.35, metalness: 0.8, color: '#a3a8ae' }),
  gear: Object.freeze({ roughness: 0.45, metalness: 0.6, color: FIXED_COLOURS.gearMetal }),
  tyre: Object.freeze({ roughness: 0.9, metalness: 0, color: FIXED_COLOURS.tyre }),
  lens: Object.freeze({ roughness: 0.08, metalness: 0, color: '#d9e1e8' }),
  fan: Object.freeze({ roughness: 0.4, metalness: 0.7, color: '#3a3f45' }),
});

/**
 * The zone (_DETAIL w) of the app's gear's chrome pistons (modelAircraft.js: instancedModelGeometry), a metal surface
 * that folds away with the gear (VERTEX_BODY): beyond the contract's zones (ZONE_HINT), so no model's file has it.
 */
export const APP_GEAR_CHROME_ZONE = 255;

// The class of each surface in the shader (occSurface): the contract's _DETAIL z, in its order.
const SURFACE_CLASS = SURFACE;
const SURFACE_NAMES = Object.keys(SURFACE).sort((a, b) => SURFACE[a] - SURFACE[b]);

/**
 * The shading tiers of the models (the 3D watchdog's `shading` step): 'pbr', three's MeshStandardMaterial with the
 * sky's reflections, and 'lambert', its MeshLambertMaterial, lighter for a modest GPU.
 */
export const SHADING_TIERS = Object.freeze(['pbr', 'lambert']);

/** The program key of each tier's model chain (injectModel): every model material of a tier shares its program. */
export const MODEL_PROGRAM_KEYS = Object.freeze({ pbr: 'occ-model-v2-pbr', lambert: 'occ-model-v2-lambert' });

/** Where the zones change, as shares of the fuselage's radius over its axis (c) or of the half length (t). */
export const LIVERY_BANDS = Object.freeze({
  // Outside the fuselage's width by this share: a wing, a tailplane, a pylon.
  outside: 1.08,
  // A control surface this share of the half width off the middle is no rudder: an elevator's root beside the tail cone,
  // a flap or a slat behind or over a nacelle (Modelos 3D v2, PR 6: they took the fuselage's and the engine's colour).
  rudder: 0.25,
  // The fin: above the crown by this share of the radius, behind this share of the half length.
  finC: 1.08, finT: -0.3,
  // The belly under this height, the second cheatline above the belly down to this one, the first between these.
  belly: -0.22, cheatline2: -0.34, cheatlineLow: -0.2, cheatlineHigh: -0.05,
  // The cockpit's panes on the nose.
  cockpitT0: 0.86, cockpitT1: 0.95, cockpitC0: 0.3, cockpitC1: 0.62,
  // The fin's accent: up to this share of its height, from its trailing edge forward this share of its root chord.
  accentV: 0.6, accentChord: 0.6,
  // The nacelle's reach around its axis and its margin along it, as shares of its diameter.
  engineReach: 0.62, engineMargin: 0.15,
});

/** The atlas of the lettering: one row per livery, the name's cell then the fin's mark. */
export const LIVERY_ATLAS = Object.freeze({ width: 1024, rowHeight: 64, nameWidth: 768, markWidth: 256 });

/** Where the name stands on the body: from this share of the length (from the tail), above the windows. */
// `end` the share of the length a name moved ahead of a nacelle at its height ends by (the cockpit's panes start at
// 0.93), `clearance` its gap ahead of that nacelle (its propeller), as a share of the length.
export const NAME_PLACE = Object.freeze({ start: 0.45, maxLength: 0.4, bottomC: 0.3, heightC: 0.6, maxHeightM: 1.2,
  end: 0.9, clearance: 0.02 });

/** The fallback of the app's typeface (Manrope, OFL, loaded by app/layout.jsx as --font-manrope). */
export const LIVERY_FONT_FALLBACK = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';

/** The liveries the palette and the atlas hold, in row order: the default first. */
export const LIVERY_ROWS = Object.freeze([DEFAULT_LIVERY, ...Object.values(LIVERIES)]);

const ROW_OF = new Map(LIVERY_ROWS.map((livery, row) => [livery.id, row]));

/** The palette's row of a livery id (or of a livery), or −1 for none: what `occLivery` holds per instance. */
export function liveryRow(livery) {
  const id = typeof livery === 'string' ? livery : livery?.id;
  return ROW_OF.get(id) ?? -1;
}

/**
 * A livery's eight colours in the order of PAINT_ZONES, `#rrggbb` (aircraft/liveries.js: liveryPaint, the palette the
 * instanced procedural models share); a missing cheatline or accent takes its base.
 */
export function liveryColours(livery) {
  const paint = liveryPaint(livery);
  return PAINT_ZONES.map(zone => paint[zone]);
}

/** The palette's texels: `rows` × 8 RGBA floats in three's linear working space, row by row. */
export function liveryPaletteData(rows = LIVERY_ROWS) {
  const data = new Float32Array(rows.length * PAINT_ZONES.length * 4);
  rows.forEach((livery, row) => {
    liveryColours(livery).forEach((colour, zone) => {
      data.set([...linearRgb(colour), 1], 4 * (row * PAINT_ZONES.length + zone));
    });
  });
  return data;
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/**
 * The points where a model's surface crosses the plane `axis` (0 x, 1 y, 2 z) = `value`: `[x, y, z]` on each edge of
 * each triangle that crosses it. `positions` a flat `[x, y, z, …]` array, `index` its triangles (or null: every three
 * positions one triangle). A sparse mesh (a long constant section, a fin of two edges) is read where it is, not only
 * at its vertices. Pure.
 */
export function sliceModel(positions, index, axis, value) {
  const points = [];
  const count = index ? index.length : Math.floor((positions?.length ?? 0) / 3);
  const corner = (k, c) => positions[3 * (index ? index[k] : k) + c];
  for (let t = 0; t + 2 < count; t += 3) {
    for (let e = 0; e < 3; e += 1) {
      const a = t + e;
      const b = t + ((e + 1) % 3);
      const va = corner(a, axis) - value;
      const vb = corner(b, axis) - value;
      if ((va < 0 && vb < 0) || (va > 0 && vb > 0) || va === vb) continue;
      const s = va / (va - vb);
      points.push([0, 1, 2].map(c => corner(a, c) + s * (corner(b, c) - corner(a, c))));
    }
  }
  return points;
}

/**
 * A nacelle's cross-section in a model, `{ x, z, width }` (its axis's distance from the centreline, its height and its
 * width), or null when no cut finds one. The model is cut across at a few places along the nacelle silhouette.js
 * gives (`{ x, frontY, backY, diameterM }`), the points near its side split into bands of height, and the band whose
 * width and height come closest to its diameter wins: a wing or a pylon in the same cut is thin or narrow. A band
 * that runs on into its pylon takes its height from its bottom. `slice(axis, value)` cuts the model (sliceModel).
 */
export function nacelleSection(slice, nacelle, { zLow = -Infinity, zHigh = Infinity } = {}) {
  const dia = nacelle.diameterM;
  let best = null;
  for (const share of [0.6, 0.75, 0.9]) {
    const points = slice(1, nacelle.backY + share * (nacelle.frontY - nacelle.backY))
      .filter(([x, , z]) => Math.abs(Math.abs(x) - nacelle.x) < 0.75 * dia && z > zLow && z < zHigh)
      .sort((a, b) => a[2] - b[2]);
    let start = 0;
    for (let at = 1; at <= points.length; at += 1) {
      if (at < points.length && points[at][2] - points[at - 1][2] < 0.2 * dia) continue;
      const band = points.slice(start, at);
      start = at;
      if (band.length < 6) continue;
      const xs = band.map(([x]) => Math.abs(x));
      const bottom = band[0][2];
      const height = band[band.length - 1][2] - bottom;
      const width = Math.max(...xs) - Math.min(...xs);
      const score = Math.abs(width - dia) + Math.max(0, dia - height);
      if (width < 0.5 * dia || height < 0.5 * dia || (best !== null && score >= best.score)) continue;
      // The lower half of the band is the nacelle's own, below its pylon.
      const lower = band.filter(point => point[2] < bottom + 0.55 * dia).map(([x]) => Math.abs(x));
      const lowerWidth = clamp(Math.max(...lower) - Math.min(...lower), 0.6 * dia, 1.4 * dia);
      best = { score, x: (Math.max(...lower) + Math.min(...lower)) / 2, z: bottom + lowerWidth / 2, width: lowerWidth };
    }
  }
  return best === null ? null : { x: best.x, z: best.z, width: best.width };
}

/**
 * How far a nacelle found by its cross-section (nacelleSection: `{ x, z, width }`) runs along the model (QA of
 * 2026-11-28: the A330's nacelles reach well ahead of where silhouette.js draws them, and their intake took the wing's
 * grey): `[aft, fore]` where the horizontal plane through its axis cuts its walls, within half its length of
 * silhouette.js's, or null when the cut does not look like that nacelle.
 */
export function nacelleLength(slice, nacelle, { x, z, width }) {
  const span = nacelle.frontY - nacelle.backY;
  const ys = slice(2, z)
    .filter(([px, py]) => Math.abs(Math.abs(px) - x) < 0.6 * width && py > nacelle.backY - 0.5 * span
      && py < nacelle.frontY + 0.5 * span)
    .map(point => point[1]);
  if (ys.length < 4) return null;
  const aft = Math.min(...ys);
  const fore = Math.max(...ys);
  if (fore - aft < 0.6 * span || fore < nacelle.backY || aft > nacelle.frontY) return null;
  return [aft, fore];
}

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? Number.NaN : sorted[Math.floor(sorted.length / 2)];
};

/**
 * The frame the zones are measured in, from a model's positions (a flat `[x, y, z, …]` array in the models' frame,
 * without its gear), its triangles (`index`, or null for unindexed positions) and its type's dimensions
 * (aircraft/types.js): `{ halfLengthM, yMinM, axisZM, radiusM, halfWidthM, fin: { rootZM, topZM, aftYM, rootChordM,
 * markYM, markZM, markWidthM }, name: { y0M, lengthM, z0M, heightM }, engines: [{ x, z, reachM, y0M, y1M }] }`. The
 * model is cut by planes (sliceModel), so a sparse mesh reads as well as a dense one: the fuselage in sections ahead of
 * the wing, the fin's chords near its root and at its middle, each nacelle across its intake where silhouette.js
 * places it; what the model lacks is taken from the dimensions.
 */
export function liveryFrame(positions, spec, index = null) {
  const L = spec.lengthM;
  const D = spec.fuselageDiaM;
  const count = Math.floor((positions?.length ?? 0) / 3);
  let yMin = Infinity;
  let yMax = -Infinity;
  let zMin = Infinity;
  for (let i = 0; i < count; i += 1) {
    yMin = Math.min(yMin, positions[3 * i + 1]);
    yMax = Math.max(yMax, positions[3 * i + 1]);
    zMin = Math.min(zMin, positions[3 * i + 2]);
  }
  if (!Number.isFinite(yMin)) {
    yMin = -L / 2;
    yMax = L / 2;
    zMin = 0;
  }
  const length = yMax - yMin;
  const at = share => yMin + share * length;
  const slice = (axis, value) => (count > 0 ? sliceModel(positions, index, axis, value) : []);
  // The fuselage in sections behind the cockpit and ahead of the wing and the intakes: the median of their bellies,
  // crowns and half widths.
  const sections = [0.68, 0.72, 0.76, 0.8].map(share => {
    const near = slice(1, at(share)).filter(([x]) => Math.abs(x) < 0.75 * D);
    if (near.length < 6) return null;
    const zs = near.map(point => point[2]);
    return { belly: Math.min(...zs), crown: Math.max(...zs), halfWidth: Math.max(...near.map(([x]) => Math.abs(x))) };
  }).filter(section => section !== null && section.crown - section.belly > 0.5 * D);
  let belly = median(sections.map(section => section.belly));
  let crown = median(sections.map(section => section.crown));
  let halfWidth = median(sections.map(section => section.halfWidth));
  if (!Number.isFinite(belly)) {
    belly = zMin + 0.3 * D;
    crown = belly + 1.04 * D;
    halfWidth = D / 2;
  }
  const axisZ = (belly + crown) / 2;
  const radius = (crown - belly) / 2;
  // The fin: above the crown, near the middle, behind the rear third.
  const finRoot = axisZ + LIVERY_BANDS.finC * radius;
  let finTop = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const [x, y, z] = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    if (z > finRoot && Math.abs(x) < 0.5 * halfWidth && y < at(0.35)) finTop = Math.max(finTop, z);
  }
  if (!(finTop > finRoot + 0.5)) finTop = Math.max(finRoot + 1, spec.heightM);
  const finHeight = finTop - finRoot;
  // The fin's chord at a height: where the plane z = height cuts it.
  const chordAt = height => {
    const ys = slice(2, height).filter(([x, y]) => Math.abs(x) < 0.5 * halfWidth && y < at(0.35)).map(point => point[1]);
    return ys.length >= 2 ? [Math.min(...ys), Math.max(...ys)] : null;
  };
  const root = chordAt(finRoot + 0.05 * finHeight) ?? [yMin, yMin + 0.16 * L];
  const mark = finMark(chordAt, root, finRoot, finHeight);
  // The nacelles: each one where silhouette.js places it, found in the model by its cross-section (nacelleSection).
  const engines = [];
  for (const nacelle of nacelles(spec) ?? []) {
    const dia = nacelle.diameterM;
    const section = nacelleSection(slice, nacelle, { zLow: zMin - 0.5, zHigh: axisZ + 2 * radius });
    const x = section?.x ?? nacelle.x;
    const z = section?.z ?? (nacelle.mount === 'rear' ? axisZ + 0.5 * radius : axisZ - radius);
    const width = section?.width ?? dia;
    const margin = LIVERY_BANDS.engineMargin * dia;
    const along = section === null ? null : nacelleLength(slice, nacelle, { x, z, width });
    engines.push({ x, z, reachM: LIVERY_BANDS.engineReach * width, y0M: (along?.[0] ?? nacelle.backY) - margin,
      y1M: (along?.[1] ?? nacelle.frontY) + margin });
  }
  const name = namePlace({ yMin, length, axisZ, radius }, engines);
  return Object.freeze({
    halfLengthM: length / 2,
    yMinM: yMin,
    axisZM: axisZ,
    radiusM: radius,
    halfWidthM: halfWidth,
    fin: Object.freeze({
      rootZM: finRoot, topZM: finTop, aftYM: root[0], rootChordM: root[1] - root[0], markYM: mark.y, markZM: mark.z,
      markWidthM: mark.width,
    }),
    name: Object.freeze(name),
    engines: Object.freeze(engines.slice(0, MAX_ENGINES).map(Object.freeze)),
  });
}

/**
 * Where the name stands: above the windows, from NAME_PLACE.start of the length toward the nose. A nacelle at its height
 * (the high wing of a turboprop) would hide it from the side (QA of 2026-11-28: the ATR 72's name behind its
 * propeller): then it starts ahead of that nacelle and ends before the cockpit, smaller if it must.
 */
export function namePlace({ yMin, length, axisZ, radius }, engines) {
  const aspect = LIVERY_ATLAS.nameWidth / LIVERY_ATLAS.rowHeight;
  const z0 = axisZ + NAME_PLACE.bottomC * radius;
  let height = Math.min(NAME_PLACE.heightC * radius, NAME_PLACE.maxHeightM);
  let y0 = yMin + NAME_PLACE.start * length;
  let span = Math.min(aspect * height, NAME_PLACE.maxLength * length);
  const level = engines.filter(engine => engine.z + engine.reachM > z0 && engine.z - engine.reachM < z0 + height);
  const ahead = Math.max(...level.map(engine => engine.y1M + NAME_PLACE.clearance * length));
  if (level.length > 0 && ahead > y0) {
    y0 = ahead;
    span = Math.max(0, Math.min(span, yMin + NAME_PLACE.end * length - y0));
  }
  height = Math.min(height, span / aspect);
  return { y0M: y0, lengthM: span, z0M: z0, heightM: height };
}

/** The fin's mark: this share of the fin's chord wide, clear of the accent and of the tip by these shares of its height. */
export const MARK_PLACE = Object.freeze({ chord: 0.9, accentGap: 0.03, tipGap: 0.06 });

/**
 * Where the fin's mark stands (QA of 2026-11-28): above the accent, so a mark in the colour of the accent (Wingo's lime,
 * Avianca's white) does not vanish on it, and inside the fin's chord at both its bottom and its top, so the swept
 * leading edge does not cut it. `chordAt(z)` the fin's `[aft, fore]` at a height, or null. Answers `{ y, z, width }`.
 */
export function finMark(chordAt, root, finRoot, finHeight) {
  const ratio = LIVERY_ATLAS.rowHeight / LIVERY_ATLAS.markWidth;
  const low = finRoot + (LIVERY_BANDS.accentV + MARK_PLACE.accentGap) * finHeight;
  const high = finRoot + (1 - MARK_PLACE.tipGap) * finHeight;
  const fallback = height => {
    const v = (height - finRoot) / finHeight;
    return [root[0] + 0.3 * v * (root[1] - root[0]), root[1] - 0.45 * v * (root[1] - root[0])];
  };
  const chord = height => chordAt(height) ?? fallback(height);
  let fit = chord((low + high) / 2);
  let width = MARK_PLACE.chord * (fit[1] - fit[0]);
  for (let step = 0; step < 3; step += 1) {
    const half = Math.min((width * ratio) / 2, (high - low) / 2);
    const bottom = chord(low);
    const top = chord(low + 2 * half);
    fit = [Math.max(bottom[0], top[0]), Math.min(bottom[1], top[1])];
    width = Math.max(0, MARK_PLACE.chord * (fit[1] - fit[0]));
    // The mark keeps the atlas's proportions: no taller than the room between the accent and the tip.
    width = Math.min(width, (high - low) / ratio);
  }
  return { y: (fit[0] + fit[1]) / 2, z: low + (width * ratio) / 2, width };
}

/** How many nacelles (per side) the material reads: four-engined types have two. */
export const MAX_ENGINES = 2;

/**
 * The zone of a point `[x, y, z]` of a model in its frame (liveryFrame): an index of PAINT_ZONES, or of FIXED_ZONES
 * for the cockpit's panes. The material's GLSL (LIVERY_GLSL) does the same arithmetic per pixel.
 */
export function liveryZone([x, y, z], frame) {
  const ax = Math.abs(x);
  // Only outside the fuselage's width: the rear pods' reach must not paint the fuselage beside them (QA 2026-11-28).
  for (const engine of ax > LIVERY_BANDS.outside * frame.halfWidthM ? frame.engines : []) {
    const dx = ax - engine.x;
    const dz = z - engine.z;
    if (y >= engine.y0M && y <= engine.y1M && dx * dx + dz * dz < engine.reachM * engine.reachM) return 6;
  }
  if (ax > LIVERY_BANDS.outside * frame.halfWidthM) return 7;
  const t = (y - frame.yMinM) / frame.halfLengthM - 1;
  const c = (z - frame.axisZM) / frame.radiusM;
  if (c > LIVERY_BANDS.finC && t < LIVERY_BANDS.finT) return finZone(y, z, frame);
  if (t > LIVERY_BANDS.cockpitT0 && t < LIVERY_BANDS.cockpitT1 && c > LIVERY_BANDS.cockpitC0 && c < LIVERY_BANDS.cockpitC1) {
    return FIXED_ZONES.cockpit;
  }
  return liveryBodyZone(c);
}

// The fin (4) or its accent swept across the lower trailing corner (5); the GLSL's liveryFinZone.
function finZone(y, z, frame) {
  const v = clamp((z - frame.fin.rootZM) / Math.max(1e-3, frame.fin.topZM - frame.fin.rootZM), 0, 1);
  const reach = LIVERY_BANDS.accentChord * frame.fin.rootChordM * (1 - v / LIVERY_BANDS.accentV);
  return v < LIVERY_BANDS.accentV && y - frame.fin.aftYM < reach ? 5 : 4;
}

/**
 * The zone the livery paints at a point `[x, y, z]` of a model whose _DETAIL w gives the zone hint `hint` (ZONE_HINT):
 * the geometric zones (liveryZone) for auto, the body by height for the fuselage and the nose, the belly, the fin's
 * own zones, the engine, the propellers dark (the cockpit's fixed zone), a control surface where it hangs (the rudder
 * on the fin, the rest in the wing grey) and the wing grey for the stabiliser, the wing and the pylon. The material's
 * GLSL (liveryHintZone in LIVERY_GLSL) does the same per pixel.
 */
export function liveryHintZone(point, hint, frame) {
  if (hint === ZONE_HINT.auto) return liveryZone(point, frame);
  if (hint === ZONE_HINT.fuselage || hint === ZONE_HINT.nose) return liveryBodyZone((point[2] - frame.axisZM) / frame.radiusM);
  if (hint === ZONE_HINT.belly) return 1;
  if (hint === ZONE_HINT.fin) return finZone(point[1], point[2], frame);
  if (hint === ZONE_HINT.engine) return 6;
  if (hint === ZONE_HINT.propeller) return FIXED_ZONES.cockpit;
  if (hint === ZONE_HINT.controlSurface) {
    if (Math.abs(point[0]) > LIVERY_BANDS.rudder * frame.halfWidthM) return 7;
    const zone = liveryZone(point, frame);
    return zone === FIXED_ZONES.cockpit ? 7 : zone;
  }
  return 7;
}

/**
 * The paint zone of the fuselage's side at a height `c` over its axis (a share of its radius): the belly (1), the
 * second cheatline (3), the first (2) or the body (0); liveryZone's last step. The registration's ink is chosen once,
 * by the zone at its centre (registrationAtlas.js), so letters across a cheatline keep one ink.
 */
export function liveryBodyZone(c) {
  if (c < LIVERY_BANDS.belly) return c > LIVERY_BANDS.cheatline2 ? 3 : 1;
  if (c > LIVERY_BANDS.cheatlineLow && c < LIVERY_BANDS.cheatlineHigh) return 2;
  return 0;
}

/**
 * Where a point of the side of the body or of the fin reads in the atlas of its livery's row (`row` of `rows`):
 * `[u, v]` in the texture (three flips a canvas texture: its top row is v = 1), or null outside the name's or the
 * mark's cell. The name reads from the tail toward the nose on the right side (x > 0) and from the nose toward the
 * tail on the left, so it reads on both; the fin's mark the same way. Modelos 3D v2 (PR 6): the fin's side is its
 * face's, from `faceX` (the x of the surface's normal) where that faces a side (FIN_FACE_SIDE): a fin off the centre
 * line (the H135's cambered fin stands wholly at x < 0) shows its mark unmirrored on both faces.
 */
export function letteringUv([x, y, z], zone, frame, row, rows, faceX = null) {
  const onFin = zone === 4 || zone === 5;
  const right = onFin && Math.abs(faceX ?? 0) > FIN_FACE_SIDE ? faceX > 0 : x >= 0;
  let u;
  let v;
  let u0;
  let width;
  if (zone === 0 || zone === 2) {
    u = (y - frame.name.y0M) / frame.name.lengthM;
    v = (z - frame.name.z0M) / frame.name.heightM;
    u0 = 0;
    width = LIVERY_ATLAS.nameWidth;
  } else if (zone === 4 || zone === 5) {
    const markHeight = frame.fin.markWidthM * (LIVERY_ATLAS.rowHeight / LIVERY_ATLAS.markWidth);
    u = (y - frame.fin.markYM) / frame.fin.markWidthM + 0.5;
    v = (z - frame.fin.markZM) / markHeight + 0.5;
    u0 = LIVERY_ATLAS.nameWidth;
    width = LIVERY_ATLAS.markWidth;
  } else {
    return null;
  }
  if (!right) u = 1 - u;
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
  return [(u0 + u * width) / LIVERY_ATLAS.width, 1 - (row + 1 - v) / rows];
}

/** The |x| of a fin surface's normal from which its side is its face's, not its place (letteringUv). */
export const FIN_FACE_SIDE = 0.35;

// --------------------------------------------------------------------------------------------------------------- GLSL

const f = value => (Number.isInteger(value) ? `${value}.0` : String(value));

/** The GLSL of the zones and the lettering, the same arithmetic as liveryZone and letteringUv. */
export const LIVERY_GLSL = `
uniform sampler2D liveryPalette;
uniform sampler2D liveryAtlas;
uniform float liveryHasAtlas;
uniform float liveryRows;
uniform vec4 liveryBody;
uniform vec4 liveryFin;
uniform vec4 liveryMark;
uniform vec4 liveryName;
uniform vec4 liveryEngines[${MAX_ENGINES}];
uniform vec2 liveryEngineY[${MAX_ENGINES}];
varying vec3 vLiveryPos;
varying float vLiveryIndex;
varying vec4 vOccDetail;
varying float vLiveryRegistration;
varying float vOccFaceX;
${CABIN_GLSL}
${REGISTRATION_GLSL}
float liveryBodyZone(float c) {
  if (c < ${f(LIVERY_BANDS.belly)}) return c > ${f(LIVERY_BANDS.cheatline2)} ? 3.0 : 1.0;
  if (c > ${f(LIVERY_BANDS.cheatlineLow)} && c < ${f(LIVERY_BANDS.cheatlineHigh)}) return 2.0;
  return 0.0;
}

// The fin (4) or its accent swept across the lower trailing corner (5).
float liveryFinZone(vec3 p) {
  float v = clamp((p.z - liveryFin.x) / max(0.001, liveryFin.y - liveryFin.x), 0.0, 1.0);
  float reach = ${f(LIVERY_BANDS.accentChord)} * liveryMark.w * (1.0 - v / ${f(LIVERY_BANDS.accentV)});
  return (v < ${f(LIVERY_BANDS.accentV)} && p.y - liveryFin.z < reach) ? 5.0 : 4.0;
}

float liveryZone(vec3 p) {
  float ax = abs(p.x);
  for (int i = 0; i < ${MAX_ENGINES}; i++) {
    vec4 e = liveryEngines[i];
    vec2 ey = liveryEngineY[i];
    vec2 d = vec2(ax - e.x, p.z - e.y);
    if (e.z > 0.0 && ax > ${f(LIVERY_BANDS.outside)} * liveryBody.w && p.y >= ey.x && p.y <= ey.y
      && dot(d, d) < e.z * e.z) return 6.0;
  }
  if (ax > ${f(LIVERY_BANDS.outside)} * liveryBody.w) return 7.0;
  float t = (p.y - liveryBody.x) / liveryBody.y - 1.0;
  float c = (p.z - liveryBody.z) / liveryFin.w;
  if (c > ${f(LIVERY_BANDS.finC)} && t < ${f(LIVERY_BANDS.finT)}) return liveryFinZone(p);
  if (t > ${f(LIVERY_BANDS.cockpitT0)} && t < ${f(LIVERY_BANDS.cockpitT1)} && c > ${f(LIVERY_BANDS.cockpitC0)}
    && c < ${f(LIVERY_BANDS.cockpitC1)}) return ${f(FIXED_ZONES.cockpit)};
  return liveryBodyZone(c);
}

vec4 liveryLettering(vec3 p, float zone, float row) {
  if (liveryHasAtlas < 0.5) return vec4(0.0);
  float u;
  float v;
  float u0;
  float width;
  if (zone == 0.0 || zone == 2.0) {
    u = (p.y - liveryName.x) / liveryName.y;
    v = (p.z - liveryName.z) / liveryName.w;
    u0 = 0.0;
    width = ${f(LIVERY_ATLAS.nameWidth)};
  } else if (zone == 4.0 || zone == 5.0) {
    float markHeight = liveryMark.z * ${f(LIVERY_ATLAS.rowHeight / LIVERY_ATLAS.markWidth)};
    u = (p.y - liveryMark.x) / liveryMark.z + 0.5;
    v = (p.z - liveryMark.y) / markHeight + 0.5;
    u0 = ${f(LIVERY_ATLAS.nameWidth)};
    width = ${f(LIVERY_ATLAS.markWidth)};
  } else {
    return vec4(0.0);
  }
  float side = zone > 3.5 && abs(vOccFaceX) > ${f(FIN_FACE_SIDE)} ? vOccFaceX : p.x;
  if (side < 0.0) u = 1.0 - u;
  if (u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0) return vec4(0.0);
  return texture(liveryAtlas, vec2((u0 + u * width) / ${f(LIVERY_ATLAS.width)}, 1.0 - (row + 1.0 - v) / liveryRows));
}

// The paint zone of a point whose vertex suggests one (_DETAIL w, ZONE_HINT; 0: the geometric zones of liveryZone).
float liveryHintZone(vec3 p, float hint) {
  if (hint < 0.5) return liveryZone(p);
  if (hint < ${f(ZONE_HINT.belly - 0.5)} || abs(hint - ${f(ZONE_HINT.nose)}) < 0.5) {
    return liveryBodyZone((p.z - liveryBody.z) / liveryFin.w);
  }
  if (hint < ${f(ZONE_HINT.fin - 0.5)}) return 1.0;
  if (hint < ${f(ZONE_HINT.stabiliser - 0.5)}) return liveryFinZone(p);
  if (abs(hint - ${f(ZONE_HINT.engine)}) < 0.5) return 6.0;
  if (abs(hint - ${f(ZONE_HINT.propeller)}) < 0.5) return ${f(FIXED_ZONES.cockpit)};
  // A control surface takes the paint of where it hangs: the rudder the fin's, the ailerons, flaps and elevators the
  // wing grey; never the cockpit's panes.
  if (abs(hint - ${f(ZONE_HINT.controlSurface)}) < 0.5) {
    if (abs(p.x) > ${f(LIVERY_BANDS.rudder)} * liveryBody.w) return 7.0;
    float zone = liveryZone(p);
    return zone == ${f(FIXED_ZONES.cockpit)} ? 7.0 : zone;
  }
  return 7.0;
}

// The colour of the paint (the class «paint» of _DETAIL z) at p in the livery's row, from the zone hint; the cockpit's
// panes of the geometric zones (a model whose glass is not its own class) turn the surface to glass, the
// propellers' hint to dark.
vec3 liveryColour(vec3 p, float row, float hint, inout float surface) {
  float zone = liveryHintZone(p, hint);
  if (zone == ${f(FIXED_ZONES.cockpit)}) {
    surface = hint < 0.5 ? ${f(SURFACE_CLASS.glass)} : ${f(SURFACE_CLASS.dark)};
    return hint < 0.5 ? ${glslColour(FIXED_COLOURS.cockpit)} : ${glslColour(MODEL_SURFACES.dark.color)};
  }
  vec3 colour = texelFetch(liveryPalette, ivec2(int(zone), int(row + 0.5)), 0).rgb;
  // Modelos 3D v2 (PR 3): the cabin over the body's paint zones (cabinPaint.js), then the flight's registration
  // (registrationAtlas.js), both under the name.
  if (zone < 3.5) {
    colour = cabinPaint(colour, p, liveryFin.w);
    if (cabinRow > -0.5) {
      // One ink for the whole registration: the paint at its centre's height, never the paint under each letter.
      vec4 place = cabinTexel(${CABIN_TEXELS.registration});
      vec3 under = texelFetch(liveryPalette, ivec2(int(liveryBodyZone(place.y / max(liveryFin.w, 0.001))),
        int(row + 0.5)), 0).rgb;
      colour = registrationPaint(colour, vLiveryRegistration, p, liveryFin.w, place, under);
      occCabinGlass *= 1.0 - occRegistrationCover;
      occCabinGlow *= 1.0 - occRegistrationCover;
    }
  }
  vec4 letter = liveryLettering(p, zone, row);
  occCabinGlass *= 1.0 - letter.a;
  occCabinGlow *= 1.0 - letter.a;
  return mix(colour, letter.rgb, letter.a);
}
`;

function glslColour(hex) {
  const [r, g, b] = linearRgb(hex);
  return `vec3(${r.toFixed(5)}, ${g.toFixed(5)}, ${b.toFixed(5)})`;
}

/**
 * The per-instance state of a model's aircraft (PR 4; modelAircraft.js: writeInstanceState): `occLivery` the palette's
 * row (−1 the plain instance colour), `occState` the drivers of its moving parts (x gear, 1 down; y flap; z spoiler;
 * w reverser; each 0 to 1) and `occMisc` (x the speed of its fans and propellers, 0 to 1; y its lights, LIGHT_BITS, and
 * GROUND_BIT on the ground; z its registration's cell of the atlas, −1 none; w the phase offset of its spin, seconds at
 * full speed). Per vertex, `_detail` (modelContract.js: _DETAIL).
 */
export const MODEL_ATTRIBUTES_GLSL = `
attribute vec4 _detail;
attribute float occLivery;
attribute vec4 occState;
attribute vec4 occMisc;
`;

const VERTEX_HEAD = `${MODEL_ATTRIBUTES_GLSL}
uniform float liveryEnabled;
uniform float occAppGear;
uniform vec3 occEye;
varying vec3 vLiveryPos;
varying float vLiveryIndex;
varying vec4 vOccDetail;
varying float vLiveryRegistration;
varying float vOccFaceX;
${PARTS_GLSL}`;

// The app's own gear (merged into a model whose manifest entry says gear "app": `occAppGear` 1), rigid gear and tyre
// surfaces and its chrome pistons (metal of the zone APP_GEAR_CHROME_ZONE), folds to a point while its instance's gear
// is up: its triangles draw nothing. A material without a frame
// (`liveryEnabled` 0) paints none of the livery. PR 4: then the vertex's part (_DETAIL y) takes its pose
// (partsTexture.js: the gear, flaps, spoilers and reversers by occState, the fans and propellers by occMisc), after the
// livery read its place, so the paint moves with the part; the normal took the same pose at <beginnormal_vertex>.
const VERTEX_BODY = `
vLiveryPos = transformed;
vLiveryIndex = liveryEnabled > 0.5 ? occLivery : -1.0;
vOccDetail = _detail;
vLiveryRegistration = liveryEnabled > 0.5 ? occMisc.z : -1.0;
vOccFaceX = objectNormal.x;
if (occAppGear > 0.5 && _detail.y < 0.5 && occState.x < 0.5 && ((_detail.z > ${f(SURFACE.gear - 0.5)}
  && _detail.z < ${f(SURFACE.tyre + 0.5)}) || (abs(_detail.z - ${f(SURFACE.metal)}) < 0.5
  && _detail.w > ${f(APP_GEAR_CHROME_ZONE - 0.5)}))) transformed = vec3(0.0);
${PARTS_BEGIN_GLSL}`;

// Modelos 3D v2: three puts the eye at the origin of the view (vViewPosition = − mvPosition), but the layer's camera
// has an identity view and the whole transform in its projection, so the origin is the frame's (the ARP, or the
// detailed aircraft's own position), not the eye. The vector toward the real eye (occEye, in the frame) instead.
const EYE_VERTEX = `
vViewPosition = occEye - mvPosition.xyz;
`;

// The class of the surface (_DETAIL z) picks its colour; only the paint wears the livery (its zone hint _DETAIL w) and
// the painted cabin, or else the instance colour. The baked occlusion (_DETAIL x) is kept for the indirect light.
const COLOUR_FRAGMENT = `${CABIN_COORDS}
float occSurface = floor(vOccDetail.z + 0.5);
float occAo = clamp(vOccDetail.x / ${f(AO_OPEN)}, 0.0, 1.0);
if (occSurface > 0.5) {
  diffuseColor.rgb = occSurfaceColour(occSurface);
  // PR 5: a model's own cabin glass glows by night (cabinPaint.js: cabinOwnGlass).
  if (vLiveryIndex > -0.5 && abs(occSurface - ${f(SURFACE_CLASS.glass)}) < 0.5) cabinOwnGlow(vLiveryPos, liveryFin.w);
} else {
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  if (vLiveryIndex < -0.5) diffuseColor *= vColor;
#endif
  if (vLiveryIndex > -0.5) diffuseColor.rgb = liveryColour(vLiveryPos, vLiveryIndex, vOccDetail.w, occSurface);
}
`;

// The surfaces' colours (all but the paint) and, in PBR, their roughness and metalness, by class.
const surfaceTable = (type, values) => `${type}[${values.length}](${values.join(', ')})`;
const surfaceLookup = (name, type, values) => `
${type === 'vec3' ? 'vec3' : 'float'} ${name}(float surface) {
  const ${type} table[${values.length}] = ${surfaceTable(type, values)};
  return table[int(clamp(surface, 0.0, ${f(values.length - 1)}))];
}`;
const SURFACES_GLSL = [
  surfaceLookup('occSurfaceColour', 'vec3', SURFACE_NAMES.map(name => glslColour(MODEL_SURFACES[name].color ?? '#ffffff'))),
  surfaceLookup('occSurfaceRoughness', 'float', SURFACE_NAMES.map(name => f(MODEL_SURFACES[name].roughness))),
  surfaceLookup('occSurfaceMetalness', 'float', SURFACE_NAMES.map(name => f(MODEL_SURFACES[name].metalness))),
].join('\n');

// PBR: each class of surface shines its own way (MODEL_SURFACES); the cabin's glass is smooth.
const SURFACE_FRAGMENT = `
roughnessFactor = occSurfaceRoughness(occSurface);
metalnessFactor = occSurfaceMetalness(occSurface);
if (vLiveryIndex > -0.5) {
  ${CABIN_ROUGHNESS}
}
`;

// Both tiers: the occlusion baked into each vertex (_DETAIL x, 255 open) darkens the indirect light, the hemisphere's
// and (PBR) the sky's reflection, where three's own aoMap would; the sun's direct light is left to the shadows.
const OCCLUSION_FRAGMENT = `
reflectedLight.indirectDiffuse *= occAo;
#if defined( RE_IndirectSpecular )
  reflectedLight.indirectSpecular *= occAo;
#endif
`;

// PBR: the sky's radiance along the reflected ray (aircraft/skyLight.js) into three's indirect specular light, which
// no environment map fills here; roughness blurs its horizon.
const SKY_FRAGMENT = `
#if defined( RE_IndirectSpecular )
  radiance += occSkyRadiance(reflect(-geometryViewDir, geometryNormal), material.roughness);
#endif
`;

/**
 * Where the model chain (injectModel) hooks into three r187's shaders: `[stage, hook, how]` with `how` 'after' (the
 * code follows the hook) or 'replace', in order; `pbr` the hooks only the PBR tier (MeshStandardMaterial) has.
 */
export const MODEL_HOOKS = Object.freeze({
  common: Object.freeze([
    Object.freeze(['vertex', '#include <common>', 'after']),
    Object.freeze(['vertex', '#include <beginnormal_vertex>', 'after']),
    Object.freeze(['vertex', '#include <begin_vertex>', 'after']),
    Object.freeze(['vertex', '#include <worldpos_vertex>', 'after']),
    Object.freeze(['fragment', '#include <common>', 'after']),
    Object.freeze(['fragment', '#include <color_fragment>', 'replace']),
    Object.freeze(['fragment', '#include <emissivemap_fragment>', 'after']),
    Object.freeze(['fragment', '#include <aomap_fragment>', 'after']),
  ]),
  pbr: Object.freeze([
    Object.freeze(['fragment', '#include <metalnessmap_fragment>', 'after']),
    Object.freeze(['fragment', '#include <lights_fragment_maps>', 'after']),
  ]),
});

const CODE = Object.freeze({
  vertex: Object.freeze({ '#include <common>': VERTEX_HEAD, '#include <beginnormal_vertex>': PARTS_BEGINNORMAL_GLSL,
    '#include <begin_vertex>': VERTEX_BODY,
    '#include <worldpos_vertex>': EYE_VERTEX }),
  fragment: Object.freeze({ '#include <common>': `${LIVERY_GLSL}${SURFACES_GLSL}`,
    '#include <color_fragment>': COLOUR_FRAGMENT, '#include <emissivemap_fragment>': CABIN_EMISSIVE, '#include <aomap_fragment>': OCCLUSION_FRAGMENT,
    '#include <metalnessmap_fragment>': SURFACE_FRAGMENT, '#include <lights_fragment_maps>': SKY_FRAGMENT }),
});

/**
 * The model chain (Modelos 3D v2, PR 2) on the GLSL of three's material of a shading `tier` ('pbr' for
 * MeshStandardMaterial, 'lambert' for MeshLambertMaterial): the livery (zones, colours, lettering) and the gear that
 * folds, the view vector toward the real eye, the cabin (PR 3, cabinPaint.js: its windows, doors and joints, and the
 * windows' glow by night), PR 4 the class of each vertex's surface and its baked occlusion (_DETAIL), and in PBR each
 * surface's roughness and metalness (the cabin's glass smooth) and the sky's reflection (SKY_GLSL). One chain for
 * every model material, so the same program key means the same program. Throws
 * when a hook of MODEL_HOOKS is missing.
 */
export function injectModel({ vertexShader, fragmentShader }, { tier = 'pbr' } = {}) {
  if (!SHADING_TIERS.includes(tier)) throw new RangeError(`No shading tier ${String(tier)}`);
  const sources = { vertex: vertexShader, fragment: fragmentShader };
  const hooks = tier === 'pbr' ? [...MODEL_HOOKS.common, ...MODEL_HOOKS.pbr] : MODEL_HOOKS.common;
  for (const [stage, hook, how] of hooks) {
    if (!sources[stage].includes(hook)) throw new Error(`The material's shader has no ${hook}.`);
    let code = CODE[stage][hook];
    if (stage === 'fragment' && hook === '#include <common>' && tier === 'pbr') code = `${code}\n${SKY_GLSL}`;
    sources[stage] = sources[stage].replace(hook, how === 'replace' ? code : `${hook}\n${code}`);
  }
  return { vertexShader: sources.vertex, fragmentShader: sources.fragment };
}

/** The uniforms of a type's frame (liveryFrame), as the GLSL reads them. */
export function frameUniforms(frame) {
  const engines = new Float32Array(4 * MAX_ENGINES);
  const engineY = new Float32Array(2 * MAX_ENGINES);
  // A plain material paints no livery: its frame is all zeros.
  if (frame == null) {
    return { liveryBody: { value: [0, 1, 0, 1] }, liveryFin: { value: [0, 1, 0, 1] }, liveryMark: { value: [0, 0, 1, 1] },
      liveryName: { value: [0, 1, 0, 1] }, liveryEngines: { value: engines }, liveryEngineY: { value: engineY } };
  }
  frame.engines.forEach((engine, index) => {
    engines.set([engine.x, engine.z, engine.reachM, 0], 4 * index);
    engineY.set([engine.y0M, engine.y1M], 2 * index);
  });
  return {
    liveryBody: { value: [frame.yMinM, frame.halfLengthM, frame.axisZM, frame.halfWidthM] },
    liveryFin: { value: [frame.fin.rootZM, frame.fin.topZM, frame.fin.aftYM, frame.radiusM] },
    liveryMark: { value: [frame.fin.markYM, frame.fin.markZM, frame.fin.markWidthM, frame.fin.rootChordM] },
    liveryName: { value: [frame.name.y0M, frame.name.lengthM, frame.name.z0M, frame.name.heightM] },
    liveryEngines: { value: engines },
    liveryEngineY: { value: engineY },
  };
}

// ----------------------------------------------------------------------------------------------------------- atlas

/** The app's typeface as the page loaded it (next/font: --font-manrope), else LIVERY_FONT_FALLBACK. */
export function liveryFont(root = typeof document === 'undefined' ? null : document.body) {
  try {
    const family = root ? getComputedStyle(root).getPropertyValue('--font-manrope').trim() : '';
    return family !== '' ? `${family}, ${LIVERY_FONT_FALLBACK}` : LIVERY_FONT_FALLBACK;
  } catch {
    return LIVERY_FONT_FALLBACK;
  }
}

/** The longest side, in pixels, of a logo tinted for the fin (tintLogo). */
export const LOGO_MAX_PX = 1024;

/**
 * A logo in one colour (PR M5): the text logos are drawn on the fin in its text colour (`colour`, `#rrggbb`), not in
 * their brand colours, so they read on any fin. Answers a canvas from `createCanvas(width, height)` the logo's shape
 * filled with the colour (its longest side at most LOGO_MAX_PX), or the image itself when no 2D canvas can be made.
 */
export function tintLogo(image, colour, createCanvas) {
  const width = image?.naturalWidth || image?.width || 0;
  const height = image?.naturalHeight || image?.height || 0;
  if (!(width > 0 && height > 0) || typeof createCanvas !== 'function') return image;
  const scale = Math.min(1, LOGO_MAX_PX / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = createCanvas(w, h);
  const context = canvas?.getContext?.('2d') ?? null;
  if (!context) return image;
  context.clearRect(0, 0, w, h);
  context.drawImage(image, 0, 0, w, h);
  context.globalCompositeOperation = 'source-in';
  context.fillStyle = colour;
  context.fillRect(0, 0, w, h);
  context.globalCompositeOperation = 'source-over';
  return canvas;
}

/**
 * Paints the lettering atlas (LIVERY_ATLAS) on a 2D context: per row of `rows` (liveries), the airline's name as it
 * sets it (liveries.js: liveryName) centred in the name's cell in its text colour, and in the mark's cell its logo
 * (`logos.get(logoTexture)`, a loaded image, fitted inside) or else its IATA code in its fin's text colour. The rest
 * stays transparent: the body shows through. Pure drawing.
 */
export function paintLiveryAtlas(context, { rows = LIVERY_ROWS, logos = new Map(), font = LIVERY_FONT_FALLBACK } = {}) {
  const { width, rowHeight, nameWidth, markWidth } = LIVERY_ATLAS;
  context.clearRect(0, 0, width, rows.length * rowHeight);
  rows.forEach((livery, row) => {
    const top = row * rowHeight;
    const middle = top + rowHeight / 2;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const name = liveryName(livery);
    if (name !== '') {
      context.font = `800 ${Math.round(0.72 * rowHeight)}px ${font}`;
      context.fillStyle = livery.text;
      context.fillText(name, nameWidth / 2, middle, nameWidth - 8);
    }
    const logo = livery.logoTexture ? logos.get(livery.logoTexture) ?? null : null;
    if (logo) {
      const ratio = (logo.naturalWidth || logo.width || 1) / (logo.naturalHeight || logo.height || 1);
      const fitW = Math.min(markWidth - 8, (rowHeight - 8) * ratio);
      const fitH = fitW / ratio;
      context.drawImage(logo, nameWidth + (markWidth - fitW) / 2, middle - fitH / 2, fitW, fitH);
    } else if (livery.iata) {
      context.font = `800 ${Math.round(0.8 * rowHeight)}px ${font}`;
      context.fillStyle = livery.tailText;
      context.fillText(livery.iata, nameWidth + markWidth / 2, middle, markWidth - 8);
    }
  });
}

/**
 * The textures every livery material shares: `{ palette, atlas, cabin, registrations, rows, refresh(logos), dispose }`.
 * `palette` a DataTexture of liveryPaletteData; `cabin` the cabins' (cabinPaint.js: createCabinTexture, a row per
 * type); `atlas` a CanvasTexture of paintLiveryAtlas, or null without a canvas (Node: the models then wear their
 * colours without lettering); `registrations` the flights' registrations (registrationAtlas.js), null without a canvas;
 * `refresh(logos)` paints the atlas again with the logos loaded since (Map of logoTexture → image) and answers whether
 * it did.
 */
export function createLiveryTextures(three, { createCanvas = null, font = LIVERY_FONT_FALLBACK, rows = LIVERY_ROWS } = {}) {
  const palette = new three.DataTexture(liveryPaletteData(rows), PAINT_ZONES.length, rows.length, three.RGBAFormat,
    three.FloatType);
  palette.magFilter = three.NearestFilter;
  palette.minFilter = three.NearestFilter;
  palette.needsUpdate = true;
  const cabin = createCabinTexture(three);
  const registrations = createRegistrationAtlas(three, { createCanvas });
  const canvas = typeof createCanvas === 'function' ? createCanvas(LIVERY_ATLAS.width, rows.length * LIVERY_ATLAS.rowHeight) : null;
  const context = canvas?.getContext?.('2d') ?? null;
  let atlas = null;
  if (context) {
    paintLiveryAtlas(context, { rows, font });
    atlas = new three.CanvasTexture(canvas);
    atlas.colorSpace = three.SRGBColorSpace;
    atlas.anisotropy = 4;
  }
  return {
    palette,
    atlas,
    cabin,
    registrations,
    rows: rows.length,
    refresh(logos) {
      if (atlas === null) return false;
      paintLiveryAtlas(context, { rows, logos, font });
      atlas.needsUpdate = true;
      return true;
    },
    dispose() {
      palette.dispose();
      cabin.dispose();
      registrations?.dispose();
      atlas?.dispose();
    },
  };
}

// The parts texture of a model without moving parts: only the rigid row (partsTexture.js), one per three.
const EMPTY_PARTS = new WeakMap();
function emptyParts(three) {
  if (typeof three?.DataTexture !== 'function') return null;
  let texture = EMPTY_PARTS.get(three);
  if (texture === undefined) {
    texture = new three.DataTexture(new Float32Array(4 * 3), 3, 1, three.RGBAFormat, three.FloatType);
    texture.name = 'occ-parts-rigid';
    texture.magFilter = three.NearestFilter;
    texture.minFilter = three.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    EMPTY_PARTS.set(three, texture);
  }
  return texture;
}

/**
 * The uniforms every model material of a layer shares, written before each draw: `occEye`, the eye in the frame of the
 * camera drawing (instancePlan.js: eyeInFrame), the sky's (aircraft/skyLight.js: createSkyUniforms) and
 * `occCabinLight`, how lit the cabins look from outside (cabinPaint.js: cabinLightLevel; 0 by day), and PR 4 `occTime`,
 * the map's clock in seconds wrapped every OCC_TIME_WRAP_S (partsTexture.js), which turns the spinning parts.
 */
export function createModelUniforms(three) {
  return { occEye: { value: new three.Vector3(0, 0, 1e5) }, occCabinLight: { value: 0 }, occTime: { value: 0 },
    ...createSkyUniforms(three) };
}

/**
 * A model's material in a shading `tier` (SHADING_TIERS): three's MeshStandardMaterial ('pbr') or MeshLambertMaterial
 * ('lambert'), both sides, with the model chain (injectModel). PR 4: one material draws the whole model, each vertex
 * by the class of its surface (`_detail.z`, MODEL_SURFACES), so the L2 models need no glass or dark meshes of their
 * own. With a `frame` (liveryFrame, or modelContract.js: liveryFrameOf of the file's extras) its paint wears the
 * livery of the shared `textures` (createLiveryTextures) per instance by its `occLivery` attribute, −1 keeping the
 * instance colour (MODEL_ATTRIBUTES_GLSL). `appGear` true for a model whose manifest entry says gear "app": the app's
 * gear merged into it (rigid gear and tyre surfaces) folds away while an instance's gear is up (`occState.x` < 0.5).
 * `uniforms` the layer's shared ones (createModelUniforms; else the material's own). Lambert is not tone mapped:
 * without a specular term nothing balances Neutral's toe, so it keeps the colours the lights were calibrated for, as
 * the procedural models do. PR 3: the paint of a `type` with a cabin (cabinPaint.js) paints its row of the shared
 * cabin texture, stretched from its `spec`'s length to the model's, and the registration of each instance's cell
 * (`occMisc.z`, registrationAtlas.js; −1 none) where the table puts it; `cabinWindows` false leaves the cabin's
 * windows out (a model whose own glass holds them: modelAircraft.js, modelHasCabinWindows). PR 4: `parts` the model's
 * parts texture (partsTexture.js: buildPartTexture, modelAircraft.js: modelPartsTexture), which poses each vertex of a
 * moving part in the vertex shader by its instance's drivers; without one, a texture of only the rigid row (nothing
 * moves). Same chain, same program: no draw call and no program more.
 */
export function createModelMaterial(three, { tier = 'pbr', frame = null, textures = null, uniforms = null, type = null,
  spec = null, cabinWindows = true, appGear = false, parts = null } = {}) {
  if (!SHADING_TIERS.includes(tier)) throw new RangeError(`No shading tier ${String(tier)}`);
  const look = MODEL_SURFACES.paint;
  const livery = frame != null;
  const options = { color: 0xffffff, side: three.DoubleSide };
  const material = tier === 'pbr'
    ? new three.MeshStandardMaterial({ ...options, roughness: look.roughness, metalness: look.metalness })
    : new three.MeshLambertMaterial({ ...options, toneMapped: false });
  material.name = livery ? 'livery' : 'model';
  const own = {
    ...frameUniforms(livery ? frame : null),
    liveryPalette: { value: textures?.palette ?? null },
    liveryAtlas: { value: textures?.atlas ?? textures?.palette ?? null },
    liveryHasAtlas: { value: textures?.atlas ? 1 : 0 },
    liveryRows: { value: textures?.rows ?? 1 },
    liveryEnabled: { value: livery ? 1 : 0 },
    occAppGear: { value: appGear ? 1 : 0 },
    occParts: { value: parts ?? emptyParts(three) },
    occRegistrationAtlas: { value: textures?.registrations?.texture ?? textures?.palette ?? null },
    ...cabinUniforms({ type: livery ? type : null, frame: livery ? frame : null, spec, texture: textures?.cabin ?? null,
      fallback: textures?.palette ?? null, windows: cabinWindows }),
    ...(uniforms ?? createModelUniforms(three)),
  };
  material.userData.liveryUniforms = own;
  material.userData.shading = tier;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, own);
    Object.assign(shader, injectModel(shader, { tier }));
  };
  material.customProgramCacheKey = () => MODEL_PROGRAM_KEYS[tier];
  return material;
}
