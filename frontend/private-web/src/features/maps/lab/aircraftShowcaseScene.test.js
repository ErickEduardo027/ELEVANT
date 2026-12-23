import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { haversineM } from '../airport/geo';
import { resolveLivery } from '../aircraft/liveries';
import { AIRCRAFT_TYPES } from '../aircraft/types';
import {
  GALLERY_AIRCRAFT, GALLERY_NIGHT_SCENARIO, GALLERY_ORDER, GALLERY_SCENARIO, GALLERY_TYPES, galleryTypes,
} from './aircraftShowcaseScene';
import { findScene } from './scenes';

const manifest = JSON.parse(readFileSync(path.resolve(process.cwd(), 'public/models/aircraft/manifest.json'), 'utf8'));

describe('the gallery of the 3D models (M5)', () => {
  it('names every type of the models manifest and every one drawn by code once, each a type of types.js', () => {
    expect([...GALLERY_TYPES].sort()).toEqual([...Object.keys(manifest.aircraft), 'B190', 'B763', 'CL35'].sort());
    for (const type of GALLERY_TYPES) expect(AIRCRAFT_TYPES[type], type).toBeTruthy();
  });

  it('follows the manifest v2: its types in the order of the families, a new one after them, none it lacks', () => {
    expect(galleryTypes({ B738: {}, ZZ99: {}, A320: {}, AA11: {} })).toEqual(['A320', 'B738', 'AA11', 'ZZ99']);
    expect(galleryTypes(undefined)).toEqual([]);
    expect(GALLERY_TYPES).toEqual(GALLERY_ORDER.filter(type => type in manifest.aircraft)
      .concat([...Object.keys(manifest.aircraft), 'B190', 'B763', 'CL35'].filter(type => !GALLERY_ORDER.includes(type)).sort()));
  });

  it('draws each type three times with three different liveries, at invented addresses', () => {
    expect(GALLERY_AIRCRAFT).toHaveLength(GALLERY_TYPES.length * 3);
    expect(new Set(GALLERY_AIRCRAFT.map(item => item.hex)).size).toBe(GALLERY_AIRCRAFT.length);
    for (const item of GALLERY_AIRCRAFT) {
      expect(item.hex).toMatch(/^f0d1[0-9a-f]{2}$/);
      expect(item.registration).toMatch(/^ZZ-/);
    }
    for (const type of GALLERY_TYPES) {
      const liveries = GALLERY_AIRCRAFT.filter(item => item.type === type).map(item => resolveLivery(item).id);
      expect(new Set(liveries).size, type).toBe(3);
    }
  });

  it('keeps every aircraft well clear of the others, and the scene draws them as live traffic', () => {
    for (const [index, item] of GALLERY_AIRCRAFT.entries()) {
      for (const other of GALLERY_AIRCRAFT.slice(index + 1)) {
        expect(haversineM(item.at, other.at), `${item.hex} ${other.hex}`).toBeGreaterThan(150);
      }
    }
    const scene = findScene('airfield-3d-models');
    expect(scene).toMatchObject({ view: 'airfield', pitchMode: '3d', traffic: GALLERY_SCENARIO });
    expect(GALLERY_SCENARIO.picture.aircraft.map(item => item.typeIcaoCode)).toEqual(GALLERY_AIRCRAFT.map(item => item.type));
  });

  it('reads the same gallery by night with every instant of its picture moved to 22:00 (Modelos 3D v2, PR 4)', () => {
    const night = findScene('airfield-3d-models-night');
    expect(night).toMatchObject({ view: 'airfield', pitchMode: '3d', traffic: GALLERY_NIGHT_SCENARIO });
    expect(GALLERY_NIGHT_SCENARIO.at).toBe('2026-11-14T02:00:00.000Z');
    const shift = Date.parse(GALLERY_NIGHT_SCENARIO.at) - Date.parse(GALLERY_SCENARIO.at);
    GALLERY_NIGHT_SCENARIO.picture.aircraft.forEach((item, index) => {
      const noon = GALLERY_SCENARIO.picture.aircraft[index];
      expect(Date.parse(item.positionAt) - Date.parse(noon.positionAt)).toBe(shift);
      expect([item.hex, item.latitude, item.longitude]).toEqual([noon.hex, noon.latitude, noon.longitude]);
    });
  });
});
