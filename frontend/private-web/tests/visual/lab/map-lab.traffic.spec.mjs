import { NOON, labIdle, mapReady, openLab, shoot } from '../support/map.mjs';
import { expect, production, test } from '../support/test.mjs';

// The traffic of PR M5 in Chrome: the traffic scenes of the lab (synthetic air pictures, no provider) photographed at
// the laptop sizes of the presentation, 1440 × 900 and 1920 × 1080, in the Región, Aproximación and Rampa views, for a
// person to review in test-results/visual. Beside the pictures it checks what must hold on every one: the credit of
// the aircraft data is on screen once, as a link, out of the attribution, and the legend lists the traffic. Step c adds
// the chosen aircraft (its data block, its cyan and its route) and the layers menu; a stale aircraft chosen says since
// when it is not updated.

const SCENES = Object.freeze([
  ['region-traffic-mixed', 'region'],
  ['approach-traffic-demo', 'approach'],
  ['ramp-traffic-ground', 'ramp'],
  ['approach-traffic-estimated-stale', 'approach'],
]);
const SIZES = Object.freeze([[1440, 900], [1920, 1080]]);
const CREDIT = 'Red ADS-B de prueba';

const legendItems = page => page.getByRole('list', { name: 'Leyenda' }).getByRole('listitem');
const labCanvas = page => page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas');
const urlKey = (page, key) => new URL(page.url()).searchParams.get(key);
// ZZ700, the departure of the region scene, drawn as its flight (lab/trafficScenes.js, testing/trafficFixtures.js).
const ZZ700 = 'f:l:5c000000-0000-4000-8000-000000000700';

/** Clicks the aircraft of the lab's scene (`f:<flightKey>` or `h:<hex>`) where the map draws it. */
async function clickAircraft(page, id) {
  const point = await page.evaluate(aircraft => {
    const at = window.__occMapLab.aircraftAt(aircraft);
    return at ? window.__occMapLab.project(at) : null;
  }, id);
  expect(point, `the pixel of ${id}`).not.toBeNull();
  const box = await labCanvas(page).boundingBox();
  await page.mouse.click(box.x + point.x, box.y + point.y);
}

test.describe('map lab traffic', () => {
  test.skip(production, 'The map lab exists in development only.');

  test('screenshots of the traffic scenes at 1440 × 900 and 1920 × 1080', async ({ page }, testInfo) => {
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (const [scene, view] of SCENES) {
        const map = await openLab(page, `scene=${scene}&t=${NOON}`);
        await expect(map).toHaveAttribute('data-occ-view', view);
        await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
        await labIdle(page);
        // The credit of the aircraft data stays in sight while traffic is on screen, as a link.
        await expect(page.getByTestId('map-source-status').getByRole('link', { name: CREDIT })).toBeVisible();
        await expect(legendItems(page).first()).toBeVisible();
        await shoot(page, testInfo, `${scene}-${width}`);
      }
    }
  });

  test('each view explains its own traffic and credits the source once', async ({ page }, testInfo) => {
    await openLab(page, `scene=region-traffic-mixed&t=${NOON}`);
    await labIdle(page);
    await expect(legendItems(page)).toContainText(['Vuelo de AVIAM que llega', 'Vuelo de AVIAM que sale', 'Otro tráfico',
      'Sin actualizar', 'Estela']);
    // One credit of the aircraft data, the line at the bottom left: the attribution keeps the base map's credits.
    await expect(page.locator('a', { hasText: CREDIT })).toHaveCount(1);
    await expect(page.getByTestId('map-lab-map').locator('.maplibregl-ctrl-attrib-inner')).not.toContainText('Datos de aeronaves');

    // Other traffic shows its tag while the pointer is on it.
    const point = await page.evaluate(() => {
      const at = window.__occMapLab.aircraftAt('h:f0b005');
      return at ? window.__occMapLab.project(at) : null;
    });
    expect(point, 'the pixel of ZZZ190').not.toBeNull();
    const box = await page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas').boundingBox();
    await page.mouse.move(box.x + point.x, box.y + point.y);
    await expect(page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas')).toHaveCSS('cursor', 'pointer');
    await labIdle(page);
    await shoot(page, testInfo, 'region-traffic-hover-1440');

    // ZZZ612, whose last position is from 10:59, chosen by its address: its tag and its block say since when, in the
    // words of the stale tag (contracts 2.4), never its age.
    await openLab(page, `scene=region-traffic-mixed&t=${NOON}&hex=f0a006`);
    const stale = page.getByRole('dialog', { name: 'Vuelo ZZZ612' });
    await expect(stale).toContainText('Sin actualizar desde las 10:59');
    await expect(stale).not.toContainText('Sin señal');
    await labIdle(page);
    await shoot(page, testInfo, 'region-traffic-stale-selected-1440');

    // The ramp lists the aircraft on the ground and the demo approach its plate and ring (PR M6: drawn where its
    // trajectory has it; its estimated route comes with the chosen flight's route).
    await openLab(page, `scene=ramp-traffic-ground&t=${NOON}`);
    await labIdle(page);
    await expect(legendItems(page)).toContainText(['Vuelo de AVIAM que llega', 'Vuelo de AVIAM que sale',
      'Otro tráfico en tierra']);
    await openLab(page, `scene=approach-traffic-demo&t=${NOON}`);
    await labIdle(page);
    await expect(legendItems(page)).toContainText(['Vuelo de AVIAM que llega', 'Demo', 'est.', 'Estela']);
    await openLab(page, `scene=approach-traffic-estimated-stale&t=${NOON}`);
    await labIdle(page);
    await expect(page.getByTestId('map-source-status').getByRole('status'))
      .toHaveText('Tráfico con retraso: último dato hace 1 min.');
  });

  test('screenshots of the data block, the selection and the layers menu at 1440 × 900 and 1920 × 1080', async ({ page }, testInfo) => {
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      // ZZ161 chosen: its data block docked at the top left, the aircraft in cyan with its ring, and its route.
      const map = await openLab(page, `scene=region-traffic-selected&t=${NOON}`);
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
      const block = page.getByRole('dialog', { name: 'Vuelo ZZ161' });
      await expect(block).toBeVisible();
      await expect(block).toContainText('Llega 11:10 · en 10 min');
      await expect(block).toContainText('En vivo · hace 4 s');
      await expect(block.getByRole('link', { name: 'Ver escala' })).toBeVisible();
      await labIdle(page);
      await shoot(page, testInfo, `region-traffic-selected-${width}`);
      // The same flight from the approach view, where its route reads (PR M6): what it flew observed, estimated from
      // Miami, and still to fly over 08 down to A5, with its marked points.
      await page.evaluate(() => window.__occMapLab.flyToPreset('approach'));
      await expect(map).toHaveAttribute('data-occ-view', 'approach');
      await labIdle(page);
      await expect(legendItems(page)).toContainText(['Recorrido observado', 'Trayecto estimado', 'Ruta prevista',
        'Puntos de la ruta']);
      await shoot(page, testInfo, `approach-traffic-selected-route-${width}`);

      // Another airline's aircraft chosen by its address: «Otro tráfico», only what it flew, and no link.
      await openLab(page, `scene=approach-traffic-hex-selected&t=${NOON}`);
      const other = page.getByRole('dialog', { name: 'Vuelo ZZZ880' });
      await expect(other).toContainText('Otro tráfico');
      await expect(other.getByRole('link')).toHaveCount(0);
      await labIdle(page);
      await shoot(page, testInfo, `approach-traffic-hex-selected-${width}`);

      // The layers menu open over the region's traffic.
      await openLab(page, `scene=region-layers-menu&t=${NOON}`);
      await expect(page.getByRole('group', { name: 'Tráfico' })).toBeVisible();
      await expect(page.getByRole('checkbox', { name: 'Vuelos de AVIAM' })).toBeDisabled();
      await labIdle(page);
      await shoot(page, testInfo, `region-layers-menu-${width}`);
    }
  });

  test('a click chooses an aircraft, L opens the layers menu, one Esc closes only it, and its choices last as long as the page', async ({ page, isolation }, testInfo) => {
    await openLab(page, `scene=region-traffic-mixed&t=${NOON}`);
    await labIdle(page);
    // A click on other traffic writes its address and opens its block; a click on the AVIAM arrival writes its key.
    await clickAircraft(page, 'h:f0b005');
    await expect.poll(() => urlKey(page, 'hex')).toBe('f0b005');
    await expect(page.getByRole('dialog', { name: 'Vuelo ZZZ190' })).toContainText('Otro tráfico');
    await clickAircraft(page, ZZ700);
    await expect.poll(() => urlKey(page, 'flightId')).toMatch(/^l:/);
    expect(urlKey(page, 'hex')).toBeNull();
    const departure = page.getByRole('dialog', { name: 'Vuelo ZZ700' });
    await expect(departure).toContainText('Salió');
    await labIdle(page);
    await shoot(page, testInfo, 'region-traffic-departure-selected-1440');

    // L opens the menu from the map; the first Esc closes it and keeps the flight; the second lets the flight go.
    await labCanvas(page).focus();
    await page.keyboard.press('l');
    const group = page.getByRole('group', { name: 'Tráfico' });
    await expect(group).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(group).toBeHidden();
    await expect(departure).toBeVisible();
    expect(urlKey(page, 'flightId')).not.toBeNull();
    await page.keyboard.press('Escape');
    await expect(departure).toBeHidden();
    await expect.poll(() => urlKey(page, 'flightId')).toBeNull();

    // The labels of all the traffic, turned on with the menu, stay on when the menu closes and when the view changes.
    const map = page.getByTestId('occ-map');
    const button = page.getByRole('button', { name: 'Capas' });
    const labels = page.getByRole('checkbox', { name: 'Etiquetas de todo el tráfico' });
    await button.click();
    await expect(labels).not.toBeChecked();
    await labels.check();
    await labIdle(page);
    await shoot(page, testInfo, 'region-traffic-all-labels-1440');
    await page.keyboard.press('Escape');
    await expect(group).toBeHidden();
    await button.click();
    await expect(labels).toBeChecked();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__occMapLab.flyToPreset('approach'));
    await expect(map).toHaveAttribute('data-occ-view', 'approach');
    await labIdle(page);
    await button.click();
    await expect(labels).toBeChecked();
    // The lab is no screen of the OCC: since the layers are the account's (10 December 2026), its choices stay in the
    // page's memory. A reload opens with the view's own layers, nothing is kept in the browser and the account is never
    // asked. What a reload keeps on a screen of the OCC is in occ/map-layers-account.spec.mjs.
    await page.reload();
    await mapReady(map);
    await button.click();
    await expect(labels).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Vuelos de AVIAM' })).toBeChecked();
    expect(await page.evaluate(() => Object.keys(window.localStorage)
      .filter(key => key.startsWith('elevant-occ-map-layers:')))).toEqual([]);
    expect(isolation.requests.map(entry => new URL(entry.url).pathname)
      .filter(pathname => pathname.endsWith('/me/preferences/occ-map-layers'))).toEqual([]);
  });
});
