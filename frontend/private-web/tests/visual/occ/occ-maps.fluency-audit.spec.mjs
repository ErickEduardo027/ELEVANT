import { OCC_BOOT_SEEN_KEY } from '../../../src/features/admin-occ/boot/occBootSession.js';
import { createConsoleApi, iemCurrents } from './fixtures/consoleApi.mjs';
import { withDenseSky } from './fixtures/denseSky.mjs';
import { createMonitoringApi } from './fixtures/monitoringApi.mjs';
import { AUTH_STORAGE_KEY, createOccApi, occSession } from './fixtures/occApi.mjs';
import {
  fluencyGateFailures, FLUENCY_GATES, installFluencyProbes, measureScenario, openProfiler, scenarioLine,
} from '../support/fluencyAudit.mjs';
import { mapReady } from '../support/map.mjs';
import { gpuReport, gpuRun, recordPerf } from '../support/perf.mjs';
import { expect, test } from '../support/test.mjs';

// The fluency audit of the three OCC maps on the GPU (lane PERF-FLUIDEZ, 2026-11-29; ADR-0043, note «Fluidez de los
// tres mapas: dónde se va el tiempo»). Panorama, Monitoreo de vuelos and Mapa de posiciones open on the isolated stack
// (their stub API, no provider) with the busy sky of fixtures/denseSky.mjs (145 invented airliners around PUJ), at the
// owner's 1920 × 1000, with the traffic animated (no reduced motion). Each screen then runs the same scenarios, one after
// the other on the same page:
// - idle: the animated traffic for IDLE_MS;
// - drag: the map dragged with the real mouse, back and forth, three times;
// - views: the keys 0 to 4, each view held for VIEW_MS (a view the map does not offer leaves its key alone);
// - pick: a flight chosen on its board (on Mapa de posiciones a stand through the search), held, then Esc;
// - panels: every floating panel folded and unfolded, the legend closed and opened, the layers menu (L) opened and closed;
// - refresh: REFRESH_MS at rest, long enough for two reads of the air picture (every 10 s) and the 5 s clocks;
// - resize: the window 1920 → 1366 → 1920.
// Every scenario records the frames MapLibre draws a second, p50 and p95 of the frame time, the long tasks over 50 ms
// (and over 200 ms), the GeoJSON writes (setData) by source, the reads, React's commits and the components that rendered,
// and a CPU profile through the Chrome DevTools Protocol, summarised as the top main-thread costs by function and
// source file (support/fluencyAudit.mjs); the full profiles are written to test-results for Chrome DevTools.
// OCC_PERF_OUT=<file.json> keeps the numbers; OCC_AUDIT_SCREENS=panorama,monitoreo limits the screens.
// The gates (step 2, 2026-11-29; support/fluencyAudit.mjs: FLUENCY_GATES): every scenario at ≥ 30 frames a second with
// a p95 of ≤ 33 ms, and no long task over 200 ms while the person interacts (drag, views, pick, panels, resize). They
// are read without the CPU profile, whose sampling costs the page time: OCC_AUDIT_PROFILE=1 takes it (the audit), and
// then the gates only report (OCC_AUDIT_GATES=1 enforces them anyway).

const IDLE_MS = Number(process.env.OCC_AUDIT_IDLE_MS ?? 20_000);
const DRAG_MS = 2_500;
const VIEW_MS = 4_000;
const REFRESH_MS = Number(process.env.OCC_AUDIT_REFRESH_MS ?? 22_000);
const VIEWPORT = Object.freeze({ width: 1920, height: 1000 });
const SMALL = Object.freeze({ width: 1366, height: 768 });
const IEM = 'https://mesonet.agron.iastate.edu/api/**';
// The keys of the views (occ-ui/occShortcuts.js) in their order.
const VIEW_KEYS = Object.freeze([['0', 'world'], ['1', 'region'], ['2', 'approach'], ['3', 'airfield'], ['4', 'ramp']]);
const SEARCH = 'Buscar posición, vuelo o matrícula...';

const SCREENS = Object.freeze({
  panorama: Object.freeze({
    path: '/admin-occ/dashboard?view=region',
    api: () => withDenseSky(createConsoleApi()),
    ready: page => page.locator('[data-occ-console]'),
    pick: page => page.getByRole('region', { name: 'Tablero', exact: true }).getByRole('button', { name: /ZZ161/ }).first(),
  }),
  monitoreo: Object.freeze({
    path: '/admin-occ/flight-monitoring?view=region',
    api: () => withDenseSky(createMonitoringApi()),
    ready: page => page.getByRole('region', { name: 'Tablero de vuelos' }),
    pick: page => page.getByTestId('flight-list-item').filter({ hasText: 'ZZ9001' }).first(),
  }),
  posiciones: Object.freeze({
    path: '/admin-occ/positions-map',
    api: () => withDenseSky(createOccApi()),
    ready: page => page.getByTestId('position-map-container'),
    pick: null,
  }),
});
const ONLY = (process.env.OCC_AUDIT_SCREENS ?? '').split(',').map(name => name.trim()).filter(Boolean);
const PROFILE = process.env.OCC_AUDIT_PROFILE === '1';
const GATED = !PROFILE || process.env.OCC_AUDIT_GATES === '1';

async function openScreen(page, isolation, screen) {
  const api = screen.api();
  isolation.setApi(api.handle);
  await page.route(IEM, route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'access-control-allow-origin': route.request().headers().origin ?? '*', 'cache-control': 'no-store' },
    body: JSON.stringify(iemCurrents()),
  }));
  await page.addInitScript(([authKey, bootSeenKey, session]) => {
    window.localStorage.setItem(authKey, JSON.stringify(session));
    window.sessionStorage.setItem(bootSeenKey, String(session.accountId));
  }, [AUTH_STORAGE_KEY, OCC_BOOT_SEEN_KEY, occSession()]);
  const response = await page.goto(screen.path);
  expect(response?.status(), `GET ${screen.path}`).toBe(200);
  await expect(screen.ready(page)).toBeVisible({ timeout: 120_000 });
  return api;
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

async function drag(page, start, ms, direction) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const began = Date.now();
  for (;;) {
    const elapsed = Date.now() - began;
    if (elapsed >= ms) break;
    await page.mouse.move(start.x + direction * 220 * Math.sin((2 * Math.PI * elapsed) / 1_250),
      start.y + 55 * Math.sin((2 * Math.PI * elapsed) / 2_500));
    await page.waitForTimeout(8);
  }
  await page.mouse.up();
}

// The map's keys are read on its root: the focus goes to its canvas first.
async function pressMapKey(page, key) {
  await page.getByTestId('occ-map').locator('canvas.maplibregl-canvas').focus();
  await page.keyboard.press(key);
}

// Clicks `locator` when it shows within a moment; false when the screen has none.
async function clickIfShown(locator, timeout = 3_000) {
  try {
    await locator.waitFor({ state: 'visible', timeout });
    await locator.click({ timeout });
    return true;
  } catch {
    return false;
  }
}

const SCENARIOS = Object.freeze([
  ['idle', async ({ page }) => {
    await page.waitForTimeout(IDLE_MS);
  }],
  ['drag', async ({ page }) => {
    const start = await dragStart(page);
    for (let index = 0; index < 3; index += 1) {
      await drag(page, start, DRAG_MS, index % 2 === 0 ? 1 : -1);
      await page.waitForTimeout(1_000);
    }
  }],
  ['views', async ({ page, map }) => {
    const shown = [];
    for (const [key, view] of VIEW_KEYS) {
      await pressMapKey(page, key);
      await page.waitForTimeout(VIEW_MS);
      const now = await map.getAttribute('data-occ-view');
      if (now === view) shown.push(view);
    }
    return { viewsShown: shown };
  }],
  ['pick', async ({ page, screen }) => {
    let picked = false;
    if (screen.pick) {
      picked = await clickIfShown(screen.pick(page));
    } else {
      const field = page.getByPlaceholder(SEARCH);
      if (await field.count() > 0) {
        await field.fill('A6');
        await field.press('Enter');
        picked = await page.getByTestId('position-detail-drawer').waitFor({ state: 'visible', timeout: 3_000 })
          .then(() => true, () => false);
      }
    }
    await page.waitForTimeout(4_000);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1_000);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1_500);
    return { picked };
  }],
  ['panels', async ({ page, map }) => {
    const header = index => page.locator('[data-occ-floating-panel]').nth(index).locator('button[aria-expanded]').first();
    const count = await page.locator('[data-occ-floating-panel]').count();
    let toggled = 0;
    for (const pass of [0, 1]) {
      for (let index = 0; index < count; index += 1) {
        if (await clickIfShown(header(index), 1_500)) toggled += 1;
        await page.waitForTimeout(400);
      }
      if (pass === 0) await page.waitForTimeout(800);
    }
    const legend = map.getByRole('button', { name: 'Leyenda', exact: true }).first();
    let legendToggles = 0;
    for (let index = 0; index < 2; index += 1) {
      if (await clickIfShown(legend, 1_500)) legendToggles += 1;
      await page.waitForTimeout(600);
    }
    await pressMapKey(page, 'l');
    await page.waitForTimeout(800);
    await pressMapKey(page, 'l');
    await page.waitForTimeout(800);
    return { panels: count, toggled, legendToggles };
  }],
  ['refresh', async ({ page }) => {
    await page.waitForTimeout(REFRESH_MS);
  }],
  ['resize', async ({ page }) => {
    await page.setViewportSize(SMALL);
    await page.waitForTimeout(3_000);
    await page.setViewportSize(VIEWPORT);
    await page.waitForTimeout(3_000);
  }],
]);

test.describe('the fluency audit of the three OCC maps on the GPU', () => {
  // A measurement of the real GPU only, like occ-maps.drag-perf.spec.mjs.
  test.skip(!gpuRun, 'Measured on the real GPU only (OCC_VISUAL_GPU=1).');
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(600_000);

  for (const [name, screen] of Object.entries(SCREENS)) {
    test(`${name}: idle, drag, views, pick, panels, refresh and resize`, async ({ page, isolation }, testInfo) => {
      test.skip(ONLY.length > 0 && !ONLY.includes(name), `OCC_AUDIT_SCREENS=${ONLY.join(',')}`);
      await page.setViewportSize(VIEWPORT);
      await page.addInitScript(installFluencyProbes);
      await openScreen(page, isolation, screen);
      const map = page.getByTestId('occ-map');
      await mapReady(map);
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok', { timeout: 60_000 });
      // Its tiles, the first reads of the traffic and the first blends; then one drag, not counted, for the shaders.
      await page.waitForTimeout(6_000);
      const gpu = await gpuReport(page, testInfo);
      await drag(page, await dragStart(page), 1_000, 1);
      await page.waitForTimeout(1_500);
      const initialView = await map.getAttribute('data-occ-view');
      const cdp = PROFILE ? await openProfiler(page) : null;
      const results = [];
      for (const [scenario, run] of SCENARIOS) {
        const result = await measureScenario(page, cdp, testInfo, `${name}-${scenario}`,
          () => run({ page, map, screen }));
        results.push(result);
        console.log(scenarioLine(name, result));
        // Back to the screen's own view for the next scenario.
        if (scenario === 'views') {
          const key = VIEW_KEYS.find(([, view]) => view === initialView)?.[0];
          if (key) await pressMapKey(page, key);
          await page.waitForTimeout(3_000);
        }
        await page.waitForTimeout(1_000);
      }
      await cdp?.detach();
      const report = { screen: name, initialView, viewport: VIEWPORT, results };
      await testInfo.attach(`${name}-fluency.json`, { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
      recordPerf(`fluency-${name}`, report, gpu);
      for (const result of results) {
        expect(result.frames, `${name} ${result.scenario}: the map drew`).toBeGreaterThan(5);
      }
      const failures = results.flatMap(result => fluencyGateFailures(name, result));
      if (failures.length > 0) console.log(`[fluency] gates (${GATED ? 'enforced' : 'reported'}): ${failures.join('; ')}`);
      if (GATED) {
        expect(failures, `${name}: ≥ ${FLUENCY_GATES.minFps} fps, p95 ≤ ${FLUENCY_GATES.maxP95Ms} ms and no task over `
          + `${FLUENCY_GATES.maxTaskMs} ms while interacting`).toEqual([]);
      }
    });
  }
});
