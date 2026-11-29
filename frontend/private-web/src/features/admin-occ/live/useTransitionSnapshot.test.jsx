import { act, render, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { useTransitionSnapshot } from './useTransitionSnapshot';

function createStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => value,
    set(next) {
      value = next;
      listeners.forEach(listener => listener());
    },
    listeners,
  };
}

describe('useTransitionSnapshot (PERF-FLUIDEZ, 2026-11-29)', () => {
  it('starts with the snapshot, follows every change and unsubscribes on unmount', () => {
    const store = createStore({ n: 1 });
    const { result, unmount } = renderHook(() => useTransitionSnapshot(store.subscribe, store.getSnapshot));
    expect(result.current).toEqual({ n: 1 });
    const second = { n: 2 };
    act(() => store.set(second));
    expect(result.current).toBe(second);
    unmount();
    expect(store.listeners.size).toBe(0);
  });

  it('catches a change made between the render and the subscription', () => {
    const store = createStore('first');
    function Probe() {
      const value = useTransitionSnapshot(store.subscribe, store.getSnapshot);
      // A change during the render, before the effect subscribes.
      if (value === 'first' && store.getSnapshot() === 'first') store.set('changed');
      return <span>{value}</span>;
    }
    const { container } = render(<Probe />);
    expect(container.textContent).toBe('changed');
  });

  it('renders a change as a transition, which an urgent update does not wait for', () => {
    const store = createStore(0);
    const seen = [];
    function Probe() {
      const value = useTransitionSnapshot(store.subscribe, store.getSnapshot);
      const [urgent, setUrgent] = useState(0);
      seen.push({ value, urgent });
      Probe.bump = () => setUrgent(n => n + 1);
      return null;
    }
    render(<Probe />);
    seen.length = 0;
    act(() => {
      store.set(1);
      Probe.bump();
    });
    // The urgent update renders first, without the store's change; then the transition brings it.
    expect(seen[0]).toEqual({ value: 0, urgent: 1 });
    expect(seen.at(-1)).toEqual({ value: 1, urgent: 1 });
  });

  it('subscribes to nothing without a subscribe function', () => {
    const store = createStore('kept');
    const { result } = renderHook(() => useTransitionSnapshot(null, store.getSnapshot));
    act(() => store.set('ignored'));
    expect(result.current).toBe('kept');
    expect(store.listeners.size).toBe(0);
  });
});
