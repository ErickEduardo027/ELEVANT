import { ScaleControl } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { createFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { EARTH_RADIUS_M, haversineM } from '../airport/geo.js';
import { mapMessages } from '../mapMessages';
import { SCALE_METRIC_BELOW_M, SCALE_SPAN_PX, scaleSpanM, scaleUnitFor } from './mapScale';
import { ensureWorkerUrl } from './workerUrl';

const PUJ = [-68.3634, 18.5674];

// Web Mercator with 512 px tiles, as MapLibre draws it: the metres one pixel covers at a latitude and zoom.
const metresPerPixel = (lat, zoom) => (2 * Math.PI * EARTH_RADIUS_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);

// MapLibre 6.16's own ScaleControl, on a map that answers only what the control reads: a span of `metres` across its
// 100 px at the middle, and the words of the screen.
function scaleLabel(unit, metres, controls) {
  const words = { 'ScaleControl.NauticalMiles': controls.nauticalMiles, 'ScaleControl.Meters': controls.metres,
    'ScaleControl.Kilometers': controls.kilometres };
  const host = document.createElement('div');
  const at = x => ({ x, distanceTo: other => Math.abs(other.x - x) * (metres / SCALE_SPAN_PX) });
  const map = {
    _camera: { transform: { width: 1440, height: 900 } },
    getContainer: () => host,
    unproject: ([x]) => at(x),
    project: point => ({ x: point.x }),
    _getUIString: key => words[key],
    on() {},
    off() {},
  };
  const control = new ScaleControl({ unit });
  const element = control.onAdd(map);
  return element.textContent.replace(/ /g, ' ');
}

describe('the unit of the map scale (SEG-10, 2026-11-29)', () => {
  it('is metric below 0.1 NM and nautical from there up, and keeps the unit there is for a span that is no number', () => {
    expect(SCALE_METRIC_BELOW_M).toBe(185.2);
    expect(scaleUnitFor(185.1)).toBe('metric');
    expect(scaleUnitFor(185.2)).toBe('nautical');
    expect(scaleUnitFor(0)).toBe('metric');
    expect(scaleUnitFor(40000)).toBe('nautical');
    for (const span of [Number.NaN, Infinity, null, undefined]) expect(scaleUnitFor(span)).toBeNull();
  });

  it('measures the 100 px MapLibre measures at the middle of the canvas', () => {
    const { module, state } = createFakeMapLibre();
    ensureWorkerUrl(module);
    const host = document.createElement('div');
    const map = new module.Map({ container: host, center: PUJ, zoom: 18 });
    expect(scaleSpanM(map) / (SCALE_SPAN_PX * metresPerPixel(PUJ[1], 18))).toBeCloseTo(1, 2);
    map.jumpTo({ zoom: 14 });
    expect(scaleSpanM(map) / (SCALE_SPAN_PX * metresPerPixel(PUJ[1], 14))).toBeCloseTo(1, 2);
    // The middle of the canvas, as MapLibre takes it.
    const left = map.unproject([state.size.width / 2 - 50, state.size.height / 2]);
    const right = map.unproject([state.size.width / 2 + 50, state.size.height / 2]);
    expect(scaleSpanM(map)).toBeCloseTo(haversineM([left.lng, left.lat], [right.lng, right.lat]), 6);
  });

  it('has no span for a map without size or whose middle is off the map', () => {
    const sized = (width, height, unproject = () => ({ lng: 0, lat: 0 })) => ({
      getCanvas: () => ({ clientWidth: width, clientHeight: height }), unproject,
    });
    expect(scaleSpanM(sized(0, 900))).toBeNull();
    expect(scaleSpanM(sized(1440, 0))).toBeNull();
    expect(scaleSpanM(sized(1440, 900, () => null))).toBeNull();
    expect(scaleSpanM(sized(1440, 900, () => { throw new Error('off the map'); }))).toBeNull();
  });

  it('reads «100 m», «50 m», «0.1 NM» and «0.2 NM» with the words of both languages', () => {
    for (const language of ['es', 'en']) {
      const { controls } = mapMessages[language];
      const read = metres => scaleLabel(scaleUnitFor(metres), metres, controls);
      // 0.09 NM is metric and rounds to 100 m; 0.12 NM is nautical and rounds to 0.1 NM.
      expect(read(0.09 * 1852)).toBe('100 m');
      expect(read(60)).toBe('50 m');
      expect(read(0.12 * 1852)).toBe('0.1 NM');
      expect(read(0.22 * 1852)).toBe('0.2 NM');
    }
  });
});
