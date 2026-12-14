import { occColor } from '../../occ-ui/occPalette';
import { TAGS } from '../../occ-ui/statusVocabulary';
import { yieldsToTags } from '../style/labelPriority';
import { altitudeColourExpression, mapColorsFor } from '../style/mapColors';
import { FONT_STACKS } from '../style/occStyle';
import {
  DEMO_PLATE_CENTRE_PX, DEMO_PLATE_IMAGE, ESTIMATED_RING_IMAGE, ROUTE_MARK_IMAGE, TAG_GLYPHS,
} from '../style/trafficImages';
import { ROUTE_SOURCE, TRAFFIC_SOURCE, TRAILS_SOURCE } from './trafficFeatures';

// The traffic of the OCC maps as one overlay for buildOccStyle (design E1, contracts 2.4), fed by OccMap: the aircraft
// (traffic/trafficFeatures.js) with updateData, their trails (traffic/trailStore.js) and the chosen flight's route
// with setData. Every aircraft is coloured by its altitude (owner request of 2026-11-15, style/mapColors.js: orange near
// the ground to violet at 40 000 ft, light grey on the ground, ui/AltitudeLegend.jsx explains it); only the chosen
// aircraft is cyan, with its ring. Estimated, stale and demo are told by a dashed ring, an age, a dimmed symbol and a
// striped plate, never by colour alone. Pure.
//
// Layers bottom to top. In the `routes` slot the chosen flight's route (PR M6, traffic/routeFeatures.js), in the
// selection's cyan and told apart by its line, never by a hue: flown as observed (solid), flown as estimated (thin and
// faint, «Trayecto estimado»), still to fly (dashed, static: only aircraft move) and its marked points (small rings, an
// apron hold with its words, «Posición por asignar», and a stand the API only suggests with «Posición sugerida»). In the
// `traffic` slot: the trails of other traffic (off until «Estelas de todo el tráfico»), the live trails fading toward
// their tail, the estimated ones dashed; other traffic on the ground (from the airfield threshold up) and in the air,
// each icon with its tag in one symbol; the tags of all other traffic (off until «Etiquetas de todo el tráfico»); the
// ELEVANT flights, the estimated ring, their tags and the «Demo» plate. In the `selection` slot the chosen aircraft's
// ring and the aircraft again, in cyan: both read its own feature, so they move with it in the same write, and the
// selection source (style/selectionLayers.js) keeps the stands and the flights a screen places itself.
// Placement: MapLibre places the layers from the top down and boxes a rotated icon with its whole image, so a tag must
// never meet its own icon in the collision index. Other traffic shares one symbol for its icon and its tag (the tag then
// ignores its own icon and draws above the icons of its layer). The tags of all other traffic sit above those icons, so
// they are placed before them: they keep off the ELEVANT symbols and off each other, never off their own aircraft. The
// ELEVANT tags carry images in their text, and MapLibre does not draw a layer's icons next to text with images, so they
// have a layer of their own above the icons: placed before them, they keep off the plates only, and they draw above
// every aircraft.

/** The layers-menu groups of the traffic (layers menu, PR M5 step c). */
export const TRAFFIC_GROUPS = Object.freeze({
  aviam: 'traffic.aviam', other: 'traffic.other', labels: 'traffic.labels', trails: 'traffic.trails', route: 'route',
});

const get = key => ['get', key];
// A flag of the features (trafficFeatures.js): true, or anything else as false.
const is = key => ['==', get(key), true];
const isNot = key => ['!=', get(key), true];
// Close up (M4): every aircraft but the followed (chosen) one.
const NOT_SELECTED = isNot('selected');
const AVIAM = ['==', get('kind'), 'aviam'];
const OTHER = ['==', get('kind'), 'other'];
// An ELEVANT aircraft parked in the stand that shows it is the stand's (PR M6, design F4: one owner per aircraft): its
// symbol and tag give way to the stand's footprint or glyph; the chosen aircraft is drawn all the same. Its marks stay:
// an estimated position keeps its dashed ring and a demo flight its «Demo» plate over the stand (contracts 2.4, «Tags»:
// whatever is estimated or simulated carries its mark on screen).
const NOT_PARKED = isNot('parkedOnStand');
// An aircraft the 3D layer draws (PR M7, core/aircraft3d.js) leaves out its 2D silhouette, the chosen one's too; its tag,
// its rings and its «Demo» plate stay, so it keeps its words and marks over the model. PR M2: the same layer animates
// every aircraft (`animated`, its silhouette or its model each frame), and then draws its dashed ring, its «Demo» plate,
// its tag and the chosen one's ring too (aircraft/trafficLabels.js), so they move with it: none of its symbols is left
// here, and a pick of the traffic is the layer's (on the CPU), never queryRenderedFeatures'. These layers stay as the
// fallback while the layer does not animate (no WebGL2, the chunk loading or failed, no 2D canvas).
const NOT_3D = isNot('model3d');
const NOT_ANIMATED = isNot('animated');
const OTHER_ICON = ['case', is('model3d'), '', get('icon')];
// A stale position is dimmed to half; an aircraft fading out (PR M6: a cancelled demo, traffic that lost its signal)
// carries its own opacity, which multiplies it, so the icon, its ring, its tag and its plate fade together.
// M8: on Monitoreo, an AVIAM aircraft the board's filter leaves out is dimmed as well, by the feature state `outside`
// (OccMap's flightEmphasis), so a new filter writes no data.
export const OUTSIDE_FILTER_OPACITY = 0.3;
const OUTSIDE = ['case', ['boolean', ['feature-state', 'outside'], false], OUTSIDE_FILTER_OPACITY, 1];
const DIMMED = ['*', ['case', is('stale'), 0.5, 1], ['coalesce', get('opacity'), 1], OUTSIDE];
const FADED = ['coalesce', get('opacity'), 1];
const bold = () => ['literal', [...FONT_STACKS.bold]];

// An OCC colour with its alpha, for the fading trail: the token's own colour, never a new hue.
function withAlpha(token, alpha) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(occColor(token));
  if (!match) throw new RangeError(`The trail needs a #rrggbb token, not ${token}`);
  const [red, green, blue] = match.slice(1).map(hex => parseInt(hex, 16));
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

const iconLayout = (extra = {}) => ({
  'icon-image': get('icon'),
  'icon-size': get('scale'),
  'icon-rotate': get('trk'),
  'icon-rotation-alignment': 'map',
  'icon-pitch-alignment': 'map',
  'icon-allow-overlap': true,
  // In the collision index, so the tags of other aircraft keep off it.
  'icon-ignore-placement': false,
  'icon-padding': 0,
  ...extra,
});

const iconPaint = (colour, haloWidth, halo = occColor('nav')) => ({
  'icon-color': colour,
  'icon-halo-color': halo,
  'icon-halo-width': haloWidth,
  'icon-opacity': DIMMED,
});

/**
 * Beside the aircraft, wherever it fits best, clear of its silhouette: right first, then left, below, above (MapLibre's
 * text anchors: `left` puts the tag's left edge at the aircraft, so the tag stands to its right).
 */
export const TAG_ANCHORS = Object.freeze(['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left',
  'bottom-right']);

/**
 * How a tag is written (the GeoJSON tags and the animated layer's, aircraft/labelAtlas.js): the text size and colour
 * token of an ELEVANT tag and of other traffic's, the line height and the second line's scale (ems), the halo's width
 * in pixels and the gap past the silhouette's half size (`radius`) in ems.
 */
export const TAG_STYLE = Object.freeze({
  aviam: Object.freeze({ size: 12, color: 'text' }),
  other: Object.freeze({ size: 11, color: 'muted' }),
  lineHeight: 1.15,
  secondLineScale: 0.9,
  haloPx: 1.5,
  radialOffsetEm: 0.4,
});

// The second line of every tag: type, altitude (GND on the ground) and knots.
const SECOND_LINE = ['\n', {}, get('tag2'), { 'font-scale': TAG_STYLE.secondLineScale }];
// «est.» or the age of a stale position, muted, after the name.
const SUFFIX = [['case', ['==', get('suffix'), ''], '', ['concat', ' ', get('suffix')]], { 'text-color': occColor('muted') }];

/** The tag of an ELEVANT flight: its arrival or departure glyph, its number, and the stand an arrival goes to. */
function aviamTag({ stand }) {
  return [
    'format',
    ['image', ['case', ['==', get('dir'), 'dep'], TAG_GLYPHS.departure, TAG_GLYPHS.arrival]], { 'vertical-align': 'center' },
    ' ', {},
    get('tag1'), { 'text-font': bold() },
    ...SUFFIX,
    ...SECOND_LINE,
    ...(stand ? ['  ', {}, ['image', TAG_GLYPHS.stand], { 'vertical-align': 'center' }, ' ', {}, get('tagStand'),
      { 'text-font': bold() }] : []),
  ];
}

/** The tag of other traffic: its callsign (or registration, or address) and the same second line. */
const OTHER_TAG = ['format', get('tag1'), { 'text-font': bold() }, ...SUFFIX, ...SECOND_LINE];
// No tag: the symbol is its icon alone.
const NO_TAG = ['format', '', {}];

// The zoom from which the ELEVANT tags are always drawn, overlapping if need be (CN-29): below it they declutter.
export const TAG_DECLUTTER_UNTIL_ZOOM = 15;

const tagLayout = (size, extra = {}) => ({
  'text-size': size,
  'text-font': [...FONT_STACKS.regular],
  'text-variable-anchor': [...TAG_ANCHORS],
  'text-radial-offset': ['+', ['/', get('radius'), size], TAG_STYLE.radialOffsetEm],
  'text-justify': 'auto',
  'text-line-height': TAG_STYLE.lineHeight,
  'text-max-width': 24,
  'text-rotation-alignment': 'viewport',
  'text-pitch-alignment': 'viewport',
  ...extra,
});

// Other traffic: its icon, and its tag while it is chosen or under the pointer, placed after the rest of its layer so
// it keeps off the icons around it and draws above them.
const otherLayout = () => ({
  ...iconLayout({ 'icon-image': OTHER_ICON }),
  ...tagLayout(TAG_STYLE.other.size, {
    'text-field': ['case', is('forceTag'), OTHER_TAG, NO_TAG],
    'text-allow-overlap': true,
    'symbol-sort-key': ['case', is('forceTag'), 1, 0],
  }),
});

const tagPaint = colour => ({
  'text-color': colour,
  'text-halo-color': occColor('nav'),
  'text-halo-width': TAG_STYLE.haloPx,
  'text-opacity': DIMMED,
});

// The «Demo» plate under the aircraft: its centre below the silhouette, further for larger ones (`radius`).
const PLATE_CENTRE_PX = DEMO_PLATE_CENTRE_PX;
const PLATE_TEXT_SIZE = 11;
const plateOffset = toUnit => ['step', get('radius'), ['literal', [0, toUnit(PLATE_CENTRE_PX[0][1])]],
  ...PLATE_CENTRE_PX.slice(1).flatMap(([radius, centre]) => [radius, ['literal', [0, toUnit(centre)]]])];
const ems = pixels => Math.round((pixels / PLATE_TEXT_SIZE) * 1000) / 1000;

const ACCENT = occColor('accent');
// Every aircraft but the chosen one in the colour of its altitude, edged by the halo of the theme (style/mapColors.js).
const altitudePaint = (theme, haloWidth) => iconPaint(altitudeColourExpression(theme), haloWidth,
  mapColorsFor(theme).altitude.halo);
/**
 * The ring of the chosen aircraft: the selection's own ring (style/selectionLayers.js: occ-selection-ring), 2 px of
 * cyan clear of the silhouette; the animated layer draws the same (aircraft/labelAtlas.js).
 */
export const SELECTED_RING = Object.freeze({ radiusPx: 18, widthPx: 2 });

/** How the parts of the chosen flight's route are drawn (design E5): width in px, opacity, dashes. */
export const ROUTE_STYLE = Object.freeze({
  flownObserved: Object.freeze({ width: 2.5, opacity: 1 }),
  flownEstimated: Object.freeze({ width: 1.5, opacity: 0.55 }),
  remaining: Object.freeze({ width: 1.5, opacity: 1, dash: Object.freeze([2, 2]) }),
});

// One line layer per part of the route, filtered by its `part`.
function routeLine(id, part) {
  const { width, opacity, dash } = ROUTE_STYLE[part];
  return {
    slot: 'routes',
    id,
    type: 'line',
    source: ROUTE_SOURCE,
    filter: ['==', get('part'), part],
    layout: dash ? { 'line-join': 'round' } : { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ACCENT,
      'line-width': width,
      ...(opacity === 1 ? {} : { 'line-opacity': opacity }),
      ...(dash ? { 'line-dasharray': [...dash] } : {}),
    },
    metadata: { 'occ:group': TRAFFIC_GROUPS.route },
  };
}

/** The ids of the route's layers, one per part of traffic/routeFeatures.js's ROUTE_PARTS. */
/**
 * Where the words «Posición sugerida» may sit around the ring of a stand the API only suggests, in MapLibre's
 * `text-variable-anchor-offset` pairs (anchor, offset in ems), tried in turn: below the stand's code, above it, right of
 * it, left of it. The code (stands/standLayers.js: 12 px, centred on the same point) reaches about 0.65 em above and
 * below the point and, for four characters, about 1.3 em to either side; 1.4 and 2.2 em clear it with the padding of both.
 */
export const SUGGESTED_STAND_WORDS_PLACES = Object.freeze([
  'top', [0, 1.4], 'bottom', [0, -1.4], 'left', [2.2, 0], 'right', [-2.2, 0],
]);

export const ROUTE_LAYER_IDS = Object.freeze({
  flownObserved: 'occ-route-flown',
  flownEstimated: 'occ-route-flown-estimated',
  remaining: 'occ-route-remaining',
  mark: 'occ-route-marks',
});

/**
 * The globe of Monitoreo (QA of Monitoreo, 2026-11-28, MON-04): below this zoom («0 Mundo», the world in sight) the
 * station's traffic crowded over the Dominican Republic and hid it, its airports and PUJ. There other traffic is a small
 * dot in the colour of its altitude, without a tag (occ-traffic-other-world, «Otro tráfico (punto a escala mundial)» in
 * the legend), the ELEVANT aircraft and their rings shrink toward 60 % by zoom 2 and their tags keep one line (glyph,
 * number and «est.»). Style only: the same features, no new writes (CN-18 and CN-19 unchanged), and from this zoom on
 * every layer is as before.
 */
export const WORLD_TRAFFIC_ZOOM = 4;
const WORLD_SHRINK = Object.freeze({ zoom: 2, factor: 0.6 });
const WORLD_DOT = Object.freeze({ radiusPx: 2, haloPx: 1 });
/** The layer of the dots of other traffic at world scale (the globe only, below WORLD_TRAFFIC_ZOOM). */
export const WORLD_TRAFFIC_LAYER_ID = 'occ-traffic-other-world';

// An icon's size: on the globe it shrinks from WORLD_TRAFFIC_ZOOM to WORLD_SHRINK.factor at WORLD_SHRINK.zoom.
const iconSize = world => (world
  ? ['interpolate', ['linear'], ['zoom'], WORLD_SHRINK.zoom, ['*', WORLD_SHRINK.factor, get('scale')], WORLD_TRAFFIC_ZOOM,
    get('scale')]
  : get('scale'));

// The tag of an ELEVANT flight at world scale: its glyph, its number and «est.» on one line.
const AVIAM_WORLD_TAG = ['format',
  ['image', ['case', ['==', get('dir'), 'dep'], TAG_GLYPHS.departure, TAG_GLYPHS.arrival]], { 'vertical-align': 'center' },
  ' ', {}, get('tag1'), { 'text-font': bold() }, ...SUFFIX];

/**
 * The overlay of the traffic for buildOccStyle, in the colours of `theme`; its three sources start empty. `world` (the
 * globe of Monitoreo): below WORLD_TRAFFIC_ZOOM other traffic is a dot without tags and the ELEVANT symbols shrink, their
 * tags on one line.
 */
export function trafficOverlay({ theme = 'dark', world = false } = {}) {
  const aviamTagField = ['case', ['!=', get('tagStand'), ''], aviamTag({ stand: true }), aviamTag({ stand: false })];
  const fromWorldZoom = world ? { minzoom: WORLD_TRAFFIC_ZOOM } : {};
  return {
    sources: {
      [TRAFFIC_SOURCE]: { type: 'geojson', promoteId: 'id' },
      [TRAILS_SOURCE]: { type: 'geojson', lineMetrics: true },
      // Keyed by `id` (kinematics/flightRoute.js: <flightKey>:<part>:<n>, <flightKey>:mark:<mark>): the words of an apron
      // hold («Posición por asignar») or of a stand only suggested («Posición sugerida») give way to the tags of the
      // traffic (style/labelPriority.js, QA of 2026-11-29, PAN-03), read by their feature id. A stable id, never
      // generateId's index: the route is rewritten every frame and for every chosen flight, and a state kept by index
      // would land on another feature (review of 1 December 2026).
      [ROUTE_SOURCE]: { type: 'geojson', promoteId: 'id' },
    },
    layers: [
      // What it flew estimated, under what it flew observed, under what it still has to fly.
      routeLine(ROUTE_LAYER_IDS.flownEstimated, 'flownEstimated'),
      routeLine(ROUTE_LAYER_IDS.flownObserved, 'flownObserved'),
      routeLine(ROUTE_LAYER_IDS.remaining, 'remaining'),
      {
        slot: 'routes',
        id: ROUTE_LAYER_IDS.mark,
        type: 'symbol',
        source: ROUTE_SOURCE,
        filter: ['==', get('part'), 'mark'],
        layout: {
          'icon-image': ROUTE_MARK_IMAGE,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-pitch-alignment': 'map',
          // Only an apron hold («Posición por asignar») and a stand the API only suggests for a flight nobody imported
          // («Posición sugerida», 12 December 2026) have words, beside their ring.
          'text-field': ['coalesce', get('label'), ''],
          'text-font': [...FONT_STACKS.bold],
          'text-size': 12,
          // An apron hold's words sit right of its ring, as they always did. A suggested stand's ring sits on the stand's
          // centre, where 'occ-stand-labels' (a higher slot, placed first) draws the stand's code: there, beside the ring
          // like the hold's, they fell on the code and, being optional, were dropped wherever the stand codes are drawn
          // (review of 13 December 2026). Off the code instead: below it, else above, else beside it, whichever is free.
          'text-variable-anchor-offset': ['case', ['==', get('labelKey'), 'suggestedStand'],
            ['literal', [...SUGGESTED_STAND_WORDS_PLACES]], ['literal', ['left', [0.8, 0]]]],
          'text-optional': true,
          'text-rotation-alignment': 'viewport',
          'text-pitch-alignment': 'viewport',
        },
        paint: {
          'icon-color': ACCENT,
          'icon-halo-color': occColor('nav'),
          'icon-halo-width': 1.5,
          'text-color': ACCENT,
          'text-halo-color': occColor('nav'),
          'text-halo-width': 1.5,
          'text-opacity': yieldsToTags(),
        },
        metadata: { 'occ:group': TRAFFIC_GROUPS.route },
      },
      {
        slot: 'traffic',
        id: 'occ-trails-other',
        type: 'line',
        source: TRAILS_SOURCE,
        filter: ['all', OTHER, isNot('selected'), ['!=', get('quality'), 'estimated']],
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        // CN-29: fainter while another aircraft is chosen (only shown when the layers menu asks for every trail).
        paint: { 'line-color': occColor('faint'), 'line-width': 1, 'line-opacity': ['*', ['case', is('dimmed'), 0.4, 1],
          ['case', ['==', get('quality'), 'stale'], 0.3, 0.6]] },
        metadata: { 'occ:group': TRAFFIC_GROUPS.trails },
      },
      {
        slot: 'traffic',
        id: 'occ-trails-live',
        type: 'line',
        source: TRAILS_SOURCE,
        // CN-29: while an aircraft is chosen, the other ELEVANT trails give way to its route.
        filter: ['all', ['any', AVIAM, is('selected')], isNot('dimmed'), ['!=', get('quality'), 'estimated']],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': 2,
          // The line runs from its oldest point to its newest: the tail fades out.
          'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, withAlpha('--occ-text', 0), 0.6,
            withAlpha('--occ-text', 0.45), 1, withAlpha('--occ-text', 0.9)],
          'line-opacity': ['case', ['==', get('quality'), 'stale'], 0.5, 1],
        },
        // Close up (M4 with the integration fix) the followed aircraft's own trail goes: its bright head sat on the
        // model's tail.
        metadata: { 'occ:group': TRAFFIC_GROUPS.aviam, 'occ:closeUpFilter': NOT_SELECTED },
      },
      {
        slot: 'traffic',
        id: 'occ-trails-estimated',
        type: 'line',
        source: TRAILS_SOURCE,
        filter: ['all', ['==', get('quality'), 'estimated'], isNot('dimmed')],
        layout: { 'line-join': 'round' },
        paint: { 'line-color': occColor('muted'), 'line-width': 1.5, 'line-dasharray': [2, 2] },
        metadata: { 'occ:group': TRAFFIC_GROUPS.aviam },
      },
      {
        slot: 'traffic',
        id: 'occ-traffic-other-ground',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', OTHER, is('ground'), NOT_ANIMATED],
        layout: otherLayout(),
        paint: { ...altitudePaint(theme, 1), ...tagPaint(occColor('muted')) },
        metadata: { 'occ:group': TRAFFIC_GROUPS.other, 'occ:pick': 'aircraft', 'occ:pickId': 'hex',
          'occ:minThreshold': 'airfield' },
      },
      {
        slot: 'traffic',
        id: 'occ-traffic-other',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', OTHER, isNot('ground'), NOT_ANIMATED],
        ...fromWorldZoom,
        layout: otherLayout(),
        paint: { ...altitudePaint(theme, 1), ...tagPaint(occColor('muted')) },
        metadata: { 'occ:group': TRAFFIC_GROUPS.other, 'occ:pick': 'aircraft', 'occ:pickId': 'hex' },
      },
      // MON-04: the same aircraft at world scale, a dot in the colour of its altitude, picked as its icon is.
      ...(world ? [{
        slot: 'traffic',
        id: WORLD_TRAFFIC_LAYER_ID,
        type: 'circle',
        source: TRAFFIC_SOURCE,
        filter: ['all', OTHER, isNot('ground'), NOT_ANIMATED],
        maxzoom: WORLD_TRAFFIC_ZOOM,
        paint: {
          'circle-radius': WORLD_DOT.radiusPx,
          'circle-color': altitudeColourExpression(theme),
          'circle-stroke-color': mapColorsFor(theme).altitude.halo,
          'circle-stroke-width': WORLD_DOT.haloPx,
          'circle-opacity': DIMMED,
          'circle-stroke-opacity': DIMMED,
        },
        metadata: { 'occ:group': TRAFFIC_GROUPS.other, 'occ:pick': 'aircraft', 'occ:pickId': 'hex' },
      }] : []),
      // Above the icons of other traffic, so MapLibre places these tags before them: a tag keeps off the ELEVANT
      // symbols and off the other tags, never off its own aircraft.
      {
        slot: 'traffic',
        id: 'occ-traffic-tags-other',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', OTHER, isNot('forceTag'), NOT_ANIMATED],
        ...fromWorldZoom,
        layout: tagLayout(TAG_STYLE.other.size, { visibility: 'none', 'text-field': OTHER_TAG, 'text-allow-overlap': false }),
        paint: tagPaint(occColor('muted')),
        // M4: hidden close up (core/mapEngine.js: setCloseUp).
        metadata: { 'occ:group': TRAFFIC_GROUPS.labels, 'occ:closeUp': 'hide' },
      },
      {
        slot: 'traffic',
        id: 'occ-traffic-aviam',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', AVIAM, NOT_PARKED, NOT_3D],
        layout: iconLayout({ 'icon-size': iconSize(world) }),
        paint: altitudePaint(theme, 1.5),
        metadata: { 'occ:group': TRAFFIC_GROUPS.aviam, 'occ:pick': 'flight', 'occ:pickId': 'flightKey' },
      },
      {
        slot: 'traffic',
        id: 'occ-traffic-estimated-ring',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', is('estimated'), NOT_ANIMATED],
        layout: {
          'icon-image': ESTIMATED_RING_IMAGE,
          'icon-size': iconSize(world),
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-color': occColor('muted'), 'icon-halo-color': occColor('nav'), 'icon-halo-width': 1, 'icon-opacity': FADED,
        },
        // Close up, not round the followed aircraft (its model is there to see).
        metadata: { 'occ:group': TRAFFIC_GROUPS.aviam, 'occ:closeUpFilter': NOT_SELECTED },
      },
      {
        slot: 'traffic',
        id: 'occ-traffic-tags',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', AVIAM, NOT_PARKED, NOT_ANIMATED],
        layout: tagLayout(TAG_STYLE.aviam.size, {
          // MON-04: on the globe, one line below WORLD_TRAFFIC_ZOOM.
          'text-field': world ? ['step', ['zoom'], AVIAM_WORLD_TAG, WORLD_TRAFFIC_ZOOM, aviamTagField] : aviamTagField,
          // CN-29: below the ramp's zoom (the approach and the airfield, where the aircraft at the terminals crowd
          // together) a tag gives way where it would cover another: the chosen aircraft's first, then those in the air,
          // then those on the ground. From the ramp's zoom on, always on: where no anchor is free, over what is there,
          // the chosen one on top.
          'text-overlap': ['step', ['zoom'], 'never', TAG_DECLUTTER_UNTIL_ZOOM, 'always'],
          'symbol-sort-key': ['step', ['zoom'], ['case', is('selected'), 0, is('ground'), 2, 1],
            TAG_DECLUTTER_UNTIL_ZOOM, ['case', is('selected'), 1, 0]],
        }),
        paint: tagPaint(occColor('text')),
        // M4: close up the ELEVANT tags go (core/mapEngine.js: setCloseUp), the followed aircraft's too: it sat on the
        // model's tail, and «Seguir en 3D»'s panel names the aircraft.
        metadata: { 'occ:group': TRAFFIC_GROUPS.aviam, 'occ:closeUp': 'hide' },
      },
      {
        slot: 'traffic',
        id: 'occ-traffic-demo-plate',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', is('demo'), NOT_ANIMATED],
        layout: {
          'icon-image': DEMO_PLATE_IMAGE,
          'icon-anchor': 'center',
          'icon-offset': plateOffset(pixels => pixels),
          'icon-allow-overlap': true,
          'text-field': TAGS.demo.es,
          'text-font': [...FONT_STACKS.bold],
          'text-size': PLATE_TEXT_SIZE,
          'text-anchor': 'center',
          'text-offset': plateOffset(ems),
          'text-allow-overlap': true,
          'text-rotation-alignment': 'viewport',
        },
        paint: {
          'text-color': occColor('text'),
          'text-halo-color': occColor('panel-raised'),
          'text-halo-width': 1,
          'icon-opacity': DIMMED,
          'text-opacity': DIMMED,
        },
        metadata: { 'occ:group': TRAFFIC_GROUPS.aviam, 'occ:closeUpFilter': NOT_SELECTED },
      },
      {
        slot: 'selection',
        id: 'occ-traffic-selected-ring',
        type: 'circle',
        source: TRAFFIC_SOURCE,
        filter: ['all', is('selected'), NOT_ANIMATED],
        paint: {
          'circle-radius': SELECTED_RING.radiusPx,
          'circle-color': ACCENT,
          'circle-opacity': 0,
          'circle-stroke-width': SELECTED_RING.widthPx,
          'circle-stroke-color': ACCENT,
        },
        // Close up the ring of the followed aircraft goes: drawn at its point on the ground, it sat on the model.
        metadata: { 'occ:group': 'selection', 'occ:closeUp': 'hide' },
      },
      {
        slot: 'selection',
        id: 'occ-traffic-selected',
        type: 'symbol',
        source: TRAFFIC_SOURCE,
        filter: ['all', is('selected'), NOT_3D],
        layout: iconLayout({ 'icon-ignore-placement': true, 'icon-size': iconSize(world) }),
        paint: iconPaint(ACCENT, 1.5),
        metadata: { 'occ:group': 'selection' },
      },
    ],
  };
}

/** The ids of the traffic overlay's layers, in drawing order. */
export const TRAFFIC_LAYER_IDS = Object.freeze(trafficOverlay().layers.map(layer => layer.id));
