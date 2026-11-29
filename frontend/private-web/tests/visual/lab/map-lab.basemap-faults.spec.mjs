import { openLab } from '../support/map.mjs';
import { OPENFREEMAP_ORIGIN, TILEJSON_URL, tileRequest } from '../support/isolate.mjs';
import { expect, production, test } from '../support/test.mjs';

// FOLLOW-ALTITUD (2026-11-28): the notice of the base map («No se pudo cargar el mapa base; reintentando…») never comes
// back once the base map has drawn a tile, on a network that cuts or holds some of its requests. On the VPS (e17a01d1)
// this PC's network cut 228 of 942 tile requests while «Seguir en 3D» followed AA752 at cruise, and in one of two runs
// the notice showed while following. Here the suite's own answers (support/isolate.mjs) go through a route of this spec
// that breaks some of them at the network level: one tile request in four reset (`connectionreset`), or one in five
// held 20 s without an answer and then timed out; and the TileJSON reset or held. The notice is watched by a
// MutationObserver on the map (its `data-occ-basemap` and the chip), so a notice that shows for one frame is caught.

const SECONDS = Number(process.env.OCC_FAULTS_SECONDS ?? 45);
const HANG_MS = 20_000;
const AIRCRAFT = 'h:f0e752';
const NOTICE = 'No se pudo cargar el mapa base; reintentando… Los datos de ELEVANT siguen en el mapa.';

const followButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });
const panel = page => page.getByTestId('follow-3d-panel');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Breaks the base map's requests as `faults` says: `tiles` is null, 'reset' (one in four reset) or 'hang' (one in five
 * held HANG_MS, then timed out); `tilejson` is the list of what the next TileJSON reads do ('reset' or 'hang'), the
 * ones after it are answered. Returns the log of what it did.
 */
async function breakBasemap(page, faults) {
  const log = { tiles: 0, reset: 0, held: 0, tilejson: [], faults };
  await page.route(url => url.origin === OPENFREEMAP_ORIGIN, async route => {
    const url = new URL(route.request().url());
    if (url.href === TILEJSON_URL) {
      const fault = log.faults.tilejson.shift() ?? null;
      log.tilejson.push({ at: Date.now(), fault });
      if (fault === 'reset') return route.abort('connectionreset');
      if (fault === 'hang') {
        await pause(HANG_MS);
        return route.abort('timedout').catch(() => {});
      }
      return route.fallback();
    }
    if (tileRequest(url) === null) return route.fallback();
    log.tiles += 1;
    if (log.faults.tiles === 'reset' && log.tiles % 4 === 1) {
      log.reset += 1;
      return route.abort('connectionreset');
    }
    if (log.faults.tiles === 'hang' && log.tiles % 5 === 2) {
      log.held += 1;
      await pause(HANG_MS);
      return route.abort('timedout').catch(() => {});
    }
    return route.fallback();
  });
  return log;
}

/** From now on, every moment the map shows the base map's notice, with the time since the watch began. */
async function watchNotice(page) {
  await page.getByTestId('occ-map').evaluate((node, notice) => {
    const seen = [];
    const startedAt = performance.now();
    const check = () => {
      const chip = [...node.querySelectorAll('[role="status"]')].some(item => item.textContent.includes(notice));
      if (node.getAttribute('data-occ-basemap') === 'degraded' || chip) {
        seen.push({ ms: Math.round(performance.now() - startedAt), basemap: node.getAttribute('data-occ-basemap') });
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(node, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['data-occ-basemap'] });
    check();
    window.__basemapNotice = { seen, stop: () => observer.disconnect() };
  }, NOTICE);
  return () => page.evaluate(() => window.__basemapNotice.seen);
}

/** The browser takes the WebGL context away and gives it back: MapLibre 6.16 rebuilds its style and reads the TileJSON again. */
async function loseAndRestoreContext(page) {
  await page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas').evaluate(node => new Promise(resolve => {
    const lose = node.getContext('webgl2').getExtension('WEBGL_lose_context');
    node.addEventListener('webglcontextlost', () => setTimeout(() => {
      lose.restoreContext();
      resolve();
    }, 100), { once: true });
    lose.loseContext();
  }));
}

test.describe('the base map\'s notice on a network that cuts requests (FOLLOW-ALTITUD)', () => {
  test.skip(production, 'the map lab is development-only');
  test.use({ reducedMotion: 'no-preference' });
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  for (const fault of ['reset', 'hang']) {
    test(`with its TileJSON failing at load (${fault}) shows the notice, then clears it by itself`, async ({ page }) => {
      test.setTimeout(120_000);
      const log = await breakBasemap(page, { tiles: null, tilejson: fault === 'reset' ? ['reset', 'reset'] : ['hang'] });
      const map = await openLab(page, 'scene=cruise-follow-ground');
      await expect(map).toHaveAttribute('data-occ-basemap', 'degraded', { timeout: 15_000 });
      await expect(page.locator('.occ-map-chip')).toHaveText(NOTICE);
      // 2 s and 5 s later (reset), or 8 s and 2 s later (hang: the attempt drops the held read and asks again).
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok', { timeout: 20_000 });
      await expect(page.getByText(NOTICE)).toHaveCount(0);
      expect(log.tilejson.map(entry => entry.fault)).toEqual(fault === 'reset' ? ['reset', 'reset', null] : ['hang', null]);
    });
  }

  for (const fault of ['reset', 'hang']) {
    test(`once drawn, never shows it while panning, following at cruise for ${SECONDS} s and after a TileJSON re-read: tiles ${fault}`, async ({ page, isolation }, testInfo) => {
      test.setTimeout(SECONDS * 1_000 + 180_000);
      const log = await breakBasemap(page, { tiles: fault, tilejson: [] });
      const map = await openLab(page, 'scene=cruise-follow-air');
      // The first tile drawn: from here on the notice must never show.
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
      const noticeSeen = await watchNotice(page);

      // Panning: four drags across the map, each asking for new tiles.
      const box = await page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas').boundingBox();
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      for (const [dx, dy] of [[-400, 0], [0, -300], [400, 0], [0, 300]]) {
        await page.mouse.move(middle.x, middle.y);
        await page.mouse.down();
        await page.mouse.move(middle.x + dx, middle.y + dy, { steps: 12 });
        await page.mouse.up();
        await page.waitForTimeout(1_500);
      }
      const panned = log.tiles;

      // Following the aircraft at cruise.
      await expect.poll(() => page.evaluate(id => window.__occMapLab.aircraftAt(id), AIRCRAFT)).not.toBeNull();
      await followButton(page).first().click();
      await expect(panel(page)).toBeVisible();
      await page.waitForTimeout(SECONDS * 1_000);
      await expect(panel(page)).toBeVisible();
      const followed = log.tiles;

      // A TileJSON re-read whose first read is cut: the rebuilt source loads again by itself, without the notice.
      log.faults.tilejson.push('reset');
      const reads = log.tilejson.length;
      const answeredBefore = isolation.count('tile');
      await loseAndRestoreContext(page);
      await expect.poll(() => log.tilejson.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(reads + 2);
      expect(log.tilejson.slice(reads).map(entry => entry.fault)).toEqual(['reset', null]);
      await expect.poll(() => isolation.count('tile'), { timeout: 20_000 }).toBeGreaterThan(answeredBefore);
      await page.waitForTimeout(5_000);

      const seen = await noticeSeen();
      const result = { fault, seconds: SECONDS, tiles: log.tiles, reset: log.reset, held: log.held, panned, followed,
        tilejson: log.tilejson.map(entry => entry.fault), seen, basemap: await map.getAttribute('data-occ-basemap') };
      console.log(`FOLLOW-ALTITUD basemap faults (${fault}): ${JSON.stringify(result)}`);
      await testInfo.attach(`basemap-faults-${fault}.json`, { body: JSON.stringify(result, null, 2),
        contentType: 'application/json' });
      // The faults really happened, and the notice never showed.
      expect(fault === 'reset' ? log.reset : log.held).toBeGreaterThan(0);
      expect(seen, 'the notice of the base map once it had drawn a tile').toEqual([]);
      expect(result.basemap).toBe('ok');
    });
  }
});
