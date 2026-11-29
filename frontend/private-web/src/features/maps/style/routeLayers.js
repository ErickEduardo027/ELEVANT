import region from '../airport/data/region.context.json';
import { PUJ_ARP } from '../core/cameraPresets';
import { FONT_STACKS } from './basemapLayers';
import { yieldsToTags } from './labelPriority';
import { mapColorsFor } from './mapColors';

// «Rutas desde Punta Cana» (ADR-0043, note of 15 November 2026): the daily routes AeroDataBox reports from the station's
// airport, drawn in the Región view as great-circle lines from PUJ to each destination, thin and faint (owner decision
// of 2026-11-28), with the label «YYZ · 6/día» of the route under the pointer or of the chosen flight. A reference layer of the «Referencias» group, under the airfield and the
// traffic, hidden from the derived `airfield` threshold on like the region's airports. The destination's position is the
// one the answer gives, else the region's airports (airport/data/region.context.json); one without either is left out.
// The data comes from the console's read (aviation-reference/useAirportRoutes.js) through OccMap's `overlayData`. Pure.

export const ROUTES_SOURCE = 'occ-routes';
export const ROUTES_GROUP = 'reference.routes';
/** Points of each great-circle line: smooth at the Región zoom, small for the source. */
const ARC_POINTS = 48;
/** The most routes drawn: the most frequent ones. */
export const MAX_DRAWN_ROUTES = 40;

const RADIANS = Math.PI / 180;

/** The points of the great circle from `from` to `to` ([lng, lat] each), `points` of them, ends included. */
export function greatCircle(from, to, points = ARC_POINTS) {
  const [lon1, lat1] = from.map(value => value * RADIANS);
  const [lon2, lat2] = to.map(value => value * RADIANS);
  const distance = 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2));
  if (!(distance > 1e-9)) return [[...from], [...to]];
  const line = [];
  for (let index = 0; index < points; index += 1) {
    const f = index / (points - 1);
    const a = Math.sin((1 - f) * distance) / Math.sin(distance);
    const b = Math.sin(f * distance) / Math.sin(distance);
    const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2);
    const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2);
    const z = a * Math.sin(lat1) + b * Math.sin(lat2);
    line.push([Math.round(Math.atan2(y, x) / RADIANS * 1e5) / 1e5,
      Math.round(Math.atan2(z, Math.sqrt(x * x + y * y)) / RADIANS * 1e5) / 1e5]);
  }
  return line;
}

const REGION_POSITIONS = new Map((region.airports ?? []).flatMap(airport => {
  if (!Array.isArray(airport?.p)) return [];
  return [airport.icao, airport.iata, airport.ident].filter(code => typeof code === 'string' && code !== '')
    .map(code => [code.toUpperCase(), airport.p]);
}));

const finite = value => typeof value === 'number' && Number.isFinite(value);

/** Where a route ends: the answer's position, else the region's airport with its ICAO or IATA code; null otherwise. */
export function routeDestination(route) {
  if (finite(route?.latitude) && finite(route?.longitude)) return [route.longitude, route.latitude];
  for (const code of [route?.destinationIcao, route?.destinationIata]) {
    const position = typeof code === 'string' ? REGION_POSITIONS.get(code.toUpperCase()) : null;
    if (position) return [...position];
  }
  return null;
}

/** «6», «3,5»: the daily flights as the label says them, one decimal at most. */
export function dailyFlightsText(flights, locale = 'es') {
  return Number(flights).toLocaleString(locale, { maximumFractionDigits: 1 });
}

/**
 * The FeatureCollection of the routes for ROUTES_SOURCE: one LineString per route with a position, from `origin` (PUJ's
 * reference point by default), most frequent first, with `flights` (the daily average) and `label` («YYZ · 6/día»,
 * `perDay` the suffix of the language).
 */
export function routeFeatures(routes, { origin = PUJ_ARP, locale = 'es', perDay = '/día' } = {}) {
  const list = Array.isArray(routes) ? routes : [];
  const features = [];
  for (const route of [...list].sort((left, right) => (right?.averageDailyFlights ?? 0) - (left?.averageDailyFlights ?? 0))) {
    if (features.length >= MAX_DRAWN_ROUTES) break;
    const end = routeDestination(route);
    if (!end || !finite(route?.averageDailyFlights) || route.averageDailyFlights <= 0) continue;
    const code = route.destinationIata ?? route.destinationIcao ?? route.name;
    features.push({
      type: 'Feature',
      properties: { kind: 'route', code, name: route.name, flights: route.averageDailyFlights,
        label: `${code} · ${dailyFlightsText(route.averageDailyFlights, locale)}${perDay}` },
      geometry: { type: 'LineString', coordinates: greatCircle(origin, end) },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** The layers of the routes: the thin line of every route, the line of those shown, and their labels. */
export const ROUTE_LINE_LAYER_ID = 'occ-routes-line';
export const ROUTE_SHOWN_LAYER_ID = 'occ-routes-line-shown';
export const ROUTE_LABEL_LAYER_ID = 'occ-routes-label';
/** The layers whose filter names the routes shown (routeShownFilter). */
export const ROUTE_SHOWN_LAYER_IDS = Object.freeze([ROUTE_SHOWN_LAYER_ID, ROUTE_LABEL_LAYER_ID]);
/** The opacity of a route's line when nothing shows it, and when the pointer or the chosen flight does. */
export const ROUTE_LINE_OPACITY = Object.freeze({ quiet: 0.32, shown: 0.9 });

const upperCodes = codes => [...new Set((Array.isArray(codes) ? codes : [])
  .filter(code => typeof code === 'string' && code.trim() !== '').map(code => code.trim().toUpperCase()))].sort();

/**
 * The filter of the layers of the routes shown (ROUTE_SHOWN_LAYER_IDS): the routes whose `code` is one of `codes` (the
 * route under the pointer, the counterpart of the chosen flight), none for none.
 */
export function routeShownFilter(codes = []) {
  return ['in', ['upcase', ['to-string', ['get', 'code']]], ['literal', upperCodes(codes)]];
}

/**
 * The codes of the routes to show (owner decision of 2026-11-28, PAN-04): the route under the pointer (`hovered`, its
 * feature's `code`) and the airport the chosen flight comes from or goes to (`flight.counterpart`: IATA and ICAO), sorted
 * and without repeats, so equal lists compare equal.
 */
export function shownRouteCodes({ hovered = null, flight = null } = {}) {
  return upperCodes([hovered, flight?.counterpart?.iataCode, flight?.counterpart?.icaoCode]);
}

/**
 * The overlay of the routes for buildOccStyle (OccMap's `overlays`), in the `reference` slot and the «Rutas desde Punta
 * Cana» group. Owner decision of 2026-11-28 (QA PAN-04: 40 coral lines with their labels buried the traffic and the
 * weather of Región): every route a thin, faint line, a little wider for more daily flights, with no label; the route
 * under the pointer and the chosen flight's (routeShownFilter, which OccMap sets) drawn over it bright, its label «YYZ ·
 * 6/día» along it. The source is keyed by `code`, so the label gives way to the tags of the traffic.
 */
export function routesOverlay({ theme = 'dark' } = {}) {
  const { routes: colours } = mapColorsFor(theme);
  const metadata = { 'occ:group': ROUTES_GROUP, 'occ:maxThreshold': 'airfield' };
  const width = (add = 0) => ['interpolate', ['linear'], ['get', 'flights'], 1, 0.6 + add, 6, 1 + add, 12, 1.4 + add];
  const shown = routeShownFilter();
  return {
    sources: { [ROUTES_SOURCE]: { type: 'geojson', promoteId: 'code' } },
    layers: [
      {
        slot: 'reference',
        id: ROUTE_LINE_LAYER_ID,
        type: 'line',
        source: ROUTES_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': colours.line, 'line-opacity': ROUTE_LINE_OPACITY.quiet, 'line-width': width() },
        metadata,
      },
      {
        slot: 'reference',
        id: ROUTE_SHOWN_LAYER_ID,
        type: 'line',
        source: ROUTES_SOURCE,
        filter: shown,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': colours.line, 'line-opacity': ROUTE_LINE_OPACITY.shown, 'line-width': width(0.8) },
        metadata,
      },
      {
        slot: 'reference',
        id: ROUTE_LABEL_LAYER_ID,
        type: 'symbol',
        source: ROUTES_SOURCE,
        filter: shown,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['get', 'label'],
          'text-font': [...FONT_STACKS.bold],
          'text-size': 11,
          'symbol-sort-key': ['-', 0, ['get', 'flights']],
          'text-max-angle': 30,
        },
        paint: {
          'text-color': colours.label, 'text-halo-color': colours.halo, 'text-halo-width': 1.5,
          'text-opacity': yieldsToTags(),
        },
        metadata,
      },
    ],
  };
}
