import { NOON, openLab } from '../support/map.mjs';
import { gpuReport, gpuRun, measureFollowFrames, measurePlayback, recordPerf } from '../support/perf.mjs';
import { expect, production, test } from '../support/test.mjs';

// 10 December 2026 («Reproducción exacta del tráfico real», L6, ADR-0043): the real traffic of the OCC maps is drawn a
// few seconds behind its newest fix, through exactly the points it reported, without stopping, correcting itself or
// leaving its taxiway. The lab's airfield-playback (lab/trafficScenes.js: playbackScenarioAt) is read every 2 s on a
// running clock: ZZZ631 taxiing at 14 kt round a loop (150 m straight, a 90° turn of 45 m radius), each fix 2.3 to
// 4.4 s late on reaching the map; ZZZ250 holding 30 NM out at 250 kt, a fix every 10 s, 4.5 to 10 s late (the server's
// read of the whole circle); and the demo flight taxiing to A6. Once the scene's clock is WARM_UP_S past its start, for
// WINDOW_S in the airfield view, at every frame MapLibre draws (support/perf.mjs: measurePlayback), with the 3D layer
// animating the traffic and without it (`?animate=off`, where only the traffic writes move the aircraft), with reduced
// motion and without it:
// - ZZZ631 is drawn somewhere new in at least 95 % of the frames and stays on one spot no longer than 100 ms (without
//   the animation, no longer than 1.25 times the interval between writes), moves at most 3 px in a frame, is never
//   pulled back, never snaps and is never carried on past its newest fix; it is within 3 m of where it was at the
//   instant drawn on the straight and 5 m in the turn, the end of its trail never lies more than a metre ahead of it,
//   its data block says its speed of that instant within 1 kt, and it is drawn 4 to 9 s late;
// - ZZZ250 is within 30 m of where it was, drawn 12 s late (the cap of the whole circle in the air);
// - the demo flight is drawn in real time.
// «Seguir» and «Seguir en 3D» on ZZZ631 (support/perf.mjs: measureFollowFrames): the camera moves in at least 90 % of the
// frames drawn between two traffic writes and never more than 8 px in one. With SwiftShader (the default run) the frame
// rate is a smoke check; on the real GPU (OCC_VISUAL_GPU) at least 30 frames a second.

const WARM_UP_S = 20;
const WINDOW_S = Number(process.env.OCC_PLAYBACK_SECONDS ?? 15);
const FOLLOW_S = Number(process.env.OCC_FOLLOW_FLUENCY_SECONDS ?? 8);
const TAXI_HEX = 'f0f631';
const AIR_HEX = 'f0f250';
const IDS = Object.freeze({ taxi: `h:${TAXI_HEX}`, air: `h:${AIR_HEX}`, demo: 'f:p:5b000000-0000-4000-8000-000000009001' });
const PATHS = Object.freeze([['animated', ''], ['not-animated', '&animate=off']]);
const MOTIONS = Object.freeze(['no-preference', 'reduce']);
const GATES = Object.freeze({
  movedShare: 0.95, animatedStillMs: 100, writesStill: 1.25, maxStepPx: 3, straightM: 3, turnM: 5, airM: 30,
  trailLeadM: 1, speedKt: 1, airfieldDelayS: [4, 9], airDelayS: 12, followShare: 0.9, followStepPx: 8,
});

const dockFollow = page => page.locator('.occ-map-dock').getByRole('button', { name: 'Seguir', exact: true });
const follow3dButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });

// Until the scene's clock reads WARM_UP_S past its start: the first reads, the first samples of the delay and its ramp.
async function warmUp(page) {
  const until = Date.parse(NOON) + WARM_UP_S * 1_000;
  await expect.poll(() => page.evaluate(() => window.__occMapLab.now()), { timeout: 120_000, intervals: [500] })
    .toBeGreaterThanOrEqual(until);
}

for (const motion of MOTIONS) {
  test.describe(`map lab: the real traffic played back exactly (L6), reduced motion ${motion}`, () => {
    test.skip(production, 'The map lab exists in development only.');
    // What the system asks changes neither the traffic nor the cameras («Siempre fluido»).
    test.use({ reducedMotion: motion });
    test.setTimeout(240_000);

    for (const [path, query] of PATHS) {
      test(`airfield-playback, layer ${path}: through the points reported, never stopped, corrected or ahead`, async ({ page }, testInfo) => {
        const map = await openLab(page, `scene=airfield-playback${query}`);
        await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
        await expect(map).toHaveAttribute('data-occ-view', 'airfield');
        await expect(page.getByTestId('flight-data-block')).toBeVisible();
        await warmUp(page);
        await expect(map).toHaveAttribute('data-occ-traffic-animated', path === 'animated' ? 'true' : 'false');
        const writeMs = Number(await map.getAttribute('data-occ-traffic-write-ms'));
        const gpu = await gpuReport(page, testInfo);
        const result = { ...await measurePlayback(page, WINDOW_S, IDS,
          { trailOf: { taxi: TAXI_HEX, air: AIR_HEX }, blockOf: 'taxi' }), writeMs };
        console.log(`[playback] ${path} ${motion} ${JSON.stringify(result)}`);
        await testInfo.attach(`playback-${path}-${motion}.json`, { body: JSON.stringify(result, null, 2),
          contentType: 'application/json' });
        recordPerf(`playback-${path}-${motion}`, result, gpu);
        if (process.env.OCC_FLUENCY_REPORT_ONLY === '1') return;
        const { taxi, air, demo } = result.aircraft;

        // ZZZ631 on the airfield: in sight the whole window, on both segments of its loop.
        expect(taxi.frames, 'frames that drew the taxiing aircraft').toBeGreaterThan(WINDOW_S * 3);
        expect(taxi.errorM.straight?.samples ?? 0, 'samples on the straight').toBeGreaterThan(5);
        expect(taxi.errorM.turn?.samples ?? 0, 'samples in the turn').toBeGreaterThan(5);
        if (path === 'animated') {
          expect(taxi.movedShare, 'share of the frames that draw it somewhere new').toBeGreaterThanOrEqual(GATES.movedShare);
          expect(taxi.longestStillMs, 'longest on one spot (ms)').toBeLessThanOrEqual(GATES.animatedStillMs);
        } else {
          expect(taxi.longestStillMs, 'longest on one spot (ms), against the interval between writes')
            .toBeLessThanOrEqual(GATES.writesStill * writeMs);
        }
        expect(taxi.maxStepPx, 'no jump (px in one frame)').toBeLessThanOrEqual(GATES.maxStepPx);
        expect(taxi.backward, 'no pull-back').toBe(0);
        expect(taxi.snaps, 'no snap').toBe(0);
        expect(taxi.aheadShare, 'never carried on past its newest fix').toBe(0);
        expect(taxi.errorM.straight.max, 'from where it was, on the straight (m)').toBeLessThanOrEqual(GATES.straightM);
        expect(taxi.errorM.turn.max, 'from where it was, in the turn (m)').toBeLessThanOrEqual(GATES.turnM);
        expect(taxi.trailEnds, 'frames that read the end of its trail').toBeGreaterThan(0);
        expect(taxi.trailLeadM, 'its trail ahead of it (m)').toBeLessThanOrEqual(GATES.trailLeadM);
        expect(taxi.blockReads, 'reads of its data block').toBeGreaterThan(0);
        expect(taxi.blockSpeedDiffKt, 'its data block\'s speed against its speed then (kt)').toBeLessThanOrEqual(GATES.speedKt);
        expect(taxi.delayS.min, 'drawn late (s)').toBeGreaterThanOrEqual(GATES.airfieldDelayS[0]);
        expect(taxi.delayS.max, 'drawn late (s)').toBeLessThanOrEqual(GATES.airfieldDelayS[1]);

        // ZZZ250 holding beyond the airfield: where it was, at the cap of the whole circle.
        expect(air.samples, 'samples of the holding aircraft').toBeGreaterThan(0);
        expect(air.errorM.air.max, 'from where it was, in the air (m)').toBeLessThanOrEqual(GATES.airM);
        expect(air.delayS.min, 'the cap in the air (s)').toBeCloseTo(GATES.airDelayS, 1);
        expect(air.delayS.max, 'the cap in the air (s)').toBeCloseTo(GATES.airDelayS, 1);
        // Its trail, beyond the airfield view: in the trails the map writes, never ahead of it either.
        expect(air.trailEnds, 'frames that read the end of its trail').toBeGreaterThan(0);
        expect(air.trailLeadM, 'its trail ahead of it (m)').toBeLessThanOrEqual(GATES.trailLeadM);

        // The demo flight in real time.
        expect(demo.samples, 'samples of the demo flight').toBeGreaterThan(0);
        expect(demo.delayS.max, 'the demo flight is never late').toBe(0);

        if (gpuRun) expect(result.renderFps, 'frames MapLibre draws per second on the GPU').toBeGreaterThanOrEqual(30);
        else expect(result.renderFps, 'frames MapLibre draws per second (software WebGL)').toBeGreaterThan(5);
      });
    }

    for (const mode of ['Seguir', 'Seguir en 3D']) {
      test(`airfield-playback: «${mode}» on the taxiing aircraft moves the camera between the traffic writes`, async ({ page }, testInfo) => {
        const map = await openLab(page, 'scene=airfield-playback');
        await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
        await expect(page.getByTestId('flight-data-block')).toBeVisible();
        if (mode === 'Seguir') {
          await dockFollow(page).click();
          await expect(dockFollow(page)).toHaveAttribute('aria-pressed', 'true');
        } else {
          await follow3dButton(page).first().click();
          await expect(page.getByTestId('follow-3d-panel')).toBeVisible();
          await expect.poll(async () => (await page.evaluate(() => window.__occMapLab.getCamera()))?.zoom ?? 0)
            .toBeGreaterThan(16);
        }
        // The camera's first blends (and, in 3D, the model).
        await page.waitForTimeout(3_000);
        const writeMs = Number(await map.getAttribute('data-occ-traffic-write-ms'));
        const gpu = await gpuReport(page, testInfo);
        const result = { ...await measureFollowFrames(page, FOLLOW_S, IDS.taxi), writeMs };
        const name = mode === 'Seguir' ? 'follow' : 'follow3d';
        console.log(`[playback] ${name} ${motion} ${JSON.stringify(result)}`);
        await testInfo.attach(`playback-${name}-${motion}.json`, { body: JSON.stringify(result, null, 2),
          contentType: 'application/json' });
        recordPerf(`playback-${name}-${motion}`, result, gpu);
        if (process.env.OCC_FLUENCY_REPORT_ONLY === '1') return;
        expect(result.writesPerS, 'the followed aircraft taxis (its writes move it)').toBeGreaterThan(0);
        expect(result.betweenWrites, 'frames drawn between two traffic writes').toBeGreaterThanOrEqual(FOLLOW_S);
        expect(result.betweenWriteShare, 'share of those frames where the camera moved')
          .toBeGreaterThanOrEqual(GATES.followShare);
        expect(result.maxStepPx, 'no jump of the camera (px in one frame)').toBeLessThan(GATES.followStepPx);
        if (gpuRun) expect(result.cameraMovesPerS, 'camera moves per second on the GPU').toBeGreaterThanOrEqual(30);
        else expect(result.renderFps, 'frames MapLibre draws per second (software WebGL)').toBeGreaterThan(5);
      });
    }
  });
}
