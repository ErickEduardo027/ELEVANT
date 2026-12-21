import { describe, expect, it } from 'vitest';
import { lowSideCamera, lowSideEye } from './lowSideCamera';

describe('lowSideCamera (Modelos 3D v2, PR 5: the low view of the parts sheet)', () => {
  const PUJ = [-68.3634, 18.5674];

  it('puts the eye under the wing beside the aircraft, looking across at it on the bearing', () => {
    const camera = lowSideCamera({ center: PUJ, bearing: -16.2, distanceM: 45, eyeM: 1.5, heightPx: 900 });
    expect(camera.center).toEqual(PUJ);
    expect(camera).toMatchObject({ bearing: -16.2, pitch: 85 });
    // The centre sits under the ground, so the eye 3.9 m above it along the line of sight stands at 1.5 m.
    expect(camera.elevation).toBeCloseTo(1.5 - 45 / Math.tan((85 * Math.PI) / 180), 6);
    expect(camera.elevation).toBeLessThan(0);
    const eye = lowSideEye(camera, { heightPx: 900 });
    expect(eye.distanceM).toBeCloseTo(45, 6);
    expect(eye.eyeM).toBeCloseTo(1.5, 6);
    // Beyond the base map's 19.5 and within the orbit's 22.
    expect(camera.zoom).toBeGreaterThan(19.5);
    expect(camera.zoom).toBeLessThanOrEqual(22);
  });

  it('stands further back with a smaller zoom, one step per doubling', () => {
    const near = lowSideCamera({ center: PUJ, bearing: 0, distanceM: 40, eyeM: 1.5, heightPx: 900 });
    const far = lowSideCamera({ center: PUJ, bearing: 0, distanceM: 80, eyeM: 1.5, heightPx: 900 });
    expect(near.zoom - far.zoom).toBeCloseTo(1, 9);
    expect(lowSideEye(far, { heightPx: 900 }).eyeM).toBeCloseTo(1.5, 6);
    // A taller viewport sees as far at a larger zoom.
    const tall = lowSideCamera({ center: PUJ, bearing: 0, distanceM: 40, eyeM: 1.5, heightPx: 1800 });
    expect(tall.zoom - near.zoom).toBeCloseTo(1, 9);
  });

  it('refuses a camera it cannot place', () => {
    expect(() => lowSideCamera({ center: PUJ, bearing: 0, distanceM: 0, eyeM: 1.5, heightPx: 900 })).toThrow();
    expect(() => lowSideCamera({ center: PUJ, bearing: 0, distanceM: 40, eyeM: 1.5, heightPx: 0 })).toThrow();
    expect(() => lowSideCamera({ center: PUJ, bearing: 0, distanceM: 40, eyeM: 1.5, heightPx: 900, pitch: 90 }))
      .toThrow();
  });
});
