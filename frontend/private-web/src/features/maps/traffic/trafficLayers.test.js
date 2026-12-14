import { Color, createPropertyExpression, featureFilter, latest, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import { occColor } from '../../occ-ui/occPalette';
import { ALTITUDE_STOPS_FT, MAP_COLORS, altitudeColour, altitudeColourExpression } from '../style/mapColors';
import { MAP_IMAGE_IDS, MAP_IMAGE_SHAPES } from '../style/mapImages';
import { SLOT_ORDER, buildOccStyle } from '../style/occStyle';
import { selectionOverlay } from '../style/selectionLayers';
import { createAirPicture, createEstimates, createMapFlights, TRAFFIC_NOON } from '../testing/trafficFixtures';
import { ROUTE_PARTS } from './routeFeatures';
import { buildSituation, toFlightsModel, toPictureModel } from './situationModel';
import { ROUTE_SOURCE, TRAFFIC_SOURCE, TRAILS_SOURCE, trafficFeatures } from './trafficFeatures';
import {
  OUTSIDE_FILTER_OPACITY, ROUTE_LAYER_IDS, ROUTE_STYLE, SUGGESTED_STAND_WORDS_PLACES, TAG_DECLUTTER_UNTIL_ZOOM, TRAFFIC_GROUPS,
  TRAFFIC_LAYER_IDS, WORLD_TRAFFIC_LAYER_ID, WORLD_TRAFFIC_ZOOM, trafficOverlay,
} from './trafficLayers';

const NOON = Date.parse(TRAFFIC_NOON);

function evaluate(layer, kind, name, properties, zoom = 10, featureState = undefined) {
  const spec = latest[`${kind}_${layer.type}`][name];
  const parsed = createPropertyExpression(layer[kind][name], `layers.${layer.id}.${kind}.${name}`, spec);
  if (parsed.result !== 'success') throw new Error(`${layer.id} ${name}: ${JSON.stringify(parsed.value)}`);
  return parsed.value.evaluate({ zoom }, { type: 1, properties }, featureState);
}

const accepts = (layer, properties) => featureFilter(layer.filter, `layers.${layer.id}.filter`)
  .filter({ zoom: 14 }, { type: 1, properties });
const layerOf = id => trafficOverlay().layers.find(layer => layer.id === id);
// One spelling for a colour, whether the style writes it (#rrggbb) or an expression answers it (a Color).
const hex = colour => (colour instanceof Color ? colour : Color.parse(colour)).toString();

// The features of the synthetic picture at noon (traffic/trafficFeatures.js), with the demo arrival estimated.
function noonFeatures(options) {
  const situation = buildSituation({ picture: toPictureModel(createAirPicture()), flights: toFlightsModel(createMapFlights()),
    nowMs: NOON, estimates: createEstimates() });
  return trafficFeatures(situation.aircraft, options).features.map(feature => feature.properties);
}

// Every image a layer names, from its icon-image and the images of its formatted text.
function imagesOf(layer) {
  const names = [];
  const visit = value => {
    if (!Array.isArray(value)) return;
    if (value[0] === 'image') {
      const name = value[1];
      if (typeof name === 'string') names.push(name);
      else if (Array.isArray(name) && name[0] === 'case') names.push(...name.filter(item => typeof item === 'string' && item.includes('-')));
    }
    value.forEach(visit);
  };
  const icon = layer.layout?.['icon-image'];
  if (typeof icon === 'string') names.push(icon);
  visit(layer.layout?.['text-field']);
  return names;
}

describe('traffic layers (design E1 and E3)', () => {
  it('MON-04: on the globe of Monitoreo other traffic is a dot and the ELEVANT symbols shrink below WORLD_TRAFFIC_ZOOM', () => {
    const world = trafficOverlay({ world: true });
    const of = id => world.layers.find(layer => layer.id === id);
    expect(validateStyleMin(buildOccStyle({ basemap: true, overlays: [world] }))).toEqual([]);
    // The dot: the same aircraft as the icon of other traffic, only below the zoom, picked as its icon is.
    const dot = of(WORLD_TRAFFIC_LAYER_ID);
    expect(dot).toMatchObject({ type: 'circle', source: TRAFFIC_SOURCE, maxzoom: WORLD_TRAFFIC_ZOOM, slot: 'traffic' });
    expect(dot.filter).toEqual(of('occ-traffic-other').filter);
    expect(dot.metadata).toEqual(of('occ-traffic-other').metadata);
    expect(dot.paint['circle-radius']).toBeLessThanOrEqual(3);
    expect(hex(evaluate(dot, 'paint', 'circle-color', { altFt: 35000 }, 2)))
      .toBe(hex(evaluate(of('occ-traffic-other'), 'paint', 'icon-color', { altFt: 35000 }, 2)));
    // Its icon and its optional tag start at the zoom; the order of the layers keeps the dot beside its icon.
    expect(of('occ-traffic-other').minzoom).toBe(WORLD_TRAFFIC_ZOOM);
    expect(of('occ-traffic-tags-other').minzoom).toBe(WORLD_TRAFFIC_ZOOM);
    const ids = world.layers.map(layer => layer.id);
    expect(ids.indexOf(WORLD_TRAFFIC_LAYER_ID)).toBe(ids.indexOf('occ-traffic-other') + 1);
    // The ELEVANT icon, its estimated ring and the chosen one shrink toward 60 % at zoom 2, and are as before from the zoom.
    for (const id of ['occ-traffic-aviam', 'occ-traffic-estimated-ring', 'occ-traffic-selected']) {
      expect(evaluate(of(id), 'layout', 'icon-size', { scale: 1.25 }, 2), id).toBeCloseTo(0.75);
      expect(evaluate(of(id), 'layout', 'icon-size', { scale: 1.25 }, WORLD_TRAFFIC_ZOOM), id).toBeCloseTo(1.25);
      expect(evaluate(of(id), 'layout', 'icon-size', { scale: 1.25 }, 10), id).toBeCloseTo(1.25);
    }
    // The ELEVANT tag: one line (glyph, number and «est.») below the zoom, the usual tag from it.
    const tags = of('occ-traffic-tags');
    const tag = { dir: 'arr', tag1: 'CM 123', tag2: 'B738', tagStand: '', suffix: 'est.' };
    const below = evaluate(tags, 'layout', 'text-field', tag, 2).toString();
    expect(below).toContain('CM 123');
    expect(below).not.toContain(String.fromCharCode(10));
    expect(below).not.toContain('B738');
    expect(evaluate(tags, 'layout', 'text-field', tag, WORLD_TRAFFIC_ZOOM).toString())
      .toBe(evaluate(layerOf('occ-traffic-tags'), 'layout', 'text-field', tag, WORLD_TRAFFIC_ZOOM).toString());
    // Without the world nothing changes: no dot, no zoom range, the same sizes.
    const flat = trafficOverlay();
    expect(flat.layers.map(layer => layer.id)).not.toContain(WORLD_TRAFFIC_LAYER_ID);
    expect(flat.layers.every(layer => layer.minzoom === undefined && layer.maxzoom === undefined)).toBe(true);
    expect(evaluate(layerOf('occ-traffic-aviam'), 'layout', 'icon-size', { scale: 1.25 }, 2)).toBeCloseTo(1.25);
    expect(TRAFFIC_LAYER_IDS).toEqual(flat.layers.map(layer => layer.id));
  });

  it('every layer names its slot and group and the style validates with validateStyleMin', () => {
    const overlay = trafficOverlay();
    expect(overlay.sources).toEqual({
      [TRAFFIC_SOURCE]: { type: 'geojson', promoteId: 'id' },
      [TRAILS_SOURCE]: { type: 'geojson', lineMetrics: true },
      [ROUTE_SOURCE]: { type: 'geojson', promoteId: 'id' },
    });
    for (const layer of overlay.layers) {
      expect(SLOT_ORDER, layer.id).toContain(layer.slot);
      expect(typeof layer.metadata['occ:group'], layer.id).toBe('string');
      expect([TRAFFIC_SOURCE, TRAILS_SOURCE, ROUTE_SOURCE], layer.id).toContain(layer.source);
    }
    for (const basemap of [false, true]) {
      const style = buildOccStyle({ basemap, overlays: [overlay] });
      expect(validateStyleMin(style), String(basemap)).toEqual([]);
      // The route under the stands' labels, the traffic above every other slot but the selection.
      const ids = style.layers.map(layer => layer.id);
      const slotOf = id => style.layers.find(layer => layer.id === id).metadata['occ:slot'];
      expect(TRAFFIC_LAYER_IDS.map(slotOf)).toEqual([
        'routes', 'routes', 'routes', 'routes', 'traffic', 'traffic', 'traffic', 'traffic', 'traffic', 'traffic',
        'traffic', 'traffic', 'traffic', 'traffic', 'selection', 'selection',
      ]);
      // MapLibre places from the top layer down: the plate, the ELEVANT tags (above every aircraft), the ELEVANT icons,
      // the optional tags of all other traffic (before their own icons, which they must never meet in the collision
      // index), then other traffic, whose icon and forced tag share a symbol.
      const order = id => ids.indexOf(id);
      expect(order('occ-traffic-other-ground')).toBeLessThan(order('occ-traffic-other'));
      expect(order('occ-traffic-other')).toBeLessThan(order('occ-traffic-tags-other'));
      expect(order('occ-traffic-tags-other')).toBeLessThan(order('occ-traffic-aviam'));
      expect(order('occ-traffic-aviam')).toBeLessThan(order('occ-traffic-tags'));
      expect(order('occ-traffic-tags')).toBeLessThan(order('occ-traffic-demo-plate'));
      expect(order('occ-trails-live')).toBeLessThan(order('occ-traffic-other-ground'));
      for (const id of ['occ-traffic-other', 'occ-traffic-other-ground']) {
        const { layout } = style.layers.find(layer => layer.id === id);
        // PR M7: a model draws the aircraft; its forced tag stays in the symbol (PR M2: an animated one is the layer's).
        expect(layout, id).toMatchObject({ 'icon-image': ['case', ['==', ['get', 'model3d'], true], '', ['get', 'icon']],
          'icon-allow-overlap': true, 'text-allow-overlap': true });
        expect(layout['text-field'], id).toBeDefined();
      }
      // The ELEVANT icons alone (MapLibre does not draw icons beside text with images), their tags apart.
      expect(style.layers.find(layer => layer.id === 'occ-traffic-aviam').layout['text-field']).toBeUndefined();
      expect(style.layers.find(layer => layer.id === 'occ-traffic-tags').layout['icon-image']).toBeUndefined();
    }
    // The groups of the layers menu, and what starts hidden: the labels and trails of all the traffic.
    const groupOf = id => layerOf(id).metadata['occ:group'];
    expect(['occ-traffic-aviam', 'occ-traffic-tags', 'occ-trails-live', 'occ-trails-estimated', 'occ-traffic-estimated-ring',
      'occ-traffic-demo-plate'].map(groupOf)).toEqual(Array(6).fill(TRAFFIC_GROUPS.aviam));
    expect(['occ-traffic-other', 'occ-traffic-other-ground'].map(groupOf)).toEqual([TRAFFIC_GROUPS.other, TRAFFIC_GROUPS.other]);
    expect([groupOf('occ-traffic-tags-other'), groupOf('occ-trails-other'), groupOf('occ-route-remaining')])
      .toEqual(['traffic.labels', 'traffic.trails', 'route']);
    expect(overlay.layers.filter(layer => layer.layout?.visibility === 'none').map(layer => layer.id))
      .toEqual(['occ-trails-other', 'occ-traffic-tags-other']);
    // What a click picks: an ELEVANT flight by its key, any other aircraft by its address.
    expect(layerOf('occ-traffic-aviam').metadata).toMatchObject({ 'occ:pick': 'flight', 'occ:pickId': 'flightKey' });
    expect(layerOf('occ-traffic-other').metadata).toMatchObject({ 'occ:pick': 'aircraft', 'occ:pickId': 'hex' });
    // Other traffic on the ground from the airfield threshold up (contracts 2.3: derived, not fixed).
    expect(layerOf('occ-traffic-other-ground').metadata['occ:minThreshold']).toBe('airfield');
    // M4: close up (core/mapEngine.js: setCloseUp) every tag and the chosen aircraft's ring go; its trail, estimated ring
    // and «Demo» plate too, the other aircraft keeping theirs: nothing of its own sits on the followed model's tail.
    expect(overlay.layers.filter(layer => layer.metadata['occ:closeUp']).map(layer => [layer.id, layer.metadata['occ:closeUp']]))
      .toEqual([['occ-traffic-tags-other', 'hide'], ['occ-traffic-tags', 'hide'], ['occ-traffic-selected-ring', 'hide']]);
    const notSelected = ['!=', ['get', 'selected'], true];
    expect(overlay.layers.filter(layer => layer.metadata['occ:closeUpFilter'])
      .map(layer => [layer.id, layer.metadata['occ:closeUpFilter']])).toEqual([['occ-trails-live', notSelected],
      ['occ-traffic-estimated-ring', notSelected], ['occ-traffic-demo-plate', notSelected]]);
    // The chosen aircraft's own 2D symbol stays: without the 3D model it is all there is of it.
    expect(layerOf('occ-traffic-selected').metadata['occ:closeUp']).toBeUndefined();
    // The trail fades toward its tail on the line's own metrics; the estimated one is dashed.
    expect(layerOf('occ-trails-live').paint['line-gradient'][2]).toEqual(['line-progress']);
    expect(layerOf('occ-trails-estimated').paint['line-dasharray']).toEqual([2, 2]);
    // Every image the layers name is drawn by style/mapImages.js.
    const images = overlay.layers.flatMap(imagesOf);
    expect(images).toEqual(expect.arrayContaining(['traffic-ring-est', 'plate-demo', 'glyph-arrival', 'glyph-departure',
      'glyph-arrow-right']));
    for (const image of images) expect(MAP_IMAGE_IDS, image).toContain(image);
    // The images inside a tag are plain: MapLibre draws them as they are.
    for (const glyph of ['glyph-arrival', 'glyph-departure', 'glyph-arrow-right']) expect(MAP_IMAGE_SHAPES[glyph].sdf).toBe(false);
  });

  it('draws the chosen flight\'s route in four layers, one per part, told apart by their lines', () => {
    const routeLayers = trafficOverlay().layers.filter(layer => layer.source === ROUTE_SOURCE);
    // One layer per part of the route builder, in the routes slot, in the layers-menu group «Ruta del vuelo elegido».
    expect(routeLayers.map(layer => [layer.id, layer.filter])).toEqual([
      ['occ-route-flown-estimated', ['==', ['get', 'part'], 'flownEstimated']],
      ['occ-route-flown', ['==', ['get', 'part'], 'flownObserved']],
      ['occ-route-remaining', ['==', ['get', 'part'], 'remaining']],
      ['occ-route-marks', ['==', ['get', 'part'], 'mark']],
    ]);
    expect(Object.values(ROUTE_LAYER_IDS).sort()).toEqual(routeLayers.map(layer => layer.id).sort());
    expect(Object.keys(ROUTE_LAYER_IDS)).toEqual(ROUTE_PARTS);
    for (const layer of routeLayers) {
      expect(layer, layer.id).toMatchObject({ slot: 'routes', metadata: { 'occ:group': TRAFFIC_GROUPS.route } });
    }
    expect(layerOf('occ-route-next')).toBeUndefined();
    // All in the selection's cyan: what it flew observed solid at 2.5 px; estimated solid, thinner and at 55 %; what
    // is still to fly dashed (still dashes: only aircraft move).
    const accent = hex(occColor('accent'));
    const observed = layerOf('occ-route-flown');
    const estimated = layerOf('occ-route-flown-estimated');
    const remaining = layerOf('occ-route-remaining');
    expect(observed.paint).toEqual({ 'line-color': occColor('accent'), 'line-width': 2.5 });
    expect(estimated.paint).toEqual({ 'line-color': occColor('accent'), 'line-width': 1.5, 'line-opacity': 0.55 });
    expect(remaining.paint).toEqual({ 'line-color': occColor('accent'), 'line-width': 1.5, 'line-dasharray': [2, 2] });
    expect(ROUTE_STYLE).toEqual({
      flownObserved: { width: 2.5, opacity: 1 }, flownEstimated: { width: 1.5, opacity: 0.55 },
      remaining: { width: 1.5, opacity: 1, dash: [2, 2] },
    });
    expect([observed, estimated].map(layer => layer.paint['line-dasharray'])).toEqual([undefined, undefined]);
    // The marks: a small cyan ring on its dark halo at each point, and the words of an apron hold beside it.
    const marks = layerOf('occ-route-marks');
    expect(marks.type).toBe('symbol');
    expect(marks.layout).toMatchObject({ 'icon-image': 'route-mark', 'icon-allow-overlap': true, 'text-optional': true });
    expect(hex(marks.paint['icon-color'])).toBe(accent);
    expect(hex(marks.paint['icon-halo-color'])).toBe(hex(occColor('nav')));
    const words = properties => evaluate(marks, 'layout', 'text-field', properties).sections.map(section => section.text).join('');
    expect(words({ part: 'mark', mark: 'apronHold', label: 'Posición por asignar' })).toBe('Posición por asignar');
    expect(words({ part: 'mark', mark: 'touchdown' })).toBe('');
    // Where the words sit: an apron hold's right of its ring, as always; a suggested stand's off the stand's own code,
    // centred on the same point (review of 13 December 2026): below it, else above, else beside it.
    const places = properties => evaluate(marks, 'layout', 'text-variable-anchor-offset', properties).values;
    expect(places({ part: 'mark', mark: 'apronHold', labelKey: 'positionPending', label: 'Posición por asignar' }))
      .toEqual(['left', [0.8, 0]]);
    expect(places({ part: 'mark', mark: 'stand', standCode: 'B22', labelKey: 'suggestedStand', label: 'Posición sugerida' }))
      .toEqual(['top', [0, 1.4], 'bottom', [0, -1.4], 'left', [2.2, 0], 'right', [-2.2, 0]]);
    expect(places({ part: 'mark', mark: 'stand', standCode: 'A6' })).toEqual(['left', [0.8, 0]]);
    expect(SUGGESTED_STAND_WORDS_PLACES).toEqual(['top', [0, 1.4], 'bottom', [0, -1.4], 'left', [2.2, 0], 'right', [-2.2, 0]]);
    // The variable places replace the single anchor: MapLibre ignores text-anchor and text-offset beside them.
    expect([marks.layout['text-anchor'], marks.layout['text-offset']]).toEqual([undefined, undefined]);
    // Which part each layer takes from a route of every kind.
    const route = [
      { part: 'flownObserved' }, { part: 'flownEstimated', labelKey: 'flownEstimated' }, { part: 'remaining' },
      { part: 'mark', mark: 'stand', standCode: 'A6' }, { part: 'next' },
    ];
    expect(routeLayers.map(layer => route.filter(properties => accepts(layer, properties)).map(item => item.part)))
      .toEqual([['flownEstimated'], ['flownObserved'], ['remaining'], ['mark']]);
  });

  it('only the selected aircraft is cyan', () => {
    const accent = hex(occColor('accent'));
    const features = noonFeatures({ selection: { kind: 'aircraft', id: 'f0a002' } });
    // The SDF icons take the colour of their layer; the «Demo» plate is a plain image in its own two greys.
    const iconLayers = trafficOverlay().layers.filter(layer => layer.paint?.['icon-color'] !== undefined);
    const colours = new Map();
    for (const properties of features) {
      for (const layer of iconLayers) {
        if (!accepts(layer, properties)) continue;
        const colour = hex(evaluate(layer, 'paint', 'icon-color', properties));
        colours.set(`${properties.id} ${layer.id}`, colour);
        if (colour === accent) expect(properties.selected, `${properties.id} in ${layer.id}`).toBe(true);
      }
    }
    // The chosen aircraft is drawn in cyan, on top, at 1.4×; nothing else is.
    const cyan = [...colours].filter(([, colour]) => colour === accent).map(([key]) => key);
    expect(cyan).toEqual(['h:f0a002 occ-traffic-selected']);
    expect(evaluate(layerOf('occ-traffic-selected'), 'layout', 'icon-size', features.find(item => item.selected))).toBe(1.4);
    // Its ring is the selection's own (style/selectionLayers.js), around the chosen aircraft alone and under its cyan
    // silhouette, read from the aircraft's feature: it moves in the same write. Drawn, never picked.
    const ring = layerOf('occ-traffic-selected-ring');
    expect(ring).toMatchObject({ slot: 'selection', type: 'circle', source: TRAFFIC_SOURCE, metadata: { 'occ:group': 'selection' } });
    expect(ring.paint).toEqual(selectionOverlay().layers.find(layer => layer.id === 'occ-selection-ring').paint);
    expect(features.filter(properties => accepts(ring, properties)).map(properties => properties.id)).toEqual(['h:f0a002']);
    expect(noonFeatures().filter(properties => accepts(ring, properties))).toEqual([]);
    expect(TRAFFIC_LAYER_IDS.slice(-2)).toEqual(['occ-traffic-selected-ring', 'occ-traffic-selected']);
    expect(ring.metadata['occ:pick']).toBeUndefined();
    // Without a selection there is no cyan at all: normal traffic carries no hue.
    for (const properties of noonFeatures()) {
      for (const layer of iconLayers) {
        if (accepts(layer, properties)) expect(hex(evaluate(layer, 'paint', 'icon-color', properties)), layer.id).not.toBe(accent);
      }
    }
    // Every other aircraft by its altitude (style/mapColors.js), ELEVANT flights and the rest alike; tags never amber
    // or red.
    for (const id of ['occ-traffic-aviam', 'occ-traffic-other', 'occ-traffic-other-ground']) {
      expect(layerOf(id).paint['icon-color'], id).toEqual(altitudeColourExpression());
      expect(layerOf(id).paint['icon-halo-color'], id).toBe(MAP_COLORS.dark.altitude.halo);
    }
    // In the light theme the same layers take the light scale and its dark halo.
    const light = trafficOverlay({ theme: 'light' }).layers;
    for (const id of ['occ-traffic-aviam', 'occ-traffic-other', 'occ-traffic-other-ground']) {
      const paint = light.find(layer => layer.id === id).paint;
      expect(paint['icon-color'], id).toEqual(altitudeColourExpression('light'));
      expect(paint['icon-halo-color'], id).toBe(MAP_COLORS.light.altitude.halo);
    }
    const paints = JSON.stringify(trafficOverlay().layers.filter(layer => !layer.id.startsWith('occ-route')
      && !['occ-traffic-selected', 'occ-traffic-selected-ring'].includes(layer.id)).map(layer => layer.paint));
    for (const token of ['accent', 'warn', 'danger']) expect(paints, token).not.toContain(occColor(token));
  });

  it('a fading demo aircraft dims its icon, tag and plate', () => {
    const features = noonFeatures();
    const demo = { ...features.find(item => item.demo), opacity: 0.4 };
    // Its silhouette, its estimated ring, its tag and its «Demo» plate fade together, also in cyan while it is chosen;
    // the selection's own ring stays whole while it is there (it goes with the aircraft).
    for (const [layer, property] of [
      ['occ-traffic-aviam', 'icon-opacity'], ['occ-traffic-estimated-ring', 'icon-opacity'], ['occ-traffic-tags', 'text-opacity'],
      ['occ-traffic-demo-plate', 'icon-opacity'], ['occ-traffic-demo-plate', 'text-opacity'],
      ['occ-traffic-selected', 'icon-opacity'],
    ]) {
      expect(evaluate(layerOf(layer), 'paint', property, { ...demo, selected: true }), `${layer} ${property}`).toBeCloseTo(0.4, 9);
    }
    expect(layerOf('occ-traffic-selected-ring').paint['circle-stroke-opacity']).toBeUndefined();
    // Traffic that lost its signal fades the same way, on top of the dimming of a stale position.
    const stale = features.find(item => item.stale);
    expect(evaluate(layerOf('occ-traffic-other'), 'paint', 'icon-opacity', { ...stale, opacity: 0.5 })).toBeCloseTo(0.25, 9);
    expect(evaluate(layerOf('occ-traffic-other'), 'paint', 'text-opacity', { ...stale, opacity: 0.5, forceTag: true }))
      .toBeCloseTo(0.25, 9);
    // A feature without its own opacity (an older source) shows whole.
    const { opacity, ...older } = features.find(item => item.kind === 'aviam' && item.quality === 'live');
    expect(opacity).toBe(1);
    expect(evaluate(layerOf('occ-traffic-aviam'), 'paint', 'icon-opacity', older)).toBe(1);
    // M8: an AVIAM aircraft the board's filter of Monitoreo leaves out is dimmed by its feature state, not its data.
    expect(OUTSIDE_FILTER_OPACITY).toBe(0.3);
    expect(evaluate(layerOf('occ-traffic-aviam'), 'paint', 'icon-opacity', older, 10, { outside: true }))
      .toBeCloseTo(OUTSIDE_FILTER_OPACITY, 9);
    expect(evaluate(layerOf('occ-traffic-tags'), 'paint', 'text-opacity', { ...stale, opacity: 0.5, forceTag: true }, 10,
      { outside: true })).toBeCloseTo(0.25 * OUTSIDE_FILTER_OPACITY, 9);
    expect(evaluate(layerOf('occ-traffic-aviam'), 'paint', 'icon-opacity', older, 10, { outside: false })).toBe(1);
  });

  it('dims a stale position, rings an estimated one and plates a demo flight, from the feature flags', () => {
    const features = noonFeatures();
    const of = id => features.find(item => item.id === id);
    const stale = features.find(item => item.stale);
    const demo = features.find(item => item.demo);
    const live = features.find(item => item.kind === 'aviam' && item.quality === 'live');
    expect(evaluate(layerOf('occ-traffic-other'), 'paint', 'icon-opacity', stale)).toBe(0.5);
    expect(evaluate(layerOf('occ-traffic-aviam'), 'paint', 'icon-opacity', live)).toBe(1);
    expect(evaluate(layerOf('occ-traffic-other'), 'paint', 'text-opacity', { ...stale, forceTag: true })).toBe(0.5);
    expect(accepts(layerOf('occ-traffic-estimated-ring'), demo)).toBe(true);
    expect(accepts(layerOf('occ-traffic-estimated-ring'), live)).toBe(false);
    expect(accepts(layerOf('occ-traffic-demo-plate'), demo)).toBe(true);
    expect(accepts(layerOf('occ-traffic-demo-plate'), live)).toBe(false);
    expect(layerOf('occ-traffic-demo-plate').layout['text-field']).toBe('Demo');
    // The plate sits below the silhouette, further for a larger one; its word is centred on it.
    const plateAt = radius => evaluate(layerOf('occ-traffic-demo-plate'), 'layout', 'icon-offset', { ...demo, radius });
    expect(plateAt(10)[1]).toBeLessThan(plateAt(17.5)[1]);
    expect(plateAt(10)[1]).toBeGreaterThan(10 + 8);
    const word = evaluate(layerOf('occ-traffic-demo-plate'), 'layout', 'text-offset', demo);
    expect(word[1] * 11).toBeCloseTo(evaluate(layerOf('occ-traffic-demo-plate'), 'layout', 'icon-offset', demo)[1], 1);
    // The tags: an ELEVANT arrival with its stand, a departure without, other traffic only when forced (chosen or under
    // the pointer), or in the layer of all the labels while that is on.
    const aviam = layerOf('occ-traffic-tags');
    const other = layerOf('occ-traffic-other');
    expect(accepts(aviam, of(live.id))).toBe(true);
    expect(accepts(other, stale)).toBe(true);
    expect(accepts(layerOf('occ-traffic-tags-other'), stale)).toBe(true);
    expect(accepts(layerOf('occ-traffic-tags-other'), { ...stale, forceTag: true })).toBe(false);
    const sections = (layer, properties) => evaluate(layer, 'layout', 'text-field', properties).sections
      .map(section => section.image?.name ?? section.text);
    expect(sections(aviam, live)).toEqual(['glyph-arrival', ' ', 'ZZ161', '', '\n', 'B38M 026 150', '  ', 'glyph-arrow-right', ' ',
      'A5']);
    expect(sections(aviam, { ...live, dir: 'dep', tagStand: '' })).toEqual(['glyph-departure', ' ', 'ZZ161', '', '\n',
      'B38M 026 150']);
    expect(sections(aviam, demo)).toEqual(['glyph-arrival', ' ', 'ZZ9001', ' est.', '\n', 'A320 019 140']);
    expect(sections(other, { ...stale, forceTag: true })).toEqual(['ZZZ612', ' Sin actualizar desde las 10:59', '\n',
      'AT76 050 210']);
    expect(sections(other, stale)).toEqual(['']);
    // The forced tag of other traffic is placed after the rest of its layer, and so drawn above it.
    expect(evaluate(other, 'layout', 'symbol-sort-key', { ...stale, forceTag: true }))
      .toBeGreaterThan(evaluate(other, 'layout', 'symbol-sort-key', stale));
  });

  it('the ELEVANT tags declutter below the ramp zoom, the chosen one first, and are always on from it (CN-29)', () => {
    const tags = layerOf('occ-traffic-tags');
    const parsed = createPropertyExpression(tags.layout['text-overlap'], 'text-overlap', latest.layout_symbol['text-overlap']);
    expect(parsed.result).toBe('success');
    const overlapAt = zoom => parsed.value.evaluate({ zoom }, { type: 1, properties: {} });
    expect(overlapAt(10)).toBe('never');
    expect(overlapAt(TAG_DECLUTTER_UNTIL_ZOOM - 0.1)).toBe('never');
    expect(overlapAt(TAG_DECLUTTER_UNTIL_ZOOM)).toBe('always');
    expect(tags.layout['text-allow-overlap']).toBeUndefined();
    const key = (properties, zoom) => evaluate(tags, 'layout', 'symbol-sort-key', properties, zoom);
    // Placed first (lower key): the chosen aircraft, then the air, then the ground.
    expect(key({ selected: true, ground: true }, 12)).toBeLessThan(key({ ground: false }, 12));
    expect(key({ ground: false }, 12)).toBeLessThan(key({ ground: true }, 12));
    // From the ramp on, the chosen one is drawn on top (a higher key).
    expect(key({ selected: true }, 16)).toBeGreaterThan(key({ ground: true }, 16));
  });

  it('an ELEVANT aircraft parked in the stand that shows it gives way to the stand, unless chosen, and keeps its marks', () => {
    const parked = { kind: 'aviam', dir: 'arr', parkedOnStand: true, estimated: true, demo: true, selected: false };
    // Its symbol and its tag: the stand shows it instead (footprint or glyph).
    for (const id of ['occ-traffic-aviam', 'occ-traffic-tags']) {
      expect(accepts(layerOf(id), parked), id).toBe(false);
      expect(accepts(layerOf(id), { ...parked, parkedOnStand: false }), id).toBe(true);
    }
    // Its marks stay over the stand: the dashed ring of an estimated position and the «Demo» plate (contracts 2.4).
    for (const id of ['occ-traffic-estimated-ring', 'occ-traffic-demo-plate']) {
      expect(accepts(layerOf(id), parked), id).toBe(true);
    }
    // Chosen, it is drawn all the same, in cyan with its ring, so the person sees what they chose.
    for (const id of ['occ-traffic-selected-ring', 'occ-traffic-selected']) {
      expect(accepts(layerOf(id), { ...parked, selected: true }), id).toBe(true);
    }
    // Other traffic never is the stand's.
    expect(accepts(layerOf('occ-traffic-other'), { kind: 'other', ground: false, parkedOnStand: true })).toBe(true);
  });

  it('PR M2: altitudeColour paints what the altitude expression paints, for the animated silhouettes', () => {
    for (const theme of ['dark', 'light']) {
      const layer = { id: 'probe', type: 'symbol', paint: { 'icon-color': altitudeColourExpression(theme) } };
      for (const properties of [{ ground: true, altFt: 0 }, { altFt: -1 }, { altFt: 0 }, { altFt: 750 }, { altFt: 3_900 },
        { altFt: 25_000 }, { altFt: 45_000 }]) {
        // The same colour, give or take the rounding of one channel.
        const channels = colour => [colour.r, colour.g, colour.b].map(value => value * 255);
        const ours = channels(Color.parse(altitudeColour(theme, properties)));
        const theirs = channels(evaluate(layer, 'paint', 'icon-color', properties));
        ours.forEach((channel, index) => expect(Math.abs(channel - theirs[index]), JSON.stringify(properties))
          .toBeLessThanOrEqual(1));
      }
    }
  });

  it('PR M2: an aircraft the layer animates leaves it every symbol: icon, rings, plate and tags (the GeoJSON is the fallback)', () => {
    const animated = { kind: 'aviam', dir: 'arr', estimated: true, demo: true, selected: true, model3d: true, animated: true };
    for (const id of ['occ-traffic-aviam', 'occ-traffic-selected', 'occ-traffic-estimated-ring', 'occ-traffic-demo-plate',
      'occ-traffic-tags', 'occ-traffic-selected-ring']) {
      expect(accepts(layerOf(id), animated), id).toBe(false);
    }
    // Without the animation (a model of PR M7, or the layer not drawing) they all stay.
    for (const id of ['occ-traffic-estimated-ring', 'occ-traffic-demo-plate', 'occ-traffic-tags', 'occ-traffic-selected-ring']) {
      expect(accepts(layerOf(id), { ...animated, animated: false }), id).toBe(true);
    }
    // Other traffic: a model keeps its symbol for the tag it shows while chosen or under the pointer, without its icon;
    // an animated one leaves the whole symbol and its optional tag to the layer, so the GeoJSON is never picked for it.
    const other = { kind: 'other', ground: false, forceTag: true, model3d: true, animated: false, icon: 'ac-narrow-solid' };
    expect(accepts(layerOf('occ-traffic-other'), other)).toBe(true);
    const image = properties => evaluate(layerOf('occ-traffic-other'), 'layout', 'icon-image', properties)?.name ?? null;
    expect(image(other) ?? '').toBe('');
    expect(image({ ...other, model3d: false })).toBe('ac-narrow-solid');
    expect(accepts(layerOf('occ-traffic-other'), { ...other, animated: true })).toBe(false);
    expect(accepts(layerOf('occ-traffic-other-ground'), { ...other, ground: true, animated: true })).toBe(false);
    expect(accepts(layerOf('occ-traffic-tags-other'), { ...other, forceTag: false, animated: true })).toBe(false);
    expect(accepts(layerOf('occ-traffic-tags-other'), { ...other, forceTag: false })).toBe(true);
  });

  it('every aircraft is coloured by its altitude: the stops of mapColors, grey on the ground and without altitude', () => {
    const { stops, ground, unknown } = MAP_COLORS.dark.altitude;
    expect(stops.map(([feet]) => feet)).toEqual([...ALTITUDE_STOPS_FT]);
    expect(stops[0][1]).toBe('#f06a20');
    expect(stops.at(-1)).toEqual([40000, '#b020e0']);
    for (const id of ['occ-traffic-aviam', 'occ-traffic-other']) {
      const layer = layerOf(id);
      for (const [feet, colour] of stops) {
        expect(hex(evaluate(layer, 'paint', 'icon-color', { ground: false, altFt: feet })), `${id} ${feet}`).toBe(hex(colour));
      }
      // 40 000 ft and above stay violet; between two stops the colour is interpolated.
      expect(hex(evaluate(layer, 'paint', 'icon-color', { ground: false, altFt: 45000 }))).toBe(hex('#b020e0'));
      const between = hex(evaluate(layer, 'paint', 'icon-color', { ground: false, altFt: 15000 }));
      expect([hex('#20c060'), hex('#20b8c8')]).not.toContain(between);
      expect(hex(evaluate(layer, 'paint', 'icon-color', { ground: true, altFt: 0 }))).toBe(hex(ground));
      expect(hex(evaluate(layer, 'paint', 'icon-color', { ground: false, altFt: -1 }))).toBe(hex(unknown));
    }
    // The features carry it: feet rounded to the hundred, 0 on the ground, -1 without an altitude.
    const features = noonFeatures();
    expect(features.every(item => Number.isInteger(item.altFt) && item.altFt % 100 === 0)).toBe(true);
    expect(features.filter(item => item.ground).every(item => item.altFt === 0)).toBe(true);
    expect(features.some(item => item.altFt > 1000)).toBe(true);
  });
});
