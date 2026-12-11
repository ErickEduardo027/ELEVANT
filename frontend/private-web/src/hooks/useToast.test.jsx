import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useToast } from './useToast';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('closes each notice after its own duration and when dismissed', () => {
  const { result } = renderHook(() => useToast());
  let first;
  act(() => {
    first = result.current.showToast('Guardado', 'success', 4000);
    result.current.showToast('Sin confirmar', 'error', 8000);
  });
  expect(result.current.toasts.map(toast => toast.message)).toEqual(['Guardado', 'Sin confirmar']);
  expect(vi.getTimerCount()).toBe(2);

  act(() => result.current.dismissToast(first));
  expect(result.current.toasts.map(toast => toast.message)).toEqual(['Sin confirmar']);
  expect(vi.getTimerCount()).toBe(1);

  act(() => vi.advanceTimersByTime(8000));
  expect(result.current.toasts).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it('cancels the timers of the open notices when the screen is left (B16)', () => {
  const clear = vi.spyOn(globalThis, 'clearTimeout');
  const { result, unmount } = renderHook(() => useToast());
  act(() => {
    result.current.showToast('Guardado');
    result.current.showToast('Sin confirmar', 'error', 8000);
  });
  expect(vi.getTimerCount()).toBe(2);

  unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(clear).toHaveBeenCalledTimes(2);
  clear.mockRestore();
});
