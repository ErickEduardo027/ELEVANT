import { labIdle, openLab } from '../support/map.mjs';
import { gpuReport, gpuRun, recordPerf } from '../support/perf.mjs';
import { expect, production, test } from '../support/test.mjs';

// ANTICONGELAMIENTO-3D (2026-11-29): «Seguir en 3D» from end to end, timed, as Erick uses it («que no se me frise el
// proyecto al seguir en 3D los aviones»). The tour, on a running clock with the governor and its watchdog on
// (`governor=on`, core/aircraft3d.js createGovernor and createWatchdog):
// 1. a cold page: the ramp in 3D (ramp-traffic-ground, `pitch=3d`) with ZZ161 (B38M) taxiing chosen;
// 2. «Seguir en 3D» on ZZ161, on the ground, from its data block;
// 3. a double click on ZZ702's A320 parked on A6 while following: the follow moves to it (SEG-04);
// 4. every camera view of the panel, in turn;
// 5. ZZZ752 at FL340 and 450 kt (cruise-follow-air, a page of its own: the lab opens one scene per page), followed;
// 6. «Desde arriba» at cruise (SEG-01);
// 7. leave (Esc).
// Recorded from the document's start of each page: every long task (PerformanceObserver 'longtask'), every animation
// frame (requestAnimationFrame: a frozen page draws none), every frame MapLibre draws, and, every OCC_FREEZE_PING_MS
// (250) through the tour, a round trip to the page (page.evaluate). Each step is a segment of its own, its numbers
// printed and attached; with OCC_PERF_OUT they are added to that file (support/perf.mjs).
// Gated on the real GPU (OCC_VISUAL_GPU), from the moment each page's map has loaded and rested (its first load is
// printed, never gated): no long task over 200 ms, a p95 of the time between animation frames within 33 ms, and no
// round trip over 250 ms. The frames MapLibre draws are printed: it draws none while nothing on the map moves, so the
// gaps between them say nothing of a freeze. SwiftShader draws in software: there the numbers are printed only.

const GROUND_SCENE = 'scene=ramp-traffic-ground&pitch=3d&governor=on&flightId=p:5b000000-0000-4000-8000-000000000161';
const CRUISE_SCENE = 'scene=cruise-follow-air&governor=on';
// The ramp (lab/trafficScenes.js: ramp-traffic-ground): ZZZ161 (B38M) taxiing east to A4, and ZZ702's A320 parked on
// A6, south-west of it, both AVIAM's (on the ground the map draws only AVIAM's aircraft in 3D, contracts 2.4).
const FIRST = Object.freeze({ id: 'f:p:5b000000-0000-4000-8000-000000000161', callsign: 'ZZ161' });
const SECOND = Object.freeze({ id: 'f:l:5c000000-0000-4000-8000-000000000702', callsign: 'ZZ702' });
const CRUISE = Object.freeze({ id: 'h:f0e752', callsign: 'ZZZ752' });
const VIEWS = Object.freeze(['Persecución', 'Muy cerca', 'Lateral', 'Desde arriba', 'Desde la torre', 'Órbita libre']);
const SEGMENT_MS = Number(process.env.OCC_FREEZE_SEGMENT_SECONDS ?? 6) * 1_000;
const PING_EVERY_MS = Number(process.env.OCC_FREEZE_PING_MS ?? 250);
const FREEZE_GATES = Object.freeze({ maxLongTaskMs: 200, maxFrameP95Ms: 33.4, maxPingMs: 250 });

const followButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });
const panel = page => page.getByTestId('follow-3d-panel');
const views = page => panel(page).getByRole('radiogroup', { name: 'Cámara' });

// From the document's start: the long tasks, the animation frames and the segment marks, in performance.now() time.
function installRecorder() {
  const record = { longTasks: [], frames: [], renders: [], marks: [], rendersHooked: false };
  window.__freeze = record;
  try {
    new PerformanceObserver(list => list.getEntries()
      .forEach(entry => record.longTasks.push({ at: entry.startTime, ms: entry.duration })))
      .observe({ type: 'longtask', buffered: true });
  } catch {
    record.longTasks = null;
  }
  const frame = at => {
    record.frames.push(at);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// The frames MapLibre draws, once the lab's handle is there.
async function hookRenders(page) {
  await page.evaluate(() => {
    const record = window.__freeze;
    if (record.rendersHooked) return;
    record.rendersHooked = true;
    window.__occMapLab.onRender(at => record.renders.push(at));
  });
}

/** How long the page takes to answer a round trip, in ms, or Infinity when it does not within 5 s. */
async function ping(page) {
  const started = Date.now();
  const answered = await Promise.race([
    page.evaluate(() => performance.now()).then(() => true, () => false),
    new Promise(resolve => { setTimeout(() => resolve(false), 5_000); }),
  ]);
  return answered ? Date.now() - started : Infinity;
}

const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
const quantile = (values, q) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
};
const gapsWithin = (stamps, from, to) => {
  const inside = stamps.filter(at => at >= from && at <= to);
  return inside.slice(1).map((at, index) => at - inside[index]);
};

/**
 * The tour of one page: `segment(name, act)` marks the start of a step, runs `act`, then keeps pinging the page for
 * the rest of SEGMENT_MS; `summary()` reads back each segment's long tasks, frames and pings.
 */
function tourOf(page, pageName) {
  const segments = [];
  const pings = [];
  return {
    async segment(name, act = async () => {}) {
      const from = await page.evaluate(() => performance.now());
      const started = Date.now();
      await act();
      const own = [];
      // At least one round trip after the step's action, however long that took.
      while (own.length === 0 || Date.now() - started < SEGMENT_MS) {
        await page.waitForTimeout(PING_EVERY_MS);
        const ms = await ping(page);
        own.push(ms);
        pings.push({ segment: name, ms });
      }
      const to = await page.evaluate(() => performance.now());
      segments.push({ name, from, to, pings: own });
    },
    async summary() {
      const record = await page.evaluate(() => JSON.parse(JSON.stringify(window.__freeze)));
      return segments.map(({ name, from, to, pings: own }) => {
        const tasks = (record.longTasks ?? []).filter(task => task.at + task.ms >= from && task.at <= to);
        const frames = gapsWithin(record.frames, from, to);
        const renders = gapsWithin(record.renders, from, to);
        return {
          page: pageName,
          name,
          seconds: round((to - from) / 1_000),
          longTasks: tasks.map(task => Math.round(task.ms)),
          maxLongTaskMs: Math.round(Math.max(0, ...tasks.map(task => task.ms))),
          blockedMs: Math.round(tasks.reduce((total, task) => total + task.ms, 0)),
          frames: frames.length,
          frameP50Ms: round(quantile(frames, 0.5)),
          frameP95Ms: round(quantile(frames, 0.95)),
          maxFrameGapMs: Math.round(Math.max(0, ...frames)),
          renderFps: round(renders.length / Math.max(0.001, (to - from) / 1_000)),
          renderP95Ms: round(quantile(renders, 0.95)),
          pings: own.length,
          maxPingMs: Math.max(0, ...own),
          p95PingMs: quantile(own, 0.95),
          frameGaps: frames,
        };
      });
    },
    async loading(untilMs) {
      const record = await page.evaluate(() => JSON.parse(JSON.stringify(window.__freeze)));
      const tasks = (record.longTasks ?? []).filter(task => task.at < untilMs);
      return { page: pageName, longTasks: tasks.length, maxLongTaskMs: Math.round(Math.max(0, ...tasks.map(task => task.ms))),
        blockedMs: Math.round(tasks.reduce((total, task) => total + task.ms, 0)) };
    },
  };
}

// Where the map draws a point (`[lng, lat]`) on its canvas, when that is in sight: inside
// the canvas, clear of the open follow panel and of the data block.
async function inSight(page, where) {
  const point = await page.evaluate(target => window.__occMapLab.project(target), where);
  const box = await page.getByTestId('occ-map').locator('canvas').first().boundingBox();
  if (point == null || point.x < 40 || point.y < 40 || point.x > box.width - 40 || point.y > box.height - 40) return null;
  for (const covering of [panel(page), page.getByTestId('flight-data-block')]) {
    const area = await covering.count() > 0 ? await covering.first().boundingBox() : null;
    // An aircraft model spans some 60 px round its point at the ramp's zoom: all of it clear of the panels.
    if (area && box.x + point.x >= area.x - 80 && box.x + point.x <= area.x + area.width + 80
      && box.y + point.y >= area.y - 80 && box.y + point.y <= area.y + area.height + 80) return null;
  }
  return { box, point };
}

// A double click on an aircraft where the map draws it, as a person aims at the aircraft they see. While following, it
// may be out of sight: the camera backs off («Alejar»), then turns, until it is in sight.
async function doubleClickAircraft(page, { id, callsign }) {
  const drawnAt = () => page.evaluate(aircraft => window.__occMapLab.frameAt(aircraft)
    ?? window.__occMapLab.aircraftAt(aircraft), id);
  let seen = await inSight(page, await drawnAt());
  const moves = [...Array(6).fill('Alejar'), ...Array(18).fill('Girar a la derecha')];
  while (seen === null && moves.length > 0) {
    await panel(page).getByRole('button', { name: moves.shift(), exact: true }).click();
    await page.waitForTimeout(350);
    seen = await inSight(page, await drawnAt());
  }
  expect(seen, `${callsign} in sight`).not.toBeNull();
  // The model's body, where its card shows under the pointer, round its point; the camera may still move, so the point
  // is read again at each try.
  for (const [dx, dy] of [[0, 0], [0, 8], [0, -8], [8, 0], [-8, 0], [0, 16], [0, -16], [16, 0], [-16, 0], [12, 12],
    [-12, -12], [12, -12], [-12, 12], [0, 24], [0, -24], [24, 0], [-24, 0]]) {
    const aim = await inSight(page, await drawnAt());
    if (aim === null) continue;
    const [x, y] = [aim.box.x + aim.point.x + dx, aim.box.y + aim.point.y + dy];
    await page.mouse.move(x, y);
    await page.waitForTimeout(80);
    const card = page.getByRole('tooltip');
    if (await card.count() > 0 && (await card.first().innerText()).includes(callsign)) {
      await page.mouse.dblclick(x, y);
      return;
    }
  }
  // No card: a double click on its point.
  const aim = (await inSight(page, await drawnAt())) ?? seen;
  await page.mouse.dblclick(aim.box.x + aim.point.x, aim.box.y + aim.point.y);
}

test.describe('«Seguir en 3D» from end to end without freezing (ANTICONGELAMIENTO-3D)', () => {
  test.skip(production, 'the map lab is development-only');
  // The camera follows the aircraft every frame only without reduced motion (the suite asks for it by default).
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(VIEWS.length * SEGMENT_MS + 600_000);

  test('the tour keeps the page answering and drawing', async ({ page }, testInfo) => {
    await page.addInitScript(installRecorder);

    // 1. The cold page: its load is printed, never gated.
    const map = await openLab(page, GROUND_SCENE);
    await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
    const gpu = await gpuReport(page, testInfo);
    expect(await page.evaluate(() => window.__freeze.longTasks), 'the long tasks API').not.toBeNull();
    await expect.poll(async () => (await page.evaluate(() => window.__occMapLab.aircraft3d()?.stats))?.instances ?? 0,
      { message: 'the 3D aircraft drawn' }).toBeGreaterThan(0);
    await labIdle(page);
    await hookRenders(page);
    const ground = tourOf(page, 'ground');
    const groundLoad = await ground.loading(await page.evaluate(() => performance.now()));
    await ground.segment('cold page, at rest');

    // 2. Follow ZZ161 on the ground.
    await ground.segment(`follow ${FIRST.callsign} on the ground`, async () => {
      await followButton(page).first().click();
      await expect(panel(page)).toBeVisible();
      await expect(panel(page)).toContainText(FIRST.callsign);
    });

    // 3. A double click on ZZ702 moves the follow to it.
    await ground.segment(`double click on ${SECOND.callsign}`, async () => {
      await doubleClickAircraft(page, SECOND);
      await expect(panel(page)).toContainText(SECOND.callsign);
    });

    // 4. Every camera view.
    for (const view of VIEWS) {
      await ground.segment(`view «${view}»`, async () => {
        await views(page).getByRole('radio', { name: view }).click();
        await expect(views(page).getByRole('radio', { name: view })).toBeChecked();
      });
    }
    const groundSegments = await ground.summary();
    const groundState = await page.evaluate(() => {
      const state = window.__occMapLab.aircraft3d();
      return { stats: state?.stats ?? null, quality: state?.quality ?? null };
    });

    // 5. ZZZ752 at cruise: the lab opens one scene per page, whose load is printed, never gated.
    const cruiseMap = await openLab(page, CRUISE_SCENE);
    await expect(cruiseMap).toHaveAttribute('data-occ-basemap', 'ok');
    await expect.poll(() => page.evaluate(id => window.__occMapLab.aircraftAt(id), CRUISE.id)).not.toBeNull();
    await labIdle(page);
    await hookRenders(page);
    const cruise = tourOf(page, 'cruise');
    const cruiseLoad = await cruise.loading(await page.evaluate(() => performance.now()));
    await cruise.segment(`follow ${CRUISE.callsign} at cruise`, async () => {
      await followButton(page).first().click();
      await expect(panel(page)).toBeVisible();
      await expect(views(page).getByRole('radio', { name: 'Persecución' })).toBeChecked();
    });

    // 6. «Desde arriba» at cruise.
    await cruise.segment('view «Desde arriba» at cruise', async () => {
      await views(page).getByRole('radio', { name: 'Desde arriba' }).click();
      await expect(views(page).getByRole('radio', { name: 'Desde arriba' })).toBeChecked();
    });

    // 7. Leave.
    await cruise.segment('leave (Esc)', async () => {
      await page.getByTestId('occ-map').press('Escape');
      await expect(panel(page)).toHaveCount(0);
    });
    const cruiseSegments = await cruise.summary();
    const cruiseState = await page.evaluate(() => {
      const state = window.__occMapLab.aircraft3d();
      return { stats: state?.stats ?? null, quality: state?.quality ?? null };
    });

    const segments = [...groundSegments, ...cruiseSegments];
    const allFrames = segments.flatMap(segment => segment.frameGaps);
    const result = {
      gates: FREEZE_GATES,
      gated: gpuRun && process.env.OCC_FLUENCY_REPORT_ONLY !== '1',
      segmentSeconds: SEGMENT_MS / 1_000,
      loads: [groundLoad, cruiseLoad],
      maxLongTaskMs: Math.max(0, ...segments.map(segment => segment.maxLongTaskMs)),
      longTasksOver200Ms: segments.flatMap(segment => segment.longTasks).filter(ms => ms > 200).length,
      longTasks: segments.reduce((total, segment) => total + segment.longTasks.length, 0),
      blockedMs: segments.reduce((total, segment) => total + segment.blockedMs, 0),
      frameP50Ms: round(quantile(allFrames, 0.5)),
      frameP95Ms: round(quantile(allFrames, 0.95)),
      maxFrameGapMs: Math.round(Math.max(0, ...allFrames)),
      maxPingMs: Math.max(0, ...segments.map(segment => segment.maxPingMs)),
      quality: { ground: groundState.quality, cruise: cruiseState.quality },
      segments: segments.map(({ frameGaps, ...rest }) => rest),
    };
    for (const segment of result.segments) console.log(`ANTICONGELAMIENTO-3D ${segment.page} · ${segment.name}: ${JSON.stringify(segment)}`);
    console.log(`ANTICONGELAMIENTO-3D tour: ${JSON.stringify({ ...result, segments: undefined })}`);
    recordPerf('follow3d-freeze-tour', result, gpu);
    await testInfo.attach('follow3d-freeze.json', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });

    expect(groundState.stats, 'the 3D layer on the ground').toMatchObject({ failed: false, lost: false });
    expect(cruiseState.stats, 'the 3D layer at cruise').toMatchObject({ failed: false, lost: false });
    if (!result.gated) return;
    for (const segment of result.segments) {
      expect(segment.maxLongTaskMs, `${segment.page} · ${segment.name}: the longest task (ms)`)
        .toBeLessThanOrEqual(FREEZE_GATES.maxLongTaskMs);
      expect(segment.maxPingMs, `${segment.page} · ${segment.name}: the slowest round trip (ms)`)
        .toBeLessThanOrEqual(FREEZE_GATES.maxPingMs);
    }
    expect(result.frameP95Ms, 'the p95 of the time between animation frames over the tour (ms)')
      .toBeLessThanOrEqual(FREEZE_GATES.maxFrameP95Ms);
  });
});
