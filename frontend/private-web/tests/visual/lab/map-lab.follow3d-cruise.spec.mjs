import { occColor } from '../../../src/features/occ-ui/occPalette.js';
import { labIdle, openLab, shoot } from '../support/map.mjs';
import { gpuRun } from '../support/perf.mjs';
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
const SKY_VIEWS = Object.freeze([['Persecución', 82], ['Lateral', 84], ['Muy cerca', 80]]);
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
    for (const [view, pitch] of SKY_VIEWS) {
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


// QA-SEGUIR3D (2026-11-28): «Seguir en 3D» on an aircraft at cruise, every camera view. The QA of 2026-11-28 on the VPS
// (web 4228f297) found two defects there:
// - SEG-01: «Desde arriba» (pitch 0), or «Inclinar hacia el suelo» twice from «Persecución» (72° to 52°), with the pivot
//   10-12 km up hung the page in MapLibre's tile manager and then crashed the tab: at a pitch at or under 60° MapLibre
//   gives every tile the centre's zoom, and each tile's box spans the ground to the centre's height, so every source
//   covered some 13 × 8 km of ground at z17-z18 (kinematics/orbitCamera.js: airPitchFloor keeps the camera above 62°);
// - SEG-02: the followed aircraft froze (model, camera and the panel's readings) while its data moved on: the area in
//   sight of a camera looking at a pivot that high is a speck of ground under the camera, the aircraft outside it, so it
//   was never sampled again (core/OccMap.jsx: trafficZone takes in 10 km round it).
// Here ZZZ752 at FL340 and 450 kt (lab/trafficScenes.js: cruise-follow-air) is followed through every view for
// OCC_CRUISE_VIEW_SECONDS (10) each, «Inclinar hacia el suelo» twice from «Persecución» first, so over a minute at
// cruise. Checked: no long task of 200 ms or more after the first entry, the page answers a ping within a second, and in
// every view the aircraft where the map draws it, the camera's centre and the panel's flight readings move on.

const VIEW_SECONDS = Number(process.env.OCC_CRUISE_VIEW_SECONDS ?? 10);
const CRUISE_VIEWS = Object.freeze(['Persecución', 'Muy cerca', 'Lateral', 'Desde arriba', 'Desde la torre', 'Órbita libre']);
const LONG_TASK_MS = 200;
const PING_MS = 1_000;
// 450 kt is some 230 m/s: a view of 10 s is 2.3 km; a third of it is the floor, for a slow software renderer.
const minTravelM = () => VIEW_SECONDS * 230 / 3;


function haversineM([lng1, lat1], [lng2, lat2]) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** How long the page takes to answer, in ms, or Infinity when it does not within 5 s. */
async function ping(page) {
  const started = Date.now();
  const answered = await Promise.race([
    page.evaluate(() => performance.now()).then(() => true, () => false),
    new Promise(resolve => { setTimeout(() => resolve(false), 5_000); }),
  ]);
  return answered ? Date.now() - started : Infinity;
}

/** Where the map draws the aircraft, the camera, and the panel's flight readings. */
async function reading(page) {
  const state = await page.evaluate(id => {
    const lab = window.__occMapLab;
    return { drawn: lab.frameAt(id), camera: lab.getCamera() };
  }, AIRCRAFT);
  const flight = await panel(page).getByRole('region', { name: 'Vuelo' }).innerText();
  return { ...state, flight: flight.replace(/\s+/g, ' ').trim() };
}

test.describe('«Seguir en 3D» at cruise in every camera view (QA-SEGUIR3D: SEG-01, SEG-02)', () => {
  test.skip(production, 'the map lab is development-only');
  // The camera follows the aircraft every frame only without reduced motion (the suite asks for it by default).
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout((CRUISE_VIEWS.length + 1) * VIEW_SECONDS * 1_000 + 300_000);

  test('stays responsive and keeps the aircraft, the camera and the panel moving', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.__longTasks = [];
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) window.__longTasks.push({ at: entry.startTime, ms: entry.duration });
        }).observe({ type: 'longtask', buffered: true });
      } catch {
        window.__longTasks = null;
      }
    });
    const map = await openLab(page, 'scene=cruise-follow-air');
    await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
    await expect.poll(() => page.evaluate(id => window.__occMapLab.aircraftAt(id), AIRCRAFT)).not.toBeNull();
    expect(await page.evaluate(() => window.__occMapLab.whenIdle())).toBe(true);
    await followButton(page).first().click();
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByRole('region', { name: 'Vuelo' })).toBeVisible();
    // The first entry: the fly-in (FOLLOW_3D_ENTRY_MS) and the first tiles round the aircraft.
    await page.waitForTimeout(4_000);
    const since = await page.evaluate(() => performance.now());
    expect(await page.evaluate(() => window.__longTasks), 'the long tasks API').not.toBeNull();

    const steps = [];
    const run = async (name, act) => {
      await act();
      const samples = [];
      const startedAt = Date.now();
      while (Date.now() - startedAt < VIEW_SECONDS * 1_000) {
        await page.waitForTimeout(Math.min(2_500, VIEW_SECONDS * 1_000 - (Date.now() - startedAt)));
        const pingMs = await ping(page);
        samples.push({ s: Math.round((Date.now() - startedAt) / 100) / 10, pingMs, ...(await reading(page)) });
      }
      steps.push({ name, samples });
      const first = samples[0];
      const last = samples.at(-1);
      console.log(`QA-SEGUIR3D ${name}: ${JSON.stringify(samples.map(sample => ({ s: sample.s, ping: sample.pingMs,
        drawn: sample.drawn?.map(value => Number(value.toFixed(4))), pitch: Number(sample.camera?.pitch?.toFixed(1)),
        zoom: Number(sample.camera?.zoom?.toFixed(2)), flight: sample.flight })))}`);
      for (const sample of samples) expect(sample.pingMs, `${name}: the page answers at ${sample.s} s`).toBeLessThan(PING_MS);
      expect(first.drawn, `${name}: the aircraft drawn`).not.toBeNull();
      expect(haversineM(first.drawn, last.drawn), `${name}: the aircraft moves on`).toBeGreaterThan(minTravelM());
      expect(haversineM(first.camera.center, last.camera.center), `${name}: the camera moves on`)
        .toBeGreaterThan(minTravelM());
      // MapLibre's tile cover stays bounded: with the pivot at cruise the camera never tilts to 60° or under.
      for (const sample of samples) expect(sample.camera.pitch, `${name}: the pitch at ${sample.s} s`).toBeGreaterThan(60);
      expect(new Set(samples.map(sample => sample.flight)).size, `${name}: the panel's readings change`)
        .toBeGreaterThan(1);
    };

    const views = panel(page).getByRole('radiogroup', { name: 'Cámara' });
    await run('Persecución, «Inclinar hacia el suelo» twice', async () => {
      await expect(views.getByRole('radio', { name: 'Persecución' })).toBeChecked();
      for (let press = 0; press < 2; press += 1) {
        await panel(page).getByRole('button', { name: 'Inclinar hacia el suelo' }).click();
      }
    });
    for (const view of CRUISE_VIEWS) {
      await run(view, async () => {
        await views.getByRole('radio', { name: view }).click();
        await expect(views.getByRole('radio', { name: view })).toBeChecked();
      });
    }

    const longTasks = (await page.evaluate(() => window.__longTasks)).filter(task => task.at >= since);
    await testInfo.attach('follow3d-cruise.json', {
      body: JSON.stringify({ viewSeconds: VIEW_SECONDS, longTasks, steps }, null, 2), contentType: 'application/json',
    });
    console.log(`QA-SEGUIR3D long tasks after the entry: ${JSON.stringify(longTasks.map(task => Math.round(task.ms)))}`);
    await expect(panel(page)).toBeVisible();
    // 2026-11-29 (integration of the QA, ADR-0043): on SwiftShader every frame drawn in software after the warm-up
    // takes 243-365 ms; on the real GPU (OCC_VISUAL_GPU=1, Intel UHD) not one long task in every view. So the ceiling
    // is gated on the GPU only, as map-lab.follow3d-freeze.spec.mjs; on SwiftShader the tasks are printed and attached.
    if (!gpuRun) return;
    expect(Math.max(0, ...longTasks.map(task => task.ms)), 'the longest task after the first entry')
      .toBeLessThan(LONG_TASK_MS);
  });
});
