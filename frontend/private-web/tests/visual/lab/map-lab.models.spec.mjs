import { readFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { CODE_AIRCRAFT } from '../../../src/features/maps/aircraft/codeSpecs.js';
import { AIRCRAFT_TYPES } from '../../../src/features/maps/aircraft/types.js';
import { NOON, labIdle, openLab } from '../support/map.mjs';
import { expect, production, test } from '../support/test.mjs';

// M5 (2026-11-28): the visual review of the third-party 3D models (public/models/aircraft) in Chrome's real WebGL
// (SwiftShader where there is no GPU). The lab's gallery scene (lab/aircraftShowcaseScene.js: GALLERY_AIRCRAFT) has each
// type three times with three liveries; each one is chosen in turn, so it draws its L2 model while the other two, 160 m
// away, draw their L1 model, and it is seen up close from the side, three quarters ahead and high up behind, as the
// liveries spec frames the showcase. Each picture is cut round the aircraft, and one contact sheet per type puts its
// nine pictures together (the rows its liveries, the columns its views) for a person to review: in
// test-results/visual/models, or in the folder OCC_MODELS_SHOTS names. One test per type: --grep B738 reruns one.
// Modelos 3D v2 (PR 4): a second sheet per type shows its moving parts and its own lights, forced through the lab's
// setPartsOverride on its first aircraft seen three quarters ahead: gear down with full flaps, the gear in transit with
// half flaps, clean, and by night (the scene airfield-3d-models-night) with its navigation, beacon, strobe, landing and
// taxi lights on and the pools of its lamps on the ground.
// Modelos 3D v2 (PR 5): two more pictures on that sheet from low beside it, the eye under the wing (the lab's
// lowSideView, lab/lowSideCamera.js), with the gear down and in transit, so the main gear shows between the belly and
// the ground.
// Modelos 3D v2 (PR 7): the types drawn by code (aircraft/codeSpecs.js) stand in the gallery with the manifest's; and
// every parts sheet ends with the landing roll: full flaps, the spoilers up and the thrust reversers open. The types
// drawn by code add three more from low beside them: from ahead and from behind, clean (the cockpit's glass, the belly
// once the gear is up, the registration under the tail), and from ahead at the traffic's level, L1 (setDetailOverride).

const manifest = JSON.parse(readFileSync(path.resolve('public/models/aircraft/manifest.json'), 'utf8'));
// The gallery's aircraft, as lab/aircraftShowcaseScene.js lays them out: three per type, in the order of GALLERY_TYPES
// (its GALLERY_ORDER, then any other type of the manifest v2 by its code).
const GALLERY_ORDER = Object.freeze([
  'A319', 'A320', 'A20N', 'A321', 'A21N', 'A332', 'A333', 'A339', 'B737', 'B738', 'B739', 'B38M', 'B39M', 'B752',
  'B772', 'B77W', 'B788', 'B789', 'E190', 'E195', 'CRJ9', 'AT76',
]);
const MODEL_TYPES = [...Object.keys(manifest.aircraft), ...Object.keys(CODE_AIRCRAFT)];
const nameOf = type => manifest.aircraft[type]?.name ?? CODE_AIRCRAFT[type]?.name ?? '';
const lengthOf = type => manifest.aircraft[type]?.dims?.lengthM ?? AIRCRAFT_TYPES[type]?.lengthM ?? 38;
// The level the followed aircraft of a type draws: its L2 model when the manifest names one, else its L1 (v2: some
// types have no L2 yet). A type drawn by code has both.
const heroLevel = type => (CODE_AIRCRAFT[type] || manifest.aircraft[type]?.files?.l2 ? 'l2' : 'l1');
const GALLERY_TYPES = Object.freeze([...GALLERY_ORDER.filter(type => MODEL_TYPES.includes(type)),
  ...MODEL_TYPES.filter(type => !GALLERY_ORDER.includes(type)).sort()]);
const TRACK = 73.8;
// The views: from the right side, three quarters ahead on the left, and high up behind on the right.
const VIEWS = Object.freeze([
  ['side', track => track - 90, 65, 19.4],
  ['three-quarter', track => track + 135, 60, 19.2],
  ['high', track => track + 30, 35, 18.8],
]);
// The cut round the aircraft (at the centre of the map), and its size on the contact sheet, in CSS pixels. The pictures
// are taken at twice the pixel density, so the lettering and the logos can be read (QA of 2026-11-28).
const CUT = Object.freeze({ width: 600, height: 360 });
const TILE = Object.freeze({ width: 600, height: 360 });
const SCALE = 2;

// 22:00 in Punta Cana: the night of the lab's 3D scenes (lab/scenes.js: NIGHT_INSTANT).
const NIGHT = '2026-11-14T02:00:00.000Z';
// The low view of the second sheet: from the side as VIEWS[0], the eye `eyeM` over the ground, under the wing of every
// type (the low wings of the regional jets start a little over a metre up at the root; the ATR and the Dash 8 carry
// theirs on top), and the aircraft's length and a little more across the ground, so the main gear shows whole near
// the middle of the picture.
// The cut goes up to keep the belly (`targetM` over the ground) in its middle: at 85° the aircraft shows above the
// centre of the map.
const LOW = Object.freeze({ eyeM: 1, targetM: 2.5, minPitch: 80 });
const lowDistanceM = lengthM => Math.min(80, Math.max(35, lengthM * 1.2));
// The second sheet: [name, scene, instant, the parts and lights forced, the camera (one of VIEWS or of LOW_BEARINGS), the
// level forced].
const LOW_BEARINGS = Object.freeze({ low: track => track - 90, 'low-front': track => track + 180,
  'low-rear': track => track + 20 });
const POSES = Object.freeze([
  ['gear-flaps', 'airfield-3d-models', NOON, { gear: 1, flap: 1, spoiler: 0, reverser: 0, spin: 1,
    lights: { nav: true, beacon: true } }, 'three-quarter'],
  ['gear-transit', 'airfield-3d-models', NOON, { gear: 0.5, flap: 0.5, spoiler: 0, reverser: 0, spin: 1,
    lights: { nav: true, beacon: true } }, 'three-quarter'],
  ['clean', 'airfield-3d-models', NOON, { gear: 0, flap: 0, spoiler: 0, reverser: 0, spin: 1,
    lights: { nav: true, beacon: true } }, 'three-quarter'],
  ['gear-low', 'airfield-3d-models', NOON, { gear: 1, flap: 0, spoiler: 0, reverser: 0, spin: 1,
    lights: { nav: true, beacon: true } }, 'low'],
  ['gear-transit-low', 'airfield-3d-models', NOON, { gear: 0.5, flap: 0, spoiler: 0, reverser: 0, spin: 1,
    lights: { nav: true, beacon: true } }, 'low'],
  ['night', 'airfield-3d-models-night', NIGHT, { gear: 1, flap: 0.35, spoiler: 0, reverser: 0, spin: 1,
    lights: { nav: true, beacon: true, strobes: true, landing: true, taxi: true, logo: true, cabin: true } },
  'three-quarter'],
  ['landing-roll', 'airfield-3d-models', NOON, { gear: 1, flap: 1, spoiler: 1, reverser: 1, spin: 1,
    lights: { nav: true, beacon: true, strobes: true } }, 'high'],
]);

// The further pictures of a type drawn by code; the last one forces the traffic's level (setDetailOverride).
const CLEAN = Object.freeze({ gear: 0, flap: 0, spoiler: 0, reverser: 0, spin: 1, lights: { nav: true, beacon: true } });
const CODE_POSES = Object.freeze([
  ['clean-front', 'airfield-3d-models', NOON, CLEAN, 'low-front'],
  ['clean-rear', 'airfield-3d-models', NOON, CLEAN, 'low-rear'],
  ['front-l1', 'airfield-3d-models', NOON, CLEAN, 'low-front', 'l1'],
]);

// How many zoom levels the camera stays back from a type of `lengthM` (below the view's): the longer the aircraft, the
// further back. PR 6: a type under 20 m (the light single, the King Air, the helicopters) comes as near as the map goes
// (mapEngine.js: ENGINE_MAX_ZOOM, 19.5), and its pictures from above are cut to half the size (cutOf), so its model fills
// them as an airliner's does.
const backOf = lengthM => (lengthM < 20 ? Math.max(-1.5, Math.log2(lengthM / 20)) : Math.max(0, Math.log2(lengthM / 40)));

const cutOf = lengthM => (lengthM < 20 ? { width: CUT.width / 2, height: CUT.height / 2 } : CUT);

const shotsDir = testInfo => process.env.OCC_MODELS_SHOTS ?? path.join(testInfo.project.outputDir, 'models');
const hexOf = (index, row) => `f0d1${(index * 3 + row).toString(16).padStart(2, '0')}`;
const state3d = page => page.evaluate(() => window.__occMapLab.aircraft3d());

async function foldLegend(page) {
  const legend = page.getByRole('button', { name: 'Leyenda' });
  if (await legend.count() > 0 && await legend.getAttribute('aria-expanded') === 'true') await legend.click();
}

// Lays out the nine pictures of a type on one sheet: the rows its liveries, the columns its views (or `columns`).
async function contactSheet(page, files, title, target, columns = VIEWS.length) {
  const sources = await Promise.all(files.map(async file => `data:image/png;base64,${(await readFile(file)).toString('base64')}`));
  const rows = Math.ceil(files.length / columns);
  await page.setViewportSize({ width: TILE.width * columns, height: TILE.height * rows + 28 });
  await page.setContent(`<!doctype html><body style="margin:0;background:#111;color:#ddd;font:14px sans-serif">
    <div style="height:28px;line-height:28px;padding-left:8px">${title}</div>
    <div style="display:grid;grid-template-columns:repeat(${columns},${TILE.width}px)">
    ${sources.map(src => `<img src="${src}" style="width:${TILE.width}px;height:${TILE.height}px;display:block">`).join('')}
    </div></body>`);
  await page.screenshot({ path: target, fullPage: true });
}

test.describe('map lab 3D models of every type (M5)', () => {
  test.skip(production, 'The map lab exists in development only.');
  test.use({ deviceScaleFactor: SCALE });

  test('the gallery names every type of the models manifest and every one drawn by code, once', () => {
    expect([...GALLERY_TYPES].sort()).toEqual([...Object.keys(manifest.aircraft), 'B190', 'B763', 'CL35'].sort());
  });

  test('the parts sheet has a low view from the side, the eye under the wing, with the gear down and in transit', () => {
    const low = POSES.filter(pose => pose[4] === 'low');
    expect(low.map(([, , , override]) => override.gear)).toEqual([1, 0.5]);
    expect(low.every(([, scene, instant]) => scene === 'airfield-3d-models' && instant === NOON)).toBe(true);
    // The eye stays under the lowest wing root of the manifest's types, and the shortest and the longest type stand
    // inside the 35-80 m the view keeps across the ground.
    expect(LOW.eyeM).toBeLessThanOrEqual(1);
    const lengths = GALLERY_TYPES.map(lengthOf);
    expect(lowDistanceM(Math.min(...lengths))).toBeGreaterThanOrEqual(35);
    expect(lowDistanceM(Math.max(...lengths))).toBeLessThanOrEqual(80);
  });

  for (const [index, type] of GALLERY_TYPES.entries()) {
    test(`${type}: three liveries from the side, three quarters and high up`, async ({ page }, testInfo) => {
      test.setTimeout(420_000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width: 1440, height: 900 });
      const dir = shotsDir(testInfo);
      await mkdir(dir, { recursive: true });
      const length = lengthOf(type);
      const back = backOf(length);
      const cut = cutOf(length);
      const map = await openLab(page, `scene=airfield-3d-models&t=${NOON}`);
      await expect(map).toHaveAttribute('data-occ-3d', 'ready');
      await foldLegend(page);
      const canvas = await page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas').boundingBox();
      const files = [];
      for (const row of [0, 1, 2]) {
        const hex = hexOf(index, row);
        const registration = `ZZ-G${hex.slice(4).toUpperCase()}`;
        await page.evaluate(id => window.__occMapLab.selectAircraft(id), hex);
        const at = await page.evaluate(id => window.__occMapLab.aircraftAt(id), `h:${hex}`);
        expect(at, `where ${hex} is`).not.toBeNull();
        for (const [view, bearingOf, pitch, zoom] of VIEWS) {
          await page.evaluate(camera => window.__occMapLab.jumpTo(camera),
            { center: at, zoom: zoom - back, pitch, bearing: bearingOf(TRACK) });
          await expect.poll(async () => {
            const detail = (await state3d(page))?.stats?.detail ?? null;
            return detail?.level === heroLevel(type) && detail.key.startsWith(`${type}|`)
              && detail.key.endsWith(`|${registration}`);
          }, `${type} ${hex} draws its ${heroLevel(type).toUpperCase()} model`).toBe(true);
          const state = await state3d(page);
          expect(state.stats).toMatchObject({ failed: false, lost: false });
          await labIdle(page);
          const file = path.join(dir, `${type}-${row + 1}-${view}.png`);
          await page.screenshot({
            path: file, style: 'nextjs-portal { display: none !important; }',
            clip: { x: canvas.x + (canvas.width - cut.width) / 2, y: canvas.y + (canvas.height - cut.height) / 2,
              width: cut.width, height: cut.height },
          });
          files.push(file);
        }
      }
      expect(errors).toEqual([]);
      await contactSheet(page, files, `${type} — ${nameOf(type)} (filas: libreas 1-3; columnas: lado, tres cuartos, alto)`,
        path.join(dir, `sheet-${type}.png`));
    });

    test(`${type}: moving parts and its own lights (gear and flaps, in transit, clean, by night)`, async ({ page }, testInfo) => {
      test.setTimeout(420_000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width: 1440, height: 900 });
      const dir = shotsDir(testInfo);
      await mkdir(dir, { recursive: true });
      const length = lengthOf(type);
      const back = backOf(length);
      const hex = hexOf(index, 0);
      const files = [];
      let opened = null;
      // The poses' order keeps one scene after another, so the page opens each once.
      const poses = CODE_AIRCRAFT[type] ? [...CODE_POSES, ...POSES] : POSES;
      for (const [pose, scene, instant, override, view, forced] of poses) {
        if (opened !== scene) {
          const map = await openLab(page, `scene=${scene}&t=${instant}`);
          await expect(map).toHaveAttribute('data-occ-3d', 'ready');
          await foldLegend(page);
          opened = scene;
        }
        const level = forced ?? heroLevel(type);
        const registration = `ZZ-G${hex.slice(4).toUpperCase()}`;
        await page.evaluate(id => window.__occMapLab.selectAircraft(id), hex);
        expect(await page.evaluate(next => window.__occMapLab.setDetailOverride(next), forced ?? null)).toBe(true);
        const low = Object.hasOwn(LOW_BEARINGS, view);
        const canvas = await page.getByTestId('map-lab-map').locator('canvas.maplibregl-canvas').boundingBox();
        const at = await page.evaluate(id => window.__occMapLab.aircraftAt(id), `h:${hex}`);
        expect(at, `where ${hex} is`).not.toBeNull();
        expect(await page.evaluate(next => window.__occMapLab.setPartsOverride(next), override)).toBe(true);
        const cut = low ? CUT : cutOf(length);
        let liftPx = 0;
        if (low) {
          const placed = await page.evaluate(next => window.__occMapLab.lowSideView(next), {
            center: at, bearing: LOW_BEARINGS[view](TRACK), distanceM: lowDistanceM(length), eyeM: LOW.eyeM,
            targetM: LOW.targetM,
          });
          expect(placed?.offsetPx, `${type} ${pose} low view`).toBeGreaterThan(0);
          liftPx = Math.min(placed.offsetPx, (canvas.height - CUT.height) / 2);
          // The camera tilts past the map's own 65°, so it looks across from under the wing.
          expect((await page.evaluate(() => window.__occMapLab.getCamera()))?.pitch, `${type} ${pose} pitch`)
            .toBeGreaterThan(LOW.minPitch);
        } else {
          const [, bearingOf, pitch, zoom] = VIEWS.find(([name]) => name === view);
          await page.evaluate(() => window.__occMapLab.lowSideView(null));
          await page.evaluate(camera => window.__occMapLab.jumpTo(camera),
            { center: at, zoom: zoom - back, pitch, bearing: bearingOf(TRACK) });
        }
        await expect.poll(async () => {
          const detail = (await state3d(page))?.stats?.detail ?? null;
          return detail?.level === level && detail.key.startsWith(`${type}|`)
            && detail.key.endsWith(`|${registration}`);
        }, `${type} ${hex} draws its ${level.toUpperCase()} model (${pose})`).toBe(true);
        const state = await state3d(page);
        expect(state.stats).toMatchObject({ failed: false, lost: false });
        await labIdle(page);
        const file = path.join(dir, `${type}-parts-${pose}.png`);
        await page.screenshot({
          path: file, style: 'nextjs-portal { display: none !important; }',
          clip: { x: canvas.x + (canvas.width - cut.width) / 2, y: canvas.y + (canvas.height - cut.height) / 2 - liftPx,
            width: cut.width, height: cut.height },
        });
        files.push(file);
      }
      await page.evaluate(() => window.__occMapLab.setPartsOverride(null));
      await page.evaluate(() => window.__occMapLab.lowSideView(null));
      expect(errors).toEqual([]);
      await contactSheet(page, files, `${type} — ${nameOf(type)} (tren abajo y flaps; tren en tránsito; limpio; bajo el ala: tren abajo y en tránsito; de noche; aterrizado con spoilers y reversas)${CODE_AIRCRAFT[type] ? ' — antes: limpio de frente y por detrás, y de frente en L1' : ''}`,
        path.join(dir, `sheet-${type}-parts.png`), 2);
    });
  }
});
