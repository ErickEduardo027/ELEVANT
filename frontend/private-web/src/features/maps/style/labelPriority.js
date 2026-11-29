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
 * mark of PUJ, the runway in use, the navaids, the rings and the routes from Punta Cana.
 */
export const TAG_YIELD_LAYER_IDS = Object.freeze([
  'occ-stand-labels', 'occ-stand-labels-3', 'occ-stand-groups',
  'occ-weather-stations-label', 'occ-weather-wind-label', 'occ-weather-wind-label-wide',
  'occ-region-airport-labels', 'occ-reference-arp', 'occ-reference-centreline-label', 'occ-reference-navaids',
  'occ-reference-ring-labels-region', 'occ-reference-ring-labels-approach', 'occ-routes-label',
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
 */
export function createLabelYield({ query, setState, layers = TAG_YIELD_LAYER_IDS, maxBoxes = 64, insetPx = 1 } = {}) {
  let held = new Map();
  function update(boxes) {
    const next = new Map();
    const list = Array.isArray(boxes) ? boxes.slice(0, maxBoxes) : [];
    for (const box of list) {
      if (![box?.left, box?.top, box?.right, box?.bottom].every(finite)) continue;
      const found = query([[box.left + insetPx, box.top + insetPx], [box.right - insetPx, box.bottom - insetPx]], layers);
      for (const feature of Array.isArray(found) ? found : []) {
        const id = feature?.id;
        const source = feature?.source;
        if ((typeof id !== 'string' && typeof id !== 'number') || typeof source !== 'string') continue;
        next.set(keyOf(source, id), { source, id });
      }
    }
    for (const [key, entry] of held) if (!next.has(key)) setState(entry.source, entry.id, { [UNDER_TAG]: false });
    for (const [key, entry] of next) if (!held.has(key)) setState(entry.source, entry.id, { [UNDER_TAG]: true });
    held = next;
  }
  return {
    update,
    clear: () => update([]),
    /** How many words are hidden now (tests and the map lab). */
    size: () => held.size,
  };
}
