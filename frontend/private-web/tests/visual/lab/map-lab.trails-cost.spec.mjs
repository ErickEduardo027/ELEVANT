import { installFluencyProbes, measureScenario, openProfiler } from '../support/fluencyAudit.mjs';
import { NOON, openLab } from '../support/map.mjs';
import { gpuReport, recordPerf } from '../support/perf.mjs';
import { expect, production, test } from '../support/test.mjs';

// 10 December 2026 (L6, «Reproducción exacta del tráfico real», the open question of its step 2): what the trails of all
// the traffic cost now that each traffic write moves their tips (core/OccMap.jsx: writeTrailTips, one setData of the
// whole trails source when a tip moved). The lab's airfield-playback-busy (lab/playbackScenes.js) plays back 70 real
// aircraft on the airfield and over it, read every 2 s, with «Estelas de todo el tráfico» on and the trails of their
// last two minutes (some 60 points each, as the app's trail store holds them after two minutes on screen). Each run
// opens the scene, lets the scene's clock pass WARM_UP_S, and for WINDOW_S counts (support/fluencyAudit.mjs) the frames
// MapLibre draws and their gaps, the long tasks, and the GeoJSON writes by source with the time the main thread spent
// posting them; and here what each write of the trails source carries (features and points). Four runs: with the 3D
// layer animating the traffic (writes every 500 ms) and without it (`?animate=off`, 2 to 15 writes a second), each
// with the trails of all the traffic in the map's data and without them (`?allTrails=off`: only the ELEVANT flights'
// and the chosen aircraft's, as a screen without the layers menu builds them), whose difference is their cost.
// A report: it checks that the scene does what it measures (the trails source rewritten whole, with every aircraft's
// trail, at least once a second; none of theirs without them) and logs and keeps the numbers (OCC_PERF_OUT); with
// SwiftShader (the default run) the frame rate is the software renderer's. OCC_AUDIT_PROFILE=1 adds a CPU profile of
// each window (its summary in the log, the profiles in test-results), whose sampling costs the page time.

const WARM_UP_S = 6;
const WINDOW_S = Number(process.env.OCC_TRAILS_COST_SECONDS ?? 12);
const AIRCRAFT = 70;
const PROFILE = process.env.OCC_AUDIT_PROFILE === '1';
const RUNS = Object.freeze([
  ['all-animated', ''],
  ['elevant-animated', '&allTrails=off'],
  ['all-not-animated', '&animate=off'],
  ['elevant-not-animated', '&animate=off&allTrails=off'],
]);

// In the page, before the app (after the fluency probes, whose timing of each post this leaves out): the features and
// the points of each write of the trails source, idle until `window.__occTrailsCost.on`.
function installTrailsProbe() {
  const state = { on: false, writes: 0, features: 0, points: 0, maxPoints: 0 };
  window.__occTrailsCost = state;
  const post = globalThis.Worker?.prototype?.postMessage;
  if (typeof post !== 'function') return;
  globalThis.Worker.prototype.postMessage = function posted(message, transfer) {
    const features = message?.type === 'LD' && message.data?.source === 'occ-trails' ? message.data.data?.features : null;
    if (state.on && Array.isArray(features)) {
      let points = 0;
      for (const feature of features) points += feature?.geometry?.coordinates?.length ?? 0;
      state.writes += 1;
      state.features += features.length;
      state.points += points;
      state.maxPoints = Math.max(state.maxPoints, points);
    }
    return post.call(this, message, transfer);
  };
}

// Until the scene's clock reads WARM_UP_S past its start: the first reads and the ramp of the delay.
async function warmUp(page) {
  const until = Date.parse(NOON) + WARM_UP_S * 1_000;
  await expect.poll(() => page.evaluate(() => window.__occMapLab.now()), { timeout: 120_000, intervals: [500] })
    .toBeGreaterThanOrEqual(until);
}

const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const NO_WRITES = Object.freeze({ writes: 0, perS: 0, maxFeatures: 0, postMs: 0 });

test.describe('map lab: what the trails of all the traffic cost (L6, report)', () => {
  test.skip(production, 'The map lab exists in development only.');
  test.setTimeout(360_000);

  test('airfield-playback-busy: a full setData of the trails source at each traffic write, 70 real aircraft', async ({ page }, testInfo) => {
    await page.addInitScript(installFluencyProbes);
    await page.addInitScript(installTrailsProbe);
    const cdp = PROFILE ? await openProfiler(page) : null;
    const results = {};
    for (const [name, query] of RUNS) {
      const map = await openLab(page, `scene=airfield-playback-busy${query}`);
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
      await expect(map).toHaveAttribute('data-occ-view', 'airfield');
      await warmUp(page);
      const gpu = await gpuReport(page, testInfo);
      await page.evaluate(() => Object.assign(window.__occTrailsCost,
        { on: true, writes: 0, features: 0, points: 0, maxPoints: 0 }));
      const measured = await measureScenario(page, cdp, testInfo, `trails-${name}`,
        () => page.waitForTimeout(WINDOW_S * 1_000));
      const carried = await page.evaluate(() => {
        const state = window.__occTrailsCost;
        state.on = false;
        return { ...state };
      });
      const trails = measured.setData['occ-trails'] ?? NO_WRITES;
      const traffic = measured.setData['occ-traffic'] ?? NO_WRITES;
      const result = {
        animated: await map.getAttribute('data-occ-traffic-animated'),
        writeIntervalMs: Number(await map.getAttribute('data-occ-traffic-write-ms')),
        fps: measured.fps, p50Ms: measured.p50Ms, p95Ms: measured.p95Ms, maxFrameGapMs: measured.maxFrameGapMs,
        longTasks: measured.longTasks,
        trails: {
          writes: trails.writes, perS: trails.perS, maxFeatures: trails.maxFeatures,
          pointsPerWrite: carried.writes > 0 ? Math.round(carried.points / carried.writes) : 0, maxPoints: carried.maxPoints,
          postMsPerWrite: trails.writes > 0 ? round(trails.postMs / trails.writes, 3) : 0,
          postMsPerS: round(trails.postMs / measured.seconds, 3),
        },
        traffic: { writes: traffic.writes, perS: traffic.perS, postMsPerS: round(traffic.postMs / measured.seconds, 3) },
        react: { commitsPerS: measured.react.commitsPerS, renderMs: measured.react.renderMs },
        ...(PROFILE ? { profile: { busyShare: measured.profile.busyShare, selfTop: measured.profile.selfTop.slice(0, 8),
          bySource: measured.profile.bySource.slice(0, 6) } } : {}),
      };
      results[name] = result;
      console.log(`[trails-cost] ${name} ${JSON.stringify(result)}`);
      recordPerf(`trails-cost-${name}`, result, gpu);
    }
    await testInfo.attach('trails-cost.json', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });

    // What the scene measures: with the trails of all the traffic, the trails source rewritten whole (one setData, not a
    // diff) at least once a second with every aircraft's trail of some 60 points; without them, none of theirs.
    for (const path of ['animated', 'not-animated']) {
      const all = results[`all-${path}`];
      const elevant = results[`elevant-${path}`];
      expect(all.animated, `${path}: the 3D layer`).toBe(path === 'animated' ? 'true' : 'false');
      expect(all.trails.perS, `${path}: whole writes of the trails source a second`).toBeGreaterThanOrEqual(1);
      expect(all.trails.maxFeatures, `${path}: trails in a write`).toBeGreaterThanOrEqual(AIRCRAFT);
      expect(all.trails.pointsPerWrite, `${path}: points in a write`).toBeGreaterThanOrEqual(AIRCRAFT * 40);
      expect(elevant.trails.maxFeatures, `${path}: trails in a write without those of the other traffic`).toBeLessThanOrEqual(3);
      console.log(`[trails-cost] ${path}: all ${all.fps} fps p95 ${all.p95Ms} ms, long tasks ${all.longTasks.totalMs} ms, `
        + `trails ${all.trails.perS}/s × ${all.trails.pointsPerWrite} points, ${all.trails.postMsPerWrite} ms a post · `
        + `ELEVANT only ${elevant.fps} fps p95 ${elevant.p95Ms} ms, long tasks ${elevant.longTasks.totalMs} ms`);
    }
  });
});
