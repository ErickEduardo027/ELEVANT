import { staleAfterSeconds } from './situationModel';

// The trails of the aircraft on the map (design E5, contracts 2.7), kept outside React: the points of every air
// picture, the short trail the first one brings (`trails=short`) and the track of the chosen aircraft, per hex. A trail
// is never joined across a gap: two points further apart than the break, or a read that comes after more than the break
// without reads (a hidden tab), start a new part. Bounded for long sessions: 600 points for an ELEVANT flight or the
// chosen aircraft, 60 for other traffic, whose trail the map shows for 2 minutes at most.
//
// Points are `{ at, lon, lat, altM, onGround }` (the map model's units, situationModel.js). The store publishes a new
// frozen snapshot on every change, for useSyncExternalStore; trailFeatures() draws one.
//
// Playback (10 December 2026, «Reproducción exacta del tráfico real»): a real aircraft is drawn a few seconds behind
// its newest fix (kinematics/handoff.js), so its trail is cut at the instant it is drawn (`drawnAtOf`), never ahead of
// it: the points after that instant go, and the trail ends where the aircraft was then, between its two fixes. The
// trails are drawn once per read; every write of the traffic in between cuts the newest part of each trail again at
// the instant it draws the aircraft and ends it there (trailTips, withTrailTips: core/OccMap.jsx), so the trail runs
// through every point the aircraft has passed and never ahead of it.

const MIN_BREAK_MS = 60_000;

/** The longest time between two points of one part of a trail: max(60 s, 3 × refreshAfterSeconds). */
export function trailBreakMs(refreshAfterSeconds) {
  const refresh = Number.isFinite(refreshAfterSeconds) && refreshAfterSeconds > 0 ? refreshAfterSeconds : 0;
  return Math.max(MIN_BREAK_MS, 3 * refresh * 1_000);
}

const finite = value => typeof value === 'number' && Number.isFinite(value);
const isPoint = point => point != null && finite(point.at) && finite(point.lon) && finite(point.lat);

function asPoint(point, breakBefore = false) {
  return Object.freeze({ at: point.at, lon: point.lon, lat: point.lat, altM: finite(point.altM) ? point.altM : null,
    onGround: point.onGround === true, breakBefore: breakBefore || point.breakBefore === true });
}

/**
 * The points of `existing` and `incoming` in time order, one per instant (the first one recorded wins). With
 * `gapBefore`, the first incoming point newer than every existing one starts a new part.
 */
function mergePoints(existing, incoming, { gapBefore = false } = {}) {
  const latest = existing.length > 0 ? existing[existing.length - 1].at : -Infinity;
  const byInstant = new Map(existing.map(point => [point.at, point]));
  let flagged = false;
  for (const point of [...incoming].filter(isPoint).sort((left, right) => left.at - right.at)) {
    if (byInstant.has(point.at)) continue;
    const opens = gapBefore && !flagged && point.at > latest;
    if (opens) flagged = true;
    byInstant.set(point.at, asPoint(point, opens));
  }
  return [...byInstant.values()].sort((left, right) => left.at - right.at);
}

/** The parts of a trail: a new one at each break mark and wherever two points are more than `breakMs` apart. */
function splitParts(points, breakMs) {
  const parts = [];
  let part = [];
  for (const point of points) {
    const previous = part[part.length - 1];
    if (previous && (point.breakBefore || point.at - previous.at > breakMs)) {
      parts.push(part);
      part = [];
    }
    part.push(point);
  }
  if (part.length > 0) parts.push(part);
  return parts;
}

const EMPTY_HEXES = new Set();

/** How many of a part's points (in time order) were observed at or before `untilMs`. */
function countUntil(points, untilMs) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle].at <= untilMs) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * A part of a trail cut at `untilMs` (playback: the instant its aircraft is drawn), as `[lng, lat]` pairs: the points
 * observed until then, ending at the point between the last of them and the next one at `untilMs`, where the aircraft
 * was then (a part is never joined across a break, so the next point is always the same part's). The whole part when
 * none is later.
 */
function cutPart(part, untilMs) {
  const count = countUntil(part, untilMs);
  const coordinates = part.slice(0, count).map(point => [point.lon, point.lat]);
  const last = part[count - 1];
  const next = part[count];
  if (last !== undefined && next !== undefined && untilMs > last.at) {
    const w = (untilMs - last.at) / (next.at - last.at);
    coordinates.push([last.lon + (next.lon - last.lon) * w, last.lat + (next.lat - last.lat) * w]);
  }
  return coordinates;
}

// The observed points of the newest part each trail draws (trailFeatures), by its feature, the points after the instant
// it was cut at included (`points`, and `coordinates` as `[lng, lat]`, made once per read): a write of the traffic cuts
// that part again where it draws the aircraft (trailTips).
const NEWEST_PARTS = new WeakMap();

/**
 * The trails a map draws, from a store snapshot: one LineString per part of two or more points, with `{ id, hex, kind,
 * quality, selected, dimmed }`. The ELEVANT flights' trails (`aviamHexes`) and the chosen aircraft's (`selectedHex`) are drawn
 * whole; other traffic only with `includeOther` («Estelas de todo el tráfico») and only its last 2 minutes. `quality` is
 * `stale` when the aircraft's newest point is older than the picture's stale limit at `nowMs`, else `live` (every point
 * here was observed; estimated parts come with PR M6). `dimmed` (CN-29) marks every trail but the chosen aircraft's
 * while something is chosen (`selectionActive`, or a `selectedHex`): the layers hide the other ELEVANT trails and draw
 * the other traffic's, shown only when the layers menu asks for them, fainter. Playback (10 December 2026):
 * `drawnAtOf(hex)` is the instant each aircraft is drawn at `nowMs` (motionStore.js: drawnInstantOfHex); its trail is
 * cut there (cutPart: a part that begins later is not drawn yet) and its stale limit is taken then. The newest part
 * each trail draws keeps its observed points for the tips of the trails (trailTips).
 */
export function trailFeatures(snapshot, { includeOther = false, selectedHex = null, aviamHexes = EMPTY_HEXES,
  nowMs, selectionActive = false, drawnAtOf = null } = {}) {
  const now = finite(nowMs) ? nowMs : (snapshot.lastIngestAt ?? 0);
  const aviam = aviamHexes instanceof Set ? aviamHexes : new Set(aviamHexes ?? []);
  const selected = selectedHex == null ? null : String(selectedHex).toLowerCase();
  const features = [];
  for (const entry of snapshot.entries.values()) {
    const isAviam = aviam.has(entry.hex);
    const isSelected = entry.hex === selected;
    if (!isAviam && !isSelected && !includeOther) continue;
    const newest = entry.points[entry.points.length - 1];
    if (!newest) continue;
    const drawnAt = typeof drawnAtOf === 'function' ? drawnAtOf(entry.hex) : null;
    const cut = finite(drawnAt);
    const points = isAviam || isSelected
      ? entry.points : entry.points.filter(point => point.at >= now - snapshot.otherWindowMs);
    const quality = (cut ? drawnAt : now) - newest.at > snapshot.staleMs ? 'stale' : 'live';
    let drawnPart = null;
    for (const part of splitParts(points, snapshot.breakMs)) {
      // A part that begins after the instant drawn is ahead of the aircraft: neither it nor any later one is drawn.
      if (cut && part[0].at > drawnAt) break;
      const coordinates = cut ? cutPart(part, drawnAt) : part.map(point => [point.lon, point.lat]);
      if (coordinates.length < 2) continue;
      const feature = {
        type: 'Feature',
        properties: { id: `${entry.hex}:${part[0].at}`, hex: entry.hex, kind: isAviam ? 'aviam' : 'other', quality,
          selected: isSelected, dimmed: (selectionActive === true || selected !== null) && !isSelected },
        geometry: { type: 'LineString', coordinates },
      };
      features.push(feature);
      drawnPart = { feature, part };
    }
    if (drawnPart !== null) {
      NEWEST_PARTS.set(drawnPart.feature, Object.freeze({ hex: entry.hex, points: drawnPart.part,
        coordinates: drawnPart.part.map(point => [point.lon, point.lat]) }));
    }
  }
  return { type: 'FeatureCollection', features };
}

const NO_TIPS = new Map();

/**
 * The tips of the trails (10 December 2026). A trail is cut once per read, at the instant its aircraft was drawn then
 * (trailFeatures: `drawnAtOf`), and the aircraft rolls on until the next read: each write of the traffic (2 to 15 a
 * second, core/OccMap.jsx) cuts the newest part of the trail again at the instant it draws the aircraft. `aircraft` is
 * that write's sample (motionStore.js: `hex`, `drawnAt`, `ahead`, where it is drawn). An aircraft played back between
 * two points of that part (`ahead` false) ends its trail where it is drawn, after every point it has passed, never ahead
 * of it: later than the read's cut, or earlier (a write that draws it before the instant the read was cut at). Past the
 * part's last point the trail ends at that point: carried on past its newest fix (`ahead`), what it flew since is not
 * observed; in a gap before a newer part, no line joins the gap (a part is never joined across a break). None for an
 * aircraft a plan places (quality 'estimated') or one drawn before the part begins. `hex` → `{ count, point }`: how many
 * points of the part the trail keeps, and where it ends after them (`[lng, lat]`, or `null`).
 */
export function trailTips(trails, aircraft) {
  const features = trails?.features;
  if (!Array.isArray(features) || features.length === 0 || !Array.isArray(aircraft)) return NO_TIPS;
  const newest = new Map();
  for (const feature of features) {
    const drawn = feature !== null && typeof feature === 'object' ? NEWEST_PARTS.get(feature) : undefined;
    if (drawn !== undefined) newest.set(drawn.hex.toLowerCase(), drawn);
  }
  if (newest.size === 0) return NO_TIPS;
  const tips = new Map();
  for (const item of aircraft) {
    if (item == null || typeof item.hex !== 'string' || item.quality === 'estimated' || !finite(item.drawnAt)) continue;
    const drawn = newest.get(item.hex.toLowerCase());
    if (drawn === undefined) continue;
    const count = countUntil(drawn.points, item.drawnAt);
    if (count === 0) continue;
    const between = count < drawn.points.length && item.ahead !== true;
    const point = between && finite(item.lon) && finite(item.lat) ? [item.lon, item.lat] : null;
    tips.set(drawn.hex, Object.freeze({ count, point }));
  }
  return tips.size === 0 ? NO_TIPS : tips;
}

/** Whether two sets of tips (trailTips) end the trails the same way; none and an empty set are the same. */
export function sameTrailTips(first, second) {
  if (first === second) return true;
  const one = first instanceof Map ? first : NO_TIPS;
  const other = second instanceof Map ? second : NO_TIPS;
  if (one.size !== other.size) return false;
  for (const [hex, tip] of one) {
    const twin = other.get(hex);
    if (!twin || twin.count !== tip.count || (twin.point === null) !== (tip.point === null)) return false;
    if (tip.point !== null && (twin.point[0] !== tip.point[0] || twin.point[1] !== tip.point[1])) return false;
  }
  return true;
}

/**
 * The trails with their tips (trailTips): the newest part of each aircraft's trail runs through the points it keeps
 * and ends at its tip. Only the parts that change are new objects; without a tip, the same collection.
 */
export function withTrailTips(trails, tips) {
  if (!(tips instanceof Map) || tips.size === 0 || !Array.isArray(trails?.features)) return trails;
  let changed = false;
  const features = trails.features.map(feature => {
    const drawn = feature !== null && typeof feature === 'object' ? NEWEST_PARTS.get(feature) : undefined;
    const tip = drawn === undefined ? undefined : tips.get(drawn.hex);
    if (tip === undefined) return feature;
    const coordinates = drawn.coordinates.slice(0, tip.count);
    if (tip.point !== null) coordinates.push([tip.point[0], tip.point[1]]);
    if (coordinates.length < 2) return feature;
    changed = true;
    return { ...feature, geometry: { ...feature.geometry, coordinates } };
  });
  return changed ? { ...trails, features } : trails;
}

/**
 * A trail store for one map:
 * - `ingestPicture(picture, { nowMs })`: each aircraft of an air picture model adds its fix and its short trail; `nowMs`
 *   (by default the picture's `serverTime`) is when it was read. An aircraft absent for longer than the break is
 *   forgotten.
 * - `ingestTrack(hex, points)`: the server's track of one aircraft replaces the part of its trail up to the track's
 *   last point; that aircraft keeps 600 points from then on.
 * - `segmentsOf(hex)`, `features(options)` (trailFeatures), `forget(hexes)`, `clear()`.
 * - `subscribe(listener)` and `getSnapshot()` for useSyncExternalStore.
 * An aircraft whose picture entry names a flight (`matchedFlightKey`) keeps up to `maxAviam` points; other traffic
 * `maxOther`, within its last `otherWindowMs`.
 */
export function createTrailStore({ maxAviam = 600, maxOther = 60, otherWindowMs = 120_000 } = {}) {
  const listeners = new Set();
  let entries = new Map();
  let breakMs = trailBreakMs(0);
  let staleMs = staleAfterSeconds(0) * 1_000;
  let lastIngestAt = null;
  let snapshot = Object.freeze({ version: 0, entries: new Map(), breakMs, staleMs, otherWindowMs, lastIngestAt });

  function publish() {
    snapshot = Object.freeze({ version: snapshot.version + 1, entries: new Map(entries), breakMs, staleMs, otherWindowMs,
      lastIngestAt });
    listeners.forEach(listener => listener());
  }

  // The points an entry keeps: the newest ones up to its size, and for other traffic only its last window.
  function bounded(points, { aviam, pinned }, nowMs) {
    const wide = aviam || pinned;
    const kept = wide ? points : points.filter(point => point.at >= nowMs - otherWindowMs);
    const capacity = wide ? maxAviam : maxOther;
    return Object.freeze(kept.length > capacity ? kept.slice(kept.length - capacity) : kept);
  }

  return Object.freeze({
    ingestPicture(picture, { nowMs = picture?.serverTime } = {}) {
      if (!picture || !finite(nowMs)) return;
      breakMs = trailBreakMs(picture.refreshAfterSeconds);
      staleMs = staleAfterSeconds(picture.refreshAfterSeconds) * 1_000;
      const gap = lastIngestAt !== null && nowMs - lastIngestAt > breakMs;
      lastIngestAt = lastIngestAt === null ? nowMs : Math.max(lastIngestAt, nowMs);
      const next = new Map(entries);
      const present = new Set();
      for (const fix of picture.aircraft ?? []) {
        if (typeof fix?.hex !== 'string' || fix.hex === '') continue;
        present.add(fix.hex);
        const previous = next.get(fix.hex);
        const flags = { aviam: previous?.aviam === true || fix.matchedFlightKey != null, pinned: previous?.pinned === true };
        const incoming = [...(fix.trail ?? []),
          { at: fix.positionAt, lon: fix.lon, lat: fix.lat, altM: fix.altM, onGround: fix.onGround }];
        const points = mergePoints(previous?.points ?? [], incoming, { gapBefore: gap && previous !== undefined });
        next.set(fix.hex, Object.freeze({ hex: fix.hex, ...flags, lastSeenAt: nowMs, points: bounded(points, flags, nowMs) }));
      }
      for (const [hex, entry] of next) {
        if (!present.has(hex) && nowMs - entry.lastSeenAt > breakMs) next.delete(hex);
      }
      entries = next;
      publish();
    },
    ingestTrack(hex, points) {
      const address = typeof hex === 'string' ? hex.toLowerCase() : '';
      const track = mergePoints([], points ?? []);
      if (address === '' || track.length === 0) return;
      const lastTrackAt = track[track.length - 1].at;
      const previous = entries.get(address);
      const newer = (previous?.points ?? []).filter(point => point.at > lastTrackAt);
      const flags = { aviam: previous?.aviam === true, pinned: true };
      entries = new Map(entries).set(address, Object.freeze({ hex: address, ...flags,
        lastSeenAt: previous?.lastSeenAt ?? lastTrackAt,
        points: bounded(mergePoints(track, newer), flags, lastIngestAt ?? lastTrackAt) }));
      publish();
    },
    segmentsOf(hex) {
      const entry = entries.get(typeof hex === 'string' ? hex.toLowerCase() : hex);
      return entry ? splitParts(entry.points, breakMs) : [];
    },
    features(options) {
      return trailFeatures(snapshot, options);
    },
    forget(hexes = []) {
      const next = new Map(entries);
      for (const hex of hexes) next.delete(hex);
      if (next.size === entries.size) return;
      entries = next;
      publish();
    },
    clear() {
      if (entries.size === 0 && lastIngestAt === null) return;
      entries = new Map();
      lastIngestAt = null;
      publish();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
  });
}
