import { describe, expect, it } from 'vitest';
import { readSource } from '../../../styles/occSourceScan';
import {
  FOLLOW_PADDING_TAU_S, MIN_VISIBLE_MAP_PX, STAGE_INSET_GAP_PX, easePadding, followBlockPadding, followKeyPadding,
  followPanelPadding,
  insetsFromPanels,
  sameInsets,
} from './stageInsets';

// A map of 1400 × 800 px whose box starts 240 px from the left of the window and 48 px from its top (under the status
// bar, right of the rail), as the console's map sits at 1920 × 1080 with the rail open. Rects as getBoundingClientRect
// gives them: window coordinates.
const ROOT = Object.freeze({ left: 240, top: 48, right: 1640, bottom: 848 });
const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height });

// What occ-map.css declares for the map's control column, comments left out.
const MAP_CSS = readSource('src/styles/occ-map.css').replace(/\/\*[\s\S]*?\*\//g, '');
const declared = name => new RegExp(`(?:^|[\\s;{])${name}:\\s*([^;]+);`).exec(MAP_CSS)?.[1].trim() ?? null;
const ROOT_FONT_PX = 16;
// The room the control column keeps at the right edge of the map, in pixels (--occ-map-rail-reserve: the last test).
const RAIL_RESERVE_PX = 112;

describe('insetsFromPanels', () => {
  it('open side panels give their width, the bottom panel its height and the top panel its height', () => {
    // The console floating over the map (M1): its panels 12 px in from the edges and 12 px apart, those at the right
    // left of the control column's reserve (RAIL_RESERVE_PX, checked against occ-map.css below).
    const panels = [
      // «Tablero» and «Alertas» under it, in the left column, 384 px wide.
      { side: 'left', rect: rect(252, 60, 384, 500), folded: false },
      { side: 'left', rect: rect(252, 572, 384, 264), folded: false },
      // The «Inspector» in its own column, 352 px wide, left of the control column.
      { side: 'right', rect: rect(ROOT.right - RAIL_RESERVE_PX - 352, 128, 352, 520), folded: false },
      // «Cifras de la jornada» along the top, 56 px high.
      { side: 'top', rect: rect(648, 60, 880, 56), folded: false },
      // «Posiciones» along the bottom, 160 px high.
      { side: 'bottom', rect: rect(648, 676, 880, 160), folded: false },
    ];
    expect(insetsFromPanels(ROOT, panels)).toEqual({
      left: 12 + 384 + STAGE_INSET_GAP_PX,
      right: RAIL_RESERVE_PX + 352 + STAGE_INSET_GAP_PX,
      top: 12 + 56 + STAGE_INSET_GAP_PX,
      bottom: 12 + 160 + STAGE_INSET_GAP_PX,
    });
  });

  it('folded pills take room only at the top or the bottom edge', () => {
    const panels = [
      { side: 'left', rect: rect(252, 60, 132, 40), folded: true },
      { side: 'right', rect: rect(ROOT.right - RAIL_RESERVE_PX - 132, 60, 132, 40), folded: true },
      { side: 'top', rect: rect(648, 60, 100, 40), folded: true },
      { side: 'bottom', rect: rect(648, 796, 880, 40), folded: true },
    ];
    expect(insetsFromPanels(ROOT, panels)).toEqual({ left: 0, right: 0, top: 12 + 40 + 8, bottom: 12 + 40 + 8 });
  });

  it('along the bottom the higher of the status bar and the band counts; the bar alone while the panels hide (M1)', () => {
    // The console's status bar floats 12 px over the bottom edge, 40 px high, and the band 12 px over the bar.
    const bar = { side: 'bottom', rect: rect(252, ROOT.bottom - 12 - 40, 1276, 40), folded: false };
    const band = { side: 'bottom', rect: rect(648, ROOT.bottom - 12 - 40 - 12 - 160, 880, 160), folded: false };
    const bandPill = { ...band, rect: rect(648, ROOT.bottom - 12 - 40 - 12 - 40, 880, 40), folded: true };
    expect(insetsFromPanels(ROOT, [bar, band]).bottom).toBe(12 + 40 + 12 + 160 + STAGE_INSET_GAP_PX);
    expect(insetsFromPanels(ROOT, [band, bar]).bottom).toBe(12 + 40 + 12 + 160 + STAGE_INSET_GAP_PX);
    expect(insetsFromPanels(ROOT, [bar, bandPill]).bottom).toBe(12 + 40 + 12 + 40 + STAGE_INSET_GAP_PX);
    // `focus=map`: the panels hide and the bar stays over the map, taking only its own height.
    expect(insetsFromPanels(ROOT, [bar])).toEqual({ top: 0, right: 0, bottom: 12 + 40 + STAGE_INSET_GAP_PX, left: 0 });
  });

  it('takes nothing from a hidden panel, one outside the map or one with an unknown side', () => {
    const panels = [
      { side: 'left', rect: rect(252, 60, 0, 0), folded: false },
      { side: 'left', rect: rect(0, 60, 200, 300), folded: false },
      { side: 'middle', rect: rect(600, 300, 200, 200), folded: false },
      { side: 'right', rect: null, folded: false },
      // A panel the screen's edges map names no edge for.
      { side: undefined, rect: rect(252, 60, 448, 500), folded: false },
      null,
    ];
    expect(insetsFromPanels(ROOT, panels)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(insetsFromPanels(null, [{ side: 'left', rect: rect(252, 60, 448, 500) }])).toEqual({ top: 0, right: 0,
      bottom: 0, left: 0 });
  });

  it('rounds up to whole pixels and accepts another gap', () => {
    const panels = [{ side: 'left', rect: rect(252.4, 60, 447.3, 300), folded: false }];
    expect(insetsFromPanels(ROOT, panels, 0).left).toBe(460);
    expect(insetsFromPanels(ROOT, panels).left).toBe(468);
  });

  it('opposite panels that would leave no map give back room in proportion', () => {
    // A narrow map of 900 px: 448 + 384 px of panels would leave less than the least the map keeps in sight.
    const narrow = { left: 0, top: 0, right: 900, bottom: 400 };
    const insets = insetsFromPanels(narrow, [
      { side: 'left', rect: rect(0, 0, 500, 300), folded: false },
      { side: 'right', rect: rect(400, 0, 500, 300), folded: false },
      { side: 'top', rect: rect(300, 0, 200, 150), folded: false },
      { side: 'bottom', rect: rect(0, 250, 900, 150), folded: false },
    ]);
    expect(insets.left + insets.right).toBeLessThanOrEqual(900 - MIN_VISIBLE_MAP_PX.width);
    expect(insets.left).toBe(insets.right);
    expect(insets.top + insets.bottom).toBeLessThanOrEqual(400 - MIN_VISIBLE_MAP_PX.height);
    expect(insets.top).toBe(insets.bottom);
  });

  it('a panel of a column takes room from the side its middle is on, and a pill from the nearer of top and bottom (CN-32)', () => {
    const map = { left: 0, top: 0, right: 1000, bottom: 600 };
    // The inspector under the board at the left (below 1536 px), then in its own column at the right, left of the
    // control column: both floating 12 px in from the edges of the map (M1).
    expect(insetsFromPanels(map, [{ side: 'side', rect: { left: 12, top: 12, right: 396, bottom: 588 } }]))
      .toEqual({ top: 0, right: 0, bottom: 0, left: 404 });
    expect(insetsFromPanels(map, [{ side: 'side', rect: { left: 536, top: 80, right: 1000 - RAIL_RESERVE_PX,
      bottom: 520 } }])).toEqual({ top: 0, right: 472, bottom: 0, left: 0 });
    // Folded at the foot of the left column, the pill of «Alertas» takes room from the bottom, not the top.
    expect(insetsFromPanels(map, [{ side: 'side', folded: true, rect: { left: 12, top: 548, right: 144, bottom: 588 } }]))
      .toEqual({ top: 0, right: 0, bottom: 60, left: 0 });
    expect(insetsFromPanels(map, [{ side: 'side', folded: true, rect: { left: 12, top: 12, right: 144, bottom: 52 } }]))
      .toEqual({ top: 60, right: 0, bottom: 0, left: 0 });
  });

  it('a panel floating left of the control column takes its width, the column\'s reserve and the gap (M1)', () => {
    // The control column stays at the true right edge of the map (occ-map.css): 12 px from it, the 5.5 rem rail, then
    // 12 px more to a panel floating at its left, which sits that reserve away from the edge.
    expect(declared('--occ-map-gap')).toBe('12px');
    expect(declared('--occ-map-rail')).toBe('5.5rem');
    expect(declared('--occ-map-rail-reserve')).toBe('calc(var(--occ-map-rail) + 2 * var(--occ-map-gap))');
    const reserve = 5.5 * ROOT_FONT_PX + 2 * 12;
    expect(reserve).toBe(RAIL_RESERVE_PX);
    // An inspector 352 px wide in the right slot, 12 px in from the top and the bottom of the map: the camera centres
    // in the area left of both the panel and the column.
    const inspector = { side: 'side', rect: rect(ROOT.right - reserve - 352, ROOT.top + 12, 352, 776), folded: false };
    expect(insetsFromPanels(ROOT, [inspector])).toEqual({
      top: 0, right: 352 + reserve + STAGE_INSET_GAP_PX, bottom: 0, left: 0,
    });
    // Folded to its pill at the top of the slot, it takes height and no width: the map keeps its whole width.
    const pill = { ...inspector, rect: rect(ROOT.right - reserve - 140, ROOT.top + 12, 140, 40), folded: true };
    expect(insetsFromPanels(ROOT, [pill])).toEqual({ top: 12 + 40 + STAGE_INSET_GAP_PX, right: 0, bottom: 0, left: 0 });
  });
});

describe('sameInsets', () => {
  it('compares side by side', () => {
    expect(sameInsets({ top: 1, right: 2, bottom: 3, left: 4 }, { top: 1, right: 2, bottom: 3, left: 4 })).toBe(true);
    expect(sameInsets({ top: 1, right: 2, bottom: 3, left: 4 }, { top: 1, right: 2, bottom: 3, left: 5 })).toBe(false);
    expect(sameInsets(null, { top: 0, right: 0, bottom: 0, left: 0 })).toBe(true);
  });
});

// SEG-03, MON-01 (QA-SEGUIR3D, 2026-11-29): the camera padding of «Seguir en 3D», the stage insets widened by its open
// panel (20 rem left of the 112 px reserve of the control column: 432 px from the right edge of a wide map).
describe('followPanelPadding', () => {
  const RIGHT_SLOT = height => ({ fromRight: 432, fromBottom: height - 12, width: 320, height: height - 24 });
  const BOARD = Object.freeze({ top: 0, right: 0, bottom: 0, left: 396 });

  it('takes the panel of the right slot from the right, plus the gap, at 1366, 1440 and 1920 px', () => {
    for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
      const padding = followPanelPadding(BOARD, { width, height }, RIGHT_SLOT(height));
      expect(padding, `${width}`).toEqual({ top: 0, right: 432 + STAGE_INSET_GAP_PX, bottom: 0, left: 396 });
      // The aircraft, in the middle of what is left, is left of the panel.
      const middle = padding.left + (width - padding.left - padding.right) / 2;
      expect(middle, `${width}`).toBeLessThan(width - 432);
    }
  });

  it('takes the sheet of a narrow map from the bottom, and keeps a larger stage inset', () => {
    const sheet = { fromRight: 548, fromBottom: 397, width: 536, height: 385 };
    expect(followPanelPadding(null, { width: 560, height: 700 }, sheet))
      .toEqual({ top: 0, right: 0, bottom: 397 + STAGE_INSET_GAP_PX, left: 0 });
    expect(followPanelPadding({ top: 0, right: 500, bottom: 0, left: 0 }, { width: 1440, height: 900 }, RIGHT_SLOT(900)))
      .toEqual({ top: 0, right: 500, bottom: 0, left: 0 });
  });

  // MON-07 (2026-12-01): folded, its header is a pill at the top of the right slot (or the bottom of the sheet).
  it('takes a folded header only from the top or the bottom edge it is nearer to, at 1366, 1440 and 1920 px', () => {
    for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
      const header = { fromRight: 432, fromBottom: height - 12, width: 320, height: 58, folded: true };
      expect(followPanelPadding(BOARD, { width, height }, header), `${width}`)
        .toEqual({ top: 12 + 58 + STAGE_INSET_GAP_PX, right: 0, bottom: 0, left: 396 });
    }
    const footer = { fromRight: 548, fromBottom: 70, width: 536, height: 58, folded: true };
    expect(followPanelPadding(null, { width: 560, height: 700 }, footer))
      .toEqual({ top: 0, right: 0, bottom: 70 + STAGE_INSET_GAP_PX, left: 0 });
    // A larger stage inset stays; a header without height takes nothing.
    expect(followPanelPadding({ top: 120, right: 0, bottom: 0, left: 0 }, { width: 1366, height: 768 },
      { fromRight: 432, fromBottom: 756, width: 320, height: 58, folded: true }))
      .toEqual({ top: 120, right: 0, bottom: 0, left: 0 });
    expect(followPanelPadding(BOARD, { width: 1366, height: 768 },
      { fromRight: 432, fromBottom: 756, width: 320, height: 0, folded: true })).toEqual(BOARD);
  });

  it('is the stage insets when the panel is gone or the map has no size', () => {
    expect(followPanelPadding(BOARD, { width: 1440, height: 900 }, null)).toEqual(BOARD);
    expect(followPanelPadding(BOARD, null, RIGHT_SLOT(900))).toEqual(BOARD);
    expect(followPanelPadding(undefined, { width: 1440, height: 900 }, null)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it('gives back room in proportion so MIN_VISIBLE_MAP_PX stays in sight', () => {
    const padding = followPanelPadding({ top: 0, right: 0, bottom: 0, left: 300 }, { width: 800, height: 600 },
      RIGHT_SLOT(600));
    expect(800 - padding.left - padding.right).toBeGreaterThanOrEqual(MIN_VISIBLE_MAP_PX.width);
    expect(padding.right).toBeGreaterThan(padding.left);
  });
});

describe('easePadding', () => {
  const ZERO = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
  const ROOM = Object.freeze({ top: 0, right: 440, bottom: 0, left: 0 });

  it('moves towards the target over a few frames and lands on it', () => {
    let padding = ZERO;
    const steps = [];
    for (let frame = 0; frame < 120 && padding !== ROOM; frame += 1) {
      padding = easePadding(padding, ROOM, 1 / 60);
      steps.push(padding.right);
    }
    expect(padding).toBe(ROOM);
    expect(steps[0]).toBeGreaterThan(0);
    expect(steps[0]).toBeLessThan(440);
    // About 63 % of the way in one time constant.
    const tauFrames = Math.round(FOLLOW_PADDING_TAU_S * 60);
    expect(steps[tauFrames - 1]).toBeGreaterThan(440 * 0.55);
    expect(steps.every((value, index) => index === 0 || value >= steps[index - 1])).toBe(true);
  });

  it('jumps without a current padding, without time or under reduced motion', () => {
    expect(easePadding(null, ROOM, 1 / 60)).toBe(ROOM);
    expect(easePadding(ZERO, ROOM, 0)).toBe(ROOM);
    expect(easePadding(ZERO, ROOM, 1 / 60, { reduced: true })).toBe(ROOM);
  });
});

describe('followBlockPadding (R4-SEGUIR, 2D «Seguir»)', () => {
  // Monitoreo at 1440 × 900: the board at the left (652 px), the control column at the right, and the data block docked
  // at the top left of the free area, [664-984] × [60-360], as the QA of 2026-11-29 measured it.
  const STAGE = Object.freeze({ top: 48, right: 72, bottom: 0, left: 652 });
  const VIEWPORT = Object.freeze({ width: 1440, height: 900 });
  const BLOCK = Object.freeze({ left: 664, top: 60, right: 984, bottom: 360 });

  it("takes the block's room from the edge that leaves the larger area: under the block here", () => {
    expect(followBlockPadding(STAGE, VIEWPORT, BLOCK)).toEqual({ ...STAGE, top: 360 + STAGE_INSET_GAP_PX });
  });

  it('beside the block when that leaves more: a tall block', () => {
    const tall = { left: 664, top: 60, right: 984, bottom: 860 };
    expect(followBlockPadding(STAGE, VIEWPORT, tall)).toEqual({ ...STAGE, left: 984 + STAGE_INSET_GAP_PX });
  });

  it('is the stage insets without a block, without a viewport, or with a block they already leave out', () => {
    expect(followBlockPadding(STAGE, VIEWPORT, null)).toEqual(STAGE);
    expect(followBlockPadding(STAGE, null, BLOCK)).toEqual(STAGE);
    expect(followBlockPadding(STAGE, VIEWPORT, { left: 12, top: 60, right: 332, bottom: 360 })).toEqual(STAGE);
    expect(followBlockPadding(STAGE, VIEWPORT, { left: 10, top: 10, right: 10, bottom: 10 })).toEqual(STAGE);
  });

  it('never leaves less than MIN_VISIBLE_MAP_PX of the map in sight', () => {
    const small = { width: 700, height: 400 };
    const padding = followBlockPadding({ top: 0, right: 0, bottom: 0, left: 300 }, small,
      { left: 312, top: 12, right: 632, bottom: 388 });
    expect(small.width - padding.left - padding.right).toBeGreaterThanOrEqual(MIN_VISIBLE_MAP_PX.width);
    expect(small.height - padding.top - padding.bottom).toBeGreaterThanOrEqual(MIN_VISIBLE_MAP_PX.height);
  });
});

// MON-07 (2026-12-01): with «Seguir en 3D» folded at 1366 px the docked data block is back at the top left of the area
// in sight; the orbit's padding leaves room for the folded header and for the block, so the followed aircraft, in the
// middle of what is left, is under neither.
describe('the folded follow panel and the docked block (MON-07)', () => {
  it('frames the aircraft clear of both at 1366 px', () => {
    const viewport = { width: 1126, height: 700 };
    const stage = { top: 0, right: 0, bottom: 0, left: 396 };
    const header = { fromRight: 432, fromBottom: 688, width: 320, height: 58, folded: true };
    // The block dropped under the header (occ-map.css: --occ-map-docked-drop), 320 px wide, 420 px tall.
    const block = { left: 408, top: 90, right: 728, bottom: 510 };
    const padding = followBlockPadding(followPanelPadding(stage, viewport, header), viewport, block);
    const x = padding.left + (viewport.width - padding.left - padding.right) / 2;
    const y = padding.top + (viewport.height - padding.top - padding.bottom) / 2;
    const inside = (rect, px, py) => px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom;
    expect(inside(block, x, y)).toBe(false);
    const headerRect = { left: viewport.width - 432, top: 12, right: viewport.width - 112, bottom: 70 };
    expect(inside(headerRect, x, y)).toBe(false);
    expect(padding.top).toBeGreaterThanOrEqual(70 + STAGE_INSET_GAP_PX);
    expect(viewport.width - padding.left - padding.right).toBeGreaterThanOrEqual(MIN_VISIBLE_MAP_PX.width);
  });
});

// CN-74 (VPS run of 2 December 2026, noc/mon/f2-stale-P57027): Monitoreo at 1440 × 900, the map 1192 × 852 beside the
// sidebar, its board at the left (404 px) and the control column at the right (112 px). The 2D «Seguir» of P57027, a
// far «Sin actualizar» aircraft south-west of PUJ, drew it at 633,782 of the map, under the altitude scale (the key at
// the bottom left of the area in sight, [416-896] × [742-808], the credit under it).
describe('followKeyPadding (CN-74, the 2D «Seguir» over the key)', () => {
  const STAGE = Object.freeze({ top: 0, right: 112, bottom: 0, left: 404 });
  const VIEWPORT = Object.freeze({ width: 1192, height: 852 });
  const KEY = Object.freeze({ left: 416, top: 742, right: 896, bottom: 808 });
  const AIRCRAFT = Object.freeze({ x: 633, y: 782 });

  it('takes the room from the top of the key to the bottom of the map, so the aircraft is framed over it', () => {
    const padding = followKeyPadding(STAGE, VIEWPORT, KEY);
    expect(padding).toEqual({ ...STAGE, bottom: 852 - 742 + STAGE_INSET_GAP_PX });
    // The stage insets alone left the aircraft's point inside the area in sight; with the key's room it is not.
    expect(AIRCRAFT.y).toBeLessThan(VIEWPORT.height - STAGE.bottom);
    expect(AIRCRAFT.y).toBeGreaterThan(VIEWPORT.height - padding.bottom);
    // The key and the credit under it are out of the area in sight.
    expect(KEY.top).toBeGreaterThanOrEqual(VIEWPORT.height - padding.bottom);
  });

  it('never takes less than the stage insets, and gives the room back when the key goes', () => {
    expect(followKeyPadding({ ...STAGE, bottom: 200 }, VIEWPORT, KEY)).toEqual({ ...STAGE, bottom: 200 });
    expect(followKeyPadding(STAGE, VIEWPORT, null)).toEqual(STAGE);
    expect(followKeyPadding(STAGE, null, KEY)).toEqual(STAGE);
    // A key under a panel of the stage (the board) is no room of its own.
    expect(followKeyPadding(STAGE, VIEWPORT, { left: 12, top: 742, right: 392, bottom: 808 })).toEqual(STAGE);
  });

  it('with the docked block too: the block chooses its edge in the area the key leaves', () => {
    const block = { left: 416, top: 12, right: 736, bottom: 320 };
    const padding = followBlockPadding(followKeyPadding(STAGE, VIEWPORT, KEY), VIEWPORT, block);
    expect(padding.bottom).toBe(852 - 742 + STAGE_INSET_GAP_PX);
    expect(padding.top).toBe(320 + STAGE_INSET_GAP_PX);
  });

  it('never leaves less than MIN_VISIBLE_MAP_PX of the map in sight', () => {
    const small = { width: 700, height: 300 };
    const padding = followKeyPadding({ top: 120, right: 0, bottom: 0, left: 0 }, small,
      { left: 12, top: 100, right: 400, bottom: 290 });
    expect(small.height - padding.top - padding.bottom).toBeGreaterThanOrEqual(MIN_VISIBLE_MAP_PX.height);
  });
});
