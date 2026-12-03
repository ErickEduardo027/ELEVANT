// The part of a map screen's full-screen map that its floating panels cover (contratos 2.5; M1, «pantalla completa con
// paneles flotantes»): the open panels and the folded pills become OccMap's `insets`, so the views are framed, the
// controls are placed and the selected aircraft or stand is brought into the area the panels leave in sight. One stage
// for the three map screens (Panorama, Monitoreo de vuelos, Mapa de posiciones): each names the edge every panel of
// its own takes room from (an edges map, `{ [panelId]: edge }`). Pure: useStageInsets.js measures the panels and calls
// it.
//
// The map's control column (its zoom group and its rail, occ-map.css) stays at the true right edge of the map and is no
// panel of the stage: a panel that floats at the right of the map sits left of it (--occ-map-rail-reserve), so its
// right inset is its width, the reserve of the column and the gap, and the camera centres in the area left of both.

/** The edges a panel of a map screen takes room from. */
export const STAGE_PANEL_SIDES = Object.freeze(['top', 'right', 'bottom', 'left']);

/**
 * The edge of a panel that sits in a column at either side of the map (CN-32): the side of the map its box is on, the
 * left or the right, by where its middle falls. The console's inspector sits at the left under 1536 px and at the right
 * above.
 */
export const STAGE_SIDE_EDGE = 'side';

/** The room left between a panel and what the map shows beside it, in pixels. */
export const STAGE_INSET_GAP_PX = 8;

/**
 * The least of the map that the insets leave in sight, in pixels, across and down: panels that would cover more give
 * back room in proportion, so the map always has an area to frame its views in.
 */
export const MIN_VISIBLE_MAP_PX = Object.freeze({ width: 240, height: 160 });

const ZERO = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
const finite = value => typeof value === 'number' && Number.isFinite(value);
const isRect = rect => rect != null && ['top', 'right', 'bottom', 'left'].every(key => finite(rect[key]))
  && rect.right >= rect.left && rect.bottom >= rect.top;

// Two opposite insets that leave less than `minimum` of `size` give back room in proportion to what each takes.
function fit(first, second, size, minimum) {
  const room = Math.max(0, size - minimum);
  const taken = first + second;
  if (taken <= room) return [first, second];
  const scale = taken === 0 ? 0 : room / taken;
  return [Math.floor(first * scale), Math.floor(second * scale)];
}

/**
 * The insets `{ top, right, bottom, left }` in whole pixels of the map whose box is `rootRect` (a DOMRect-like
 * `{ top, right, bottom, left }`), from its panels `[{ side, rect, folded }]`:
 * - an open panel takes its width from the left or right edge, or its height from the top or bottom edge, as far as it
 *   reaches into the map, plus `gapPx`; a panel of a column (`side`) takes it from the side its middle is on;
 * - a folded panel is a pill: it takes room only from the top or the bottom edge, the one it is nearer to (the pills of
 *   the top and of the columns' heads, or of a band and of a column's foot), never from the left or the right;
 * - a panel without size (hidden), outside the map or with an unknown side takes nothing.
 * Opposite insets that would leave less than MIN_VISIBLE_MAP_PX of the map give back room in proportion. Without a
 * valid map box every inset is 0.
 */
export function insetsFromPanels(rootRect, panels = [], gapPx = STAGE_INSET_GAP_PX) {
  if (!isRect(rootRect)) return ZERO;
  const width = rootRect.right - rootRect.left;
  const height = rootRect.bottom - rootRect.top;
  if (width <= 0 || height <= 0) return ZERO;
  const gap = finite(gapPx) && gapPx > 0 ? gapPx : 0;
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };

  for (const panel of Array.isArray(panels) ? panels : []) {
    const rect = panel?.rect;
    if (!(STAGE_PANEL_SIDES.includes(panel?.side) || panel?.side === STAGE_SIDE_EDGE) || !isRect(rect)) continue;
    if (rect.right - rect.left <= 0 || rect.bottom - rect.top <= 0) continue;
    // A panel the map does not hold in its box covers nothing of it.
    if (rect.right <= rootRect.left || rect.left >= rootRect.right || rect.bottom <= rootRect.top
      || rect.top >= rootRect.bottom) continue;
    let side = panel.side;
    if (side === STAGE_SIDE_EDGE) {
      side = (rect.left + rect.right) / 2 < (rootRect.left + rootRect.right) / 2 ? 'left' : 'right';
    }
    if (panel.folded === true) {
      side = (rect.top + rect.bottom) / 2 < (rootRect.top + rootRect.bottom) / 2 ? 'top' : 'bottom';
    }
    if (side === 'top') insets.top = Math.max(insets.top, rect.bottom - rootRect.top + gap);
    else if (side === 'bottom') insets.bottom = Math.max(insets.bottom, rootRect.bottom - rect.top + gap);
    else if (side === 'left') insets.left = Math.max(insets.left, rect.right - rootRect.left + gap);
    else insets.right = Math.max(insets.right, rootRect.right - rect.left + gap);
  }

  const rounded = Object.fromEntries(STAGE_PANEL_SIDES.map(side => [side, Math.max(0, Math.ceil(insets[side]))]));
  const [left, right] = fit(rounded.left, rounded.right, width, MIN_VISIBLE_MAP_PX.width);
  const [top, bottom] = fit(rounded.top, rounded.bottom, height, MIN_VISIBLE_MAP_PX.height);
  return Object.freeze({ top, right, bottom, left });
}

/** Whether two insets are the same, side by side. */
export function sameInsets(first, second) {
  return STAGE_PANEL_SIDES.every(side => (first?.[side] ?? 0) === (second?.[side] ?? 0));
}

/**
 * The camera padding of «Seguir en 3D» (SEG-03, MON-01; 2026-11-28): the stage `insets` widened by the open panel of
 * the follow (ui/Follow3dPanel.jsx), so the followed aircraft sits in the middle of the area the floating panels leave
 * free. The panel stays out of the stage insets (ADR-0044 M1: they place it); only the orbit's camera makes room for it.
 * - `viewport` is the map's size `{ width, height }` in pixels;
 * - `panel` is where the open panel sits from the map's right and bottom edges, `{ fromRight, fromBottom, width,
 *   height }` (fromRight: the map's right edge to the panel's left edge; fromBottom: the map's bottom edge to its top),
 *   or null when it is gone. Both slots occ-map.css gives it hang from those edges: the right slot of a wide map, left
 *   of the control column, and the sheet along the bottom of a narrow one;
 * - open, the panel takes its room from the right or from the bottom, whichever leaves the larger area in sight, plus
 *   `gapPx`, never less than the stage insets already take there;
 * - folded (`folded: true`, MON-07, 2026-12-01), only its header stays: a pill at the top of the right slot or at the
 *   bottom of the sheet, which takes room only from the top or the bottom edge, the one it is nearer to (as the folded
 *   panels of the stage, insetsFromPanels), so the followed aircraft is never framed under it;
 * - opposite insets give back room in proportion so MIN_VISIBLE_MAP_PX stays in sight.
 * Without a panel or a viewport the answer is the stage insets as they are.
 */
export function followPanelPadding(insets, viewport, panel, gapPx = STAGE_INSET_GAP_PX) {
  const stage = Object.fromEntries(STAGE_PANEL_SIDES.map(side => [side, Math.max(0, Number(insets?.[side]) || 0)]));
  const width = viewport?.width;
  const height = viewport?.height;
  if (!panel || !finite(width) || !finite(height) || width <= 0 || height <= 0) return Object.freeze(stage);
  const gap = finite(gapPx) && gapPx > 0 ? gapPx : 0;
  const fromRight = finite(panel.fromRight) ? Math.min(width, Math.max(0, panel.fromRight)) : 0;
  const fromBottom = finite(panel.fromBottom) ? Math.min(height, Math.max(0, panel.fromBottom)) : 0;
  if (fromRight <= 0 || fromBottom <= 0) return Object.freeze(stage);
  if (panel.folded === true) {
    const tall = finite(panel.height) && panel.height > 0 ? Math.min(fromBottom, panel.height) : 0;
    if (tall <= 0) return Object.freeze(stage);
    const topEdge = height - fromBottom;
    const nearTop = topEdge + tall / 2 < height / 2;
    const pill = nearTop ? { ...stage, top: Math.max(stage.top, Math.ceil(topEdge + tall + gap)) }
      : { ...stage, bottom: Math.max(stage.bottom, Math.ceil(fromBottom + gap)) };
    const [top, bottom] = fit(pill.top, pill.bottom, height, MIN_VISIBLE_MAP_PX.height);
    return Object.freeze({ ...pill, top, bottom });
  }
  const right = Math.max(stage.right, Math.ceil(fromRight + gap));
  const bottom = Math.max(stage.bottom, Math.ceil(fromBottom + gap));
  const across = Math.max(0, width - stage.left - right) * Math.max(0, height - stage.top - stage.bottom);
  const down = Math.max(0, width - stage.left - stage.right) * Math.max(0, height - stage.top - bottom);
  const next = across >= down ? { ...stage, right } : { ...stage, bottom };
  const [left, fittedRight] = fit(next.left, next.right, width, MIN_VISIBLE_MAP_PX.width);
  const [top, fittedBottom] = fit(next.top, next.bottom, height, MIN_VISIBLE_MAP_PX.height);
  return Object.freeze({ top, right: fittedRight, bottom: fittedBottom, left });
}

/**
 * The camera padding of the 2D «Seguir» (R4-SEGUIR, QA of 2026-11-29): the stage `insets` widened by the docked data
 * block of the followed aircraft (ui/FlightDataBlock.jsx), so the aircraft is never framed under its own block,
 * whatever its bearing from PUJ. Follow mode fitted the aircraft and its objective into the area the panels leave plus
 * a margin; an aircraft north-west of PUJ landed in the top-left corner of that area, where the block is docked.
 * - `viewport` is the map's size `{ width, height }` in pixels;
 * - `block` is where the block sits from the map's top-left corner, `{ left, top, right, bottom }` in pixels, or null
 *   when it is hidden or gone;
 * - the block takes its room from the edge (top, right, bottom or left) that leaves the larger area in sight, plus
 *   `gapPx`, never less than the stage insets already take there; opposite insets give back room in proportion so
 *   MIN_VISIBLE_MAP_PX stays in sight.
 * Without a block or a viewport the answer is the stage insets as they are.
 */
export function followBlockPadding(insets, viewport, block, gapPx = STAGE_INSET_GAP_PX) {
  const stage = Object.fromEntries(STAGE_PANEL_SIDES.map(side => [side, Math.max(0, Number(insets?.[side]) || 0)]));
  const width = viewport?.width;
  const height = viewport?.height;
  if (!isRect(block) || !finite(width) || !finite(height) || width <= 0 || height <= 0) return Object.freeze(stage);
  const left = Math.max(0, block.left);
  const top = Math.max(0, block.top);
  const right = Math.min(width, block.right);
  const bottom = Math.min(height, block.bottom);
  // A block outside the map, or one the stage insets already leave out of the area in sight, takes nothing.
  if (right <= left || bottom <= top || right <= stage.left || left >= width - stage.right
    || bottom <= stage.top || top >= height - stage.bottom) return Object.freeze(stage);
  const gap = finite(gapPx) && gapPx > 0 ? gapPx : 0;
  const options = [
    { ...stage, top: Math.max(stage.top, Math.ceil(bottom + gap)) },
    { ...stage, left: Math.max(stage.left, Math.ceil(right + gap)) },
    { ...stage, bottom: Math.max(stage.bottom, Math.ceil(height - top + gap)) },
    { ...stage, right: Math.max(stage.right, Math.ceil(width - left + gap)) },
  ];
  const area = room => Math.max(0, width - room.left - room.right) * Math.max(0, height - room.top - room.bottom);
  const next = options.reduce((best, room) => (area(room) > area(best) ? room : best));
  const [fittedLeft, fittedRight] = fit(next.left, next.right, width, MIN_VISIBLE_MAP_PX.width);
  const [fittedTop, fittedBottom] = fit(next.top, next.bottom, height, MIN_VISIBLE_MAP_PX.height);
  return Object.freeze({ top: fittedTop, right: fittedRight, bottom: fittedBottom, left: fittedLeft });
}

/**
 * The camera padding of the 2D «Seguir» over the key of the map (CN-74, 2 December 2026): the stage `insets` widened
 * by the key at the bottom left of the area in sight (ui/AltitudeLegend.jsx: the altitude scale, with the credit of the
 * aircraft data under it), so the followed aircraft is never framed under it. On the VPS at 1440 × 900 a far «Sin
 * actualizar» aircraft south-west of PUJ (P57027) was framed at the bottom of the area in sight, under the scale.
 * - `viewport` is the map's size `{ width, height }` in pixels;
 * - `key` is where the altitude scale sits from the map's top-left corner, `{ left, top, right, bottom }` in pixels, or
 *   null when it is gone;
 * - the key hangs from the bottom edge with the credit under it: it takes the room from its top to the bottom of the
 *   map, plus `gapPx`, never less than the stage insets already take there; the top gives back room in proportion so
 *   MIN_VISIBLE_MAP_PX stays in sight.
 * Without a key or a viewport, or with a key the stage insets already leave out of the area in sight, the answer is the
 * stage insets as they are.
 */
export function followKeyPadding(insets, viewport, key, gapPx = STAGE_INSET_GAP_PX) {
  const stage = Object.fromEntries(STAGE_PANEL_SIDES.map(side => [side, Math.max(0, Number(insets?.[side]) || 0)]));
  const width = viewport?.width;
  const height = viewport?.height;
  if (!isRect(key) || !finite(width) || !finite(height) || width <= 0 || height <= 0) return Object.freeze(stage);
  const left = Math.max(0, key.left);
  const top = Math.max(0, key.top);
  const right = Math.min(width, key.right);
  const bottom = Math.min(height, key.bottom);
  if (right <= left || bottom <= top || right <= stage.left || left >= width - stage.right
    || bottom <= stage.top || top >= height - stage.bottom) return Object.freeze(stage);
  const gap = finite(gapPx) && gapPx > 0 ? gapPx : 0;
  const [fittedTop, fittedBottom] = fit(stage.top, Math.max(stage.bottom, Math.ceil(height - top + gap)), height,
    MIN_VISIBLE_MAP_PX.height);
  return Object.freeze({ ...stage, top: fittedTop, bottom: fittedBottom });
}

/** How fast the orbit's padding moves to a new one (a fold, a panel that came), in seconds to cover about 63 %. */
export const FOLLOW_PADDING_TAU_S = 0.18;

/**
 * The padding `current` eased towards `target` over `dtS` seconds (FOLLOW_PADDING_TAU_S), whole pixels; at once without
 * a current one, without time or under reduced motion (`reduced`), and once it is within a pixel.
 */
export function easePadding(current, target, dtS, { reduced = false, tauS = FOLLOW_PADDING_TAU_S } = {}) {
  if (!current || reduced || !finite(dtS) || dtS <= 0) return target;
  const k = 1 - Math.exp(-dtS / tauS);
  let same = true;
  const next = {};
  for (const side of STAGE_PANEL_SIDES) {
    const from = current[side] ?? 0;
    const to = target[side] ?? 0;
    // At least a pixel a frame, so a small step never stalls short of the target.
    const value = Math.abs(to - from) <= 1 ? to
      : from + Math.sign(to - from) * Math.max(1, Math.round(Math.abs(to - from) * k));
    next[side] = value;
    if (value !== to) same = false;
  }
  return same ? target : Object.freeze(next);
}
