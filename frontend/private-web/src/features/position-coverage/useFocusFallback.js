import { useEffect, useRef } from 'react';

/**
 * Keeps the keyboard's place after a command takes away the control that held the focus (10 de diciembre de 2026): its
 * row is gone («Liberar», «Quitar») or it has nothing left to do and is disabled («Guardar reglas»). While `active` is
 * true the command, or the dialog that asks for it, is on; once it ends, and only if the focus was left on the page or
 * on a disabled control, it goes to `fallbackRef`, something of the same panel that stays. A focus that has a place (a
 * «Cancelar» that went back to its button) is left alone.
 * In a dialog's parent it runs after the dialog gave the focus back: effects run from the inside out.
 */
export function useFocusFallback(active, fallbackRef) {
  const wasActive = useRef(false);
  useEffect(() => {
    if (active) {
      wasActive.current = true;
      return;
    }
    if (!wasActive.current) return;
    wasActive.current = false;
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.matches(':disabled')) {
      fallbackRef?.current?.focus({ preventScroll: true });
    }
  }, [active, fallbackRef]);
}
