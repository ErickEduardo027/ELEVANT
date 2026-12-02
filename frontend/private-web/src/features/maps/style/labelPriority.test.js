import { describe, expect, it, vi } from 'vitest';
import { standOverlay } from '../stands/standLayers';
import { ROUTE_LAYER_IDS, trafficOverlay } from '../traffic/trafficLayers';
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
      overlays: [standOverlay(), selectionOverlay(), weatherOverlay({ regional: true }), referenceOverlay(), routesOverlay(),
        trafficOverlay()],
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
    // QA of 2026-11-29 (PAN-03): «Posición por asignar», the words of the chosen flight's route, give way too.
    expect(TAG_YIELD_LAYER_IDS).toContain(ROUTE_LAYER_IDS.mark);
    // The chips of the terminals give way slab and words.
    expect(byId.get('occ-stand-groups').paint['icon-opacity'][1]).toEqual(UNDER);
  });

  it('lists every symbol layer whose words read the feature-state of the tags, so none is left unmarked', () => {
    const style = buildOccStyle({
      overlays: [standOverlay(), selectionOverlay(), weatherOverlay({ regional: true }), referenceOverlay(), routesOverlay(),
        trafficOverlay()],
    });
    const yielding = style.layers.filter(layer => layer.type === 'symbol'
      && JSON.stringify(layer.paint?.['text-opacity'] ?? null).includes(JSON.stringify(UNDER))).map(layer => layer.id);
    expect(yielding.length).toBeGreaterThan(0);
    for (const id of yielding) expect(TAG_YIELD_LAYER_IDS, id).toContain(id);
    // PAN-08 (1 December 2026): the wind words of Rampa.
    expect(TAG_YIELD_LAYER_IDS).toContain('occ-weather-wind-label-ramp');
  });

  // The order MapLibre places its own words in: the upper slots first. The stand codes and the stations sit in the
  // slot of the stand labels, over the airports, the mark of PUJ and the references (rings, runway in use, navaids).
  it('places the stand codes and the stations before the airports and the rings', () => {
    const style = buildOccStyle({
      overlays: [standOverlay(), selectionOverlay(), weatherOverlay({ regional: true }), referenceOverlay(), routesOverlay(),
        trafficOverlay()],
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

  // QA-PANORAMA-3 (2026-11-29): a layout cost about 0.3 ms a tag on the real GPU; while the camera stays, a tag that did
  // not move keeps what was found under it for up to a second.
  it('asks again only for the tags that moved, a camera that moved or an answer older than reuseMs', () => {
    const query = vi.fn(() => [{ source: 'occ-weather-stations', id: 'MDPC' }]);
    const setState = vi.fn();
    let view = 'c1';
    let time = 0;
    const yielding = createLabelYield({ query, setState, view: () => view, now: () => time, reuseMs: 1000 });
    const a = { left: 10.2, top: 0, right: 50.2, bottom: 14 };
    const b = { left: 100, top: 0, right: 140, bottom: 14 };
    yielding.update([a, b]);
    expect(query).toHaveBeenCalledTimes(2);
    // Rounded to the pixel: a tag that crept by less than half a pixel is the same box.
    query.mockClear();
    time = 250;
    yielding.update([{ ...a, left: 10.4, right: 50.4 }, b]);
    expect(query).not.toHaveBeenCalled();
    expect(yielding.size()).toBe(1);
    // A tag that moved is read again; the other keeps its answer.
    time = 500;
    yielding.update([{ ...a, left: 30, right: 70 }, b]);
    expect(query.mock.calls.map(call => call[0])).toEqual([[[31, 1], [69, 13]]]);
    // The camera moved: every tag is read again.
    query.mockClear();
    view = 'c2';
    time = 600;
    yielding.update([{ ...a, left: 30, right: 70 }, b]);
    expect(query).toHaveBeenCalledTimes(2);
    // An answer as old as reuseMs is asked for again (a word MapLibre placed since).
    query.mockClear();
    time = 1600;
    yielding.update([{ ...a, left: 30, right: 70 }, b]);
    expect(query).toHaveBeenCalledTimes(2);
    // The words found keep their feature-state: written once.
    expect(setState.mock.calls).toEqual([['occ-weather-stations', 'MDPC', { [UNDER_TAG]: true }]]);
    // Without a view (the engine cannot tell the camera), every layout reads every box.
    const plain = vi.fn(() => []);
    const always = createLabelYield({ query: plain, setState: () => {}, view: () => null });
    always.update([b]);
    always.update([b]);
    expect(plain).toHaveBeenCalledTimes(2);
  });

  // While the map is dragged or zoomed the tags and the words under them move together: nothing is asked until the
  // gesture ends; taking every tag away still shows the words again.
  it('asks nothing while the map is busy, but shows the words again when every tag goes', () => {
    const query = vi.fn(() => [{ source: 'occ-stand-labels', id: 'A7' }]);
    const setState = vi.fn();
    let busy = false;
    const yielding = createLabelYield({ query, setState, busy: () => busy, schedule: () => () => {} });
    const box = { left: 10, top: 0, right: 50, bottom: 14 };
    yielding.update([box]);
    expect(query).toHaveBeenCalledTimes(1);
    busy = true;
    yielding.update([{ ...box, left: 200, right: 240 }]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(yielding.size()).toBe(1);
    busy = false;
    yielding.update([{ ...box, left: 200, right: 240 }]);
    expect(query).toHaveBeenCalledTimes(2);
    busy = true;
    yielding.update([]);
    expect(setState.mock.calls.at(-1)).toEqual(['occ-stand-labels', 'A7', { [UNDER_TAG]: false }]);
    expect(yielding.size()).toBe(0);
  });

  // A map that stops drawing when the gesture ends lays out no tag again: the boxes skipped are read once it is over.
  it('reads the boxes skipped during a gesture once it is over, and nothing after dispose', () => {
    const query = vi.fn(() => [{ source: 'occ-stand-labels', id: 'A7' }]);
    const setState = vi.fn();
    const tasks = [];
    let busy = true;
    const schedule = vi.fn((task, ms) => {
      const entry = { task, ms, cancelled: false };
      tasks.push(entry);
      return () => { entry.cancelled = true; };
    });
    const yielding = createLabelYield({ query, setState, busy: () => busy, schedule, retryMs: 300 });
    const box = { left: 10, top: 0, right: 50, bottom: 14 };
    yielding.update([box]);
    yielding.update([{ ...box, left: 20, right: 60 }]);
    expect(query).not.toHaveBeenCalled();
    expect(tasks.map(entry => [entry.ms, entry.cancelled])).toEqual([[300, true], [300, false]]);
    tasks[1].task();
    expect(query).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(3);
    busy = false;
    tasks[2].task();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toEqual([[21, 1], [59, 13]]);
    expect(setState).toHaveBeenCalledWith('occ-stand-labels', 'A7', { [UNDER_TAG]: true });
    busy = true;
    yielding.update([box]);
    yielding.dispose();
    expect(tasks.at(-1).cancelled).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('reads at most the first boxes, the tags placed first', () => {
    const query = vi.fn(() => []);
    const yielding = createLabelYield({ query, setState: () => {}, maxBoxes: 2 });
    yielding.update(Array.from({ length: 5 }, (_, index) => ({ left: index, top: 0, right: index + 10, bottom: 10 })));
    expect(query).toHaveBeenCalledTimes(2);
  });
});
