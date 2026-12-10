// Where a floating box goes: the list of a Combobox under (or over) its field, and a Tooltip beside what it explains
// without covering the list. The boxes are `position: fixed` in place, never in a portal: a portal would leave the
// [data-department='occ'] scope and its tokens. Fixed, they float over a panel that clips its content (OccPanel), a
// drawer or a dialog body that scrolls, like the list of a native select. Pure placement first, then the DOM steps.
import { useLayoutEffect, useRef } from 'react';

/** The gap between a field and its list, between a list and its tooltip, and the margin kept from the screen's edge. */
export const LIST_GAP = 4;
export const TOOLTIP_GAP = 8;
export const SCREEN_MARGIN = 8;
// A list never gets shorter than this, even on a field at the bottom of a short screen: below it nothing is usable.
export const MIN_LIST_HEIGHT = 96;

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * Where a list of `height` goes for the field box `anchor` (a DOMRect) in `viewport` ({ width, height }): under the
 * field when it fits there, or when there is at least as much room below as above; otherwise over it. It is as wide as
 * the field, kept inside the screen, and `maxHeight` is the room on its side, so a long list scrolls inside the screen.
 * Returns `{ side: 'below' | 'above', left, top, width, maxHeight }`, in screen coordinates.
 */
export function placeList({ anchor, height, viewport, gap = LIST_GAP, margin = SCREEN_MARGIN }) {
  const width = Math.min(anchor.width, Math.max(0, viewport.width - 2 * margin));
  const left = clamp(anchor.left, margin, viewport.width - width - margin);
  const below = viewport.height - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  if (height <= below || below >= above) {
    return { side: 'below', left, top: anchor.bottom + gap, width, maxHeight: Math.max(below, MIN_LIST_HEIGHT) };
  }
  const maxHeight = Math.max(above, MIN_LIST_HEIGHT);
  return { side: 'above', left, top: anchor.top - gap - Math.min(height, maxHeight), width, maxHeight };
}

/**
 * Where a tooltip of `size` ({ width, height }) goes to explain `anchor` (the option, a DOMRect) without covering
 * `avoid` (its list): at the end side of the list when there is room, else at its start side, both level with the
 * anchor; else under the list, or over it when there is no room under it. Always inside the screen.
 * Returns `{ side: 'end' | 'start' | 'below' | 'above', left, top }`.
 */
export function placeTooltip({ anchor, avoid, size, viewport, gap = TOOLTIP_GAP, margin = SCREEN_MARGIN }) {
  const level = clamp(anchor.top, margin, viewport.height - size.height - margin);
  if (avoid.right + gap + size.width <= viewport.width - margin) return { side: 'end', left: avoid.right + gap, top: level };
  if (avoid.left - gap - size.width >= margin) return { side: 'start', left: avoid.left - gap - size.width, top: level };
  const left = clamp(avoid.left, margin, viewport.width - size.width - margin);
  if (avoid.bottom + gap + size.height <= viewport.height - margin) return { side: 'below', left, top: avoid.bottom + gap };
  return { side: 'above', left, top: Math.max(margin, avoid.top - gap - size.height) };
}

/** The visible screen, without its scrollbars. */
export function viewportSize(view = window) {
  const root = view.document.documentElement;
  return { width: root.clientWidth || view.innerWidth, height: root.clientHeight || view.innerHeight };
}

// Where (0, 0) of a fixed box lands: the screen's corner, or the corner of an ancestor that contains fixed boxes (a
// transformed one, such as the legacy Drawer's panel). The box is put there first and measured, so the final position
// is written relative to whatever contains it.
// The box never transitions its placement (`transition-property: none`): the OCC's reduced-motion rule
// (src/styles/occ.css) gives every element of its scope a 0.01 ms transition of every property, and a transition
// started by the move to (0, 0) made the measure read the old place, so the box was written back at the screen's corner
// (10 de diciembre de 2026: the list of «Supervisor» at the top left of /admin-occ/users with Windows animations off).
function measureAtOrigin(node, style) {
  Object.assign(node.style, { transitionProperty: 'none', left: '0px', top: '0px', ...style });
  return node.getBoundingClientRect();
}

/** Puts the list `node` under or over the field `anchorElement` (placeList), and marks the side in `data-side`. */
export function followField(node, anchorElement) {
  if (!anchorElement) return;
  const anchor = anchorElement.getBoundingClientRect();
  const origin = measureAtOrigin(node, { width: `${anchor.width}px`, maxHeight: '' });
  const place = placeList({ anchor, height: origin.height, viewport: viewportSize(node.ownerDocument.defaultView) });
  Object.assign(node.style, {
    left: `${place.left - origin.left}px`, top: `${place.top - origin.top}px`, width: `${place.width}px`,
    maxHeight: `${place.maxHeight}px`,
  });
  node.dataset.side = place.side;
}

/**
 * Puts the tooltip `node` beside `anchorElement` without covering `avoidElement` (placeTooltip). It hides while the
 * anchor is missing, or scrolled out of the list it belongs to.
 */
export function followAnchor(node, anchorElement, avoidElement) {
  if (!anchorElement) {
    node.style.visibility = 'hidden';
    return;
  }
  const anchor = anchorElement.getBoundingClientRect();
  const avoid = (avoidElement ?? anchorElement).getBoundingClientRect();
  const scrolledAway = avoidElement && anchor.height > 0 && avoid.height > 0
    && (anchor.bottom <= avoid.top || anchor.top >= avoid.bottom);
  node.style.visibility = scrolledAway ? 'hidden' : '';
  // Measured at its natural width, then held at it, so its lines do not wrap again where it lands.
  const origin = measureAtOrigin(node, { width: '' });
  const size = { width: origin.width, height: origin.height };
  const place = placeTooltip({ anchor, avoid, size, viewport: viewportSize(node.ownerDocument.defaultView) });
  Object.assign(node.style, {
    left: `${place.left - origin.left}px`, top: `${place.top - origin.top}px`, width: `${Math.ceil(size.width)}px`,
  });
  node.dataset.side = place.side;
}

/**
 * Keeps the box in `ref` placed while `active`: `place(node)` runs after every render, on a resize of the window and on
 * any scroll (a capture listener hears the scroll of every container, the list's own too).
 */
export function useFollow(ref, active, place) {
  const latest = useRef(place);
  useLayoutEffect(() => { latest.current = place; });
  useLayoutEffect(() => {
    if (active && ref.current) latest.current(ref.current);
  });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!active || !node) return undefined;
    const view = node.ownerDocument.defaultView;
    const update = () => { if (ref.current) latest.current(ref.current); };
    view.addEventListener('resize', update);
    view.addEventListener('scroll', update, true);
    return () => {
      view.removeEventListener('resize', update);
      view.removeEventListener('scroll', update, true);
    };
  }, [active, ref]);
}
