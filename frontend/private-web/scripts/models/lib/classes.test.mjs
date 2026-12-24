// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  classify, classifyPieces, groupNames, nameMatches, pieceNames, surfaceCode, surfaceOf, zoneByName, zoneByPosition,
  zoneCode, zoneOf,
} from './classes.mjs';
import { SURFACE, ZONE, createPiece } from './model.mjs';

// An axis-aligned box: 8 corners, 12 triangles.
function boxMesh([cx, cy, cz], size) {
  const [sx, sy, sz] = Array.isArray(size) ? size : [size, size, size];
  const positions = [];
  for (let i = 0; i < 8; i += 1) {
    positions.push(cx + (i & 1 ? sx : -sx) / 2, cy + (i & 2 ? sy : -sy) / 2, cz + (i & 4 ? sz : -sz) / 2);
  }
  const quads = [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]];
  return { positions, indices: quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]) };
}

const piece = (name, { path = name, material = 'skin', transparency = 0, at = [0, 0, 0], size = 0.2 } = {}) =>
  createPiece({ name, path, material: { name: material, transparency }, ...boxMesh(at, size) });

const surface = (name, options) => surfaceOf(piece(name, options));
const zone = (name, options) => zoneByName(piece(name, options));

// A fuselage 40 m long and 4 m across, its axis at z = 0.
const FRAME = Object.freeze({ axisZM: 0, radiusM: 2, halfWidthM: 2, noseYM: 20, tailYM: -20 });

describe('surface classes of the v2 pieces (classes.mjs)', () => {
  it('finds the lenses of the lights and the glass, by name or by a half transparent material', () => {
    expect(surface('light.strobeL', { material: 'strobe-lights' })).toBe(SURFACE.lens);
    expect(surface('Sharklet', { material: 'glass.red' })).toBe(SURFACE.lens);
    expect(surface('navglass.sharklet', { material: 'glass', transparency: 1 })).toBe(SURFACE.lens);
    expect(surface('beacon', { material: 'DefaultWhite' })).toBe(SURFACE.lens);
    // REXO's static dischargers say «lightning»: dark, not a light.
    expect(surface('lightning.wingL', { material: 'black' })).toBe(SURFACE.dark);
    expect(surface('Windsheild', { material: 'glass', transparency: 1 })).toBe(SURFACE.glass);
    expect(surface('windshield', { material: 'fuselage' })).toBe(SURFACE.glass);
    expect(surface('Object.003', { material: 'tint', transparency: 0.5 })).toBe(SURFACE.glass);
    expect(surface('Object.004', { material: 'skin', transparency: 0.1 })).toBe(SURFACE.paint);
    expect(surface('WindowFrameL', { material: 'fuselage' })).toBe(SURFACE.paint);
    expect(surface('WindshildWiperL', { material: 'Fuse-Placards' })).toBe(SURFACE.dark);
  });

  it('tells what spins, the tyres and the wells from the nacelle skin, the antennas and the doors', () => {
    expect(surface('n1.fan', { material: 'engine' })).toBe(SURFACE.fan);
    expect(surface('n1.cone', { material: 'engine' })).toBe(SURFACE.fan);
    expect(surface('RatSpinner', { material: 'Static-Elements' })).toBe(SURFACE.fan);
    expect(surface('propeller.blade.1')).toBe(SURFACE.fan);
    expect(surface('FANCOWL')).toBe(SURFACE.paint);
    expect(surface('AntennaBlade')).toBe(SURFACE.paint);
    expect(surface('mlg.tireL', { material: 'tire' })).toBe(SURFACE.tyre);
    expect(surface('MLGWheelsL', { material: 'LandingGears' })).toBe(SURFACE.tyre);
    expect(surface('NLGWheelWell')).toBe(SURFACE.dark);
    expect(surface('mlg.bay', { material: 'grey' })).toBe(SURFACE.dark);
  });

  it('paints the gear doors and covers and keeps their arms, the struts and the axles out of the paint', () => {
    expect(surface('mlg.coverL1', { material: 'fuselage' })).toBe(SURFACE.paint);
    expect(surface('NLGForewardDoorL', { material: 'Fuse-Placards' })).toBe(SURFACE.paint);
    expect(surface('MLGGearDoorL.Inner', { material: 'Static-Elements' })).toBe(SURFACE.gear);
    expect(surface('mlg.coverarmL', { material: 'grey' })).toBe(SURFACE.gear);
    expect(surface('SideStayL1', { material: 'LandingGears' })).toBe(SURFACE.gear);
    expect(surface('mlg.upperL', { material: 'grey' })).toBe(SURFACE.gear);
    expect(surface('MLGSlidingTubeAxleL', { material: 'LandingGears' })).toBe(SURFACE.metal);
    // A kid of a gear group is gear by its group's name.
    expect(surface('Object.7', { path: 'MLG/Object.7' })).toBe(SURFACE.gear);
  });

  it('finds bare metal, the actuators and the dark trim, then paints the rest', () => {
    expect(surface('n1.chrome', { material: 'DefaultWhite' })).toBe(SURFACE.metal);
    expect(surface('n1.exhaust', { material: 'engine' })).toBe(SURFACE.metal);
    expect(surface('pitot.v-stab', { material: 'DefaultWhite' })).toBe(SURFACE.metal);
    expect(surface('SpoilerActuatorRodL1', { material: 'Static-Elements' })).toBe(SURFACE.metal);
    expect(surface('Object.5', { material: 'chrome' })).toBe(SURFACE.metal);
    expect(surface('n1.interior', { material: 'engine' })).toBe(SURFACE.dark);
    expect(surface('FlapMechanismL', { material: 'DefaultWhite' })).toBe(SURFACE.dark);
    expect(surface('apu', { material: 'black' })).toBe(SURFACE.dark);
    expect(surface('fuselage', { material: 'fuselage' })).toBe(SURFACE.paint);
  });

  it('keeps the classes of the v1 build', () => {
    expect(classify('glass')).toBe('glass');
    expect(classify('FANCOWL', 'engine')).toBe('body');
    expect(classify('n1.fan')).toBe('dark');
    expect(classify('Fuselage', 'Fuse-Placards')).toBe('body');
  });
});

describe('zones of the v2 pieces (classes.mjs)', () => {
  it('reads the zone from the name, in order, and from the groups when the name says nothing', () => {
    expect(zone('n1.cowl')).toBe(ZONE.engine);
    expect(zone('n1.pylon')).toBe(ZONE.pylon);
    expect(zone('mlg.coverL1')).toBe(ZONE.belly);
    expect(zone('MLGWingDoorL1')).toBe(ZONE.belly);
    expect(zone('v-stab')).toBe(ZONE.fin);
    expect(zone('h-stab.L')).toBe(ZONE.stabiliser);
    expect(zone('Hstabs')).toBe(ZONE.stabiliser);
    expect(zone('AileronL')).toBe(ZONE.controlSurface);
    expect(zone('spoiler.L1')).toBe(ZONE.controlSurface);
    expect(zone('Wings')).toBe(ZONE.wing);
    expect(zone('Sharklet')).toBe(ZONE.wing);
    expect(zone('radome')).toBe(ZONE.nose);
    expect(zone('propeller.blade.1')).toBe(ZONE.rotor);
    // An APU's intake and flap are the fuselage's, not an engine's or a control surface.
    expect(zone('apu.intake')).toBe(ZONE.fuselage);
    expect(zone('ApuFlap')).toBe(ZONE.fuselage);
    expect(zone('OutflowValveDoor1')).toBe(ZONE.fuselage);
    expect(zone('Object.2', { path: 'Engine1/Object.2' })).toBe(ZONE.engine);
    expect(zone('Object.2')).toBe(ZONE.auto);
  });

  it('places a piece whose names say nothing by where its box stands against the fuselage', () => {
    const at = position => zoneByPosition(piece('Object.1', { at: position }), FRAME);
    expect(at([0, 19, 0])).toBe(ZONE.nose);
    expect(at([0, 0, -1.5])).toBe(ZONE.belly);
    expect(at([0, 0, 1])).toBe(ZONE.fuselage);
    // An antenna on top, a fairing below.
    expect(at([0, 0, 2.3])).toBe(ZONE.fuselage);
    expect(at([0, 0, -2.4])).toBe(ZONE.belly);
    expect(at([0, -15, 5])).toBe(ZONE.fin);
    expect(at([6, -16, 1])).toBe(ZONE.stabiliser);
    expect(at([8, 0, 0])).toBe(ZONE.wing);
    expect(at([0, 0, 5])).toBe(ZONE.auto);
    expect(zoneByPosition(piece('Object.1', { at: [8, 0, 0] }), null)).toBe(ZONE.auto);
  });

  it('puts the gear in the belly whatever its class, and falls back on the position', () => {
    expect(zoneOf(piece('mlg.axleL', { at: [3, 0, -2] }), FRAME)).toBe(ZONE.belly);
    expect(zoneOf(piece('MLGWheelsL', { at: [3, 0, -2] }), FRAME)).toBe(ZONE.belly);
    expect(zoneOf(piece('Object.7', { path: 'MLG/Object.7', at: [3, 0, -2] }), FRAME)).toBe(ZONE.belly);
    expect(zoneOf(piece('Object.1', { at: [8, 0, 0] }), FRAME)).toBe(ZONE.wing);
    expect(zoneOf(piece('Object.1', { at: [8, 0, 0] }))).toBe(ZONE.auto);
  });

  it('leaves to the livery\'s frame a fuselage piece that holds the fin or the wing roots', () => {
    // legoboyvdlp's A320: «Fuselage» reaches 8.7 m up into the fin; «Static-Elements» 13 m out along the wings.
    expect(zoneOf(piece('Fuselage', { at: [0, -15, 4], size: 8 }), FRAME)).toBe(ZONE.auto);
    expect(zoneOf(piece('Object.3', { at: [0, 0, 0], size: 12 }), FRAME)).toBe(ZONE.auto);
    // Within the section it keeps its zone; without a frame, its name.
    expect(zoneOf(piece('Fuselage', { at: [0, 0, 0], size: 3 }), FRAME)).toBe(ZONE.fuselage);
    expect(zoneOf(piece('Fuselage', { at: [0, -15, 4], size: 8 }))).toBe(ZONE.fuselage);
    // The wings and the fin keep theirs, however far they reach.
    expect(zoneOf(piece('Wings', { at: [10, 0, 0], size: 12 }), FRAME)).toBe(ZONE.wing);
  });
});

describe('recipe matchers, codes and classification (classes.mjs)', () => {
  it('names a piece by its own name, a group of its path, a RegExp on either, or its material', () => {
    const leg = piece('leg', { path: 'MLG/leg', material: 'LandingGears' });
    expect(groupNames(piece('c', { path: 'a/b/c' }))).toEqual(['b', 'a']);
    expect(pieceNames(piece('c', { path: 'a/b/c' }))).toEqual(['c', 'skin', 'b', 'a']);
    expect(nameMatches(leg, 'leg')).toBe(true);
    expect(nameMatches(leg, 'MLG')).toBe(true);
    expect(nameMatches(leg, 'ML')).toBe(false);
    expect(nameMatches(leg, /^ml/i)).toBe(true);
    const global = /leg/g;
    expect(nameMatches(leg, global)).toBe(true);
    expect(nameMatches(leg, global)).toBe(true);
    expect(nameMatches(leg, { material: 'LandingGears' })).toBe(true);
    expect(nameMatches(leg, { material: /gear/i })).toBe(true);
    expect(nameMatches(leg, { material: 'skin' })).toBe(false);
    expect(() => nameMatches(leg, 42)).toThrow(/not a name/);
  });

  it('turns class and zone names into their codes and refuses the rest', () => {
    expect(surfaceCode('glass')).toBe(SURFACE.glass);
    expect(surfaceCode(7)).toBe(SURFACE.fan);
    expect(() => surfaceCode('chrome')).toThrow(/not a surface class/);
    expect(() => surfaceCode(8)).toThrow(/not a surface class/);
    expect(zoneCode('controlSurface')).toBe(ZONE.controlSurface);
    expect(zoneCode(10)).toBe(ZONE.rotor);
    expect(() => zoneCode('tail')).toThrow(/not a zone/);
    expect(() => zoneCode(11)).toThrow(/not a zone/);
  });

  it('classifies copies of the pieces and lets the last override that names a piece win', () => {
    const pieces = [piece('n1.fan', { material: 'engine' }), piece('n1.cowl'), piece('Object.1', { at: [8, 0, 0] })];
    const classified = classifyPieces(pieces, {
      fuselage: FRAME,
      overrides: [
        { match: /^n1\./, zone: 'pylon' },
        { match: 'n1.fan', surface: 'dark', zone: ZONE.engine },
      ],
    });
    expect(classified.map(p => [p.name, p.surface, p.zone])).toEqual([
      ['n1.fan', SURFACE.dark, ZONE.engine],
      ['n1.cowl', SURFACE.paint, ZONE.pylon],
      ['Object.1', SURFACE.paint, ZONE.wing],
    ]);
    expect(pieces[0].surface).toBe(SURFACE.paint);
    expect(pieces[0].zone).toBe(ZONE.auto);
    expect(() => classifyPieces(pieces, { overrides: [{ match: 'n1.cowl', zone: 'tail' }] })).toThrow(/not a zone/);
  });
});
