import { OCC_BOOT_SEEN_KEY } from '../../../src/features/admin-occ/boot/occBootSession.js';
import { createConsoleApi, iemCurrents } from './fixtures/consoleApi.mjs';
import { withDenseSky } from './fixtures/denseSky.mjs';
import { createMonitoringApi } from './fixtures/monitoringApi.mjs';
import { AUTH_STORAGE_KEY, occSession } from './fixtures/occApi.mjs';
import { mapReady } from '../support/map.mjs';
import { GPU_GATES, gpuReport, gpuRun, recordPerf } from '../support/perf.mjs';
import { expect, test } from '../support/test.mjs';

// Monitoreo de vuelos dragged on the GPU (lane PERF-MONITOREO, 2026-11-28). On the VPS (e17a01d1, Intel UHD, ANGLE
// D3D11, 1920 × 1000) dragging the map for 2.5 s in Región gave 37-45 frames a second in Monitoreo (the globe, ~147
// aircraft) and 74-79 in Panorama (Mercator, ~130). This spec repeats that measurement on the isolated stack: each screen
// opens with its stub API and the busy sky of fixtures/denseSky.mjs (145 invented airliners over the 250 NM around PUJ),
// waits in its view, and is dragged with the real mouse back and forth for DRAG_MS, three times. A drawn frame is counted
// in the page itself: the first WebGL call MapLibre's canvas makes in a task (its clear, then its draws, the 3D layer's
// included) marks one frame, so the count needs no hook in the app. For each drag the spec records the frames a second,
// the median and 95th percentile of the frame time, the share over 33.3 ms, the long tasks, and what the hidden frame
// meter (Ctrl+Alt+F, the owner's measure) read at the end; the median drag of the three is the scene's number. Panorama in
// Región is the reference. On the real GPU (OCC_VISUAL_GPU) the plan's gates apply to Región and Aproximación (at least
// 30 frames a second, p95 within 33 ms); «0 Mundo» is measured, not gated. OCC_DRAG_REPORT_ONLY=1 only measures;
// OCC_PERF_OUT=<file.json> keeps the numbers (support/perf.mjs).

const DRAG_MS = Number(process.env.OCC_DRAG_MS ?? 2_500);
const DRAGS = 3;
// The owner's window on the VPS: 1920 × 1000 inside Chrome.
const VIEWPORT = process.env.OCC_VISUAL_VIEWPORT ? null : Object.freeze({ width: 1920, height: 1000 });
// Back and forth along x, this far from the start, a full sweep each period: a person panning the region to look around.
const SWEEP_PX = 220;
const SWEEP_MS = 1_250;
const MOVE_EVERY_MS = 8;
const IEM = 'https://mesonet.agron.iastate.edu/api/**';

const SCENES = Object.freeze([
  Object.freeze({ name: 'panorama-region', screen: 'panorama', view: 'region', gated: true }),
  // Monitoreo's globe (perf lane of 2026-11-28) is all Mercator in Región and closer, all globe in «0 Mundo».
  Object.freeze({ name: 'monitoreo-region', screen: 'monitoreo', view: 'region', gated: true, projection: 'mercator' }),
  Object.freeze({ name: 'monitoreo-approach', screen: 'monitoreo', view: 'approach', gated: true, projection: 'mercator' }),
  Object.freeze({ name: 'monitoreo-world', screen: 'monitoreo', view: 'world', gated: false, projection: 'globe' }),
]);

// Counts the frames MapLibre's canvas draws, from before the app loads: the first WebGL call of a task on that canvas
// marks a frame (a microtask clears the mark, so one render is one frame), and the long tasks while a drag runs.
function installFrameCounter() {
  const state = { on: false, times: [], longTasks: [], pending: false };
  window.__occDragPerf = state;
  const clearPending = () => {
    state.pending = false;
  };
  const mark = gl => {
    if (!state.on || state.pending) return;
    const canvas = gl.canvas;
    if (!canvas?.classList?.contains('maplibregl-canvas')) return;
    state.pending = true;
    state.times.push(performance.now());
    queueMicrotask(clearPending);
  };
  const names = ['clear', 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements'];
  for (const proto of [globalThis.WebGL2RenderingContext?.prototype, globalThis.WebGLRenderingContext?.prototype]) {
    if (!proto) continue;
    for (const name of names) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      proto[name] = function counted(a, b, c, d, e, f) {
        mark(this);
        return original.call(this, a, b, c, d, e, f);
      };
    }
  }
  try {
    new PerformanceObserver(list => {
      if (state.on) for (const entry of list.getEntries()) state.longTasks.push(entry.duration);
    }).observe({ type: 'longtask' });
  } catch {
    // A browser without long tasks: none are counted.
  }
}

// A screen of the OCC with its stub API and the synthetic session, as occScreen.mjs opens them, but with room for the
// first compile of a route by `next dev` (the session check waits on it): `ready` is the screen's own landmark.
async function openScreen(page, isolation, { path, api, ready }) {
  isolation.setApi(api.handle);
  await page.addInitScript(([authKey, bootSeenKey, session]) => {
    window.localStorage.setItem(authKey, JSON.stringify(session));
    window.sessionStorage.setItem(bootSeenKey, String(session.accountId));
  }, [AUTH_STORAGE_KEY, OCC_BOOT_SEEN_KEY, occSession()]);
  const response = await page.goto(path);
  expect(response?.status(), `GET ${path}`).toBe(200);
  await expect(ready(page)).toBeVisible({ timeout: 120_000 });
  return api;
}

async function openPanorama(page, isolation, view) {
  await page.route(IEM, route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'access-control-allow-origin': route.request().headers().origin ?? '*', 'cache-control': 'no-store' },
    body: JSON.stringify(iemCurrents()),
  }));
  return openScreen(page, isolation, {
    path: `/admin-occ/dashboard?view=${view}`, api: withDenseSky(createConsoleApi()),
    ready: screen => screen.locator('[data-occ-console]'),
  });
}

async function openMonitoring(page, isolation, view) {
  return openScreen(page, isolation, {
    path: `/admin-occ/flight-monitoring?view=${view}`, api: withDenseSky(createMonitoringApi()),
    ready: screen => screen.getByRole('region', { name: 'Tablero de vuelos' }),
  });
}

// The pixel of the map nearest its centre where the canvas itself is under the pointer (no floating panel over it).
async function dragStart(page) {
  const point = await page.evaluate(() => {
    const map = document.querySelector('[data-testid="occ-map"]');
    const canvas = map.querySelector('canvas.maplibregl-canvas');
    const box = map.getBoundingClientRect();
    const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    let best = null;
    for (let dy = -0.3; dy <= 0.3001; dy += 0.05) {
      for (let dx = -0.3; dx <= 0.3001; dx += 0.05) {
        const x = centre.x + dx * box.width;
        const y = centre.y + dy * box.height;
        if (document.elementFromPoint(x, y) !== canvas) continue;
        const distance = Math.hypot(x - centre.x, y - centre.y);
        if (best === null || distance < best.distance) best = { x, y, distance };
      }
    }
    return best;
  });
  expect(point, 'a pixel of the map with no panel over it').not.toBeNull();
  return point;
}

const meterValue = async (page, key) => {
  const text = await page.getByTestId('occ-frame-meter').locator(`[data-frame-meter="${key}"] dd`).textContent();
  const value = Number.parseFloat(String(text).replace(',', '.'));
  return Number.isFinite(value) ? value : null;
};

// One drag of `ms` with the real mouse, back and forth along x, and the frames the map drew while it lasted.
async function dragOnce(page, start, ms, direction) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.evaluate(() => {
    const state = window.__occDragPerf;
    state.times = [];
    state.longTasks = [];
    state.on = true;
    state.startedAt = performance.now();
  });
  const began = Date.now();
  let moves = 0;
  for (;;) {
    const elapsed = Date.now() - began;
    if (elapsed >= ms) break;
    const x = start.x + direction * SWEEP_PX * Math.sin((2 * Math.PI * elapsed) / SWEEP_MS);
    const y = start.y + 0.25 * SWEEP_PX * Math.sin((2 * Math.PI * elapsed) / (2 * SWEEP_MS));
    await page.mouse.move(x, y);
    moves += 1;
    await new Promise(resolve => setTimeout(resolve, MOVE_EVERY_MS));
  }
  const meter = { fps: await meterValue(page, 'fps'), p95Ms: await meterValue(page, 'p95') };
  const frames = await page.evaluate(() => {
    const state = window.__occDragPerf;
    state.on = false;
    const elapsedMs = performance.now() - state.startedAt;
    const times = state.times;
    const gaps = times.slice(1).map((at, index) => at - times[index]);
    const quantile = (values, q) => {
      if (values.length === 0) return 0;
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
    };
    const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
    return {
      seconds: round(elapsedMs / 1_000, 2),
      frames: times.length,
      fps: round(times.length / (elapsedMs / 1_000)),
      p50Ms: round(quantile(gaps, 0.5)),
      p95Ms: round(quantile(gaps, 0.95)),
      overBudgetShare: gaps.length === 0 ? 0 : round(gaps.filter(gap => gap > 1_000 / 30).length / gaps.length, 3),
      maxFrameGapMs: Math.round(Math.max(0, ...gaps)),
      longTasks: state.longTasks.length,
      longTaskMs: Math.round(state.longTasks.reduce((total, value) => total + value, 0)),
    };
  });
  await page.mouse.up();
  return { ...frames, moves, meter };
}

test.describe('the OCC maps dragged on the GPU', () => {
  // A measurement of the real GPU only: the screenshot suite on SwiftShader (npm run test:visual, the 'occ' project this
  // file falls in) skips it, so it neither slows that suite down nor fails it on a software renderer's frame counts.
  test.skip(!gpuRun, 'Measured on the real GPU only (OCC_VISUAL_GPU=1).');
  // The traffic moves every frame only without reduced motion (the suite asks for it by default).
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(300_000);

  for (const scene of SCENES) {
    test(`${scene.name}: ${DRAGS} drags of ${DRAG_MS} ms`, async ({ page, isolation }, testInfo) => {
      if (VIEWPORT) await page.setViewportSize(VIEWPORT);
      await page.addInitScript(installFrameCounter);
      if (scene.screen === 'panorama') await openPanorama(page, isolation, scene.view);
      else await openMonitoring(page, isolation, scene.view);
      const map = page.getByTestId('occ-map');
      await mapReady(map);
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok', { timeout: 60_000 });
      await expect(map).toHaveAttribute('data-occ-view', scene.view, { timeout: 60_000 });
      if (scene.projection) await expect(map).toHaveAttribute('data-occ-projection', scene.projection);
      // Its tiles, the first reads of the traffic and the first blends.
      await page.waitForTimeout(6_000);
      const gpu = await gpuReport(page, testInfo);
      await page.keyboard.press('Control+Alt+KeyF');
      await expect(page.getByTestId('occ-frame-meter')).toBeVisible();
      const start = await dragStart(page);
      // One drag first, not counted: the first pan of a page still compiles its shaders and fills its caches.
      await dragOnce(page, start, 1_000, 1);
      await page.waitForTimeout(1_500);
      const drags = [];
      for (let index = 0; index < DRAGS; index += 1) {
        drags.push(await dragOnce(page, start, DRAG_MS, index % 2 === 0 ? 1 : -1));
        // The pan's inertia ends before the next drag.
        await page.waitForTimeout(1_500);
      }
      const median = [...drags].sort((a, b) => a.fps - b.fps)[Math.floor(drags.length / 2)];
      const result = {
        scene: scene.name, view: scene.view, projection: await map.getAttribute('data-occ-projection'), median, drags,
      };
      console.log(`[drag] ${scene.name} ${JSON.stringify(result)}`);
      await testInfo.attach(`${scene.name}.json`, { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
      recordPerf(`drag-${scene.name}`, result, gpu);
      for (const drag of drags) {
        expect(drag.moves, 'the mouse moved while the button was down').toBeGreaterThan(10);
        expect(drag.frames, 'the map drew while it was dragged').toBeGreaterThan(5);
      }
      if (!gpuRun || !scene.gated || process.env.OCC_DRAG_REPORT_ONLY === '1') return;
      expect(median.fps, `${scene.name}: frames a second while dragged`).toBeGreaterThanOrEqual(GPU_GATES.minFps);
      expect(median.p95Ms, `${scene.name}: p95 of the frame time while dragged (ms)`).toBeLessThanOrEqual(GPU_GATES.maxP95Ms);
    });
  }
});
