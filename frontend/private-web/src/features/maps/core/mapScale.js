import { METRES_PER_NM, haversineM } from '../airport/geo.js';

// The unit of the map's scale (SEG-10, 2026-11-29): nautical miles from 0.1 NM up, as the OCC reads distances in the
// air, and metres below (MapLibre's metric scale; its «km» comes only from 1 000 m, so it is there for completeness),
// where the close views of «Seguir en 3D» would otherwise read «0.001 NM». MapLibre rounds the span it measures to 1, 2, 3 or 5 of a power of
// ten, so a span of 0.09 NM reads «100 m» and one of 0.12 NM reads «0.1 NM».

/** Below this span, in metres, the scale is metric: 0.1 NM (185.2 m). */
export const SCALE_METRIC_BELOW_M = METRES_PER_NM / 10;
/** The width MapLibre's ScaleControl measures at the middle of the map (its default maxWidth), in pixels. */
export const SCALE_SPAN_PX = 100;

/** 'metric' below 0.1 NM, 'nautical' from there up, or null (keep the unit there is) for a span that is not a number. */
export function scaleUnitFor(maxMetres) {
  if (!Number.isFinite(maxMetres)) return null;
  return maxMetres < SCALE_METRIC_BELOW_M ? 'metric' : 'nautical';
}

/**
 * The span the scale measures, in metres: the same SCALE_SPAN_PX that MapLibre's ScaleControl measures across the
 * middle of the canvas, or null when the map has no size or the middle is not on the map.
 */
export function scaleSpanM(map) {
  try {
    const canvas = map.getCanvas();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!(width > 0) || !(height > 0)) return null;
    const y = height / 2;
    const left = map.unproject([width / 2 - SCALE_SPAN_PX / 2, y]);
    const right = map.unproject([width / 2 + SCALE_SPAN_PX / 2, y]);
    if (!left || !right) return null;
    const metres = haversineM([left.lng, left.lat], [right.lng, right.lat]);
    return Number.isFinite(metres) ? metres : null;
  } catch {
    return null;
  }
}
