import { useEffect, useRef } from 'react';

/**
 * Keeps the keyboard's place after a command takes away the control that held the focus (10 de diciembre de 2026): its
 * row is gone («Liberar», «Quitar») or it has nothing left to do and is disabled («Guardar reglas»). While `active` is
 * true the command, or the dialog that asks for it, is on; once it ends, and only if the focus was left on the page or
 * on a disabled control, it goes to `fallbackRef`, something of the same panel that stays. A focus that has a place (a
 * «Cancelar» that went back to its button) is left alone.
 * The control can also go later: a refused command ends with its button still enabled, and the board read after the
 * refusal disables it or takes it away. So the control the command left with the focus is watched on each render until
 * the person moves on from it.
 * In a dialog's parent it runs after the dialog gave the focus back: effects run from the inside out.
 */
export function useFocusFallback(active, fallbackRef) {
  const wasActive = useRef(false);
  // The control that has held the focus since the command ended.
  const held = useRef(null);
  // On every render: it is a later one, the re-read's, that disables the control or takes it away.
  useEffect(() => {
    if (active) {
      wasActive.current = true;
      held.current = null;
      return;
    }
    const ended = wasActive.current;
    if (!ended && !held.current) return;
    wasActive.current = false;
    const focused = document.activeElement;
    const onPage = !focused || focused === document.body;
    const lost = ended ? onPage || focused.matches(':disabled')
      // A browser drops the focus of a control that gets disabled to the page, at once or a little later.
      : (onPage || focused === held.current) && (!held.current.isConnected || held.current.matches(':disabled'));
    if (lost) {
      held.current = null;
      fallbackRef?.current?.focus({ preventScroll: true });
    } else if (ended) {
      held.current = focused;
    } else if (focused !== held.current) {
      held.current = null;
    }
  });
}
