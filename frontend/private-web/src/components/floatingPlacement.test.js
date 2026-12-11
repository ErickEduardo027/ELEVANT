import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LIST_GAP, MIN_LIST_HEIGHT, SCREEN_MARGIN, TOOLTIP_GAP, followAnchor, followField, placeList, placeTooltip, useFollow,
  viewportSize,
} from './floatingPlacement';

afterEach(() => { vi.restoreAllMocks(); });

const rect = (left, top, width, height) => ({
  left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
});
const viewport = { width: 1280, height: 800 };

describe('placeList', () => {
  it('opens under the field, as wide as it, with the room below as its height', () => {
    const anchor = rect(100, 100, 300, 32);
    expect(placeList({ anchor, height: 240, viewport })).toEqual({
      side: 'below', left: 100, top: 132 + LIST_GAP, width: 300, maxHeight: 800 - 132 - LIST_GAP - SCREEN_MARGIN,
    });
  });

  it('opens over a field near the bottom when it does not fit under it and there is more room above', () => {
    const anchor = rect(100, 700, 300, 32);
    const place = placeList({ anchor, height: 240, viewport });
    expect(place).toMatchObject({ side: 'above', top: 700 - LIST_GAP - 240, maxHeight: 700 - LIST_GAP - SCREEN_MARGIN });
    // A list taller than the room above takes all of it, and scrolls.
    const tall = placeList({ anchor, height: 2000, viewport });
    expect(tall.top).toBe(SCREEN_MARGIN);
    expect(tall.maxHeight).toBe(700 - LIST_GAP - SCREEN_MARGIN);
  });

  it('stays under the field while there is at least as much room below, and never gets too short to use', () => {
    const middle = rect(0, 380, 200, 32);
    expect(placeList({ anchor: middle, height: 600, viewport }).side).toBe('below');
    const cramped = placeList({ anchor: rect(0, 40, 200, 32), height: 300, viewport: { width: 400, height: 120 } });
    expect(cramped).toMatchObject({ side: 'below', maxHeight: MIN_LIST_HEIGHT });
  });

  it('keeps the list inside the screen sideways', () => {
    expect(placeList({ anchor: rect(1100, 100, 300, 32), height: 100, viewport }).left).toBe(1280 - 300 - SCREEN_MARGIN);
    expect(placeList({ anchor: rect(-40, 100, 300, 32), height: 100, viewport }).left).toBe(SCREEN_MARGIN);
    // Wider than the screen, it takes the screen less its margins.
    expect(placeList({ anchor: rect(0, 100, 2000, 32), height: 100, viewport }))
      .toMatchObject({ left: SCREEN_MARGIN, width: 1280 - 2 * SCREEN_MARGIN });
  });
});

describe('placeTooltip', () => {
  const size = { width: 240, height: 60 };
  const list = rect(100, 140, 300, 240);
  const option = rect(100, 200, 300, 36);

  it('goes beside the list at its end, level with the option, and never over the list', () => {
    const place = placeTooltip({ anchor: option, avoid: list, size, viewport });
    expect(place).toEqual({ side: 'end', left: list.right + TOOLTIP_GAP, top: 200 });
    expect(place.left).toBeGreaterThanOrEqual(list.right);
  });

  it('goes at the start side when the end has no room, then under or over the list', () => {
    const atRight = rect(980, 140, 290, 240);
    const start = placeTooltip({ anchor: rect(980, 200, 290, 36), avoid: atRight, size, viewport });
    expect(start).toEqual({ side: 'start', left: 980 - TOOLTIP_GAP - 240, top: 200 });
    expect(start.left + size.width).toBeLessThanOrEqual(atRight.left);

    // A narrow screen has no room at either side: it goes under the list, inside the screen.
    const narrow = { width: 360, height: 800 };
    const wide = rect(10, 140, 340, 240);
    const below = placeTooltip({ anchor: rect(10, 200, 340, 36), avoid: wide, size, viewport: narrow });
    expect(below).toEqual({ side: 'below', left: 10, top: wide.bottom + TOOLTIP_GAP });
    // Without room under it either, it goes over the list.
    const low = rect(10, 500, 340, 280);
    expect(placeTooltip({ anchor: rect(10, 520, 340, 36), avoid: low, size, viewport: narrow }))
      .toEqual({ side: 'above', left: 10, top: 500 - TOOLTIP_GAP - 60 });
  });

  it('keeps its top inside the screen beside an option at the bottom', () => {
    const place = placeTooltip({ anchor: rect(100, 780, 300, 36), avoid: rect(100, 500, 300, 316), size, viewport });
    expect(place.top).toBe(800 - 60 - SCREEN_MARGIN);
  });
});

describe('followField and followAnchor', () => {
  // A box whose (0, 0) lands at `origin` (a transformed ancestor contains it), of the given size.
  function floatingBox({ origin = { left: 0, top: 0 }, width = 240, height = 100 } = {}) {
    const node = document.createElement('div');
    document.body.append(node);
    vi.spyOn(node, 'getBoundingClientRect').mockImplementation(() => rect(origin.left, origin.top, width, height));
    return node;
  }
  function element(box) {
    const node = document.createElement('div');
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(box);
    return node;
  }

  // jsdom's window is 1024 × 768.
  it('writes the list under its field, relative to whatever contains the fixed box', () => {
    const field = element(rect(500, 100, 320, 36));
    // Inside the legacy Drawer, whose transform moves the origin of a fixed box to the drawer's corner.
    const list = floatingBox({ origin: { left: 460, top: 0 }, height: 200 });
    followField(list, field);
    expect(list.style.left).toBe('40px');
    expect(list.style.top).toBe(`${136 + LIST_GAP}px`);
    expect(list.style.width).toBe('320px');
    expect(list.style.maxHeight).toBe(`${768 - 136 - LIST_GAP - SCREEN_MARGIN}px`);
    expect(list.dataset.side).toBe('below');
    // Nothing to follow, nothing written.
    const lone = floatingBox();
    followField(lone, null);
    expect(lone.style.left).toBe('');
  });

  it('writes the tooltip beside the list, holds its width, and hides it for an option scrolled out of its list', () => {
    const list = element(rect(100, 140, 300, 240));
    const tooltip = floatingBox({ width: 230.4, height: 60 });
    followAnchor(tooltip, element(rect(100, 200, 300, 36)), list);
    expect(tooltip.style.left).toBe(`${400 + TOOLTIP_GAP}px`);
    expect(tooltip.style.top).toBe('200px');
    expect(tooltip.style.width).toBe('231px');
    expect(tooltip.style.visibility).toBe('');
    expect(tooltip.dataset.side).toBe('end');

    followAnchor(tooltip, element(rect(100, 400, 300, 36)), list);
    expect(tooltip.style.visibility).toBe('hidden');
    followAnchor(tooltip, null, list);
    expect(tooltip.style.visibility).toBe('hidden');
  });

  it('measures with no transition, so a rule that animates every property never brings back the old place', () => {
    const field = element(rect(500, 100, 320, 36));
    const list = document.createElement('div');
    document.body.append(list);
    // As Chrome under the OCC's reduced-motion rule (a 0.01 ms transition of every property, 10-dic): while a
    // transition may run, a box moved to (0, 0) is still measured where it was drawn.
    let drawn = rect(0, 0, 320, 200);
    vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => (list.style.transitionProperty === 'none'
      ? rect(Number.parseFloat(list.style.left) || 0, Number.parseFloat(list.style.top) || 0, 320, 200) : drawn));
    followField(list, field);
    expect(list.style.left).toBe('500px');
    // Placed again (a render, a scroll) where it now is: it stays under its field, never back at the screen's corner.
    drawn = rect(500, 136 + LIST_GAP, 320, 200);
    followField(list, field);
    expect(list.style.left).toBe('500px');
    expect(list.style.top).toBe(`${136 + LIST_GAP}px`);
    expect(list.style.transitionProperty).toBe('none');

    const tooltip = document.createElement('div');
    document.body.append(tooltip);
    vi.spyOn(tooltip, 'getBoundingClientRect').mockImplementation(() => (tooltip.style.transitionProperty === 'none'
      ? rect(Number.parseFloat(tooltip.style.left) || 0, Number.parseFloat(tooltip.style.top) || 0, 200, 60)
      : rect(620 + TOOLTIP_GAP, 200, 200, 60)));
    followAnchor(tooltip, element(rect(300, 200, 320, 36)), element(rect(300, 140, 320, 200)));
    expect(tooltip.style.left).toBe(`${620 + TOOLTIP_GAP}px`);
    expect(tooltip.style.top).toBe('200px');
    expect(tooltip.style.transitionProperty).toBe('none');
  });

  it('viewportSize leaves the scrollbars out and falls back to the window', () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1263);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(0);
    expect(viewportSize()).toEqual({ width: 1263, height: window.innerHeight });
  });
});

describe('useFollow', () => {
  it('places the box after each render and on every resize or scroll while active, and stops when inactive', () => {
    const node = document.createElement('div');
    const ref = { current: node };
    const place = vi.fn();
    const { rerender, unmount } = renderHook(({ active }) => useFollow(ref, active, place), {
      initialProps: { active: false },
    });
    expect(place).not.toHaveBeenCalled();

    rerender({ active: true });
    expect(place).toHaveBeenLastCalledWith(node);
    const afterRender = place.mock.calls.length;
    window.dispatchEvent(new Event('resize'));
    // The scroll of any container reaches the capture listener.
    const container = document.createElement('div');
    document.body.append(container);
    container.dispatchEvent(new Event('scroll'));
    expect(place.mock.calls.length).toBe(afterRender + 2);

    rerender({ active: false });
    const stopped = place.mock.calls.length;
    window.dispatchEvent(new Event('resize'));
    container.dispatchEvent(new Event('scroll'));
    expect(place.mock.calls.length).toBe(stopped);
    unmount();
    container.remove();
  });
});
