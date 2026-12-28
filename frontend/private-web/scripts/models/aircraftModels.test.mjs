// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AO_OPEN, COMPONENT_TYPES, DETAIL_CHANNELS, ENTRY_FILE, LIGHT_KINDS, MODEL_BUDGETS, MODEL_FILE_PATTERN,
  MODEL_TYPE_ORDER, SPIN_KINDS, SURFACE, UNIT_AXIS_TOLERANCE, ZONE_HINT, assembleManifest, inspectModelGlb, modelExtrasOf,
  modelFolderFiles, readAccessor, readGlb, validateManifest, validateModelExtras,
} from '../../src/features/maps/aircraft/modelContract.js';
import { AIRCRAFT_TYPES } from '../../src/features/maps/aircraft/types.js';
import { readEntries } from './assemble-manifest.mjs';
import { CHANGE_DATES, changeDateOf } from './build-aircraft-models.mjs';
import { DIRECTED_LIGHT_KINDS } from './lib/fglights.mjs';
import { effectiveLicence, readLicenceText } from './lib/licence.mjs';
import { RECIPE_TYPES, recipeFor } from './lib/recipes.mjs';
import { readPins } from './lib/sources.mjs';

// The vendored models (public/models/aircraft), as scripts/models/build-aircraft-models.mjs writes them under the
// contract v2 (src/features/maps/aircraft/modelContract.js): per type entry.json, l1 (and l2 above 20 000 triangles)
// as GLB named by SHA-256, LICENSE, NOTICE.md and SOURCE.md; manifest.json assembled from the entries.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODELS = path.resolve(HERE, '../../public/models/aircraft');
const manifest = JSON.parse(fs.readFileSync(path.join(MODELS, 'manifest.json'), 'utf8'));
const pins = readPins(JSON.parse(fs.readFileSync(path.join(HERE, 'aircraft-sources.json'), 'utf8')));
const types = Object.entries(manifest.aircraft ?? {});
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

// Every level of every type: its entry's record, its bytes and its JSON and BIN chunks.
const levels = types.flatMap(([icao, entry]) => ['l1', 'l2'].filter(level => entry.files[level]).map(level => {
  const record = entry.files[level];
  const bytes = fs.readFileSync(path.join(MODELS, icao, record.file));
  return { icao, level, entry, record, bytes, ...readGlb(bytes) };
}));

// The vertices of a level: positions in metres (through the node's translation and uniform scale) and their _DETAIL.
const vertexCache = new Map();
function vertices(l) {
  const key = `${l.icao} ${l.level}`;
  if (vertexCache.has(key)) return vertexCache.get(key);
  const { json, bin } = l;
  const { translation = [0, 0, 0], scale = [1, 1, 1] } = json.nodes[0];
  const out = [];
  for (const primitive of json.meshes[0].primitives) {
    const position = readAccessor(json, bin, primitive.attributes.POSITION);
    const detail = readAccessor(json, bin, primitive.attributes._DETAIL);
    for (let v = 0; v < position.length / 3; v += 1) {
      out.push({
        p: [0, 1, 2].map(k => translation[k] + scale[k] * Math.max(position[v * 3 + k] / 32767, -1)),
        surface: detail[v * 4 + DETAIL_CHANNELS.surface],
        part: detail[v * 4 + DETAIL_CHANNELS.part],
        zone: detail[v * 4 + DETAIL_CHANNELS.zone],
        ao: detail[v * 4 + DETAIL_CHANNELS.ao],
      });
    }
  }
  vertexCache.set(key, out);
  return out;
}
// How far a point is from a level's surface, in metres: over each triangle's face, or else its nearest edge.
function surfaceDistance(l, point) {
  const all = vertices(l);
  const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const turn = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let best = Infinity;
  let base = 0;
  for (const primitive of l.json.meshes[0].primitives) {
    const indices = readAccessor(l.json, l.bin, primitive.indices);
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [0, 1, 2].map(k => all[base + indices[t + k]].p);
      const normal = turn(minus(corners[1], corners[0]), minus(corners[2], corners[0]));
      let over = dot(normal, normal) > 0;
      corners.forEach((a, k) => {
        const edge = minus(corners[(k + 1) % 3], a);
        const to = minus(point, a);
        if (dot(turn(edge, to), normal) < 0) over = false;
        const along = Math.min(1, Math.max(0, dot(to, edge) / (dot(edge, edge) || 1)));
        best = Math.min(best, Math.hypot(...to.map((value, axis) => value - along * edge[axis])));
      });
      if (over) best = Math.min(best, Math.abs(dot(minus(point, corners[0]), normal)) / Math.hypot(...normal));
    }
    base += readAccessor(l.json, l.bin, primitive.attributes.POSITION).length / 3;
  }
  return best;
}
function boxOf(list) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { p } of list) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  }
  return { min, max };
}
const hero = levels.filter(l => l.level === (l.entry.files.l2 ? 'l2' : 'l1'));
// PR 6: a helicopter's box holds the disc its main rotor sweeps (scripts/models/lib/model.mjs: sweptBounds), as
// types.js measures it: span = the rotor's diameter, length from the forward blade tip to the tail.
function sweptBoxOf(l) {
  const list = vertices(l);
  const box = boxOf(list);
  for (const part of modelExtrasOf(l.json).parts.filter(p => p.driver === 'spin' && p.kind === 'rotor')) {
    const radius = list.filter(v => v.part === part.id).reduce((best, { p }) => {
      const d = p.map((value, k) => value - part.pivot[k]);
      const along = d[0] * part.axis[0] + d[1] * part.axis[1] + d[2] * part.axis[2];
      return Math.max(best, Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - along ** 2)));
    }, 0);
    for (let k = 0; k < 2; k += 1) {
      const reach = radius * Math.sqrt(Math.max(0, 1 - part.axis[k] ** 2));
      box.min[k] = Math.min(box.min[k], part.pivot[k] - reach);
      box.max[k] = Math.max(box.max[k], part.pivot[k] + reach);
    }
  }
  return box;
}

describe('vendored aircraft models (contract v2)', () => {
  it('builds the regional types of PR 5 from FlightGear with their parts, lights and notes', () => {
    // Modelos 3D v2 (PR 5): CRJ9, E190, E195, AT76, DH8D and BCS3 come from their FlightGear models with the model's gear.
    for (const icao of ['CRJ9', 'E190', 'E195', 'AT76', 'DH8D', 'BCS3']) {
      const entry = manifest.aircraft[icao];
      expect([entry.gear, entry.parts > 0, entry.lights > 0], icao).toEqual(['model', true, true]);
    }
    // The turboprops' propellers spin; the Dash 8-400's curated source has fewer than 20 000 triangles: no l2.
    expect([manifest.aircraft.AT76.spinParts, manifest.aircraft.DH8D.spinParts]).toEqual([2, 2]);
    expect(manifest.aircraft.DH8D.files.l2).toBeUndefined();
    const notice = icao => fs.readFileSync(path.join(MODELS, icao, 'NOTICE.md'), 'utf8');
    expect(notice('E190')).toContain('como permite la cláusula «or later»');
    expect(notice('BCS3')).toContain('procedencia débil aceptada por el dueño');
    // A repository read in several groups is credited once (the A220-300's GodBoyBr/CSeries, as its model).
    for (const [icao, entry] of Object.entries(manifest.aircraft)) {
      const repositories = entry.sources.map(source => source.repository);
      expect(new Set(repositories).size, icao).toBe(repositories.length);
    }
    expect(manifest.aircraft.BCS3.sources.map(source => [source.role, source.repository]))
      .toEqual([['model', 'GodBoyBr/CSeries']]);
    // The A220-300's skin has a hole at every cabin window, which its windows (body.002, painted) close: left out, the
    // far side showed through them (2 763 open edges along the cabin's sides; the A320's has 197, the E190's 8).
    const bcs3 = levels.find(l => l.icao === 'BCS3' && l.level === 'l2');
    const { fuselage } = modelExtrasOf(bcs3.json).frame;
    const at = vertices(bcs3).map(v => v.p);
    const indices = readAccessor(bcs3.json, bcs3.bin, bcs3.json.meshes[0].primitives[0].indices);
    const key = v => at[v].map(c => c.toFixed(3)).join(',');
    const uses = new Map();
    for (let t = 0; t < indices.length; t += 3) {
      for (let k = 0; k < 3; k += 1) {
        const ends = [key(indices[t + k]), key(indices[t + (k + 1) % 3])].sort().join('|');
        uses.set(ends, (uses.get(ends) ?? 0) + 1);
      }
    }
    const onCabinSide = ([x, y, z]) => Math.abs(x) > 0.6 * fuselage.radiusM && Math.abs(x) < 1.1 * fuselage.radiusM
      && Math.abs(z - fuselage.axisZM) < 0.6 * fuselage.radiusM && y < fuselage.noseYM - 6 && y > fuselage.tailYM + 8;
    const open = [...uses].filter(([ends, count]) => count === 1
      && ends.split('|').every(end => onCabinSide(end.split(',').map(Number))));
    expect(bcs3.json.meshes[0].primitives).toHaveLength(1);
    expect(open.length).toBeLessThan(100);
    expect(notice('AT76')).toContain('GPL-3.0-only');
    // The E195's nose-gear lights stand at its own nose gear, not at the E190's.
    const e195 = levels.find(l => l.icao === 'E195' && l.level === 'l2');
    const noseGear = vertices(e195).filter(v => v.surface === SURFACE.tyre && v.p[1] > 10);
    const { min, max } = boxOf(noseGear);
    for (const light of modelExtrasOf(e195.json).lights
      .filter(l => ['landing-nose', 'taxi'].includes(l.kind) && Math.abs(l.pos[0]) < 0.1)) {
      expect(light.pos[1], light.kind).toBeGreaterThan(min[1] - 0.5);
      expect(light.pos[1], light.kind).toBeLessThan(max[1] + 0.5);
    }
    // The Dash 8-400's front airstair door is shut in the fuselage (baked at passengerF 1), not hanging open beside the
    // forward cabin: no fixed paint ahead of the wing stands out of the fuselage's 1.42 m half-width.
    const dash = levels.find(l => l.icao === 'DH8D' && l.level === 'l1');
    const outside = vertices(dash).filter(v => v.part === 0 && v.surface === SURFACE.paint && v.p[1] > 7
      && Math.abs(v.p[0]) > 1.6);
    expect(outside.length).toBe(0);
  });

  it('builds the wide bodies of PR 6 (lote 2) from FlightGear with their gear, parts, lights and notes', () => {
    // Modelos 3D v2 (PR 6): the A330-200/-300 of JMaverick16, the A330-900 as their proxy, the A350-900 of FGMEMBERS
    // and the A380 of FGData, each with its own gear.
    for (const icao of ['A332', 'A333', 'A339', 'A359', 'A388']) {
      const entry = manifest.aircraft[icao];
      expect([entry.gear, entry.parts > 0, entry.lights > 0], icao).toEqual(['model', true, true]);
    }
    expect(['A332', 'A333', 'A339', 'A359', 'A388'].map(icao => manifest.aircraft[icao].proxy))
      .toEqual([false, false, true, false, false]);
    expect(['A332', 'A333', 'A339', 'A359', 'A388'].map(icao => manifest.aircraft[icao].spinParts)).toEqual([2, 2, 2, 2, 4]);
    const notice = icao => fs.readFileSync(path.join(MODELS, icao, 'NOTICE.md'), 'utf8');
    // The A330-900: the A330-300 with its Trent grown and the A350's winglets as sharklets, whose weak provenance the
    // owner accepted.
    expect(notice('A339')).toContain('Escaladas × 1,21');
    expect(notice('A339')).toContain('como sharklet del A330-900');
    expect(notice('A339')).toContain('procedencia débil aceptada por el dueño');
    expect(manifest.aircraft.A339.sources.map(source => [source.role, source.repository])).toEqual([
      ['model', 'JMaverick16/Airbus_A330'], ['provenance', 'FGMEMBERS/A330-300'], ['donor', 'FGMEMBERS/A350XWB'],
    ]);
    expect(notice('A359')).toContain('procedencia débil aceptada por el dueño');
    // The A380 is FGData's, never the A380-omega (CC-BY-NC contributions), and has no l2: its curated source is barely
    // over L1's budget.
    expect(manifest.aircraft.A388.sources.map(source => source.repository)).toEqual(['FGMEMBERS/A380']);
    expect(manifest.aircraft.A388.files.l2).toBeUndefined();
    expect(notice('A388')).toContain('Sin nivel l2');
    // Its tail plane, pylons, belly fairing and engines are .3ds files (lib/threeds.mjs), pinned like the rest.
    expect(manifest.aircraft.A388.sources[0].files.filter(file => file.endsWith('.3ds')).sort()).toEqual([
      'Engines/Models/high.3ds', 'Models/Wings/bathtub.3ds', 'Models/Wings/pylon1.3ds', 'Models/Wings/pylon2.3ds',
      'Models/Wings/pylon3.3ds', 'Models/Wings/pylon4.3ds', 'Models/htp.3ds',
    ]);
    // Its tail plane (htp.3ds) stands at the tail, and both of its rear position lights are white, at the wingtips.
    const a388 = levels.find(l => l.icao === 'A388' && l.level === 'l1');
    const lights = modelExtrasOf(a388.json).lights;
    expect(lights.filter(light => light.kind === 'nav-tail').map(light => Math.round(Math.abs(light.pos[0]))))
      .toEqual([40, 40]);
    const tail = vertices(a388).filter(v => v.p[1] < -28 && Math.abs(v.p[0]) > 10);
    expect(tail.length).toBeGreaterThan(20);
    // The lab review of 22 December: the tail plane is stabiliser throughout, the cockpit's six holes are closed with
    // glass on both sides of the nose, and the body gear's inner doors are painted belly, not dark slabs.
    expect([...new Set(tail.filter(v => v.surface === SURFACE.paint).map(v => v.zone))]).toEqual([ZONE_HINT.stabiliser]);
    const nose = manifest.aircraft.A388.dims.lengthM / 2;
    const panes = vertices(a388).filter(v => v.surface === SURFACE.glass && v.p[1] > nose - 6);
    for (const side of [-1, 1]) expect(panes.filter(v => side * v.p[0] > 0.1).length).toBeGreaterThan(20);
    expect(notice('A388')).toContain('las seis ventanas de la cabina de mando');
  });

  it('paints the fin of the PR 6 T-tails as a fin and their tailplane as a tailplane, whatever the source groups them in', () => {
    // The G550's fin hangs from its HStab group and the King Air's Horstab is painted as its fin: by their names the
    // fin came out in the wing grey and the tailplane in the fin's colour.
    for (const icao of ['GLF5', 'B350']) {
      for (const l of levels.filter(level => level.icao === icao)) {
        const { fin, fuselage } = modelExtrasOf(l.json).frame;
        const paint = vertices(l).filter(v => v.surface === SURFACE.paint && v.part === 0);
        const mid = paint.filter(({ p }) => Math.abs(p[0]) < 0.3 && p[1] < fuselage.tailYM + 0.35 * l.entry.dims.lengthM
          && p[2] > fin.rootZM + 0.2 && p[2] < fin.topZM - 0.6);
        expect(mid.length, `${icao} ${l.level} fin`).toBeGreaterThan(4);
        expect(mid.filter(v => ![ZONE_HINT.fin, ZONE_HINT.controlSurface].includes(v.zone)), `${icao} ${l.level} fin`)
          .toEqual([]);
        const plane = paint.filter(({ p }) => Math.abs(p[0]) > 0.6 && p[2] > fin.topZM - 0.6);
        expect(plane.length, `${icao} ${l.level} tailplane`).toBeGreaterThan(4);
        expect(new Set(plane.map(v => v.zone)), `${icao} ${l.level} tailplane`).toEqual(new Set([ZONE_HINT.stabiliser]));
      }
    }
    // The G550's legs are gear, not painted as the fuselage.
    const [glf5] = levels.filter(l => l.icao === 'GLF5');
    const legs = modelExtrasOf(glf5.json).parts.filter(part => part.driver === 'gear').map(part => part.id);
    const painted = vertices(glf5).filter(v => legs.includes(v.part) && v.surface === SURFACE.paint);
    expect(new Set(painted.map(v => v.zone))).toEqual(new Set([ZONE_HINT.belly]));
    expect(Math.min(...painted.map(v => Math.abs(v.p[0])))).toBeGreaterThan(3);
    // Its flaps turn about their own noses (its XML's hinges lay 5 m ahead of them: they sank whole under the wing).
    const flaps = modelExtrasOf(glf5.json).parts.filter(part => part.driver === 'flap');
    expect(flaps).toHaveLength(4);
    for (const { id, name, chain } of flaps) {
      const own = vertices(glf5).filter(v => v.part === id);
      const { min, max } = boxOf(own);
      expect(chain, name).toHaveLength(1);
      for (let k = 0; k < 3; k += 1) {
        expect(chain[0].pivot[k], `${name} ${k}`).toBeGreaterThan(min[k] - 0.02);
        expect(chain[0].pivot[k], `${name} ${k}`).toBeLessThan(max[k] + 0.02);
      }
      // Full flaps lower the trailing edge: a positive turn about +x.
      const [, degrees] = chain[0].keys.at(-1);
      expect(degrees * Math.sign(chain[0].axis[0]), name).toBeCloseTo(35, 3);
      // Each side's flap is one part, none of it on the other wing.
      expect(Math.sign(min[0]), name).toBe(Math.sign(max[0]));
    }
    // The King Air's cabin seats stay out.
    expect(fs.readFileSync(path.join(MODELS, 'B350', 'NOTICE.md'), 'utf8')).toMatch(/Circle\.005|Cube\.002/);
  });

  it('closes, paints and lights what the review of batch 2 found on its models (23 December)', () => {
    const of = icao => levels.filter(l => l.icao === icao);
    const notice = icao => fs.readFileSync(path.join(MODELS, icao, 'NOTICE.md'), 'utf8');
    // The 777's and the 747's cockpit windows were holes: through them the far side of the skin showed. Glass on both
    // sides of the nose and as far aft as the last side window.
    for (const [icao, aftM] of [['B772', 2.5], ['B77W', 2.5], ['B744', 7]]) {
      for (const l of of(icao)) {
        const nose = l.entry.dims.lengthM / 2;
        const panes = vertices(l).filter(v => v.surface === SURFACE.glass && v.p[1] > nose - 12.5);
        for (const side of [-1, 1]) {
          const own = panes.filter(v => side * v.p[0] > 0.8 && v.p[1] > nose - aftM - 5);
          expect(own.length, `${icao} ${l.level} ${side}`).toBeGreaterThan(2);
        }
      }
      expect(notice(icao)).toContain('ventanas de la cabina de mando');
    }
    // The 747's inner ailerons read as an inside: two black holes in the wings.
    for (const l of of('B744')) {
      const wing = vertices(l).filter(v => v.zone === ZONE_HINT.controlSurface && Math.abs(v.p[0]) > 5);
      expect(wing.length).toBeGreaterThan(50);
      expect(wing.filter(v => v.surface === SURFACE.dark), l.level).toEqual([]);
    }
    // The King Air's rudder and fin, long strips with their ends inside other pieces, were baked black; the rudder is
    // painted as the fin down to its foot.
    for (const l of of('B350')) {
      const { fuselage } = modelExtrasOf(l.json).frame;
      const foot = vertices(l).filter(v => v.zone === ZONE_HINT.fin && Math.abs(v.p[0]) < 0.15
        && v.p[1] < fuselage.tailYM + 2.8 && v.p[2] > 2.2 && v.p[2] < 2.6);
      expect(foot.length, l.level).toBeGreaterThan(5);
      expect(foot.map(v => v.ao), l.level).toEqual(foot.map(() => AO_OPEN));
    }
    // The front of the 777's and the 787's cowls takes the engine's colour, not the wing's grey: every painted vertex
    // of the lower flanks from the lip back to where the pylon, the gear doors or the strakes begin.
    for (const [icao, aftM] of [['B772', 2.4], ['B77W', 3.4], ['B788', 1.1], ['B789', 2.8]]) {
      for (const l of of(icao)) {
        const engines = modelExtrasOf(l.json).frame.engines;
        const cowls = vertices(l).filter(({ p, surface, part }) => surface === SURFACE.paint && part === 0 && p[2] < 2
          && engines.some(({ xM, y1M }) => Math.abs(Math.abs(p[0]) - xM) > 1.2 && Math.abs(Math.abs(p[0]) - xM) < 2.3
            && p[1] > y1M - aftM));
        expect(cowls.length, `${icao} ${l.level}`).toBeGreaterThan(20);
        expect(new Set(cowls.map(v => v.zone)), `${icao} ${l.level}`).toEqual(new Set([ZONE_HINT.engine]));
      }
    }
    // The airline's name stands clear of the doors and the windows it was cut by.
    const frameOf = icao => modelExtrasOf(of(icao)[0].json);
    const b77w = frameOf('B77W');
    const main = b77w.cabin.doors.filter(door => door.kind === 'pax').map(door => door.yM);
    const middle = b77w.frame.name.y0M + b77w.frame.name.lengthM / 2;
    expect(Math.min(...main.map(y => Math.abs(y - middle)))).toBeGreaterThan(7);
    const upper = Math.max(...frameOf('A388').cabin.doors.map(door => door.zM)) - 0.05;
    const a388 = frameOf('A388').frame.name;
    expect(a388.z0M + a388.heightM).toBeLessThan(upper - 0.19);
    expect(modelExtrasOf(of('A388')[0].json).lights.filter(light => /^landing-(left|right)$/.test(light.kind))).toHaveLength(2);
  });

  // Modelos 3D v2 (PR 7): 757-200.xml levels the bogie from 0.09 of the oleo's compression on; built with none, it stood
  // parked on its forward wheels, 20° down.
  it('parks the 757 on the eight wheels of its main gear and on its nose\'s', () => {
    for (const l of levels.filter(({ icao }) => icao === 'B752')) {
      const tyres = vertices(l).filter(v => v.surface === SURFACE.tyre && v.p[1] < 10).map(v => v.p);
      for (const side of [-1, 1]) {
        const own = tyres.filter(([x]) => Math.sign(x) === side);
        const middle = (Math.min(...own.map(p => p[1])) + Math.max(...own.map(p => p[1]))) / 2;
        const lowest = axle => Math.min(...own.filter(p => (p[1] > middle) === axle).map(p => p[2]));
        for (const axle of [true, false]) expect(Math.abs(lowest(axle)), `${l.level} ${side} ${axle}`).toBeLessThan(0.05);
      }
      const nose = vertices(l).filter(v => v.surface === SURFACE.tyre && v.p[1] > 10).map(v => v.p[2]);
      expect(Math.abs(Math.min(...nose)), `${l.level} nose`).toBeLessThan(0.05);
    }
  });

  // Modelos 3D v2 (PR 7): its foot, below the height over which a control surface is the fin's, was white on the accent.
  it('paints the 757\'s rudder as its fin down to the fuselage', () => {
    for (const l of levels.filter(({ icao }) => icao === 'B752')) {
      const { rootZM } = modelExtrasOf(l.json).frame.fin;
      const foot = vertices(l).filter(v => Math.abs(v.p[0]) < 0.4 && v.p[1] < -18 && Math.abs(v.p[2] - rootZM) < 1.2
        && v.surface === SURFACE.paint);
      expect(foot.filter(v => v.zone === ZONE_HINT.fin).length, l.level).toBeGreaterThan(5);
      expect(foot.filter(v => v.zone === ZONE_HINT.controlSurface), l.level).toHaveLength(0);
    }
  });

  it('dates the changes of every type on the day its GLBs were built, in its entry and in its NOTICE', () => {
    // GPLv2 § 2a: the date of the change. All 32 types carried one date, 19 December, before any of today's was built.
    expect(Object.keys(CHANGE_DATES).sort()).toEqual(Object.keys(manifest.aircraft).sort());
    expect(() => changeDateOf('B763')).toThrow('no change date');
    for (const [icao, entry] of types) {
      expect(entry.changeDate > '2026-12-19', icao).toBe(true);
      expect(fs.readFileSync(path.join(MODELS, icao, 'NOTICE.md'), 'utf8'), icao).toContain(`${entry.changeDate}:`);
    }
    for (const [icao, entry] of types) expect(entry.changeDate, icao).toBe(changeDateOf(icao));
  });

  it('is a sound manifest v2, assembled from the entry.json of every folder', () => {
    expect(validateManifest(manifest)).toMatchObject({ ok: true });
    expect(manifest).not.toHaveProperty('types');
    expect(manifest).toEqual(assembleManifest(readEntries(MODELS), { generator: manifest.generator }));
    for (const [icao, entry] of types) {
      expect(JSON.parse(fs.readFileSync(path.join(MODELS, icao, ENTRY_FILE), 'utf8')), icao).toEqual(entry);
      expect(fs.readdirSync(path.join(MODELS, icao)).sort(), icao).toEqual(modelFolderFiles(entry));
    }
    // Nothing of v1 is left beside the folders.
    const folders = fs.readdirSync(MODELS).filter(name => fs.statSync(path.join(MODELS, name)).isDirectory());
    expect(folders.sort()).toEqual(Object.keys(manifest.aircraft).sort());
  });

  it('builds every recipe type of the contract', () => {
    const codes = Object.keys(manifest.aircraft);
    for (const icao of codes) {
      expect(MODEL_TYPE_ORDER, icao).toContain(icao);
      expect(AIRCRAFT_TYPES[icao], icao).toBeDefined();
    }
    expect([...codes].sort()).toEqual(RECIPE_TYPES.filter(code => MODEL_TYPE_ORDER.includes(code)).sort());
    expect(manifest.totalBytes).toBe(levels.reduce((sum, l) => sum + l.bytes.length, 0));
    expect(manifest.totalBytes).toBeLessThanOrEqual(MODEL_BUDGETS.totalBytes);
  });

  it('writes each level as a GLB 2 of a JSON and a BIN chunk, named by its SHA-256, with its buffer inside', () => {
    expect(levels.length).toBeGreaterThan(0);
    for (const { icao, level, record, bytes, json } of levels) {
      const where = `${icao} ${level}`;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      expect(view.getUint32(0, true), where).toBe(GLB_MAGIC);
      expect(view.getUint32(4, true), where).toBe(2);
      expect(view.getUint32(16, true), where).toBe(CHUNK_JSON);
      expect(view.getUint32(20 + view.getUint32(12, true) + 4, true), where).toBe(CHUNK_BIN);
      expect(record.file, where).toMatch(MODEL_FILE_PATTERN);
      expect(record.file, where).toBe(`${level}.${sha256(bytes).slice(0, 12)}.glb`);
      expect(record.sha256, where).toBe(sha256(bytes));
      expect(record.bytes, where).toBe(bytes.length);
      expect(json.buffers, where).toHaveLength(1);
      expect(json.buffers[0].uri, where).toBeUndefined();
      expect(json.extensionsUsed, where).toEqual(['KHR_mesh_quantization']);
      expect(json.extensionsRequired, where).toEqual(['KHR_mesh_quantization']);
      for (const key of ['images', 'textures', 'samplers', 'animations', 'skins']) expect(json[key], where).toBeUndefined();
    }
  });

  it('passes the contract and its budgets: attributes, uint16 indices, vertices per primitive, triangles and bytes', () => {
    for (const { icao, level, entry, record, bytes, json } of levels) {
      const where = `${icao} ${level}`;
      const { errors, stats } = inspectModelGlb(bytes, { type: icao, level });
      expect(errors, where).toEqual([]);
      expect([stats.triangles, stats.vertices], where).toEqual([record.triangles, record.vertices]);
      for (const primitive of json.meshes[0].primitives) {
        expect(Object.keys(primitive.attributes).sort(), where).toEqual(['NORMAL', 'POSITION', '_DETAIL']);
        expect(json.accessors[primitive.indices].componentType, where).toBe(COMPONENT_TYPES.UNSIGNED_SHORT);
        expect(json.accessors[primitive.attributes.POSITION].count, where)
          .toBeLessThanOrEqual(MODEL_BUDGETS.maxVerticesPerPrimitive);
        expect(json.accessors[primitive.attributes._DETAIL], where)
          .toMatchObject({ type: 'VEC4', componentType: COMPONENT_TYPES.UNSIGNED_BYTE });
        expect(json.accessors[primitive.attributes._DETAIL].normalized ?? false, where).toBe(false);
      }
      const budget = MODEL_BUDGETS[level];
      expect(record.triangles, where).toBeLessThanOrEqual(budget.maxTriangles);
      expect(record.bytes, where).toBeLessThanOrEqual(budget.maxBytes);
      if (level === 'l1') {
        expect(json.meshes[0].primitives, where).toHaveLength(1);
        if (entry.files.l2) {
          expect(record.triangles, where).toBeGreaterThanOrEqual(Math.min(entry.files.l2.triangles, budget.minTriangles));
        }
      } else {
        expect(record.triangles, where).toBeGreaterThan(MODEL_BUDGETS.l1.maxTriangles);
        expect(record.primitives, where).toBe(json.meshes[0].primitives.length);
      }
    }
  });

  it('stands on the ground: its gear\'s wheels on z = 0', () => {
    for (const l of levels) {
      const list = vertices(l);
      const where = `${l.icao} ${l.level}`;
      // PR 6: a helicopter stands on its skids (SURFACE.gear), not on tyres.
      const helicopter = AIRCRAFT_TYPES[l.icao].family === 'helicopter';
      const wheels = list.filter(v => v.surface === (helicopter ? SURFACE.gear : SURFACE.tyre));
      expect(wheels.length, where).toBeGreaterThan(0);
      const low = boxOf(wheels).min[2];
      expect(low, where).toBeGreaterThanOrEqual(-0.005);
      expect(low, where).toBeLessThanOrEqual(0.05);
    }
  });

  it('matches the dimensions of types.js, and its entry\'s, within its tolerances', () => {
    for (const l of hero) {
      const spec = AIRCRAFT_TYPES[l.icao];
      const { dims } = l.entry;
      const box = sweptBoxOf(l);
      expect(Math.abs(box.max[1] - box.min[1] - dims.lengthM), l.icao).toBeLessThan(0.05);
      expect(Math.abs(box.max[0] - box.min[0] - dims.spanM), l.icao).toBeLessThan(0.05);
      expect(Math.abs(box.max[2] - dims.heightM), l.icao).toBeLessThan(0.05);
      expect(Math.abs(box.max[1] + box.min[1]), `${l.icao} centred on the length`).toBeLessThan(0.05);
      expect(Math.abs(box.max[0] + box.min[0]), `${l.icao} centred on the span`).toBeLessThan(0.05);
      expect(Math.abs(dims.lengthM / spec.lengthM - 1), l.icao).toBeLessThan(0.005);
      expect(Math.abs(dims.spanM / spec.spanM - 1), l.icao).toBeLessThan(0.015);
      expect(Math.abs(dims.heightM / spec.heightM - 1), l.icao).toBeLessThan(0.15);
      expect(l.entry.proxy, l.icao).toBe(Boolean(recipeFor(l.icao).proxy));
    }
  });

  it('carries sound asset.extras.occ: parts inside the box, unit axes, increasing keys and known lights', () => {
    for (const l of levels) {
      const where = `${l.icao} ${l.level}`;
      const extras = modelExtrasOf(l.json);
      expect(validateModelExtras(extras, { type: l.icao, level: l.level }), where).toEqual([]);
      const box = boxOf(vertices(l));
      const inside = point => point.every((v, k) => {
        const margin = 0.1 * (box.max[k] - box.min[k]);
        return v >= box.min[k] - margin && v <= box.max[k] + margin;
      });
      const unit = axis => Math.abs(Math.hypot(...axis) - 1) <= UNIT_AXIS_TOLERANCE;
      expect(extras.parts.length, where).toBe(l.entry.parts);
      expect(extras.parts.filter(p => SPIN_KINDS.includes(p.kind)).length, where).toBe(l.entry.spinParts);
      expect(extras.lights.length, where).toBe(l.entry.lights);
      for (const part of extras.parts) {
        const steps = part.driver === 'spin' ? [part] : part.chain;
        for (const step of steps) {
          expect(inside(step.pivot), `${where} ${part.name} pivot`).toBe(true);
          expect(unit(step.axis), `${where} ${part.name} axis`).toBe(true);
          for (let k = 1; k < (step.keys?.length ?? 0); k += 1) {
            expect(step.keys[k][0], `${where} ${part.name} keys`).toBeGreaterThan(step.keys[k - 1][0]);
          }
        }
      }
      for (const light of extras.lights) {
        expect(LIGHT_KINDS, where).toContain(light.kind);
        expect(inside(light.pos), `${where} ${light.kind}`).toBe(true);
        if (DIRECTED_LIGHT_KINDS.includes(light.kind)) expect(unit(light.dir), `${where} ${light.kind}`).toBe(true);
      }
      // Every vertex names a rigid part (0) or one of the parts.
      const ids = new Set([0, ...extras.parts.map(p => p.id)]);
      expect(vertices(l).filter(v => !ids.has(v.part)), where).toEqual([]);
    }
  });

  // PR 5 (the lab review of 21 December): the 737 MAX 9's light XMLs put its wingtip lights 0.6 to 1.1 m off the wing.
  // 27 December 2026: the traffic's level of the A320 family had a black patch round its tail (large triangles of skin
  // that took the class of a joint) and the A321 lacked its left sharklet; no other check looked at L1's shape.
  it('keeps in L1 the wingtips of the hero, and no more dark surface in sight than it', () => {
    const pairs = types.filter(([, entry]) => entry.files.l2)
      .map(([icao]) => ['l2', 'l1'].map(level => levels.find(l => l.icao === icao && l.level === level)));
    expect(pairs.length).toBeGreaterThan(25);
    const darkInSight = l => {
      const all = vertices(l);
      let area = 0;
      let base = 0;
      for (const primitive of l.json.meshes[0].primitives) {
        const indices = readAccessor(l.json, l.bin, primitive.indices);
        for (let t = 0; t < indices.length; t += 3) {
          const [a, b, c] = [0, 1, 2].map(k => all[base + indices[t + k]]);
          if (a.part !== 0 || a.surface !== SURFACE.dark || Math.max(a.ao, b.ao, c.ao) < 40) continue;
          const u = b.p.map((value, k) => value - a.p[k]);
          const v = c.p.map((value, k) => value - a.p[k]);
          area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
        }
        base += readAccessor(l.json, l.bin, primitive.attributes.POSITION).length / 3;
      }
      return area;
    };
    for (const [l2, l1] of pairs) {
      const half = l2.entry.dims.spanM / 2;
      for (const side of [-1, 1]) {
        const tall = l => {
          const box = boxOf(vertices(l).filter(v => v.part === 0 && v.p[0] * side > 0.93 * half));
          return box.max[2] - box.min[2];
        };
        const hero = tall(l2);
        if (hero > 0.5) expect(tall(l1) / hero, `${l2.icao} tip ${side < 0 ? 'left' : 'right'}`).toBeGreaterThan(0.85);
      }
      expect(darkInSight(l1), `${l2.icao} dark`).toBeLessThan(1.3 * darkInSight(l2) + 0.5);
    }
  });

  it('puts the navigation lights and strobes of the wingtips on the model\'s own wing, within 0.3 m', () => {
    for (const l of hero) {
      const points = vertices(l).map(v => v.p);
      for (const light of modelExtrasOf(l.json).lights.filter(item => /^(nav|strobe)-(left|right)$/.test(item.kind))) {
        const nearest = points.reduce((best, p) => Math.min(best, Math.hypot(p[0] - light.pos[0],
          p[1] - light.pos[1], p[2] - light.pos[2])), Infinity);
        expect(nearest, `${l.icao} ${light.kind}`).toBeLessThan(0.3);
      }
    }
  });

  // PR 6 (review of 22 December): the 777's logo lights hung 4 m over its stabiliser and its landing lights 5.6 m ahead
  // of its wing; the 747's main wheels and the 787's nose wheel, 0.5 m over the ground.
  it('stands the Boeing wide bodies on all their wheels, with every lamp on the airframe', () => {
    for (const l of hero.filter(item => ['B772', 'B77W', 'B788', 'B789', 'B744'].includes(item.icao))) {
      const all = vertices(l);
      const extras = modelExtrasOf(l.json);
      const middle = (extras.frame.fuselage.noseYM + extras.frame.fuselage.tailYM) / 2;
      const tyres = all.filter(v => v.surface === SURFACE.tyre).map(v => v.p);
      for (const [where, own] of [['nose', tyres.filter(p => p[1] > middle + 10)],
        ['left', tyres.filter(p => p[0] < -3 && p[1] < middle + 10)],
        ['right', tyres.filter(p => p[0] > 3 && p[1] < middle + 10)]]) {
        expect(own.length, `${l.icao} ${where}`).toBeGreaterThan(0);
        expect(Math.min(...own.map(p => p[2])), `${l.icao} ${where}`).toBeLessThan(0.05);
      }
      for (const light of extras.lights) {
        // The 787's tail lamps stand in the open mouth of its tail cone, 0.7 m from the rim.
        expect(surfaceDistance(l, light.pos), `${l.icao} ${light.kind}`).toBeLessThan(/-tail$/.test(light.kind) ? 0.75 : 0.35);
      }
      // The glass is windows and lenses, never a band of the belly (the 777's «Fuselagelumiere»).
      const { axisZM, radiusM } = extras.frame.fuselage;
      expect(all.filter(v => v.surface === SURFACE.glass && v.p[2] < axisZM - 0.6 * radiusM), l.icao).toEqual([]);
    }
  }, 60000);

  it('pins every source file, and carries the licence all its sources allow, with its official text', () => {
    for (const [icao, entry] of types) {
      expect(entry.licence, icao).toBe(effectiveLicence(entry.sources));
      expect(fs.readFileSync(path.join(MODELS, icao, 'LICENSE'), 'utf8'), icao).toBe(readLicenceText(entry.licence));
      for (const source of entry.sources) {
        for (const file of source.files) {
          const pin = pins.get(`${source.repository}:${file}`);
          expect(pin, `${icao} ${source.repository}:${file}`).toBeDefined();
          expect(pin.commit, `${icao} ${file}`).toBe(source.commit);
        }
      }
    }
    // The ATR keeps its GPL-3.0 apart; the CRJ900 and the 757 are «version 2 or later».
    expect(manifest.aircraft.AT76.licence).toBe('GPL-3.0-only');
    expect([manifest.aircraft.CRJ9.licence, manifest.aircraft.B752.licence])
      .toEqual(['GPL-2.0-or-later', 'GPL-2.0-or-later']);
    expect(manifest.aircraft.B39M.licence).toBe('GPL-2.0-only');
    // Modelos 3D v2 (PR 5): the E-jets are shipped as GPL-2.0-only (their «or later» lets the recipient choose version 2,
    // the owner's decision of 2026-12-19); the Dash 8-400 is GPL-2.0-only and the A220-300 «version 2 or later».
    expect(['E190', 'E195', 'DH8D', 'BCS3'].map(icao => manifest.aircraft[icao].licence))
      .toEqual(['GPL-2.0-only', 'GPL-2.0-only', 'GPL-2.0-only', 'GPL-2.0-or-later']);
  });

  it('ships each model with its origin, authors and dated changes, and how to rebuild it', () => {
    for (const [icao, entry] of types) {
      const dir = path.join(MODELS, icao);
      const notice = fs.readFileSync(path.join(dir, 'NOTICE.md'), 'utf8');
      const source = fs.readFileSync(path.join(dir, 'SOURCE.md'), 'utf8');
      expect(notice, icao).toContain(entry.licence);
      expect(notice, icao).toContain(`- ${entry.changeDate}: `);
      for (const item of entry.sources) {
        expect(notice, icao).toContain(item.repository);
        expect(notice, icao).toContain(item.commit);
        for (const author of item.authors) expect(notice, icao).toContain(author);
        // The c172p team in full, as its -set.xml lists it (the list stopped at dg-505).
        if (item.repository === 'c172p-team/c172p') {
          for (const name of ['tigert', 'AndersG', 'wkitty42', 'algefaen', 'Horacio', 'D-ECHO', 'jarlarntzen',
            'Benedikt Hallinger', 'Sascha Reißner', 'Josh Davidson']) expect(notice, name).toContain(name);
        }
        // The evidence that names a source's licence is on its «Licencia» line (GPL-2.0-only is read, not assumed).
        const evidence = recipeFor(icao).sources.find(own => own.repo === item.repository)?.licenceEvidence;
        if (evidence?.path) expect(notice, icao).toContain(`; evidencia: \`${evidence.path}\``);
        for (const file of item.files) {
          expect(source, `${icao} ${file}`).toContain(pins.get(`${item.repository}:${file}`).sha256);
        }
      }
      expect(source, icao).toContain(`build-aircraft-models.mjs <fuentes> --only ${icao}`);
      for (const level of ['l1', 'l2']) if (entry.files[level]) expect(notice, icao).toContain(entry.files[level].file);
      // One removed piece in the singular (TRA-12).
      expect(notice, icao).not.toMatch(/\bQuitadas 1 |\b1 (piezas|primitivas|triángulos)\b/);
    }
    expect(fs.readFileSync(path.join(MODELS, 'B738', 'NOTICE.md'), 'utf8'))
      .toContain('Quitada 1 pieza de menos de 4 cm (32 triángulos): dorrhfront_0.');
    expect(fs.readFileSync(path.join(MODELS, 'B39M', 'NOTICE.md'), 'utf8')).toContain('Original model by omri_ha_muglob');
    // PR 6: an animation the recipe fixes (bakeAnimations), with its reason.
    expect(fs.readFileSync(path.join(MODELS, 'B77W', 'NOTICE.md'), 'utf8'))
      .toContain('Fijada una animación de la fuente: el bogie izquierdo (LHaxle) se recoge nivelado');
    expect(fs.readFileSync(path.join(MODELS, 'A320', 'NOTICE.md'), 'utf8')).toContain('- Licencia: GPL-2.0-only; '
      + 'evidencia: `README.copyright.md`, línea 3: «This program is free software;');
  });
});
