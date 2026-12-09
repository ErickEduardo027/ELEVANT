import { openLab } from '../support/map.mjs';
import { gpuReport, gpuRun, measureFollowFrames, recordPerf } from '../support/perf.mjs';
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

const SECONDS = Number(process.env.OCC_FOLLOW_FLUENCY_SECONDS ?? 8);
const DEMO = 'f:p:5b000000-0000-4000-8000-000000009001';
const SCENES = Object.freeze(['airfield-follow-taxi', 'airfield-demo-taxiing']);
const PATHS = Object.freeze([['animated', ''], ['not-animated', '&animate=off']]);

const followButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });
const panel = page => page.getByTestId('follow-3d-panel');

test.describe('map lab: the followed aircraft moves every frame (C4F)', () => {
  test.skip(production, 'The map lab exists in development only.');
  // The traffic and the follow camera move every frame only without reduced motion (the suite asks for it by default).
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(Math.max(180_000, SECONDS * 2_000 + 150_000));

  for (const scene of SCENES) {
    for (const [path, query] of PATHS) {
      test(`${scene}, layer ${path}: «Seguir en 3D» moves the camera between the traffic writes`, async ({ page }, testInfo) => {
        const map = await openLab(page, `scene=${scene}${query}`);
        await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
        // No wait for an idle map: a scene that opens following never rests while the aircraft taxis, and waiting for it
        // would let the demo flight reach its stand before the measurement.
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
        console.log(`[follow-fluency] ${scene} ${path} ${JSON.stringify(result)}`);
        await testInfo.attach(`${scene}-${path}.json`, { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
        recordPerf(`follow-${scene}-${path}`, result, gpu);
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
});
