import { useRef } from 'react';
import { followAnchor, useFollow } from './floatingPlacement';

// A ref, a function that returns an element, or an element.
function resolve(target) {
  if (typeof target === 'function') return target();
  if (target && typeof target === 'object' && 'current' in target) return target.current;
  return target ?? null;
}

/**
 * A tooltip that floats beside what it explains and never covers `avoid` (the list an option belongs to, a panel):
 * at its end side when there is room, else at its start side, else under it or over it (floatingPlacement.js).
 * - `anchor` and `avoid` are each a ref, a function that returns an element, or an element; without `avoid` the
 *   tooltip only avoids the anchor.
 * - It is `role="tooltip"` with the caller's `id`, shown while `open`, and never takes the pointer, so it blocks no
 *   click. It is drawn in place with position: fixed (never in a portal, so the tokens of its scope still apply) and
 *   follows scrolling and resizing while open.
 * - What opens it (hover, keyboard focus, a tap) is the caller's: the Combobox opens it for the option the pointer or
 *   the keyboard is on. `className` paints it (the caller's look: legacy classes or occ tokens).
 */
export default function Tooltip({ id, open, anchor, avoid, className = '', children, ...rest }) {
  const ref = useRef(null);
  useFollow(ref, open, node => followAnchor(node, resolve(anchor), resolve(avoid)));
  return (
    <div ref={ref} id={id} role="tooltip" hidden={!open} {...rest}
      className={`pointer-events-none fixed left-0 top-0 z-drawer max-w-xs ${className}`}>
      {open ? children : null}
    </div>
  );
}
