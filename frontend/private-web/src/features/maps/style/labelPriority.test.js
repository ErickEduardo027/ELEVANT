import { describe, expect, it, vi } from 'vitest';
import { standOverlay } from '../stands/standLayers';
import { weatherOverlay } from '../traffic/weatherLayers';
import { TAG_YIELD_LAYER_IDS, UNDER_TAG, createLabelYield, yieldsToTags } from './labelPriority';
import { buildOccStyle } from './occStyle';
import { referenceOverlay } from './referenceLayers';
import { routesOverlay } from './routeLayers';
import { selectionOverlay } from './selectionLayers';

// QA of 2026-11-28 (PAN-03, TRA-19, POS-15): around PUJ the tags of the animated traffic printed over the codes of the
// stations, the runway wind, the rings and the stands. The map's words now give way to the tags.
const UNDER = ['boolean', ['feature-state', UNDER_TAG], false];

describe('the words that give way to the tags of the traffic', () => {
  it('turns a word under a tag transparent, else keeps its own opacity', () => {
    expect(yieldsToTags()).toEqual(['case', UNDER, 0, 1]);
    expect(yieldsToTags(['case', ['get', 'stale'], 0.75, 1])).toEqual(['case', UNDER, 0, ['case', ['get', 'stale'], 0.75, 1]]);
  });

  it('names layers that exist, each reading the feature-state, on sources whose features carry an id', () => {
    const style = buildOccStyle({
      overlays: [standOverlay(), selectionOverlay(), weatherOverlay({ regional: true }), referenceOverlay(), routesOverlay()],
    });
    const byId = new Map(style.layers.map(layer => [layer.id, layer]));
    for (const id of TAG_YIELD_LAYER_IDS) {
      const layer = byId.get(id);
      expect(layer, id).toBeDefined();
      expect(layer.type).toBe('symbol');
      expect(layer.paint['text-opacity'][1], id).toEqual(UNDER);
      const source = style.sources[layer.source];
      expect(source.promoteId !== undefined || source.generateId === true, layer.source).toBe(true);
    }
    // The chips of the terminals give way slab and words.
    expect(byId.get('occ-stand-groups').paint['icon-opacity'][1]).toEqual(UNDER);
  });

  // The order MapLibre places its own words in: the upper slots first. The stand codes and the stations sit in the
  // slot of the stand labels, over the airports, the mark of PUJ and the references (rings, runway in use, navaids).
  it('places the stand codes and the stations before the airports and the rings', () => {
    const style = buildOccStyle({
      overlays: [standOverlay(), selectionOverlay(), weatherOverlay({ regional: true }), referenceOverlay(), routesOverlay()],
    });
    const at = id => style.layers.findIndex(layer => layer.id === id);
    const top = Math.min(at('occ-stand-labels'), at('occ-weather-stations-label'));
    for (const id of ['occ-region-airport-labels', 'occ-reference-arp', 'occ-reference-ring-labels-region',
      'occ-reference-ring-labels-approach', 'occ-reference-centreline-label', 'occ-routes-label']) {
      expect(at(id), id).toBeLessThan(top);
    }
    // MapLibre places the higher layers first: the stations over the region's rings.
    expect(at('occ-weather-stations-label')).toBeGreaterThan(at('occ-reference-ring-labels-region'));
    // None of them may print over another: no allow-overlap on any of the words that give way.
    for (const id of TAG_YIELD_LAYER_IDS.filter(name => name !== 'occ-stand-groups')) {
      expect(style.layers[at(id)].layout['text-allow-overlap'], id).toBeUndefined();
    }
  });

  it('marks the words under the tags and unmarks those a tag left, writing only what changed', () => {
    const under = new Map([
      [10, [{ source: 'occ-weather-stations', id: 'MDPC' }, { source: 'occ-weather-stations', id: 'MDPC' }]],
      [20, [{ source: 'occ-stand-labels', id: 'A7' }, { source: 'no-id' }]],
    ]);
    const query = vi.fn(box => under.get(box[0][0] - 1) ?? []);
    const setState = vi.fn();
    const yielding = createLabelYield({ query, setState });
    const box = left => ({ left, top: 0, right: left + 40, bottom: 14 });
    yielding.update([box(10), box(20), { left: Number.NaN }]);
    expect(query).toHaveBeenCalledTimes(2);
    // The box shrunk by a pixel on each side, so a word that only touches a tag keeps showing.
    expect(query.mock.calls[0]).toEqual([[[11, 1], [49, 13]], TAG_YIELD_LAYER_IDS]);
    expect(setState.mock.calls).toEqual([
      ['occ-weather-stations', 'MDPC', { [UNDER_TAG]: true }],
      ['occ-stand-labels', 'A7', { [UNDER_TAG]: true }],
    ]);
    expect(yielding.size()).toBe(2);
    setState.mockClear();
    yielding.update([box(10)]);
    expect(setState.mock.calls).toEqual([['occ-stand-labels', 'A7', { [UNDER_TAG]: false }]]);
    setState.mockClear();
    yielding.update([box(10)]);
    expect(setState).not.toHaveBeenCalled();
    yielding.clear();
    expect(setState.mock.calls).toEqual([['occ-weather-stations', 'MDPC', { [UNDER_TAG]: false }]]);
    expect(yielding.size()).toBe(0);
  });

  it('reads at most the first boxes, the tags placed first', () => {
    const query = vi.fn(() => []);
    const yielding = createLabelYield({ query, setState: () => {}, maxBoxes: 2 });
    yielding.update(Array.from({ length: 5 }, (_, index) => ({ left: index, top: 0, right: index + 10, bottom: 10 })));
    expect(query).toHaveBeenCalledTimes(2);
  });
});
