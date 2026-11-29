import { openLab } from '../support/map.mjs';
import { tileRequest } from '../support/isolate.mjs';
import { expect, production, test } from '../support/test.mjs';

// FOLLOW-ALTITUD (2026-11-28): what the base map asks for while «Seguir en 3D» follows an aircraft at cruise. On the VPS
// (e17a01d1) following AA752 (B738, FL309-342, 420-460 kt) asked tiles.openfreemap.org for 942 tiles in ~45 s, 733 of
// them at z14, and the notice of the base map showed while following when the network cut some of them. Here ZZZ752 at
// FL340 and 450 kt (lab/trafficScenes.js: cruise-follow-air, read every 5 s on a running clock), and the same aircraft
// parked on B24 as the reference (cruise-follow-ground), are followed for OCC_TILES_SECONDS (45) with the default view
// («Persecución») and with «Muy cerca». The suite answers every tile itself (support/isolate.mjs, the synthetic world), so
// the numbers are what MapLibre asks for, not what a network gives back: the vector tiles of the base map by zoom (every
// request, and the distinct tiles), before the follow (the scene's load) and during it, and every 5 s the camera (zoom,
// pitch, the height of its centre) and the tiles of the base map that cover the view (renderStats). Printed and
// attached for the lane's numbers. At cruise they are gated (CRUISE_GATE below), so a maxZoom of 22 back in the air
// (the 942 tiles in 45 s of the VPS) fails here; parked, only printed. See CRUISE_GATE for what and why.
//
// First numbers (2026-11-28, SwiftShader at 1440×900, 45 s; requests / distinct tiles, of them at z14):
// - at cruise, «Persecución»: 58 to 386 / 14 to 116, z14 46-367 requests of 2-97 tiles (three runs; all within the
//   first 5 s of the entry);
// - at cruise, «Muy cerca»: 52-76 / 34-37, z14 20-41 requests of 2-3 tiles;
// - parked, «Persecución»: 43-47 / 16-21, z14 26-35 requests of 4 tiles; parked, «Muy cerca»: 33-39 / 18-20.
// Why (MapLibre 6.16, node_modules/maplibre-gl/src):
// - tile/tile_manager.ts: a vector source covers the view down to max(source maxzoom, map maxZoom −
//   zoomLevelsToOverscale (4 by default)). setOrbitMode lifts the map's maxZoom to 22 (ORBIT.maxZoom), so the base map
//   (maxzoom 14) is split down to z18 while following (renderStats: canonical z15-z18, and z19-z22 overscaled);
// - source/vector_tile_source.ts (_getOverzoomParameters) and vector_tile_worker_source.ts: every split tile past z14
//   fetches its z14 parent's URL again and slices it in the worker, so one z14 tile is asked for once per child in view
//   (46 requests of 2 tiles above); the suite answers with `no-store`, as a network that cuts connections would;
// - geo/projection/covering_tiles.ts: with the centre 10 km up (setCenterClampedToGround(false)), each tile's bounding
//   box spans the ground to the centre's height, and the zoom each tile wants is measured from the camera to that
//   centre (distanceZ ~100 m in «Persecución»), not to the ground 10 km below, so the ground under the camera wants
//   z18 and more; at a pitch at or under 60° (78.5° − fov/2) every tile takes the centre's zoom;
// - map.setSourceTileLodParams(maxZoomLevelsOnScreen, tileCountMaxMinRatio, sourceId) only changes the variable zoom
//   above (defaults 9.314 and 3), not the split depth.
// After the fix (2026-11-28, core/mapEngine.js ORBIT_AIR_TILES: from 300 m over the field the map's maxZoom is 18, so
// nothing past the base map's z14 is split, and the orbit's own constrain keeps the camera's zoom up to 22), same
// machine and settings: at cruise, «Persecución» 26-37 / 26-36, z14 2-8 requests of 2-6 tiles (three runs; the view
// covered by 15 tiles, none deeper than z14); «Muy cerca» 33 / 30, z14 10 of 7; parked (unchanged code path) 50 / 23 and
// 47 / 22.
// Seen too: once «Seguir en 3D» starts on ZZZ752 in the air, the map draws it (frameAt) and the camera looks at it
// where it was at the entry, while its motion moves on 10 km in 45 s, so the camera does not travel in these runs.
// That was SEG-02 of the QA of 2026-11-28 (the aircraft outside the speck of ground in sight was never sampled again);
// fixed the same day (core/OccMap.jsx: trafficZone), so the camera travels with it now (map-lab.follow3d-cruise.spec.mjs).

const SECONDS = Number(process.env.OCC_TILES_SECONDS ?? 45);
const AIRCRAFT = 'h:f0e752';
const CASES = Object.freeze([
  ['at cruise, default view', 'cruise-follow-air', null],
  ['at cruise, «Muy cerca»', 'cruise-follow-air', 'Muy cerca'],
  // QA-CAMARA-CRUCERO (2026-11-29): «Lateral» tilts furthest in the air (84°, ORBIT_AIR_CHASE_PITCH) and sees farthest,
  // so it is gated too.
  ['at cruise, «Lateral»', 'cruise-follow-air', 'Lateral'],
  ['parked (the reference), default view', 'cruise-follow-ground', null],
  ['parked (the reference), «Muy cerca»', 'cruise-follow-ground', 'Muy cerca'],
]);
const NOTICE = /No se pudo cargar el mapa base/;
// FOLLOW-ALTITUD (2026-11-28): the gate while following at cruise. The signature of the base map split past its z14 is
// twofold: canonical tiles deeper than z14 in the cover (before the fix z15-z18), and the same z14 URL asked for once
// per split child (before the fix 18-270 repeated requests, 58/14 to 386/116 requests/distinct). After it, the cover is
// 11-15 tiles of z7-z14 with one or two of them overscaled (the z14 tiles under the camera, overscaledZ the zoom each
// wants, one request each), and the requests are distinct but for 0-2. The count itself depends on the 1.4 s fly-in
// (FOLLOW_3D_ENTRY_MS), which sweeps z14 tiles from the airport to the aircraft: 26-43 requests in most runs, 106 (87 at
// z14, 85 distinct) in one of four on SwiftShader with other lanes on the machine, so the ceilings sit above that and
// well under the 386 before the fix and the 942 of the VPS. QA-CAMARA-CRUCERO (2026-11-29, the chase views lifted to
// 82°, 84° and 80° in the air; 20 s runs): «Persecución» 73/73 (z14 56 distinct), «Muy cerca» 72/71 (z14 47 of 48),
// «Lateral» 40/40 (z14 7); nothing past z14 and at most one repeat, so the spikes are the fly-in's sweep of distinct
// z14 tiles (as the 106 above), not the base map split again, and the steepest view stays among the lowest.
const CRUISE_GATE = Object.freeze({ deepestZoom: 14, overscaledTiles: 4, repeated: 10, requests: 160, z14: 130 });

const lngLat = ([lng, lat]) => [Number(lng.toFixed(4)), Number(lat.toFixed(4))];
const followButton = page => page.getByRole('button', { name: 'Seguir en 3D', exact: true });
const panel = page => page.getByTestId('follow-3d-panel');

/** The base map's tile requests of a slice of the isolation log: `{ requests, distinct, byZoom, distinctByZoom }`. */
function tally(entries) {
  const byZoom = {};
  const distinctByZoom = {};
  const seen = new Set();
  for (const entry of entries) {
    const tile = tileRequest(new URL(entry.url));
    if (tile === null) continue;
    byZoom[tile.z] = (byZoom[tile.z] ?? 0) + 1;
    const key = `${tile.z}/${tile.x}/${tile.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    distinctByZoom[tile.z] = (distinctByZoom[tile.z] ?? 0) + 1;
  }
  const sum = counts => Object.values(counts).reduce((total, count) => total + count, 0);
  return { requests: sum(byZoom), distinct: seen.size, byZoom, distinctByZoom };
}

test.describe('the base map\'s tiles while following an aircraft at cruise in 3D (FOLLOW-ALTITUD)', () => {
  test.skip(production, 'the map lab is development-only');
  // The camera follows the aircraft every frame only without reduced motion (the suite asks for it by default).
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(SECONDS * 1_000 + 240_000);

  for (const [name, scene, view] of CASES) {
    test(`counts the base map's tiles over ${SECONDS} s of «Seguir en 3D»: ${name}`, async ({ page, isolation }, testInfo) => {
      const map = await openLab(page, `scene=${scene}`);
      await expect(map).toHaveAttribute('data-occ-basemap', 'ok');
      // The first read of the feed, and the scene's own view loaded.
      await expect.poll(() => page.evaluate(id => window.__occMapLab.aircraftAt(id), AIRCRAFT)).not.toBeNull();
      expect(await page.evaluate(() => window.__occMapLab.whenIdle())).toBe(true);
      const loaded = isolation.requests.length;
      const onLoad = tally(isolation.requests.slice(0, loaded));
      await followButton(page).first().click();
      const startedAt = Date.now();
      await expect(panel(page)).toBeVisible();
      if (view !== null) {
        await panel(page).getByRole('radio', { name: view }).click();
        await expect(panel(page).getByRole('radio', { name: view })).toBeChecked();
      }
      // Every 5 s: the camera, the tiles of the base map that cover the view, and whether the notice shows.
      const samples = [];
      let noticeSeen = false;
      while (Date.now() - startedAt < SECONDS * 1_000) {
        await page.waitForTimeout(Math.min(5_000, SECONDS * 1_000 - (Date.now() - startedAt)));
        const sample = await page.evaluate(id => {
          const lab = window.__occMapLab;
          const stats = lab.renderStats();
          const basemap = stats?.sources.find(source => source.id === 'openmaptiles') ?? null;
          return { camera: lab.getCamera(), elevation: stats?.elevation ?? null, cover: basemap?.tiles ?? null,
            coverByZoom: basemap?.byZoom ?? null, overscaled: basemap?.overscaled ?? null, drawn: lab.frameAt(id),
            aircraft: lab.sampleAt(id) };
        }, AIRCRAFT);
        const text = await page.getByTestId('occ-map').innerText();
        if (NOTICE.test(text)) noticeSeen = true;
        samples.push({
          s: Math.round((Date.now() - startedAt) / 1_000),
          zoom: Number(sample.camera?.zoom?.toFixed(2)),
          pitch: Number(sample.camera?.pitch?.toFixed(1)),
          elevationM: sample.elevation === null ? null : Math.round(sample.elevation),
          altitudeM: Number.isFinite(sample.aircraft?.altM) ? Math.round(sample.aircraft.altM) : null,
          cover: sample.cover,
          coverByZoom: sample.coverByZoom,
          overscaled: sample.overscaled,
          // Where the motion has the aircraft, where the map's last frame drew it and where the camera looks.
          at: sample.aircraft ? lngLat([sample.aircraft.lon, sample.aircraft.lat]) : null,
          drawn: sample.drawn ? lngLat(sample.drawn) : null,
          center: sample.camera?.center ? lngLat(sample.camera.center) : null,
          requestsSoFar: tally(isolation.requests.slice(loaded)).requests,
        });
      }
      const following = tally(isolation.requests.slice(loaded));
      const result = { scene, view: view ?? 'Persecución', seconds: SECONDS, onLoad, following, samples,
        basemap: await map.getAttribute('data-occ-basemap'), noticeSeen };
      console.log(`FOLLOW-ALTITUD tiles ${scene} ${result.view}: ${JSON.stringify({ onLoad, following, noticeSeen })}`);
      for (const sample of samples) console.log(`  ${JSON.stringify(sample)}`);
      const slug = view === null ? 'default' : view.toLowerCase().replace(/\s+/g, '-');
      await testInfo.attach(`follow3d-tiles-${scene}-${slug}.json`,
        { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
      // Still following, the synthetic base map drawn, and the notice never on it.
      await expect(panel(page)).toBeVisible();
      expect(result.basemap).toBe('ok');
      expect(noticeSeen, 'the notice of the base map while following').toBe(false);
      if (scene !== 'cruise-follow-air') return;
      // At cruise (CRUISE_GATE): nothing asked or covered past the base map's z14, no tile asked for twice over, and a
      // fraction of the requests.
      const zooms = counts => Object.keys(counts ?? {}).map(Number);
      const total = counts => Object.values(counts ?? {}).reduce((sum, count) => sum + count, 0);
      expect(zooms(following.byZoom).filter(z => z > CRUISE_GATE.deepestZoom), 'requests past z14').toEqual([]);
      for (const sample of samples) {
        expect(sample.coverByZoom, `the cover at ${sample.s} s`).not.toBeNull();
        expect(zooms(sample.coverByZoom).filter(z => z > CRUISE_GATE.deepestZoom), `the cover at ${sample.s} s`)
          .toEqual([]);
        expect(total(sample.overscaled), `overscaled tiles at ${sample.s} s`)
          .toBeLessThanOrEqual(CRUISE_GATE.overscaledTiles);
      }
      expect(following.requests - following.distinct, 'tiles asked for again while following')
        .toBeLessThanOrEqual(CRUISE_GATE.repeated);
      expect(following.requests, 'requests while following').toBeLessThanOrEqual(CRUISE_GATE.requests);
      expect(following.byZoom[14] ?? 0, 'z14 requests while following').toBeLessThanOrEqual(CRUISE_GATE.z14);
    });
  }
});
