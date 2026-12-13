// Which words of the OCC maps give way to which (QA of 2026-11-28: PAN-03, TRA-19, POS-15). Around PUJ the tags of the
// aircraft printed over the codes of the METAR stations, the runway wind, the rings and the stands: the tags are drawn
// by the animated traffic layer (aircraft/trafficLabels.js), outside MapLibre's collision, so neither gave way. The
// order now, first to last: the chosen aircraft's tag, the other aircraft's tags (traffic/tagLayout.js: placeTags, by
// their priority), then MapLibre's own words in the order it places them (the upper slots first, and inside a layer by
// `symbol-sort-key`): the stand codes, the stations and the wind, the airports, the runway in use, the navaids and the
// rings. A MapLibre word that a tag covers is not drawn: after each layout of the tags the map asks which of the words
// of TAG_YIELD_LAYER_IDS lie under one (queryRenderedFeatures over each tag's box) and marks them with the feature-state
// UNDER_TAG, which yieldsToTags turns into an opacity of 0. The word keeps its place in MapLibre's collision, so the
// words under it do not move in to take it. Pure: no import, so every layer module may read it.

/** The feature-state of a MapLibre word under a tag of the animated traffic. */
export const UNDER_TAG = 'underTag';

const UNDER = Object.freeze(['boolean', ['feature-state', UNDER_TAG], false]);

/** The opacity of a word that gives way to the tags: `base` (a number or an expression) unless a tag covers it. */
export const yieldsToTags = (base = 1) => ['case', UNDER, 0, base];

/**
 * The symbol layers whose words give way to the tags, each read by its feature id (the promoteId or generateId of its
 * source): the stand codes and the terminals' chips, the stations and the runway wind, the region's airports and the
 * mark of PUJ, the runway in use, the navaids, the rings, the routes from Punta Cana and the words of the chosen
 * flight's route (its apron hold, «Posición por asignar»; a stand only suggested, «Posición sugerida»).
 */
export const TAG_YIELD_LAYER_IDS = Object.freeze([
  'occ-stand-labels', 'occ-stand-labels-3', 'occ-stand-groups',
  'occ-weather-stations-label', 'occ-weather-wind-label', 'occ-weather-wind-label-wide',
  // PAN-08 (1 December 2026): the wind words of Rampa, north of the stands, give way too.
  'occ-weather-wind-label-ramp',
  'occ-region-airport-labels', 'occ-reference-arp', 'occ-reference-centreline-label', 'occ-reference-navaids',
  'occ-reference-ring-labels-region', 'occ-reference-ring-labels-approach', 'occ-routes-label',
  // QA of 2026-11-29 (PAN-03): the words of the chosen flight's route («Posición por asignar» at an apron hold, and
  // since 12 December 2026 «Posición sugerida» at a stand the API only suggests).
  'occ-route-marks',
]);

const finite = value => typeof value === 'number' && Number.isFinite(value);
const keyOf = (source, id) => `${source}\u0000${String(id)}`;

/**
 * What hides the words under the tags: `{ update(boxes), clear() }`.
 * - `query(box, layers)`: what MapLibre placed of `layers` in `box` (`[[left, top], [right, bottom]]`, CSS pixels), as
 *   queryRenderedFeatures answers it;
 * - `setState(source, id, state)`: writes a feature-state (core/mapEngine.js: setFeatureState);
 * - `update(boxes)`: `boxes` the tags drawn now, `{ left, top, right, bottom }`; the words under them are marked
 *   UNDER_TAG and those no longer under one unmarked, only what changed; at most `maxBoxes` boxes are read, the first
 *   (the tags placed first).
 * - QA-PANORAMA-3 (2026-11-29, fluency first): `view()` names the camera and the size of the map (any string). While it
 *   names the same one, a tag whose box (rounded to the pixel) has not moved keeps the words found under it for up to
 *   `reuseMs` (`now()` in ms) instead of asking MapLibre again: on the real GPU (Intel UHD, Panorama Región) a layout
 *   cost about 1.2 ms for 4 tags (0.3 ms a query), so only the tags that moved, or whose answer is older than that,
 *   are read again; a camera that moved reads them all. Without `view` every layout reads every box, as before.
 *   `busy()` true (the person drags or zooms the map) asks nothing: a tag and the words under it are both pinned to
 *   the ground, so a pan keeps them together, and the first layout after the gesture reads them again. Only taking
 *   every tag away (`[]`) is written while busy. A map that stops drawing when the gesture ends (no traffic moves)
 *   lays out no tag again, so the boxes skipped are read `retryMs` after the last one once `busy()` is false
 *   (`schedule(task, ms)` answers its cancel; `dispose()` drops a read still waiting).
 */
export function createLabelYield({
  query, setState, view = null, busy = null, now = () => globalThis.performance?.now() ?? Date.now(),
  schedule = (task, ms) => { const timer = setTimeout(task, ms); return () => clearTimeout(timer); },
  layers = TAG_YIELD_LAYER_IDS, maxBoxes = 64, insetPx = 1, reuseMs = 1000, retryMs = 300,
} = {}) {
  let held = new Map();
  // The words found under each box of the last layout, by the box rounded to the pixel, with when they were asked for,
  // while `view()` named `cachedView`.
  let cache = new Map();
  let cachedView = null;
  // The boxes skipped while `busy()`, read again once the gesture is over, and the cancel of that read.
  let pending = null;
  let cancelRetry = null;
  function dropRetry() {
    cancelRetry?.();
    cancelRetry = null;
  }
  function retry() {
    cancelRetry = null;
    if (pending === null) return;
    if (busy() === true) {
      cancelRetry = schedule(retry, retryMs);
      return;
    }
    update(pending);
  }
  function wordsIn(area) {
    const words = [];
    const found = query(area, layers);
    for (const feature of Array.isArray(found) ? found : []) {
      const id = feature?.id;
      const source = feature?.source;
      if ((typeof id !== 'string' && typeof id !== 'number') || typeof source !== 'string') continue;
      words.push({ source, id });
    }
    return words;
  }
  function update(boxes) {
    const next = new Map();
    const list = Array.isArray(boxes) ? boxes.slice(0, maxBoxes) : [];
    if (list.length > 0 && typeof busy === 'function' && busy() === true) {
      pending = list;
      dropRetry();
      cancelRetry = schedule(retry, retryMs);
      return;
    }
    pending = null;
    dropRetry();
    const seen = typeof view === 'function' ? view() : null;
    const reuse = typeof seen === 'string' && seen === cachedView;
    const at = now();
    const kept = new Map();
    for (const box of list) {
      if (![box?.left, box?.top, box?.right, box?.bottom].every(finite)) continue;
      const area = [[Math.round(box.left) + insetPx, Math.round(box.top) + insetPx],
        [Math.round(box.right) - insetPx, Math.round(box.bottom) - insetPx]];
      const key = `${area[0][0]},${area[0][1]},${area[1][0]},${area[1][1]}`;
      let entry = kept.get(key) ?? (reuse ? cache.get(key) : undefined);
      if (entry === undefined || !(at - entry.at < reuseMs)) entry = { at, words: wordsIn(area) };
      kept.set(key, entry);
      for (const word of entry.words) next.set(keyOf(word.source, word.id), word);
    }
    cache = typeof seen === 'string' ? kept : new Map();
    cachedView = typeof seen === 'string' ? seen : null;
    for (const [key, entry] of held) if (!next.has(key)) setState(entry.source, entry.id, { [UNDER_TAG]: false });
    for (const [key, entry] of next) if (!held.has(key)) setState(entry.source, entry.id, { [UNDER_TAG]: true });
    held = next;
  }
  return {
    update,
    clear: () => update([]),
    /** Drops a read still waiting for the end of a gesture (the map goes away). */
    dispose: () => {
      pending = null;
      dropRetry();
    },
    /** How many words are hidden now (tests and the map lab). */
    size: () => held.size,
  };
}
