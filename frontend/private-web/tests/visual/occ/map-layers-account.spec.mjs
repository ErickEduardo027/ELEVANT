import { THEME_STORAGE_KEY } from '../../../src/features/shell/occTheme.js';
import {
  LAYER_PREFERENCES_PATH, createLayerPreferencesServer, layerPreferencesHandler,
} from './fixtures/layerPreferencesApi.mjs';
import { createMonitoringApi } from './fixtures/monitoringApi.mjs';
import { openOccScreen } from './occScreen.mjs';
import { isolate } from '../support/isolate.mjs';
import { VIEW_LABELS, mapReady, screenshotPath, shoot, zoomOf } from '../support/map.mjs';
import { expect, test, theme } from '../support/test.mjs';

// Capas en la cuenta (Erick, 10 December 2026: «en la cuenta, por pantalla y general»; ADR-0043): the layers of the OCC
// maps are the account's, per screen and in a general set for every screen, and no zoom, view, «Seguir» or panel
// changes them. Until then they were kept per view in the browser, the view came from the zoom, and Monitoreo de
// vuelos, which opens on its own framing of the country (`rd`), dropped every click. Here, on Monitoreo, with the
// account's layers on the stub API (fixtures/layerPreferencesApi.mjs), shared by the test's two browser contexts as by
// two computers of one person:
// - a key chosen for this screen is saved to the account once, and stays as chosen through the four views, a zoom of
//   the wheel, «Seguir» on a flight, a reload and a second browser of the same account;
// - from that second browser, a choice for every screen and «Restablecer esta pantalla» reach the first one when it
//   reads the account again;
// - against an API from before the layers were kept (its 404), the choice stays in this browser, through a reload, and
//   the menu says so and why.
// Photographed for review at 1440 × 900 in the theme of the run (OCC_VISUAL_THEME).

const PAGE = '/admin-occ/flight-monitoring';
const VIEWPORT = Object.freeze({ width: 1440, height: 900 });
const VIEWS = Object.freeze(['region', 'approach', 'airfield', 'ramp']);

const capasButton = map => map.getByTestId('map-layers-menu').getByRole('button', { name: 'Capas', exact: true });
const capas = map => map.getByRole('group', { name: 'Capas del mapa' });
const scopeRadio = (map, name) => capas(map).getByRole('group', { name: 'Guardar cambios en' })
  .getByRole('radio', { name, exact: true });
const layerBox = (map, name) => capas(map).getByRole('checkbox', { name, exact: true });
const statusLine = map => capas(map).getByRole('status');
const strip = (page, number) => page.locator('[data-testid="flight-list-item"]').filter({ hasText: number });
// The rail's «Seguir» (the data block of the chosen flight has one too).
const railFollow = map => map.locator('.occ-map-dock').getByRole('button', { name: 'Seguir', exact: true });

// The open menu alone, for a closer look at its field, its line and its origins.
const shootMenu = (map, testInfo, name) => capas(map).screenshot({ path: screenshotPath(testInfo, name) });

async function openMonitoring(page, isolation, layers) {
  const api = createMonitoringApi();
  await openOccScreen(page, isolation, { path: PAGE, viewport: VIEWPORT,
    api: { handle: layers ? layerPreferencesHandler(layers, api.handle) : api.handle } });
  await expect(page.getByRole('region', { name: 'Tablero de vuelos' })).toBeVisible();
  const map = page.getByTestId('occ-map');
  await mapReady(map);
  return { api, map };
}

async function openCapas(map) {
  const button = capasButton(map);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(capas(map)).toBeVisible();
}

async function closeCapas(map) {
  const button = capasButton(map);
  if ((await button.getAttribute('aria-expanded')) === 'true') await button.click();
  await expect(capas(map)).toBeHidden();
}

// A key, its value and where the value comes from, as the menu shows them.
async function expectLayer(map, name, { checked, origin }) {
  await openCapas(map);
  await expect(layerBox(map, name)).toBeChecked({ checked });
  await expect(layerBox(map, name)).toHaveAccessibleDescription(origin);
}

test.describe('the layers of the OCC maps kept in the account (10 December 2026)', () => {
  test('a layer chosen on Monitoreo survives the views, a zoom, «Seguir», a reload and another browser of the account',
    async ({ page, isolation, browser, baseURL, deviceScaleFactor, locale, timezoneId, reducedMotion }, testInfo) => {
      test.setTimeout(600_000);
      const layers = createLayerPreferencesServer();
      const { map } = await openMonitoring(page, isolation, layers);
      await openCapas(map);
      // The field, the line of how the choices are kept, and nothing chosen yet.
      await expect(scopeRadio(map, 'Solo esta pantalla')).toBeChecked();
      await expect(scopeRadio(map, 'Todas las pantallas')).not.toBeChecked();
      await expect(statusLine(map)).toHaveText('Lo que elijas se guarda en tu cuenta');
      expect(layers.reads, 'one read of the account per page').toBe(1);
      const navaids = layerBox(map, 'Radioayudas');
      await expect(navaids).toHaveAccessibleDescription('Por omisión');
      // Nothing to reset: the button says why, and stays where the keyboard finds it.
      const reset = capas(map).getByRole('button', { name: 'Restablecer esta pantalla' });
      await expect(reset).toHaveAccessibleDescription('Esta pantalla no tiene elecciones propias.');
      await expect(reset).toHaveAttribute('aria-disabled', 'true');
      await capas(map).getByText('Esta pantalla no tiene elecciones propias.').scrollIntoViewIfNeeded();
      await shootMenu(map, testInfo, 'capas-cuenta-sin-elecciones-menu');

      // Radioayudas, chosen on Monitoreo's own framing: one save, for this screen only, with no version yet.
      const chosen = !(await navaids.isChecked());
      await navaids.setChecked(chosen);
      await expect(navaids).toHaveAccessibleDescription('Esta pantalla');
      await expect.poll(() => layers.saves.length, { message: 'the choice saved to the account' }).toBe(1);
      expect(layers.saves[0]).toMatchObject({ status: 200, body: { expectedVersion: null, general: {},
        screens: { monitoreo: { navaids: chosen } } } });
      expect(layers.saves[0].idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      await expect(statusLine(map)).toHaveText('Guardado en tu cuenta');
      await shoot(page, testInfo, 'capas-cuenta-monitoreo-1440');
      await shootMenu(map, testInfo, 'capas-cuenta-monitoreo-menu');

      // The four views, whose defaults differ for this key: the choice stays as chosen, and nothing is saved again.
      const switcher = map.getByRole('group', { name: 'Vista del mapa' });
      for (const view of VIEWS) {
        await switcher.getByRole('button', { name: VIEW_LABELS[view], exact: true }).click();
        await expect(map).toHaveAttribute('data-occ-view', view, { timeout: 60_000 });
        await expectLayer(map, 'Radioayudas', { checked: chosen, origin: 'Esta pantalla' });
      }
      // A zoom of the wheel, out of Rampa, over the map itself (the open menu would scroll instead).
      await closeCapas(map);
      const before = await zoomOf(map);
      const box = await map.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 900);
      await page.mouse.wheel(0, 900);
      await expect.poll(() => zoomOf(map), { message: 'the wheel zoomed out' }).toBeLessThan(before - 0.5);
      await expectLayer(map, 'Radioayudas', { checked: chosen, origin: 'Esta pantalla' });

      // «Seguir» on a flight of the board: the camera follows its aircraft; the layers stay.
      await strip(page, 'ZZ111').click();
      const follow = railFollow(map);
      await expect(follow).toBeEnabled({ timeout: 60_000 });
      await follow.click();
      await expect(follow).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => new URL(page.url()).searchParams.get('follow')).toBe('1');
      await expectLayer(map, 'Radioayudas', { checked: chosen, origin: 'Esta pantalla' });
      expect(layers.saves, 'no view, zoom or «Seguir» saved anything').toHaveLength(1);
      await shoot(page, testInfo, 'capas-cuenta-seguir-1440');

      // A reload opens with the choice, read from the account again.
      const readsBefore = layers.reads;
      await page.reload();
      await mapReady(map);
      await expectLayer(map, 'Radioayudas', { checked: chosen, origin: 'Esta pantalla' });
      await expect.poll(() => layers.reads, { message: 'the reload read the account' }).toBeGreaterThan(readsBefore);
      await expect(statusLine(map)).toHaveText('Guardado en tu cuenta');

      // A second browser of the same account, with nothing of it in its storage: the account's choice.
      const second = await browser.newContext({ baseURL, viewport: VIEWPORT, deviceScaleFactor, locale, timezoneId,
        reducedMotion });
      let general;
      try {
        const other = await second.newPage();
        const otherIsolation = await isolate(other, { origin: new URL(baseURL).origin });
        if (theme === 'light') {
          await other.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [THEME_STORAGE_KEY, theme]);
        }
        const { map: otherMap } = await openMonitoring(other, otherIsolation, layers);
        await expectLayer(otherMap, 'Radioayudas', { checked: chosen, origin: 'Esta pantalla' });
        await expect(statusLine(otherMap)).toHaveText('Guardado en tu cuenta');
        await shoot(other, testInfo, 'capas-cuenta-segundo-navegador-1440');

        // «Todas las pantallas» there: Día y noche for every screen, saved over the version it read.
        await scopeRadio(otherMap, 'Todas las pantallas').check();
        const daynight = layerBox(otherMap, 'Día y noche');
        general = !(await daynight.isChecked());
        await daynight.setChecked(general);
        await expect(daynight).toHaveAccessibleDescription('General');
        await expect.poll(() => layers.saves.length).toBe(2);
        expect(layers.saves[1]).toMatchObject({ status: 200, body: { expectedVersion: 'AAAAAAAAAAE=',
          general: { daynight: general }, screens: { monitoreo: { navaids: chosen } } } });

        // «Restablecer esta pantalla»: it asks in line, names the scope, and takes away Monitoreo's own choices only.
        await scopeRadio(otherMap, 'Solo esta pantalla').check();
        await capas(otherMap).getByRole('button', { name: 'Restablecer esta pantalla' }).click();
        const question = capas(otherMap).getByRole('group', { name: /^¿Restablecer esta pantalla\?/ });
        await expect(question).toBeVisible();
        await expect(question.getByRole('button', { name: 'Cancelar' })).toBeFocused();
        await shoot(other, testInfo, 'capas-cuenta-restablecer-1440');
        await shootMenu(otherMap, testInfo, 'capas-cuenta-restablecer-menu');
        await question.getByRole('button', { name: 'Restablecer', exact: true }).click();
        await expect(layerBox(otherMap, 'Radioayudas')).toHaveAccessibleDescription('Por omisión');
        await expect(layerBox(otherMap, 'Día y noche')).toHaveAccessibleDescription('General');
        await expect.poll(() => layers.saves.length).toBe(3);
        expect(layers.saves[2]).toMatchObject({ status: 200, body: { expectedVersion: 'AAAAAAAAAAI=',
          general: { daynight: general }, screens: {} } });
        await expect(statusLine(otherMap)).toHaveText('Guardado en tu cuenta');
        expect(otherIsolation.unexpected, 'requests to an origin the suite does not answer').toEqual([]);
        expect(otherIsolation.glyphMisses, 'glyph ranges the fixtures do not have').toEqual([]);
      } finally {
        await second.close();
      }

      // The first browser reads the account again on its next load: the general choice, and no choice of its own.
      await page.reload();
      await mapReady(map);
      await expectLayer(map, 'Día y noche', { checked: general, origin: 'General' });
      await expect(layerBox(map, 'Radioayudas')).toHaveAccessibleDescription('Por omisión');
      expect(layers.saves.map(entry => entry.status), 'every save the account took').toEqual([200, 200, 200]);
      await shoot(page, testInfo, 'capas-cuenta-general-1440');
    });

  test('against an API without the account layers (its 404) the choice stays in this browser, and the menu says why',
    async ({ page, isolation }, testInfo) => {
      test.setTimeout(300_000);
      const { map } = await openMonitoring(page, isolation, null);
      await openCapas(map);
      await expect(statusLine(map)).toContainText('Solo en este navegador');
      await expect(statusLine(map)).toContainText('El servidor todavía no guarda las capas en la cuenta.');
      const navaids = layerBox(map, 'Radioayudas');
      const chosen = !(await navaids.isChecked());
      await navaids.setChecked(chosen);
      await expect(navaids).toHaveAccessibleDescription('Esta pantalla');
      await shoot(page, testInfo, 'capas-solo-navegador-1440');
      await shootMenu(map, testInfo, 'capas-solo-navegador-menu');

      await page.reload();
      await mapReady(map);
      await expectLayer(map, 'Radioayudas', { checked: chosen, origin: 'Esta pantalla' });
      await expect(statusLine(map)).toContainText('Solo en este navegador');
      // Nothing was sent to an API that cannot keep it.
      expect(isolation.requests.filter(entry => entry.kind === 'api' && entry.method !== 'GET'
        && new URL(entry.url).pathname === LAYER_PREFERENCES_PATH)).toEqual([]);
      // It asked on each page (and may ask again when the window takes the focus, to notice a newer API).
      expect(isolation.requests.filter(entry => entry.kind === 'api'
        && new URL(entry.url).pathname === LAYER_PREFERENCES_PATH).length, 'a read on each page')
        .toBeGreaterThanOrEqual(2);
    });
});
