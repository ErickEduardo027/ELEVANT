'use client';

import { startTransition, useEffect, useState } from 'react';

/**
 * The snapshot of an external store, like useSyncExternalStore, but each change renders as a transition
 * (PERF-FLUIDEZ, 2026-11-29). useSyncExternalStore renders every change synchronously, in one task: after each read of
 * the air picture that was a render of the whole OCC screen of 100-330 ms with the map frozen. As a transition React
 * renders it in slices and lets the map draw between them, and an urgent update (a click, a key) goes first.
 *
 * - `subscribe(listener)` returns the unsubscribe; `null` subscribes to nothing (the snapshot stays the first one).
 * - `getSnapshot()` must answer the same value while the store has not changed.
 *
 * A change between the render and the subscription is caught at subscription. The snapshot can trail the store by the
 * length of that background render: use it only for data that is shown, never for a decision taken in an event.
 */
export function useTransitionSnapshot(subscribe, getSnapshot) {
  const [value, setValue] = useState(getSnapshot);
  useEffect(() => {
    if (typeof subscribe !== 'function') return undefined;
    const update = () => startTransition(() => setValue(getSnapshot()));
    const unsubscribe = subscribe(update);
    update();
    return unsubscribe;
  }, [getSnapshot, subscribe]);
  return value;
}
