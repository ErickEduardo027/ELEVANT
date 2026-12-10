import { createAirPicture, TRAFFIC_NOON } from './trafficFixtures';

// The air picture as the server builds it while it reads the airfield between its reads of the whole circle (CN-31,
// AirPictureService.cs: IntegrateAirfield), for the tests of the map's pace (maps/useMapSituation.js:
// airPictureDelayMs, 10 December 2026). Synthetic, as trafficFixtures.js: the aircraft are that picture's.

const NOON_MS = Date.parse(TRAFFIC_NOON);
const iso = ms => new Date(ms).toISOString();

/**
 * A picture for the simulated adapter's scenario (`createTrafficScenario({ picture })`, services/occMapService.js),
 * which calls it with the instant it answers (`{ nowMs }`):
 * - the server reads the whole circle every `circleEveryMs` from `circleFrom` (ms); the newest of those reads at or
 *   before `nowMs` is the picture's instant (`observedAt`), and it places every aircraft before that instant;
 * - from `airfieldAfterMs` after each read of the whole circle, and before `airfieldUntil` (ms; null: always), an
 *   airfield read places the first aircraft half a second before `nowMs`, after the picture's instant: the picture
 *   carries an airfield read. Before that, right after each read of the whole circle, it carries none.
 * `serverTime` is `nowMs`; every trail is empty.
 */
export function createAirfieldPictures({ circleFrom = NOON_MS - 5_000, circleEveryMs = 10_000, airfieldAfterMs = 3_000,
  airfieldUntil = null } = {}) {
  const base = createAirPicture();
  return ({ nowMs }) => {
    const circleAt = circleFrom + Math.floor((nowMs - circleFrom) / circleEveryMs) * circleEveryMs;
    const airfield = nowMs - circleAt >= airfieldAfterMs && (airfieldUntil === null || nowMs < airfieldUntil);
    return {
      ...base,
      serverTime: iso(nowMs),
      observedAt: iso(circleAt),
      ageSeconds: Math.floor((nowMs - circleAt) / 1_000),
      aircraft: base.aircraft.map((item, index) => ({ ...item, trail: [],
        positionAt: iso(index === 0 && airfield ? nowMs - 500 : circleAt - 1_000 * (index + 1)) })),
    };
  };
}
