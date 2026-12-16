import { describe, expect, it } from 'vitest';
import { occColor } from '../../occ-ui/occPalette';
import { OCC_SKY_BLENDS, SKY_PHASES, SKY_TRANSITION, occSky, occSkyTokens, skyFor, skyPhaseAt, skyWanted } from './mapSky';

describe('the sky of the OCC map (M4, 2026-11-28)', () => {
  it('takes its colours from the palette of the theme and its blends from OCC_SKY_BLENDS', () => {
    expect(occSky('dark')).toEqual({
      'sky-color': occColor('nav', 'dark'),
      'horizon-color': occColor('accent-soft', 'dark'),
      'fog-color': occColor('canvas', 'dark'),
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.7,
      'fog-ground-blend': 0.8,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0],
      ...Object.fromEntries(['sky-color', 'horizon-color', 'fog-color', 'sky-horizon-blend', 'horizon-fog-blend',
        'fog-ground-blend', 'atmosphere-blend'].map(name => [`${name}-transition`, { duration: 0, delay: 0 }])),
    });
    const light = occSky('light');
    expect([light['sky-color'], light['horizon-color'], light['fog-color']])
      .toEqual([occColor('accent-soft', 'light'), occColor('panel', 'light'), occColor('canvas', 'light')]);
    // Dark by default and for anything but 'light'.
    expect(occSky()).toEqual(occSky('dark'));
    expect(occSky('sepia')).toEqual(occSky('dark'));
    // The two themes differ, and each call is a new object a caller may change.
    expect(light['sky-color']).not.toBe(occSky('dark')['sky-color']);
    const first = occSky('dark');
    first['atmosphere-blend'].push(99);
    expect(occSky('dark')['atmosphere-blend']).toEqual(OCC_SKY_BLENDS['atmosphere-blend']);
    expect(Object.isFrozen(OCC_SKY_BLENDS)).toBe(true);
    // No transition (the map lab's frozen clock would never end it, and the map would never go idle).
    expect(SKY_TRANSITION).toEqual({ duration: 0, delay: 0 });
    first['sky-color-transition'].duration = 300;
    expect(occSky('dark')['sky-color-transition']).toEqual(SKY_TRANSITION);
  });

  it('is on in the 3D views and while following in 3D, off in 2D', () => {
    expect(skyWanted({ pitchMode: '3d' })).toBe(true);
    expect(skyWanted({ pitchMode: '2d' })).toBe(false);
    expect(skyWanted({ pitchMode: '2d', following3d: true })).toBe(true);
    expect(skyWanted({})).toBe(false);
    expect(skyWanted()).toBe(false);
    expect(skyFor({ theme: 'light', pitchMode: '3d' })).toEqual(occSky('light'));
    expect(skyFor({ theme: 'dark', pitchMode: '2d', following3d: true })).toEqual(occSky('dark'));
    expect(skyFor({ theme: 'dark', pitchMode: '2d' })).toBeNull();
  });
  it('tints the sky by the part of the day within the palette (QA-CAMARA-CRUCERO, 2026-11-28)', () => {
    const colours = (theme, phase) => {
      const sky = occSky(theme, { phase });
      return [sky['sky-color'], sky['horizon-color'], sky['fog-color']];
    };
    // At night, and for no known part of the day, M4's sky.
    expect(occSky('dark', { phase: 'night' })).toEqual(occSky('dark'));
    expect(occSky('dark', { phase: 'noon' })).toEqual(occSky('dark'));
    expect(SKY_PHASES).toEqual(['day', 'twilight', 'night']);
    // By day a blue-grey sky over a pale haze, in the twilight a raised slate horizon (never the amber of attention, ADR-0044); the far ground fogs into the canvas.
    expect(colours('dark', 'day')).toEqual([occColor('accent-soft', 'dark'), occColor('line-strong', 'dark'),
      occColor('canvas', 'dark')]);
    expect(colours('dark', 'twilight')).toEqual([occColor('nav', 'dark'), occColor('panel-raised', 'dark'),
      occColor('canvas', 'dark')]);
    expect(colours('light', 'twilight')[1]).toBe(occColor('panel-raised', 'light'));
    for (const theme of ['dark', 'light']) {
      for (const phase of SKY_PHASES) {
        const horizon = colours(theme, phase)[1];
        expect(horizon).not.toBe(occColor('warn-soft', theme));
        expect(horizon).not.toBe(occColor('warn', theme));
      }
    }
    expect(colours('light', 'day')).toEqual(colours('light', 'night'));
    // The three parts differ in the dark theme, and the blends never change.
    expect(new Set(SKY_PHASES.map(phase => colours('dark', phase).join())).size).toBe(3);
    for (const phase of SKY_PHASES) expect(occSky('dark', { phase })['sky-horizon-blend']).toBe(0.6);
    expect(skyFor({ pitchMode: '3d', phase: 'day' })).toEqual(occSky('dark', { phase: 'day' }));
    expect(skyFor({ pitchMode: '2d', phase: 'day' })).toBeNull();
  });

  it('reads the part of the day from the sun over the airfield (traffic/solar.js)', () => {
    const PUJ = [-68.3634, 18.5674];
    // 15:00 UTC is 11:00 in Punta Cana; 03:00 UTC is 23:00; 22:00 UTC (18:00) is just after sunset in November.
    expect(skyPhaseAt(Date.parse('2026-11-13T15:00:00Z'), PUJ)).toBe('day');
    expect(skyPhaseAt(Date.parse('2026-11-13T03:00:00Z'), PUJ)).toBe('night');
    expect(skyPhaseAt(Date.parse('2026-11-13T22:00:00Z'), PUJ)).toBe('twilight');
    // Without an instant or a place: M4's sky.
    expect(skyPhaseAt(Number.NaN, PUJ)).toBe('night');
    expect(skyPhaseAt(Date.parse('2026-11-13T15:00:00Z'), null)).toBe('night');
    expect(skyPhaseAt(Date.parse('2026-11-13T15:00:00Z'), [Number.NaN, 18])).toBe('night');
  });

  it('names its tokens for the 3D models to reflect the same sky (Modelos 3D v2)', () => {
    expect(occSkyTokens('light', 'day')).toEqual({ sky: '--occ-accent-soft', horizon: '--occ-panel', fog: '--occ-canvas' });
    expect(occSkyTokens('dark', 'twilight'))
      .toEqual({ sky: '--occ-nav', horizon: '--occ-panel-raised', fog: '--occ-canvas' });
    // Dark at night by default, and for a theme or a part of the day it does not know.
    expect(occSkyTokens()).toEqual(occSkyTokens('dark', 'night'));
    expect(occSkyTokens('sepia', 'noon')).toEqual(occSkyTokens('dark', 'night'));
    for (const theme of ['dark', 'light']) {
      for (const phase of SKY_PHASES) {
        const tokens = occSkyTokens(theme, phase);
        const sky = occSky(theme, { phase });
        expect([sky['sky-color'], sky['horizon-color'], sky['fog-color']])
          .toEqual([tokens.sky, tokens.horizon, tokens.fog].map(token => occColor(token.replace('--occ-', ''), theme)));
      }
    }
  });
});
