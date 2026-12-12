import { NOON, openLab } from '../support/map.mjs';
import { gpuReport, gpuRun, recordPerf } from '../support/perf.mjs';
import { expect, production, test } from '../support/test.mjs';

// D11, round 2 (12 December 2026): «Seguir» and «Seguir en 3D» go on with the aircraft when the followed flight loses
// it. The lab's handoff scenes (lab/playbackScenes.js: HANDOFF_SCENES, lab/trafficScenes.js: handoffScenarioAt) open
// following ZZ641, an ELEVANT arrival that happened 40 minutes ago, whose aircraft ZZZ641 rolls along runway 08 at
// 14 kt and then accelerates on it; its fixes are read every 2 s and reach the map 2.3 to 4.4 s late. From the fix of
// 40 s the server no longer gives it to ZZ641: it goes on as other traffic (h:f0f641) or as ZZ652, the next flight of
// another visit, and the map stops drawing ZZ641 some 42 s into the scene. Once the scene's clock reads WARM_UP_S, for
// WINDOW_S across the rename, at every frame MapLibre draws, in 2D («Seguir», the scene opens following) and in 3D
// («Seguir en 3D» pressed on the tilted scene), with reduced motion and without it:
// - the followed camera moves in more than 95 % of the frames, never 12 px or more in one, and never stays still more
//   than 100 ms while the aircraft moves faster than 3 kt (its speed where the scene knows it was at the instant drawn);
// - the map draws the aircraft under one name at a time (never ZZ641 and its new name together);
// - the selection goes to the new name (hex= or the next flight's flightId=) with follow=1, «Seguir» or the 3D panel
//   still on;
// - the handoff notice (role=status) appears exactly once, and neither «Dejaste de seguir» nor the notice that the
//   flight has no position appears.
// With SwiftShader (the default run) the frame rate is a smoke check; on the real GPU (OCC_VISUAL_GPU) at least 30
// frames a second.

const WARM_UP_S = 30;
const WINDOW_S = Number(process.env.OCC_HANDOFF_SECONDS ?? 22);
const HEX = 'f0f641';
const LOST = 'l:5c000000-0000-4000-8000-000000000641';
const NEXT = 'l:5c000000-0000-4000-8000-000000000652';
const IDS = Object.freeze({ lost: `f:${LOST}`, other: `h:${HEX}`, next: `f:${NEXT}` });
const VARIANTS = Object.freeze({
  other: Object.freeze({ key: 'hex', value: HEX, name: 'ZZZ641' }),
  next: Object.freeze({ key: 'flightId', value: NEXT, name: 'ZZ652' }),
});
const MODES = Object.freeze([['2d', 'Seguir'], ['3d', 'Seguir en 3D']]);
const MOTIONS = Object.freeze(['no-preference', 'reduce']);
const GATES = Object.freeze({ movedShare: 0.95, maxStepPx: 12, stallMs: 100, movingKt: 3 });
const HANDOFF_TEXT = 'ya no tiene avión emparejado';

const dockFollow = page => page.locator('.occ-map-dock').getByRole('button', { name: 'Seguir', exact: true });
const follow3dButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });
const panel = page => page.getByTestId('follow-3d-panel');
const query = page => new URL(page.url()).searchParams;

// Counts, from now on, every time a status notice of the map appears with each text: the handoff, «Dejaste de seguir»
// and the wait for a position (SEG-07).
function watchNotices(page) {
  return page.evaluate(texts => {
    const seen = Object.fromEntries(Object.keys(texts).map(key => [key, { shown: 0, present: false, text: null }]));
    const check = () => {
      const notices = [...document.querySelectorAll('[role="status"]')].map(node => node.textContent ?? '');
      for (const [key, text] of Object.entries(texts)) {
        const found = notices.find(notice => notice.includes(text)) ?? null;
        if (found !== null && !seen[key].present) {
          seen[key].shown += 1;
          seen[key].text = found;
        }
        seen[key].present = found !== null;
      }
    };
    check();
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, characterData: true });
    window.__handoffNotices = seen;
  }, { handoff: HANDOFF_TEXT, stopped: 'Dejaste de seguir', waits: 'no tiene posición en el mapa' });
}
const notices = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__handoffNotices)));

// For `seconds`, at every frame MapLibre draws, how the followed camera moved and under which name the map drew the
// aircraft (__occMapLab.drawnAt, the last traffic write), its speed where the scene knows it was at the instant drawn
// (sampleAt, truthAt): `{ seconds, renderFps, frames, movedShare, maxStepPx, longestStallMs, handoffAtS, framesAfter,
// movedShareAfter, bothDrawn, neitherDrawn, minSpeedKt, maxSpeedKt }`. A camera move is a frame whose centre moved by
// more than a millimetre; a stall the time from the last move to a frame that did not move while the aircraft went
// faster than GATES.movingKt.
function measureHandoff(page, seconds, from, to) {
  return page.evaluate(({ ms, from, to, movingKt }) => new Promise(resolve => {
    const lab = () => window.__occMapLab;
    const metres = (a, b) => {
      const rad = Math.PI / 180;
      const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
      return Math.hypot(x, (b[1] - a[1]) * rad) * 6_371_008.8;
    };
    const stats = { frames: 0, transitions: 0, moves: 0, maxStepPx: 0, longestStallMs: 0, handoffAt: null,
      framesAfter: 0, movesAfter: 0, bothDrawn: 0, neitherDrawn: 0, minSpeedKt: Infinity, maxSpeedKt: -Infinity };
    let last = null;
    let lastMoveAt = null;
    let done = false;
    const start = performance.now();
    const stopRender = lab().onRender(at => {
      if (done) return;
      const handle = lab();
      const camera = handle.getCamera();
      if (camera === null) return;
      stats.frames += 1;
      const onFrom = handle.drawnAt(from) !== null;
      const onTo = handle.drawnAt(to) !== null;
      if (onFrom && onTo) stats.bothDrawn += 1;
      if (!onFrom && !onTo) stats.neitherDrawn += 1;
      if (onTo && stats.handoffAt === null) stats.handoffAt = at;
      const id = onTo ? to : from;
      const sample = handle.sampleAt(id);
      const truth = sample ? handle.truthAt(id, sample.drawnAt) : null;
      const speedKt = Number.isFinite(truth?.speedKt) ? truth.speedKt : null;
      if (speedKt !== null) {
        stats.minSpeedKt = Math.min(stats.minSpeedKt, speedKt);
        stats.maxSpeedKt = Math.max(stats.maxSpeedKt, speedKt);
      }
      if (last !== null) {
        stats.transitions += 1;
        const after = stats.handoffAt !== null && stats.handoffAt < at;
        if (after) stats.framesAfter += 1;
        if (metres(last.center, camera.center) > 0.001) {
          stats.moves += 1;
          if (after) stats.movesAfter += 1;
          lastMoveAt = at;
          const before = handle.project(last.center);
          const now = handle.project(camera.center);
          if (before && now) stats.maxStepPx = Math.max(stats.maxStepPx, Math.hypot(now.x - before.x, now.y - before.y));
        } else if (lastMoveAt !== null && (speedKt === null || speedKt > movingKt)) {
          stats.longestStallMs = Math.max(stats.longestStallMs, at - lastMoveAt);
        }
      }
      if (lastMoveAt === null) lastMoveAt = at;
      last = { center: camera.center };
    });
    const frame = now => {
      if (now - start < ms) {
        requestAnimationFrame(frame);
        return;
      }
      done = true;
      stopRender();
      const elapsedS = (now - start) / 1_000;
      const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
      resolve({
        seconds: round(elapsedS),
        renderFps: round(stats.frames / elapsedS),
        frames: stats.frames,
        movedShare: stats.transitions === 0 ? 0 : round(stats.moves / stats.transitions, 3),
        maxStepPx: round(stats.maxStepPx, 2),
        longestStallMs: Math.round(stats.longestStallMs),
        handoffAtS: stats.handoffAt === null ? null : round((stats.handoffAt - start) / 1_000, 2),
        framesAfter: stats.framesAfter,
        movedShareAfter: stats.framesAfter === 0 ? 0 : round(stats.movesAfter / stats.framesAfter, 3),
        bothDrawn: stats.bothDrawn,
        neitherDrawn: stats.neitherDrawn,
        minSpeedKt: Number.isFinite(stats.minSpeedKt) ? round(stats.minSpeedKt) : null,
        maxSpeedKt: Number.isFinite(stats.maxSpeedKt) ? round(stats.maxSpeedKt) : null,
      });
    };
    requestAnimationFrame(frame);
  }), { ms: seconds * 1_000, from, to, movingKt: GATES.movingKt });
}

// Until the scene's clock reads WARM_UP_S past its start: the follow settled on ZZ641, some 12 s before the rename.
async function warmUp(page) {
  const until = Date.parse(NOON) + WARM_UP_S * 1_000;
  await expect.poll(() => page.evaluate(() => window.__occMapLab.now()), { timeout: 120_000, intervals: [500] })
    .toBeGreaterThanOrEqual(until);
}

for (const motion of MOTIONS) {
  test.describe(`map lab: «Seguir» goes on with the aircraft when the followed flight loses it (D11), reduced motion ${motion}`, () => {
    test.skip(production, 'The map lab exists in development only.');
    // What the system asks changes neither the traffic nor the cameras («Siempre fluido»).
    test.use({ reducedMotion: motion });
    test.setTimeout(240_000);

    for (const [pitch, mode] of MODES) {
      for (const [variant, expected] of Object.entries(VARIANTS)) {
        const scene = `airfield-follow${pitch === '3d' ? '3d' : ''}-handoff-${variant}`;
        test(`${scene}: «${mode}» goes on with ${expected.name} without a jump, a stall or a second notice`, async ({ page }, testInfo) => {
          const map = await openLab(page, `scene=${scene}`);
          await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
          // The scene opens following ZZ641 («Seguir», follow=1).
          await expect(dockFollow(page)).toHaveAttribute('aria-pressed', 'true');
          if (pitch === '3d') {
            await follow3dButton(page).first().click();
            await expect(panel(page)).toBeVisible();
            await expect.poll(async () => (await page.evaluate(() => window.__occMapLab.getCamera()))?.zoom ?? 0)
              .toBeGreaterThan(16);
          }
          await watchNotices(page);
          await warmUp(page);
          // Still ZZ641's: the rename comes inside the measurement.
          expect(query(page).get('flightId'), 'still following ZZ641 before the rename').toBe(LOST);
          expect(query(page).get('follow')).toBe('1');
          const gpu = await gpuReport(page, testInfo);
          const result = await measureHandoff(page, WINDOW_S, IDS.lost, IDS[variant]);
          const shown = await notices(page);
          console.log(`[follow-handoff] ${scene} ${motion} ${JSON.stringify({ ...result, notices: shown })}`);
          await testInfo.attach(`${scene}-${motion}.json`, { body: JSON.stringify({ ...result, notices: shown }, null, 2),
            contentType: 'application/json' });
          recordPerf(`follow-handoff-${scene}-${motion}`, result, gpu);

          // The rename came inside the window, with time to follow the new name after it.
          expect(result.handoffAtS, 'the map draws the aircraft under its new name').not.toBeNull();
          expect(result.handoffAtS, 'the rename, seconds into the window').toBeLessThan(WINDOW_S - 4);
          expect(result.framesAfter, 'frames after the rename').toBeGreaterThan(4 * 5);
          // One aircraft, one name at a time: never ZZ641 and its new name drawn together (no stacked aircraft).
          expect(result.bothDrawn, 'frames that draw ZZ641 and its new name together').toBe(0);
          expect(result.neitherDrawn, 'frames that draw the aircraft under neither name').toBe(0);
          expect(result.minSpeedKt, 'the aircraft moves the whole window').toBeGreaterThan(GATES.movingKt);
          // The camera: every frame, no jump, no stall, before and after the rename.
          if (process.env.OCC_FLUENCY_REPORT_ONLY !== '1') {
            expect(result.movedShare, 'share of the frames where the followed camera moved').toBeGreaterThan(GATES.movedShare);
            expect(result.movedShareAfter, 'the same after the rename').toBeGreaterThan(GATES.movedShare);
            expect(result.maxStepPx, 'no jump of the camera (px in one frame)').toBeLessThan(GATES.maxStepPx);
            expect(result.longestStallMs, 'longest still while the aircraft moves (ms)').toBeLessThanOrEqual(GATES.stallMs);
            if (gpuRun) expect(result.renderFps, 'frames MapLibre draws per second on the GPU').toBeGreaterThanOrEqual(30);
            else expect(result.renderFps, 'frames MapLibre draws per second (software WebGL)').toBeGreaterThan(5);
          }

          // The selection went to the new name and the follow is still on.
          await expect.poll(() => query(page).get(expected.key)).toBe(expected.value);
          expect(query(page).get('follow')).toBe('1');
          if (variant === 'other') expect(query(page).get('flightId')).toBeNull();
          if (pitch === '3d') await expect(panel(page)).toBeVisible();
          else await expect(dockFollow(page)).toHaveAttribute('aria-pressed', 'true');
          // Told once, and nothing misleading.
          expect(shown.handoff.shown, 'times the handoff notice appeared').toBe(1);
          expect(shown.handoff.text).toContain(`ZZ641 ${HANDOFF_TEXT}: sigues a su avión, ahora ${expected.name}.`);
          expect(shown.stopped.shown, '«Dejaste de seguir»').toBe(0);
          expect(shown.waits.shown, 'the notice that the flight has no position').toBe(0);
        });
      }
    }
  });
}
