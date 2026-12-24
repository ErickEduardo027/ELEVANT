// The v1 steps of the aircraft models (plan M5), kept for the types still built from their v1 sources (lib/recipes.mjs
// `kind: 'legacy'`): read the base model (glTF 2.0 binary or AC3D) into the app's frame (x right, y toward the nose,
// z up), drop what v1 dropped (lines and points, overlapping duplicates, light halos, cabin, decals, the REXO gear),
// bring a sibling to its own type (fuselage plugs, span, nacelles, wingtips), scale it to the dimensions of
// src/features/maps/aircraft/types.js and lift it so the app's gear stands on z = 0. The geometry is the one v1 made;
// `legacyPieces` turns it into the pieces of lib/model.mjs, with their surface class and zone, for the v2 levels.

import { Primitive } from '@gltf-transform/core';
import { parseAc3d } from './ac3d.mjs';
import { classify, surfaceOf, zoneOf } from './classes.mjs';
import {
  SOURCE_FRAMES, bounds, centre, cleanPart, dropDuplicates, extent, findWingtip, insertPlug, mapVertices,
  resizeNacelles, rotateParts, splitBySide, stretchSpan, determinant3, wingtipDevice,
} from './mesh.mjs';
import { SURFACE, createPiece } from './model.mjs';
import { counted, decimal, removed } from './words.mjs';

// The clearance of the lowest part (a nacelle, or the belly of a rear-engined jet or a high-wing turboprop) over the
// ground, in metres, by icon category: estimated bounds for a model whose fin is shorter or taller than the type's.
export const GROUND_CLEARANCE_M = Object.freeze({
  min: 0.3, max: Object.freeze({ narrow: 0.75, wide2: 1.1, regional: 0.6, turboprop: 0.7 }),
});

const fmt = value => decimal(value, 2);

async function readGlbParts(io, buffer, log) {
  const doc = await io.readBinary(new Uint8Array(buffer));
  const parts = [];
  let lines = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix(); // column-major
    const rows = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]];
    const flip = determinant3(rows) < 0;
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== Primitive.Mode.TRIANGLES) {
        lines += 1;
        continue;
      }
      const position = prim.getAttribute('POSITION');
      const count = position.getCount();
      const pos = new Float64Array(count * 3);
      const el = [0, 0, 0];
      for (let i = 0; i < count; i += 1) {
        position.getElement(i, el);
        pos[i * 3] = m[0] * el[0] + m[4] * el[1] + m[8] * el[2] + m[12];
        pos[i * 3 + 1] = m[1] * el[0] + m[5] * el[1] + m[9] * el[2] + m[13];
        pos[i * 3 + 2] = m[2] * el[0] + m[6] * el[1] + m[10] * el[2] + m[14];
      }
      const indices = prim.getIndices();
      const tri = indices ? Uint32Array.from(indices.getArray()) : Uint32Array.from({ length: count }, (_, i) => i);
      if (flip) for (let t = 0; t < tri.length; t += 3) [tri[t + 1], tri[t + 2]] = [tri[t + 2], tri[t + 1]];
      const material = prim.getMaterial()?.getName() ?? '';
      const name = node.getName() && node.getName() !== 'rootNode' ? node.getName() : mesh.getName() || node.getName();
      const cls = classify(name, mesh.getName(), material);
      parts.push({ name, mesh: mesh.getName(), material, cls, crease: 35, pos, tri });
    }
  }
  if (lines > 0) log.push(`${removed(lines, 'primitiva de líneas o puntos', 'primitivas de líneas o puntos')}.`);
  return parts;
}

function readAcParts(buffer) {
  const { parts } = parseAc3d(buffer.toString('latin1'));
  return parts.map(part => ({ ...part, mesh: part.path, cls: classify(part.name, part.material) }));
}

/** The base model of a legacy source (`{ repo, model, frame }`), read and turned to the app's frame, centred. */
export async function loadLegacyBase(io, sources, source, log) {
  const buffer = sources.read(source.repo, source.model);
  const parts = source.model.endsWith('.ac') ? readAcParts(buffer) : await readGlbParts(io, buffer, log);
  rotateParts(parts, SOURCE_FRAMES[source.frame]);
  // Some bases sit off their own origin (the A330s): centre them on the span and the length, the lowest point on z = 0.
  const box = bounds(parts);
  const [cx, cy] = centre(box);
  mapVertices(parts, (x, y, z) => [x - cx, y - cy, z - box.min[2]]);
  log.push(`Girado al marco de la app (x a la derecha, y hacia la nariz, z arriba) desde «${source.frame}».`);
  log.push('Quitadas todas las texturas, coordenadas UV y materiales originales: la librea es un shader de la app.');
  return parts;
}

/** v1's cleanup: degenerate and stray geometry, the recipe's drops (by part or mesh name) and overlapping duplicates. */
export function cleanupLegacy(parts, drop, log) {
  let kept = parts.map(part => cleanPart(part)).flatMap(part => splitBySide(part)).filter(part => part.tri.length > 0);
  const droppedNames = [];
  let droppedTris = 0;
  kept = kept.filter(part => {
    const hit = drop.some(rule => rule.test(part.name) || rule.test(part.mesh ?? ''));
    if (hit) {
      droppedNames.push(part.name);
      droppedTris += part.tri.length / 3;
    }
    return !hit;
  });
  if (droppedNames.length > 0) {
    const unique = [...new Set(droppedNames)].sort();
    log.push(`${removed(unique.length, 'pieza', 'piezas')} (${counted(droppedTris, 'triángulo', 'triángulos')}): `
      + `${unique.join(', ')}.`);
  }
  const dups = dropDuplicates(kept);
  if (dups.dropped.length > 0) {
    const tris = dups.dropped.reduce((sum, d) => sum + d.triangles, 0);
    log.push(`${removed(dups.dropped.length, 'pieza duplicada superpuesta', 'piezas duplicadas superpuestas')} `
      + `(${counted(tris, 'triángulo', 'triángulos')}).`);
  }
  return { parts: dups.parts, dropped: [...new Set(droppedNames)].sort(), duplicates: dups.dropped };
}

/**
 * v1's adjustments of a type (`recipe`: lib/recipes.mjs RECIPES[icao]; `spec` and `baseSpec` its row and its base's in
 * types.js): scale to the base's length, plugs, span, nacelles, wingtips, then centre and lift. Mutates `parts`;
 * returns `{ groundM }`.
 */
export function adjustLegacy(icao, parts, { recipe, spec, baseSpec }, log) {
  const ext0 = extent(bounds(parts));
  const kBase = baseSpec.lengthM / ext0[1];
  mapVertices(parts, (x, y, z) => [x * kBase, y * kBase, z * kBase]);
  log.push(`Escalado ×${kBase.toFixed(4)} a la longitud del ${recipe.base} (${fmt(baseSpec.lengthM)} m).`);

  // Fuselage plugs, aft run first so the stations of the forward one (from the nose) stay put. The forward run lies
  // ahead of the wing, every other one behind it.
  if (recipe.plugs) {
    const total = spec.lengthM - baseSpec.lengthM;
    const band = (spec.fuselageDiaM / 2) * 1.2;
    const forward = Math.min(...recipe.plugs.map(([fromM]) => fromM));
    for (const [fromM, toM, share] of [...recipe.plugs].sort((a, b) => b[0] - a[0])) {
      const deltaM = total * share;
      const margin = 0.25;
      const run = { fromM: fromM + margin, toM: toM - margin, deltaM, bandHalfWidth: band,
        wing: fromM === forward ? 'behind' : 'ahead' };
      const { sheared } = insertPlug(parts, run);
      if (sheared > 0) console.warn(`${icao}: plug ${fromM}–${toM} m shears ${sheared} triangles`);
      log.push(`${deltaM >= 0 ? 'Insertado un tramo' : 'Retirado un tramo'} de fuselaje de ${fmt(Math.abs(deltaM))} m `
        + `entre ${fmt(run.fromM)} y ${fmt(run.toM)} m desde la nariz (sección constante; reparto estimado).`);
    }
  }

  // The span: brought to the type's (or to the wing before its wingtip devices) outside the fuselage.
  const tips = recipe.tips;
  const spanTarget = tips?.spanBeforeM ?? (tips ? null : spec.spanM);
  if (spanTarget) {
    const span = extent(bounds(parts))[0];
    const factor = spanTarget / span;
    if (Math.abs(factor - 1) > 0.012) {
      const r0 = (spec.fuselageDiaM / 2) * 1.1;
      stretchSpan(parts, r0, (spanTarget / 2 - r0) / (span / 2 - r0));
      log.push(`Envergadura llevada de ${fmt(span)} a ${fmt(spanTarget)} m fuera del fuselaje (alas, motores y `
        + 'estabilizador).');
    }
  }

  if (recipe.nacelles) {
    const records = resizeNacelles(parts, recipe.nacelles);
    for (const rec of records) {
      const sideName = rec.side < 0 ? 'izquierda' : 'derecha';
      log.push(`Góndola ${sideName} de Ø ${fmt(rec.fromDiameterM)} a Ø ${fmt(rec.toDiameterM)} m y alargada `
        + `×${recipe.nacelles.lengthen} (${counted(rec.members.length, 'pieza', 'piezas')}; forma estimada).`);
    }
  }

  if (tips) {
    const span = extent(bounds(parts))[0];
    const reachM = (spec.spanM - span) / 2;
    if (reachM > 0.05) {
      for (const side of [-1, 1]) {
        const tip = findWingtip(parts, side);
        parts.push(wingtipDevice(tip, side, { ...tips, reachM, name: `${tips.kind}.${side < 0 ? 'L' : 'R'}` }));
      }
      const added = tips.kind === 'sharklet'
        ? 'Añadidos sharklets procedurales' : 'Añadidas puntas inclinadas procedurales';
      log.push(`${added} (forma estimada): envergadura de ${fmt(span)} a ${fmt(spec.spanM)} m.`);
    }
  }

  // Centre on the span and the length and lift the model so the gear the app draws stands on z = 0: the fin's top at
  // the type's height, unless that leaves the lowest part (a nacelle, or the belly) implausibly high or low for its
  // category; then the clearance is clamped and the fin ends below or above the published height.
  const box = bounds(parts);
  const [cx, cy] = centre(box);
  const lift = spec.heightM - (box.max[2] - box.min[2]);
  const groundM = Math.min(GROUND_CLEARANCE_M.max[spec.iconCategory] ?? 0.75, Math.max(GROUND_CLEARANCE_M.min, lift));
  mapVertices(parts, (x, y, z) => [x - cx, y - cy, z - box.min[2] + groundM]);
  const finM = box.max[2] - box.min[2] + groundM;
  log.push(`Centrado en la envergadura y la longitud y elevado: la parte más baja queda a ${fmt(groundM)} m del suelo `
    + `(z = 0) y la deriva a ${fmt(finM)} m (${fmt(spec.heightM)} m publicados); el tren lo dibuja la app (est.).`);
  return { groundM };
}

// v1's class (body, glass, dark) and v2's name rules → the surface class: the body stays paint (the livery), glass
// stays glass (lens when named so), and dark takes v2's finer class when it is one of the unpainted ones.
const DARK_CLASSES = new Set([SURFACE.dark, SURFACE.fan, SURFACE.tyre, SURFACE.metal, SURFACE.gear]);
function legacySurface(part, piece) {
  const named = surfaceOf(piece);
  if (part.cls === 'glass') return named === SURFACE.lens ? SURFACE.lens : SURFACE.glass;
  if (part.cls === 'dark') return DARK_CLASSES.has(named) ? named : SURFACE.dark;
  return SURFACE.paint;
}

/**
 * The v1 parts (after adjustLegacy) as pieces of lib/model.mjs: one piece per part, rigid (part 0), with its crease,
 * its surface class (from v1's class) and its zone (by name, else by position against `fuselage`, the frame's
 * `{ axisZM, radiusM, halfWidthM, noseYM, tailYM }`).
 */
export function legacyPieces(parts, { source, fuselage = null }) {
  return parts.map(part => {
    const base = createPiece({
      name: part.name || part.mesh || 'part',
      path: !part.mesh || part.mesh === part.name || part.mesh.endsWith(`/${part.name}`) ? part.mesh || part.name || 'part'
        : `${part.mesh}/${part.name}`,
      source,
      material: { name: part.material ?? '' },
      positions: Float32Array.from(part.pos),
      indices: Uint32Array.from(part.tri),
      crease: part.crease ?? 35,
    });
    const surface = legacySurface(part, base);
    return { ...base, surface, zone: zoneOf(base, fuselage, surface) };
  });
}
