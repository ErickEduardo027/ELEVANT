// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cabinLayoutFor } from './cabinLayouts';
import { DETAIL, buildCodeAirframe, codeAirframeSteps } from './codeAirframe';
import { createBody, createSurface } from './codeShapes';
import { CODE_AIRCRAFT, CODE_TYPES } from './codeSpecs';
import { liveryFrame } from './liveryMaterial';
import {
  MODEL_BUDGETS, SURFACE, chainMatrixAt, frameFromLivery, transformPoint, validateModelExtras,
} from './modelContract';
import { AIRCRAFT_TYPES } from './types';

// The aircraft drawn by code (Modelos 3D v2, PR 7): what the map and the livery need of them, measured on the mesh.
const LEVELS = Object.keys(DETAIL);
const cache = new Map();
function airframe(code, level) {
  const key = `${code}:${level}`;
  if (!cache.has(key)) cache.set(key, buildCodeAirframe(code, level));
  return cache.get(key);
}
const point = (mesh, v) => [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]];
const partOf = (mesh, v) => mesh.detail[4 * v + 1];
const surfaceOf = (mesh, v) => mesh.detail[4 * v + 2];
const vertices = (mesh, keep) => Array.from({ length: mesh.vertices }, (_, v) => v).filter(v => keep(v));
const boxOf = points => ({ min: [0, 1, 2].map(k => Math.min(...points.map(p => p[k]))),
  max: [0, 1, 2].map(k => Math.max(...points.map(p => p[k]))) });
const posed = (mesh, part, t) => {
  const matrix = chainMatrixAt(part.chain, t);
  return vertices(mesh, v => partOf(mesh, v) === part.id).map(v => transformPoint(matrix, point(mesh, v)));
};
const partsOf = (mesh, kind) => mesh.extras.parts.filter(part => part.kind === kind);

describe('the aircraft drawn by code (codeAirframe.js)', () => {
  it('are the three types with no usable model, and no other', () => {
    expect([...CODE_TYPES].sort()).toEqual(['B190', 'B763', 'CL35']);
    expect(() => buildCodeAirframe('A320', 'l1')).toThrow(RangeError);
    expect(() => buildCodeAirframe('B763', 'l3')).toThrow(RangeError);
  });

  describe.each(CODE_TYPES)('%s', code => {
    const spec = AIRCRAFT_TYPES[code];
    const own = CODE_AIRCRAFT[code];

    it('fits the budgets of its levels and the contract of the models\' extras', () => {
      for (const level of LEVELS) {
        const mesh = airframe(code, level);
        expect(mesh.triangles, level).toBeLessThanOrEqual(MODEL_BUDGETS[level].maxTriangles);
        expect(mesh.index.length).toBe(3 * mesh.triangles);
        // The contract itself, its type aside: a type of the manifest stands in for it.
        expect(validateModelExtras({ ...mesh.extras, type: 'A320' }, { type: 'A320', level }), level).toEqual([]);
        // Every part named moves something, and every vertex names a part there is.
        const used = new Set(vertices(mesh, () => true).map(v => partOf(mesh, v)));
        expect([...used].sort((a, b) => a - b), level).toEqual([0, ...mesh.extras.parts.map(part => part.id)]);
      }
      expect(airframe(code, 'l2').triangles).toBeGreaterThan(2.5 * airframe(code, 'l1').triangles);
    });

    it('has the dimensions of its type, centred, its wheels on the ground', () => {
      for (const level of LEVELS) {
        const mesh = airframe(code, level);
        const { min, max } = boxOf(vertices(mesh, () => true).map(v => point(mesh, v)));
        expect(Math.abs((max[1] - min[1]) / spec.lengthM - 1), level).toBeLessThan(0.005);
        expect(Math.abs((max[0] - min[0]) / spec.spanM - 1), level).toBeLessThan(0.005);
        expect(Math.abs(max[2] / spec.heightM - 1), level).toBeLessThan(0.005);
        expect(Math.abs(max[0] + min[0]), level).toBeLessThan(0.01);
        const tyres = boxOf(vertices(mesh, v => surfaceOf(mesh, v) === SURFACE.tyre).map(v => point(mesh, v)));
        expect(Math.abs(tyres.min[2]), level).toBeLessThan(0.03);
        expect(min[2], level).toBeGreaterThanOrEqual(-0.001);
      }
    });

    it('turns its faces the way of their normals, and the fuselage\'s outward', () => {
      const mesh = airframe(code, 'l2');
      let against = 0;
      for (let t = 0; t < mesh.index.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map(k => mesh.index[t + k]);
        const [p, q, r] = [a, b, c].map(v => point(mesh, v));
        const [u, w] = [q.map((v, k) => v - p[k]), r.map((v, k) => v - p[k])];
        const face = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const normal = [0, 1, 2].map(k => mesh.normals[3 * a + k] + mesh.normals[3 * b + k] + mesh.normals[3 * c + k]);
        if (face[0] * normal[0] + face[1] * normal[1] + face[2] * normal[2] <= 0) against += 1;
      }
      expect(against / mesh.triangles).toBeLessThan(0.002);
      const { fuselage } = mesh.extras.frame;
      const side = vertices(mesh, v => mesh.detail[4 * v + 3] === 1 && Math.abs(point(mesh, v)[0]) > 0.98 * fuselage.halfWidthM
        && surfaceOf(mesh, v) === SURFACE.paint);
      expect(side.length).toBeGreaterThan(20);
      for (const v of side) expect(Math.sign(mesh.normals[3 * v])).toBe(Math.sign(mesh.positions[3 * v]));
    });

    it('gives the livery the frame its own mesh measures', () => {
      const mesh = airframe(code, 'l2');
      const measured = frameFromLivery(liveryFrame(mesh.positions, spec, mesh.index));
      const { frame } = mesh.extras;
      expect(Math.abs(frame.fuselage.axisZM - measured.fuselage.axisZM)).toBeLessThan(0.05 * spec.fuselageDiaM);
      expect(Math.abs(frame.fuselage.radiusM - measured.fuselage.radiusM)).toBeLessThan(0.05 * spec.fuselageDiaM);
      expect(Math.abs(frame.fin.topZM - measured.fin.topZM)).toBeLessThan(0.2);
      expect(frame.engines).toHaveLength(1);
      // The airline's name stays on the fuselage, ahead of the fin and behind the cockpit's glass.
      const glass = boxOf(vertices(mesh, v => surfaceOf(mesh, v) === SURFACE.glass).map(v => point(mesh, v)));
      expect(frame.name.y0M + frame.name.lengthM).toBeLessThan(glass.min[1]);
      expect(frame.name.y0M).toBeGreaterThan(frame.fin.aftYM + frame.fin.rootChordM);
      expect(frame.name.z0M + frame.name.heightM).toBeLessThan(frame.fuselage.axisZM + frame.fuselage.radiusM);
    });

    it('holds its whole gear inside the airframe once up, and off the ground on the way', () => {
      const mesh = airframe(code, 'l2');
      const noseY = spec.lengthM / 2;
      const bodies = [createBody({ stations: own.body, noseY }), createBody({ stations: own.fairing, noseY, power: own.fairingPower })];
      for (const side of own.propeller ? [1, -1] : []) {
        bodies.push(createBody({ stations: own.propeller.nacelle, noseY, x0: side * own.propeller.x }));
      }
      const wings = [1, -1].map(side => createSurface({ stations: own.wing, noseY, side, camber: own.camber }));
      const inWing = ([x, y, z]) => {
        const wing = wings[x > 0 ? 0 : 1];
        const station = wing.at(wing.u(Math.abs(x)));
        const c = (noseY - y - station.s) / station.chord;
        return c >= 0 && c <= 1 && z > wing.point(station, c, false)[2] - 0.12 && z < wing.point(station, c, true)[2] + 0.02;
      };
      const gear = mesh.extras.parts.filter(part => part.driver === 'gear');
      expect(gear.length).toBeGreaterThan(8);
      for (const part of gear) {
        const outside = posed(mesh, part, 0).filter(p => !inWing(p) && !bodies.some(body => body.holds(p, 0.03)));
        expect(outside, `${part.name}, recogida`).toHaveLength(0);
        for (let t = 0; t <= 1; t += 0.05) {
          expect(Math.min(...posed(mesh, part, t).map(p => p[2])), `${part.name} en ${t.toFixed(2)}`).toBeGreaterThan(-0.09);
        }
      }
      for (const door of partsOf(mesh, 'gear-door')) {
        for (let t = 0; t <= 1; t += 0.05) expect(Math.min(...posed(mesh, door, t).map(p => p[2])), door.name).toBeGreaterThan(0.1);
      }
    });

    it('moves its flaps, spoilers and reversers the way of the aircraft on both sides', () => {
      const mesh = airframe(code, 'l2');
      const middle = points => boxOf(points).min.map((value, k) => (value + boxOf(points).max[k]) / 2);
      const moved = kind => partsOf(mesh, kind).map(part => {
        const [from, to] = [middle(posed(mesh, part, 0)), middle(posed(mesh, part, 1))];
        return to.map((value, k) => value - from[k]);
      });
      expect(partsOf(mesh, 'flap')).toHaveLength(4);
      for (const [, y, z] of moved('flap')) expect([y < -0.03, z < -0.03]).toEqual([true, true]);
      expect(moved('spoiler')).toHaveLength(2 * own.spoilers.length);
      for (const [, , z] of moved('spoiler')) expect(z).toBeGreaterThan(0.05);
      expect(moved('slat')).toHaveLength(2 * own.slats.length);
      for (const [, y, z] of moved('slat')) expect([y > 0.05, z < 0]).toEqual([true, true]);
      expect(moved('reverser')).toHaveLength(own.turbofan ? 2 : 0);
      for (const [, y] of moved('reverser')) expect(y).toBeLessThan(-0.3);
      const spin = mesh.extras.parts.filter(part => part.driver === 'spin');
      expect(spin.map(part => part.kind)).toEqual(own.turbofan ? ['fan', 'fan'] : ['propeller', 'propeller']);
      // What spins keeps its place round its own pivot.
      for (const part of spin) {
        const { min, max } = boxOf(vertices(mesh, v => partOf(mesh, v) === part.id).map(v => point(mesh, v)));
        expect((min[0] + max[0]) / 2).toBeCloseTo(part.pivot[0], 1);
        expect((min[2] + max[2]) / 2).toBeCloseTo(part.pivot[2], 1);
      }
    });

    it('carries its lights on their sides: red left, green right, the landing pair ahead, the taxi light on the nose leg', () => {
      const { lights, parts } = airframe(code, 'l1').extras;
      const at = kind => lights.find(light => light.kind === kind);
      expect(at('nav-left').pos[0]).toBeLessThan(-0.45 * spec.spanM);
      expect(at('nav-right').pos[0]).toBeGreaterThan(0.45 * spec.spanM);
      expect(at('nav-tail').pos[1]).toBeLessThan(-0.43 * spec.lengthM);
      expect(at('landing-left').pos[0]).toBeCloseTo(-at('landing-right').pos[0], 3);
      expect(at('landing-left').dir[1]).toBeGreaterThan(0.9);
      expect(parts.find(part => part.id === at('taxi').part).kind).toBe('gear-leg');
      expect(at('beacon-top').pos[2]).toBeGreaterThan(at('beacon-bottom').pos[2]);
    });

    it('keeps its registration where no engine pod and no tailplane hides it', () => {
      const { fromTailM, heightM, centreAboveAxisM } = cabinLayoutFor(code).registration;
      const centre = spec.lengthM - fromTailM;
      const [from, to] = [centre - 2.4 * heightM, centre + 2.4 * heightM];
      if (own.turbofan?.mount === 'body') expect(to).toBeLessThan(own.turbofan.s);
      const z = airframe(code, 'l1').extras.frame.fuselage.axisZM + centreAboveAxisM;
      const [root] = own.stab;
      const beside = to > root.s && from < root.s + root.chord && z - heightM / 2 < root.z + 0.5;
      expect(beside && own.bullet === undefined).toBe(false);
    });
  });

  it('is built in small steps, the same bytes every time', () => {
    for (const code of CODE_TYPES) {
      const steps = codeAirframeSteps(code, 'l2');
      let count = 0;
      let step = steps.next();
      while (!step.done) {
        count += 1;
        step = steps.next();
      }
      expect(count, code).toBeGreaterThan(12);
      const again = airframe(code, 'l2');
      expect(Buffer.from(step.value.positions.buffer).equals(Buffer.from(again.positions.buffer)), code).toBe(true);
      expect(Buffer.from(step.value.detail.buffer).equals(Buffer.from(again.detail.buffer)), code).toBe(true);
      expect(step.value.extras).toEqual(again.extras);
    }
  });
});
