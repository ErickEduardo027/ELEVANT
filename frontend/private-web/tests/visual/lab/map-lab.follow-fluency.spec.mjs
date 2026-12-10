import { openLab } from '../support/map.mjs';
import { gpuReport, gpuRun, measureFollowFrames, measureFrames, recordPerf } from '../support/perf.mjs';
import { expect, production, test } from '../support/test.mjs';

// C4F (9 December 2026), the variant of map-lab.fluency.spec.mjs for «Seguir en 3D»: on 7 December the followed demo
// flight (CM9007/CM9009) advanced in jumps, because the follow camera took its position from the traffic writes (2 to
// 15 a second) whenever the 3D layer did not animate the traffic, and the map was redrawn only at those writes (about
// 24 frames a second with the browser at 159). The demo flight taxiing to A6 is followed in 3D on a running clock, from
// a scene that opens following it in 2D (airfield-follow-taxi) and from one that opens with it chosen
// (airfield-demo-taxiing), with the 3D layer animating the traffic and without it (`?animate=off`, the lab's switch;
// the map says which path ran in data-occ-traffic-animated). For `OCC_FOLLOW_FLUENCY_SECONDS` (8 by default) the page
// reads the camera at every frame MapLibre draws (support/perf.mjs: measureFollowFrames). It fails when the camera
// moves only at the traffic writes: the frames drawn between two writes must exist and the camera must move in nearly
// all of them. With SwiftShader (the default run) the frame rate is a smoke check; on the real GPU (OCC_VISUAL_GPU) the
// camera must also move at 30 frames a second or more.
// «Siempre fluido» (9 December 2026): with the animation effects of Windows off, Chrome asks for reduced motion, and the
// map's loop ticked once a second: the followed aircraft and every other one looked frozen (3 repaints a second against
// 60 on the same machine). Every test runs with reduced motion and without it, with the same gates; one more reads,
// without following, in how many of the frames MapLibre draws the taxiing demo flight is drawn somewhere new: before
// the change, with reduced motion, in about half of them (4.6 to 5.2 of 9.1 to 9.5 a second with SwiftShader), now in
// nearly all.

const SECONDS = Number(process.env.OCC_FOLLOW_FLUENCY_SECONDS ?? 8);
const DEMO = 'f:p:5b000000-0000-4000-8000-000000009001';
const SCENES = Object.freeze(['airfield-follow-taxi', 'airfield-demo-taxiing']);
const PATHS = Object.freeze([['animated', ''], ['not-animated', '&animate=off']]);
const MOTIONS = Object.freeze(['no-preference', 'reduce']);

const followButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });
const panel = page => page.getByTestId('follow-3d-panel');

for (const motion of MOTIONS) {
  test.describe(`map lab: the aircraft move every frame (C4F), reduced motion ${motion}`, () => {
    test.skip(production, 'The map lab exists in development only.');
    // The suite asks for reduced motion by default; what the system asks changes neither the traffic nor the camera.
    test.use({ reducedMotion: motion });
    test.setTimeout(Math.max(180_000, SECONDS * 2_000 + 150_000));

    for (const scene of SCENES) {
      for (const [path, query] of PATHS) {
        test(`${scene}, layer ${path}: «Seguir en 3D» moves the camera between the traffic writes`, async ({ page }, testInfo) => {
          const map = await openLab(page, `scene=${scene}${query}`);
          await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
          // No wait for an idle map: a scene that opens following never rests while the aircraft taxis, and waiting for
          // it would let the demo flight reach its stand before the measurement.
          await followButton(page).first().click();
          await expect(panel(page)).toBeVisible();
          await expect.poll(async () => (await page.evaluate(() => window.__occMapLab.getCamera()))?.zoom ?? 0)
            .toBeGreaterThan(16);
          // The 3D layer's model and the first blends of the camera.
          await page.waitForTimeout(3_000);
          await expect(map).toHaveAttribute('data-occ-traffic-animated', path === 'animated' ? 'true' : 'false');
          const writeMs = Number(await map.getAttribute('data-occ-traffic-write-ms'));
          const gpu = await gpuReport(page, testInfo);
          const result = { ...await measureFollowFrames(page, SECONDS, DEMO), writeMs };
          console.log(`[follow-fluency] ${scene} ${path} ${motion} ${JSON.stringify(result)}`);
          await testInfo.attach(`${scene}-${path}-${motion}.json`, { body: JSON.stringify(result, null, 2),
            contentType: 'application/json' });
          recordPerf(`follow-${scene}-${path}-${motion}`, result, gpu);
          if (process.env.OCC_FLUENCY_REPORT_ONLY === '1') return;
          expect(result.writesPerS, 'the followed aircraft taxis (its writes move it)').toBeGreaterThan(0);
          // A camera that follows the writes only draws no frame between them, or draws them standing still.
          expect(result.betweenWrites, 'frames drawn between two traffic writes').toBeGreaterThanOrEqual(SECONDS);
          expect(result.betweenWriteShare, 'share of those frames where the camera moved').toBeGreaterThan(0.8);
          expect(result.cameraMovesPerS, 'camera moves per second against the writes').toBeGreaterThan(result.writesPerS);
          expect(result.maxStepPx, 'no jump of the camera').toBeLessThan(12);
          if (gpuRun) expect(result.cameraMovesPerS, 'camera moves per second on the GPU').toBeGreaterThanOrEqual(30);
          else expect(result.renderFps, 'frames MapLibre draws per second (software WebGL)').toBeGreaterThan(5);
        });
      }
    }

    // Not following: the demo flight chosen and taxiing, the camera still. The layer draws it where each frame puts it,
    // so nearly every frame MapLibre draws shows it somewhere new, far more often than the traffic is written (twice a
    // second while the layer animates).
    test('airfield-demo-taxiing, layer animated: the taxiing demo flight is redrawn between the traffic writes', async ({ page }, testInfo) => {
      const map = await openLab(page, 'scene=airfield-demo-taxiing');
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
      // The 3D layer's model and the first blends.
      await page.waitForTimeout(3_000);
      await expect(map).toHaveAttribute('data-occ-traffic-animated', 'true');
      const writesPerS = 1_000 / Number(await map.getAttribute('data-occ-traffic-write-ms'));
      const gpu = await gpuReport(page, testInfo);
      const result = { ...await measureFrames(page, SECONDS, { demo: DEMO }), writesPerS };
      console.log(`[follow-fluency] airfield-demo-taxiing not followed ${motion} ${JSON.stringify(result)}`);
      await testInfo.attach(`airfield-demo-taxiing-not-followed-${motion}.json`, { body: JSON.stringify(result, null, 2),
        contentType: 'application/json' });
      recordPerf(`demo-not-followed-${motion}`, result, gpu);
      if (process.env.OCC_FLUENCY_REPORT_ONLY === '1') return;
      const { demo } = result.aircraft;
      expect(demo.steps, 'the demo flight taxis').toBeGreaterThan(0);
      expect(demo.updatesPerS / result.renderFps, 'share of the drawn frames that show it somewhere new').toBeGreaterThan(0.8);
      expect(demo.updatesPerS, 'drawn somewhere new per second against the writes').toBeGreaterThan(writesPerS);
      expect(demo.maxStepPx, 'no jump').toBeLessThan(6);
      if (gpuRun) expect(demo.updatesPerS, 'drawn somewhere new per second on the GPU').toBeGreaterThanOrEqual(30);
      else expect(result.renderFps, 'frames MapLibre draws per second (software WebGL)').toBeGreaterThan(5);
    });
  });
}
