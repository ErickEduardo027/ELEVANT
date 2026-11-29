import { occColor } from '../../../src/features/occ-ui/occPalette.js';
import { labIdle, openLab, shoot } from '../support/map.mjs';
import { expect, production, test } from '../support/test.mjs';

// QA-CAMARA-CRUCERO (2026-11-28): «Seguir en 3D» of an aircraft at cruise. On the VPS (28-nov) «Persecución» of UA420
// and B6495 at FL230-FL340 looked almost straight down on the sea, with no horizon: MapLibre 6.16 places its sky above
// a horizon set by the pitch alone (getMercatorHorizon), which at the ground presets' 72° sat in the top tenth of the
// map, under the panels. In the air «Persecución», «Lateral» and «Muy cerca» now tilt to 82°, 84° and 80°
// (kinematics/orbitCamera.js: ORBIT_AIR_CHASE_PITCH). Here ZZZ752 at FL340 and 450 kt (lab/trafficScenes.js:
// cruise-follow-air, the scene's 11:00 in Punta Cana) is followed with each view, screenshots in test-results/visual for
// review, and for «Persecución» the top band of the map between the panels must show the day's sky (core/mapSky.js:
// --occ-accent-soft into the --occ-line-strong haze), while the band under the aircraft shows the ground.

const AIRCRAFT = 'h:f0e752';
const VIEWS = Object.freeze([['Persecución', 82], ['Lateral', 84], ['Muy cerca', 80]]);
// The day's sky of the dark theme, top to horizon, and how far (RGB distance) a pixel of it may stand from the line
// between the two (the screenshot's rounding and MapLibre's dithering of the blend).
const SKY = Object.freeze([occColor('accent-soft', 'dark'), occColor('line-strong', 'dark')]);
const SKY_TOLERANCE = 14;

const followButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });
const panel = page => page.getByTestId('follow-3d-panel');
const rgb = hex => [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16));

// The RGB distance of `pixel` from the segment between colours `a` and `b`.
function distanceToBlend(pixel, a, b) {
  const ab = b.map((value, i) => value - a[i]);
  const ap = pixel.map((value, i) => value - a[i]);
  const t = Math.max(0, Math.min(1, ap.reduce((sum, value, i) => sum + value * ab[i], 0)
    / ab.reduce((sum, value) => sum + value * value, 0)));
  return Math.hypot(...ap.map((value, i) => value - t * ab[i]));
}

// The pixels of a band of the page's screenshot (`png`), `{ x, y, width, height }` in page pixels, every 4th of each
// row and column, decoded by the browser.
async function bandPixels(page, png, band) {
  return page.evaluate(async ({ data, box }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const { data: rgba } = context.getImageData(box.x, box.y, box.width, box.height);
    const pixels = [];
    for (let y = 0; y < box.height; y += 4) {
      for (let x = 0; x < box.width; x += 4) {
        const at = (y * box.width + x) * 4;
        pixels.push([rgba[at], rgba[at + 1], rgba[at + 2]]);
      }
    }
    return pixels;
  }, { data: png.toString('base64'), box: band });
}

// SEG-10 (2026-11-29): below 0.1 NM the scale is in metres (core/mapScale.js), so «Muy cerca» reads «N m» and not
// «0.001 NM»; at the screens' sizes the scale, bottom right, stays clear of the altitude legend, bottom left.
const SCALE_VIEWPORTS = Object.freeze([[1366, 768], [1440, 900], [1920, 1080]]);
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function closeUpScale(page) {
  const scale = page.getByTestId('map-lab-map').locator('.maplibregl-ctrl-scale');
  const legend = page.getByTestId('altitude-legend');
  const before = page.viewportSize();
  for (const [width, height] of SCALE_VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await expect(scale, `the scale of «Muy cerca» at ${width} × ${height}`).toHaveText(/^\d+\s?m$/);
    if (!(await legend.isVisible())) continue;
    const [scaleBox, legendBox] = [await scale.boundingBox(), await legend.boundingBox()];
    expect(overlaps(scaleBox, legendBox), `the scale over the altitude legend at ${width} × ${height}`).toBe(false);
  }
  await page.setViewportSize(before);
  await labIdle(page);
}

test.describe('«Seguir en 3D» at cruise looks out to the horizon and the sky (QA-CAMARA-CRUCERO)', () => {
  test.skip(production, 'the map lab is development-only');

  test('«Persecución», «Lateral» and «Muy cerca» at FL340 show the sky above the horizon', async ({ page }, testInfo) => {
    await openLab(page, 'scene=cruise-follow-air');
    await expect.poll(() => page.evaluate(id => window.__occMapLab.aircraftAt(id), AIRCRAFT)).not.toBeNull();
    await labIdle(page);
    await followButton(page).first().click();
    await expect(panel(page)).toBeVisible();
    const canvas = page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas');
    const sky = SKY.map(rgb);
    for (const [view, pitch] of VIEWS) {
      await panel(page).getByRole('radio', { name: view }).click();
      await expect(panel(page).getByRole('radio', { name: view })).toBeChecked();
      // Under the suite's reduced motion the camera jumps to the orbit on the loop's next tick.
      await expect.poll(async () => (await page.evaluate(() => window.__occMapLab.getCamera()))?.pitch ?? 0)
        .toBeCloseTo(pitch, 0);
      await labIdle(page);
      await shoot(page, testInfo, `follow3d-cruise-${view === 'Muy cerca' ? 'muy-cerca' : view.toLowerCase()}`);
      if (view === 'Muy cerca') await closeUpScale(page);
      if (view !== 'Persecución') continue;
      // Between the panels: the top band of the map (its top 4-15 %) and a band under the aircraft (its 70-85 %).
      const box = await canvas.boundingBox();
      const png = await page.screenshot();
      const band = (from, to) => ({ x: Math.round(box.x + box.width * 0.3), y: Math.round(box.y + box.height * from),
        width: Math.round(box.width * 0.3), height: Math.round(box.height * (to - from)) });
      const skyShare = pixels => pixels.filter(pixel => distanceToBlend(pixel, ...sky) <= SKY_TOLERANCE).length
        / pixels.length;
      const top = skyShare(await bandPixels(page, png, band(0.04, 0.15)));
      const ground = skyShare(await bandPixels(page, png, band(0.7, 0.85)));
      console.log(`QA-CAMARA-CRUCERO «Persecución» at FL340: sky in the top band ${top.toFixed(3)}, under the aircraft ${
        ground.toFixed(3)}`);
      expect(top, 'the share of sky in the top band of the map').toBeGreaterThanOrEqual(0.95);
      expect(ground, 'the share of sky under the aircraft').toBeLessThanOrEqual(0.2);
    }
  });
});
