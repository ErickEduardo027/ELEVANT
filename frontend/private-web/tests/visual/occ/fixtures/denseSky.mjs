// A busy sky for the GPU drag measurements of the OCC maps (tests/visual/occ/occ-maps.drag-perf.spec.mjs, 2026-11-28):
// the Región of Punta Cana as the VPS showed it on 28 November (about 147 aircraft in Monitoreo, 130 in Panorama), so a
// screen pans with as many aircraft as in the field. `withDenseSky(api)` adds `count` invented airliners to every air
// picture the stub API answers, spread evenly over the 250 NM disc around PUJ at cruise and climb levels, each with its
// speed and track so the traffic moves between reads. Deterministic (a fixed seed) and synthetic: every address, callsign
// and registration is invented, nothing comes from a provider, and they match no ELEVANT flight.

const PUJ = Object.freeze({ latitude: 18.5674, longitude: -68.3634 });
const METRES_PER_NM = 1852;
const EARTH_RADIUS_M = 6_371_008.8;
const TYPES = Object.freeze(['A320', 'A321', 'A20N', 'B738', 'B38M', 'E190', 'AT76', 'B789', 'A332']);

/** The default size of the busy sky: about the 147 aircraft Monitoreo showed in Región on the VPS. */
export const DENSE_SKY_AIRCRAFT = 145;

// A small deterministic generator (a linear congruential one), so every run draws the same sky.
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

// The point `distanceM` from `from` on the initial bearing `bearingDeg`, on a sphere.
function destination(from, bearingDeg, distanceM) {
  const rad = Math.PI / 180;
  const angular = distanceM / EARTH_RADIUS_M;
  const bearing = bearingDeg * rad;
  const lat1 = from.latitude * rad;
  const lon1 = from.longitude * rad;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing));
  const lon2 = lon1 + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
    Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2));
  return { latitude: lat2 / rad, longitude: ((lon2 / rad + 540) % 360) - 180 };
}

/**
 * `count` invented airliners in the air within `radiusNm` of PUJ, their positions `ageMs` old at `now`; every key of the
 * air picture's contract (contracts 1.3), no trail, no ELEVANT flight.
 */
export function denseAircraft({ now = Date.now(), count = DENSE_SKY_AIRCRAFT, radiusNm = 240, ageMs = 3_000 } = {}) {
  const random = seeded(20261128);
  return Array.from({ length: count }, (_, index) => {
    // Even over the disc: the distance goes with the square root of a uniform draw.
    const distanceNm = radiusNm * Math.sqrt(random());
    const at = destination(PUJ, random() * 360, distanceNm * METRES_PER_NM);
    const climbing = random() < 0.25;
    const altitudeFeet = climbing ? 4_000 + Math.round(random() * 20) * 1_000 : 28_000 + Math.round(random() * 11) * 1_000;
    return {
      hex: `f3${index.toString(16).padStart(4, '0')}`,
      callsign: `ZZD${String(100 + index)}`,
      registration: `ZZ-D${String(index).padStart(3, '0')}`,
      typeIcaoCode: TYPES[index % TYPES.length],
      category: 'A3',
      latitude: Math.round(at.latitude * 1e5) / 1e5,
      longitude: Math.round(at.longitude * 1e5) / 1e5,
      altitudeFeet,
      onGround: false,
      groundSpeedKnots: climbing ? 260 + Math.round(random() * 80) : 420 + Math.round(random() * 70),
      trackDegrees: Math.round(random() * 3_599) / 10,
      verticalRateFeetPerMinute: climbing ? 1_800 : 0,
      squawk: `${2 + (index % 5)}${index % 8}${(index >> 3) % 8}${(index >> 6) % 8}`,
      positionAt: new Date(now - ageMs).toISOString(),
      matchedFlightKey: null,
      matchedBy: null,
      trail: [],
    };
  });
}

/**
 * `api` (a stub of fixtures/occApi.mjs, monitoringApi.mjs or consoleApi.mjs) with the busy sky added to every air
 * picture it answers: its own aircraft first, then `count` of denseAircraft at the time of the read.
 */
export function withDenseSky(api, { count = DENSE_SKY_AIRCRAFT } = {}) {
  const base = api.handle;
  api.handle = (request, url) => {
    const answer = base(request, url);
    if (request.method() !== 'GET' || url.pathname !== '/api/v1/occ/map/air-picture' || answer?.status !== 200) return answer;
    const picture = answer.json;
    if (!Array.isArray(picture?.aircraft) || (picture.status !== 'Live' && picture.status !== 'Stale')) return answer;
    return { ...answer, json: { ...picture, aircraft: [...picture.aircraft, ...denseAircraft({ now: Date.now(), count })] } };
  };
  return api;
}
