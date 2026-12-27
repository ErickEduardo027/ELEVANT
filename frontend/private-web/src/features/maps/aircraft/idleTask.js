// When the 3D's own preparation runs (27 December 2026): the parse of a model, the compile of its programs, one short
// task at a time between the map's frames. requestIdleCallback alone is not enough: a map that animates every frame on
// an integrated GPU leaves no idle time, so each task waited its whole timeout (500 ms then) and a type took seconds
// to show although its file was already here (measured on an Intel UHD: one step every 503-516 ms).

/** The longest a task waits for an idle moment, in milliseconds: then it runs between two frames. */
export const IDLE_TIMEOUT_MS = 40;

/** A task for when the page is idle, or IDLE_TIMEOUT_MS from now at most: answers its cancel. */
export function scheduleIdle(task) {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const handle = globalThis.requestIdleCallback(task, { timeout: IDLE_TIMEOUT_MS });
    return () => globalThis.cancelIdleCallback?.(handle);
  }
  return scheduleSoon(task);
}

/** A task for the next turn of the event loop, for what the person is looking at: answers its cancel. */
export function scheduleSoon(task) {
  const handle = setTimeout(task, 0);
  return () => clearTimeout(handle);
}
