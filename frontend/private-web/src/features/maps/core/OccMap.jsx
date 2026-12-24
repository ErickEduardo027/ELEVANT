'use client';

import {
  forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import * as maplibre from 'maplibre-gl';
import { useSearchParams } from 'next/navigation';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../../../styles/occ-map.css';
import { useTranslation } from '../../../i18n/LanguageScope';
import { serverClock } from '../../../services/serverClock';
import { useOccBoot } from '../../admin-occ/boot/occBootContext';
import { useTransitionSnapshot } from '../../admin-occ/live/useTransitionSnapshot';
import { useOptionalTheme } from '../../shell/useTheme';
import { createOccShortcutHandler } from '../../occ-ui/occShortcuts';
import { mapStandCode } from '../../positions-map/positionsMapMappers';
import { airfieldFeatures } from '../airport/airfieldFeatures';
import { airportStructures } from '../airport/structures';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { haversineM } from '../airport/geo';
import { WORLD_AIRPORTS } from '../airport/worldAirports';
import { resolveAircraftType } from '../aircraft/types';
import { followCamera, stepCamera } from '../kinematics/followCamera';
import {
  CLOSE_UP_ZOOM, ORBIT, ORBIT_VIEWS, airPitchFloor, angleDiffDeg, closeChaseZoom, closestOrbitZoom, createOrbit,
  orbitAdvance, orbitAuto, orbitDrag, orbitLift, orbitRotate, orbitTarget, orbitTilt, orbitWheel, orbitZoom,
  stepOrbitCamera, withAirPitchFloor,
} from '../kinematics/orbitCamera';
import { mapMessages } from '../mapMessages';
import { ghostFeatures, placedLocation, placingGhost } from '../stands/placing';
import {
  STAND_FEATURE_COLLECTIONS, boxOfPoints, boxesMeet, buildStandFeatures, diffStandFeatures, featuresIn,
  parkedAircraftIds, standSignalOf, standsDrawnIn,
} from '../stands/standFeatures';
import {
  featureStatePlan, findStandByCode, isOutsideRoomOnScreen, isOutsideSafeArea, sameAgentMark, standFlags, standTooltip,
} from '../stands/standInteractions';
import {
  STAND_GHOST_SOURCE, STAND_LABEL_LAYER_IDS, STAND_SOURCE, STAND_SOURCES, standDisplayAt, standLabelFilter, standOverlay,
} from '../stands/standLayers';
import { attachStandGeometry, standStateOf } from '../stands/standModel';
import {
  AIRFIELD_LAYER_IDS, AIRFIELD_SOURCE, AIRFIELD_STRUCTURE_LAYER_IDS, AIRFIELD_STRUCTURES_SOURCE, airfieldKindsOnScreen,
  airfieldOverlay, airfieldTooltip,
} from '../style/airfieldLayers';
import { createImageResolver } from '../style/mapImages';
import { GLOBE_BLEND_ZOOMS, PROJECTIONS, buildOccStyle, globeProjection } from '../style/occStyle';
import {
  NIGHT_SOURCE, OURAIRPORTS_SOURCE, REFERENCE_GROUPS, REFERENCE_SOURCE, ourAirportsFeatures, referenceFeatures,
  referenceLayersShown, referenceOverlay,
} from '../style/referenceLayers';
import { SELECTION_SOURCE, selectionFeatures, selectionOverlay } from '../style/selectionLayers';
import { FLIGHT_ROUTES_GROUP } from '../style/flightRouteLayers';
import {
  ROUTE_LINE_LAYER_ID, ROUTE_SHOWN_LAYER_IDS, routeShownFilter, shownRouteCodes,
} from '../style/routeLayers';
import { worldBaseOverlay } from '../style/worldBaseLayers';
import { FLIGHT_SOURCE, flightOverlay, flightsInView, toFlightFeatures } from '../traffic/flightLayers';
import { createKeyframes, interpolateOne, keyframeMoving, keyframesMoving, writeKeyframes } from '../traffic/keyframes';
import { nightShadeFeatures } from '../traffic/nightShade';
import { counterpartCodes, mapRunwayInUse, referencesOnScreen as referencesOnScreenOf } from '../traffic/referenceFeatures';
import { trailsBesideRoute } from '../traffic/routeFeatures';
import {
  ROUTE_SOURCE, TRAFFIC_SOURCE, TRAILS_SOURCE, featuresById, isDrawn, isEmptyDiff, onScreenKey, sameData,
  selectedAircraftId, trafficDiff, trafficFeatures, trafficOnScreen as trafficOnScreenOf, withChosenHeld,
} from '../traffic/trafficFeatures';
import { WORLD_TRAFFIC_ZOOM, trafficOverlay } from '../traffic/trafficLayers';
import { sameTrailTips, trailTips, withTrailTips } from '../traffic/trailStore';
import { followHandoff, followSelectionKey, handoffLanded } from './followHandoff';
import {
  SATELLITE_KEYS, SATELLITE_SOURCES, SIGMET_LAYER_IDS, STATION_LAYER_IDS, WIND_FEATURE_ID, WIND_LAYER_IDS, WIND_SOURCE,
  loopBandAt, loopPinnedOf, satelliteTiles, wantedImagery, wantedRegional, weatherLayerNotes, weatherOnScreen, weatherOverlay, windFeatures,
  windTooltip, withPinnedImagery,
} from '../traffic/weatherLayers';
import { aircraftCard, flightRowOf } from '../ui/aircraftCard';
import { easePadding, followBlockPadding, followKeyPadding, followPanelPadding } from '../ui/stageInsets';
import AltitudeLegend from '../ui/AltitudeLegend';
import FrameMeter from '../ui/FrameMeter';
import MapCreditsDialog from '../ui/MapCreditsDialog';
import MapTooltip from '../ui/MapTooltip';
import { remoteSatelliteImagery, useSatelliteImagery } from '../useSatelliteImagery';
import {
  createAircraft3dController, parkedFromStands, parkedTrafficByStand, projected3d, readMode3d, translatePick, writeMode3d,
} from './aircraft3d';
import { buildAttribution, creditsLinkOf } from './attribution';
import {
  applyRegionalDrawing, createRegionalApplied, isLoopFrameSource, markLoopFrameMissing, radarCredit, regionalDrawing,
  startRegionalLoop, unmarkLoopFrameMissing, withPinnedRegional,
} from './regionalWeather';
import {
  MAP_VIEWS, PUJ_ARP, VIEW_NAMES, WORLD_VIEW, boundsCenter, cameraAngles, fitZooms, isInBounds, tiltedFitZoom,
  isRetired, lngLatOf, presetForZoom, presetTargets, sameFits, stableGlobeBlend, standCodeOf, standsInView, targetCenter, targetFor, thresholdsFromFits,
  centerForPadding, transitionFor, unionBounds, withFollowedZone, worldCameraZoom,
} from './cameraPresets';
import { createFrameLoop, createRenderClock, metresPerPixel, updateIntervalMs } from './frameLoop';
import { createFrameMeter } from './frameMeter';
import {
  availableLayerKeys, cleanOverrides, engineGroupsFor, layerKeyCeilings, reachableLayerKeys, resolveLayers,
  setLayerOverride,
} from './layersMenu';
import { DEFAULT_LAYER_SCREEN, LAYER_SCOPES, setMapLayerPreference, useMapLayerPreferences } from './mapLayerPreferences';
import { createMapEngine } from './mapEngine';
import { skyFor, skyPhaseAt } from './mapSky';
import { matchFlight, relatedEntities } from './mapSelection';
import MapUnavailable from './MapUnavailable';
import { OccMapContext } from './OccMapContext';
import { useMapSelection } from './useMapSelection';
import { useMinuteClock } from './useMinuteClock';
import { useRecentArrivals } from './useRecentArrivals';

// The one map component of the OCC (design A4). Client only: the pages load it through next/dynamic with ssr false.
// It owns one engine (core/mapEngine.js) for its whole life, the four views of contracts 2.3 with thresholds derived
// from the fitted zooms, the selection, the map keys of contracts 2.2 and the fallback list. DOM overlays come as
// children and reach the map through OccMapContext. It always draws the references (the ARP of PUJ) and, from the
// derived airfield threshold, the airfield of its airport layout (PR M3: the MDPC dataset unless `layout` says
// otherwise), whose box and stand polygons also frame the airport views; a runway or a taxiway under the pointer shows
// the map tooltip, and a click holds it. Given `stands` it draws them as polygons with their state (PR M4): where each
// one is comes from the layout or from the location OCC saved (stands/standModel.js: attachStandGeometry), how it
// reads from the display the screen derived (useStandDisplay) or its board status, and its countdowns follow the
// map's minute clock. A stand under the pointer shows its tooltip and, as the selected one does, marks the stands
// covered by the same agent; selecting a stand outside the area in sight eases the camera to it; and while a stand is
// placed («Ubicar en el mapa», design D5) its box follows the pointer and a click gives a pending location (all
// feature-state or one source of their own: stands/standInteractions.js, stands/placing.js). Given `flights` it draws
// those with a position. Their overlays are part of the style from the start, so the first data is one setData per
// source and every later change one updateData with what changed: the map is never re-created. A screen's own overlays
// get their data through `overlayData`. The references of PR M8 (range rings, extended centrelines with the runway in
// use, the region's airports, the navaids and the night) are part of every map: one setData when what they draw changes,
// and the night on the minute of the server's clock. A map given the weather (PR M8) also draws the wind at the airfield
// and, when a person asks, the satellite clouds and rain of NASA GIBS pinned to the time of their image.

const EMPTY = Object.freeze([]);
// How near the pointer a route from Punta Cana is taken as under it, in px.
const ROUTE_HOVER_PX = 4;
const NO_FLAGS = Object.freeze({ hover: null, selected: null, related: null, sameAgent: Object.freeze(new Set()) });
const NO_CODES = Object.freeze(new Set());
const NO_GROUPS = Object.freeze({});
const NO_LOOP_MARKS = Object.freeze({});
const INSET_SIDES = Object.freeze(['top', 'right', 'bottom', 'left']);
const SELECTABLE_KINDS = new Set(['stand', 'flight', 'aircraft']);
// What takes the pointer cursor: what can be selected, a terminal chip to open, and a runway, a taxiway or the wind (PR
// M8) with its tooltip.
const POINTER_KINDS = new Set([...SELECTABLE_KINDS, 'terminal', 'runway', 'taxiway', 'wind']);
// The airfield layers the legend reads back, the structures of M9 among them (a map without them has none to answer).
const AIRFIELD_LEGEND_LAYER_IDS = Object.freeze([...AIRFIELD_LAYER_IDS, ...AIRFIELD_STRUCTURE_LAYER_IDS]);
// A map without stands has no countdown to keep: its clock stays still at this instant and starts no timer.
const NO_CLOCK = 0;
const PITCH_EASE_MS = 600;
const NORTH_EASE_MS = 400;
const BOUNDS_PADDING_PX = 70;
// flyToStand comes this close unless the caller asks for more: a step past the ramp fit, derived like the thresholds.
const STAND_FOCUS_OVER_RAMP = 1.5;

function normalizeInsets(insets) {
  return Object.fromEntries(INSET_SIDES.map(side => [side, Math.max(0, Number(insets?.[side]) || 0)]));
}

const insetsKey = insets => INSET_SIDES.map(side => insets[side]).join('|');
const insetsFromKey = key => Object.fromEntries(key.split('|').map((value, index) => [INSET_SIDES[index], Number(value)]));
const insetVariables = insets => Object.fromEntries(INSET_SIDES.map(side => [`--occ-map-inset-${side}`, `${insets[side]}px`]));
// `extra` pixels on every side, or `{ top, right, bottom, left }` of its own (a side it leaves out adds nothing).
const addPadding = (insets, extra) => Object.fromEntries(INSET_SIDES.map(side => [side,
  insets[side] + (typeof extra === 'number' ? extra : Math.max(0, Number(extra?.[side]) || 0))]));
const hasPadding = extra => (typeof extra === 'number' ? extra > 0
  : INSET_SIDES.some(side => Number(extra?.[side]) > 0));
// QA of 2026-11-28 (MON-14): the camera keeps clear of the map's control column (ui/MapDock.jsx, at the right edge of
// the map), as the area in sight of occ-map.css does (--occ-map-clear-right), so a view never frames its east under
// it. The column's reserve is its width and its gaps, measured; never so much that less than this is left across.
const RAIL_ROOM_MIN_PX = 240;
const NO_RAIL = Object.freeze({ reserve: 0, width: 0 });
function railReserveOf(root) {
  const dock = root?.querySelector('.occ-map-dock');
  if (!dock) return NO_RAIL;
  const box = root.getBoundingClientRect();
  const rail = dock.getBoundingClientRect();
  const width = box.right - box.left;
  if (!(width > 0) || !(rail.right - rail.left > 0) || rail.left <= box.left) return NO_RAIL;
  return { reserve: Math.max(0, Math.ceil(box.right - rail.left + Math.max(0, box.right - rail.right))), width };
}
const sameRail = (first, second) => first.reserve === second.reserve && first.width === second.width;
function withRail(insets, rail) {
  if (!(rail.reserve > 0)) return insets;
  const room = Math.max(0, rail.width - insets.left - RAIL_ROOM_MIN_PX);
  return { ...insets, right: Math.max(insets.right, Math.min(rail.reserve, room)) };
}
const viewKey = (view, terminal) => `${view}:${terminal ?? ''}`;
// What the legend reads of a stand on screen: its state, the signal the map draws on it and where its location comes
// from.
const standsKey = stands => stands
  .map(stand => [standCodeOf(stand), standStateOf(stand), standSignalOf(stand) ?? '', stand.locationSource ?? ''].join(':'))
  .join('|');
const sameList = (first, second) => first.join('|') === second.join('|');
// The legend shows one entry for every drawn flight, so which flights are on screen is all that counts.
const flightsKey = flights => flights.map(flight => String(flight.id)).join('|');
// Thresholds for a map without the airfield overlay: the tile aeroway then keeps every zoom.
const withoutAirfield = ({ airfield, ...rest }) => rest;
// The traffic (PR M5): nothing on screen, an empty source, and the key of a traffic source's credit.
const NO_TRAFFIC_ON_SCREEN = Object.freeze({ kinds: EMPTY, tags: EMPTY, trails: EMPTY, route: EMPTY });
// The references (PR M8): nothing on screen, and what the legend reads of what is (with the weather: the time of each
// satellite image on screen).
const NO_REFERENCES_ON_SCREEN = Object.freeze({ kinds: EMPTY, runway: null });
const imageryKey = imagery => Object.entries(imagery ?? {}).map(([key, image]) => `${key}@${image.time}`).join(',');
const referencesKey = ({ kinds, runway, imagery }) => `${kinds.join('|')}#${runway ? `${runway.arrival}:${runway.source}` : ''}`
  + `#${imageryKey(imagery)}`;
// The weather (PR M8): no note under a key of the layers menu.
const NO_NOTES = Object.freeze({});
const NO_CEILINGS = Object.freeze({});
const EMPTY_COLLECTION = Object.freeze({ type: 'FeatureCollection', features: EMPTY });
// The groups of the references (PR M8) and the great circles of every AVIAM flight (M8 lane, Monitoreo's globe, whose
// default follows the view): not what the traffic source draws, so a change of view never rewrites it.
const NON_TRAFFIC_GROUPS = new Set([...Object.values(REFERENCE_GROUPS), FLIGHT_ROUTES_GROUP]);
const creditKeyOf = source => (source && typeof source.name === 'string' && source.name.trim() !== ''
  ? JSON.stringify([source.name, source.homeUrl ?? null, source.licenseName ?? null, source.licenseUrl ?? null])
  : '');
// Where the layers menu keeps a browser's choices (core/layersMenu.js); a browser that refuses storage keeps none.
function layerStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// The stand of the ELEVANT aircraft the traffic draws for a chosen flight (its assigned stand, normalized), or null.
function trafficStandOf(aircraft, selection) {
  const list = aircraft ?? EMPTY;
  const chosen = selectedAircraftId(list, selection);
  const code = chosen === null ? null : list.find(entry => entry.id === chosen)?.standCode;
  return typeof code === 'string' && code !== '' ? mapStandCode(code) || null : null;
}

// The map flight the selection names, a flight or the ELEVANT aircraft of one (its `counterpart` names the route from
// Punta Cana it shows: style/routeLayers.js), or null.
function chosenFlightOf(selection, { flights, trafficFlights, aircraft }) {
  if (selection?.kind === 'flight') {
    return matchFlight(flights ?? EMPTY, selection.id) ?? matchFlight(trafficFlights ?? EMPTY, selection.id) ?? null;
  }
  if (selection?.kind !== 'aircraft') return null;
  const flightKey = (aircraft ?? EMPTY).find(entry => entry?.id === selection.id)?.flightKey ?? null;
  return flightRowOf(flights, flightKey) ?? flightRowOf(trafficFlights, flightKey);
}

// Where the traffic draws the ELEVANT aircraft a flight id names (any id matchFlight reads), as `[lng, lat]`, or null.
function trafficPoint(aircraft, id) {
  const list = aircraft ?? EMPTY;
  const chosen = selectedAircraftId(list, { kind: 'flight', id });
  const item = chosen === null ? null : list.find(entry => entry.id === chosen);
  return item ? [item.lon, item.lat] : null;
}

// The legend reads the moving traffic at most this often while it moves (PR M6): once a second. The same goes for what
// it reads back from the map when it settles (PR M2, 2026-11-28): while the traffic moves, MapLibre settles after each
// write, and each read asks it for three queries of what it draws.
const MOVING_ON_SCREEN_MS = 1_000;
const IDLE_ON_SCREEN_MS = 1_000;

// The aircraft a stand draws instead of the traffic (PR M6, design F4): none, and whether the map draws the stands, and
// so the aircraft on them, at a zoom: from the polygons threshold on, as a glyph and from the codes on to scale
// (anywhere before the thresholds are known: the layers have no zoom range yet).
const NO_IDS = Object.freeze(new Set());
const standsDrawnAt = (zoom, thresholds) => !Number.isFinite(thresholds?.polygons) || !Number.isFinite(zoom)
  || zoom >= thresholds.polygons;
const MOTION_OFF = Object.freeze({ available: false, paused: false, pausedAt: null, dataAt: null });
// The 3D aircraft (PR M7, core/aircraft3d.js): what the controller says while there is none, and the feet of a metre.
const VIEW_3D_OFF = Object.freeze({ enabled: false, status: 'off', notice: null, level: 0 });
const METRES_PER_FOOT = 0.3048;

// The chosen flight's route follows its aircraft (PR M6, design E5): rewritten at most once a second below the
// airfield threshold, and from it every frame in which the aircraft moved at least half a pixel on screen.
const ROUTE_FRAME_MS = 1_000;
const ROUTE_MOVE_PX = 0.5;
// The moving traffic (CN-18): what lies within this share of the area in sight around it is sampled and written on
// every write (it may enter the view); the rest only when the camera moved, a read came, or once in FULL_SAMPLE_MS.
const TRAFFIC_MARGIN = 0.5;
const FULL_SAMPLE_MS = 1_000;
// PR M2 (2026-11-28): while the 3D layer animates the traffic from its keyframes, the traffic's GeoJSON (the icons kept
// for the fallback, the accessible selection, the legend) is written at most twice a second; the keyframes carry every
// frame in between (traffic/keyframes.js). CN-18 stands: never every frame.
const ANIMATED_TRAFFIC_WRITE_MS = 500;
// PR M2 (2026-11-28, review): while the layer animates the traffic, the chosen flight's route starts where the frame
// draws its aircraft (followedItemAt) and is rewritten between the writes too, at most every ANIMATED_ROUTE_MS (with
// ROUTE_FRAME_MS and ROUTE_MOVE_PX as before), in 2D and in «Seguir en 3D»: one small line, never every frame (CN-18).
const ANIMATED_ROUTE_MS = 100;
// C4F (2026-12-09): while an aircraft is followed and the layer does not draw its marks, its GeoJSON point (silhouette,
// tag, rings and «Demo» plate) moves where the frame draws it between the writes too, as the chosen route does: at most
// every FOLLOWED_MARKS_MS and once it moved FOLLOWED_MARKS_PX on screen. Never every frame (CN-18, review): each write
// lays out the whole traffic source again, not only the followed feature.
const FOLLOWED_MARKS_MS = ANIMATED_ROUTE_MS;
const FOLLOWED_MARKS_PX = ROUTE_MOVE_PX;

// Follow mode (PR M6, design A6, contracts 2.1 `follow=1`). A framing of two points keeps this much room inside the
// insets; the notice «Dejaste de seguir…» shows this long; while the camera moves every frame what is on screen is read
// at most once a second; and closer than half a pixel, a hundredth of a zoom level and a tenth of a degree of tilt the
// camera is where follow mode wants it.
const FOLLOW_MARGIN_PX = 24;
const FOLLOW_NOTICE_MS = 8_000;
// D11, round 2 (12 December 2026): how long the map follows the aircraft it handed «Seguir» over to while the page has
// not chosen it (onSelect). A page that takes it does so within a frame or two; one that ignores it gets its own
// selection back, and the follow waits for that flight as it did before (SEG-07).
const FOLLOW_HANDOFF_LAND_MS = 2_000;
const FOLLOW_ON_SCREEN_MS = 1_000;
const FOLLOW_SETTLED = Object.freeze({ px: 0.5, zoom: 0.01, pitch: 0.1 });
const FOLLOW_OFF = Object.freeze({
  on: false, key: null, engage: false, transition: false, zoomFrozen: false, pitchFrozen: false, converged: true,
});
// «Seguir en 3D» (CN-30, kinematics/orbitCamera.js): the camera flies in to the orbit over FOLLOW_3D_ENTRY_MS and back
// to where it was over FOLLOW_3D_RESTORE_MS; the follow panel reads the followed aircraft at most every
// FOLLOW_3D_SUBJECT_MS (ANTICONGELAMIENTO-3D, 2026-11-29: four times a second, never a render of React per frame); its
// route goes as every animated route does (ANIMATED_ROUTE_MS: PR M2, 2026-11-28, review; it was twice a second with the
// traffic's writes, and its start lagged the model).
const FOLLOW_3D_ENTRY_MS = 1_400;
// ANTICONGELAMIENTO-3D (2026-11-29): from a camera farther than this from the aircraft, «Seguir en 3D» jumps to the
// orbit instead of flying in. Flying 30 NM out to an aircraft at cruise, every frame of the fly-in asked MapLibre for
// another set of tiles and dropped the last one still loading: aborting those requests held the page for 120-350 ms at
// a time on the owner's Intel GPU (map-lab.follow3d-freeze.spec.mjs, MapLibre's _cleanUpVectorTiles → abortTile).
const FOLLOW_3D_ENTRY_MAX_M = 5_000;
const FOLLOW_3D_RESTORE_MS = 1_000;
const FOLLOW_3D_SUBJECT_MS = 250;
const NO_HOLD = Object.freeze({ rotate: 0, tilt: 0, zoom: 0 });
// M4: how far under CLOSE_UP_ZOOM the camera goes back before the hidden labels return.
const CLOSE_UP_RELEASE = 0.2;
// `padding` is the orbit's camera padding (SEG-03): the stage insets, widened by the open follow panel.
const FOLLOW_3D_OFF = Object.freeze({
  on: false, orbit: null, hold: NO_HOLD, camera: null, saved: null, entry: null, padding: null,
});

// M4 (2026-11-28): the sky of the map (core/mapSky.js) is on in the 3D views and while «Seguir en 3D» follows, in the
// map's theme, and off in 2D; QA-CAMARA-CRUCERO (2026-11-28): tinted by the part of the day over the airfield at the
// render clock's instant (`applied.sky`: `{ now, at }`, the clock and the place the 3D aircraft are lit by).
function syncSky(engine, applied, theme) {
  const phase = skyPhaseAt(applied?.sky?.now?.(), applied?.sky?.at);
  engine?.setSky?.(skyFor({ theme, pitchMode: applied?.pitchMode, following3d: applied?.follow3d?.on === true, phase }));
}

// The orbit of `view` for the followed `item` (M4): «Muy cerca» takes the zoom its type's length and the map's height
// give (kinematics/orbitCamera.js: closeChaseZoom); every other view its own.
function orbitFor(view, { item = null, engine = null, trackDeg = 0, auto = false } = {}) {
  if (view !== 'close') return createOrbit(view, { trackDeg, auto });
  return createOrbit('close', { trackDeg, auto, zoom: closeChaseZoom(orbitSizing(item, engine)) });
}

// What the orbit's zoom of a followed `item` depends on (M4): its type's length, its latitude and the map's height.
function orbitSizing(item, engine) {
  const type = item ? resolveAircraftType({ typeIcao: item.typeIcao ?? null, model: item.model ?? null,
    sizeCategory: item.sizeCategory ?? null, emitterCategory: item.emitterCategory ?? null }) : null;
  return { lengthM: type?.spec?.lengthM ?? null, latDeg: item?.lat ?? 0,
    viewportHeightPx: engine?.getViewport?.()?.height ?? null };
}

// The nearest zoom of the orbit round `item` (M4: kinematics/orbitCamera.js: closestOrbitZoom), kept in `f3` while
// the aircraft's type, its whole degree of latitude and the map's height stay.
function closestZoomOf(f3, item, engine) {
  const sizing = orbitSizing(item, engine);
  const key = `${item?.id}|${item?.typeIcao ?? item?.model ?? ''}|${Math.round(sizing.latDeg)}|${sizing.viewportHeightPx}`;
  if (f3.closest?.key !== key) f3.closest = { key, zoom: closestOrbitZoom(sizing) };
  return f3.closest.zoom;
}

// SEG-01: the orbit of `f3` tilted up to the floor its camera last had in the air (kinematics/orbitCamera.js:
// airPitchFloor), so a tilt from under it («Desde arriba» at cruise) moves the camera at once instead of climbing to it
// unseen; the same orbit when it is above. Integration with QA-CAMARA-CRUCERO (2026-11-29): the camera's pitch is the
// greater of the orbit's own tilt plus the lift of the chase views in the air (`liftDeg`, orbitLift) and the floor, so
// the orbit's own tilt is lifted only to the floor less that lift.
function liftedToFloor(f3) {
  const floor = Number.isFinite(f3?.pitchFloor) ? f3.pitchFloor : 0;
  const lift = Number.isFinite(f3?.orbit?.liftDeg) ? Math.max(0, f3.orbit.liftDeg) : 0;
  const own = floor - lift;
  return f3?.orbit && f3.orbit.pitch < own ? orbitTilt(f3.orbit, own - f3.orbit.pitch) : f3?.orbit;
}

// The orbit's gestures on the map's element (CN-30): a drag (any button) turns and tilts, two pointers turn, pinch and
// tilt, the wheel zooms. `changeOrbit(change)` applies them. Returns the function that removes them.
function attachOrbitGestures(element, changeOrbit) {
  const pointers = new Map();
  let pair = null;
  const pairOf = () => {
    const [a, b] = [...pointers.values()];
    return { angle: Math.atan2(b.y - a.y, b.x - a.x), distance: Math.hypot(b.x - a.x, b.y - a.y), y: (a.y + b.y) / 2 };
  };
  const down = event => {
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pair = pointers.size === 2 ? pairOf() : null;
  };
  const move = event => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const dx = event.clientX - last.x;
    const dy = event.clientY - last.y;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      if (dx !== 0 || dy !== 0) changeOrbit(orbit => orbitDrag(orbit, dx, dy));
      return;
    }
    if (pointers.size !== 2 || pair === null) return;
    const next = pairOf();
    const turn = ((next.angle - pair.angle) * 180) / Math.PI;
    const zoomBy = pair.distance > 0 && next.distance > 0 ? Math.log2(next.distance / pair.distance) : 0;
    const tiltBy = next.y - pair.y;
    pair = next;
    changeOrbit(orbit => orbitZoom(orbitTilt(orbitRotate(orbit, -turn), -tiltBy * ORBIT.tiltDegPerPx), zoomBy));
  };
  const up = event => {
    pointers.delete(event.pointerId);
    pair = pointers.size === 2 ? pairOf() : null;
  };
  const wheel = event => {
    event.preventDefault();
    let scale = 1;
    if (event.deltaMode === 1) scale = 16;
    else if (event.deltaMode === 2) scale = 400;
    changeOrbit(orbit => orbitWheel(orbit, event.deltaY * scale));
  };
  const menu = event => event.preventDefault();
  const listeners = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up],
    ['pointerleave', up], ['contextmenu', menu]];
  for (const [type, listener] of listeners) element.addEventListener(type, listener);
  element.addEventListener('wheel', wheel, { passive: false });
  return () => {
    for (const [type, listener] of listeners) element.removeEventListener(type, listener);
    element.removeEventListener('wheel', wheel);
  };
}

// A tiny external store (CN-30): the follow panel reads the followed aircraft from it without rendering the map.
function createSubjectStore() {
  let value = null;
  const listeners = new Set();
  return Object.freeze({
    get: () => value,
    set(next) {
      if (next === value) return;
      value = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

const smoothstep = u => (u <= 0 ? 0 : (u >= 1 ? 1 : u * u * (3 - 2 * u)));

// The camera of the fly-in to the orbit (CN-30) at `u` (0 to 1, eased): from where the camera was to the orbit's camera,
// the bearing the short way and the centre from the ground to the aircraft's height.
function entryCamera(from, to, u) {
  const w = smoothstep(u);
  const lerp = (a, b) => a + (b - a) * w;
  return {
    center: [lerp(from.center[0], to.center[0]), lerp(from.center[1], to.center[1])],
    zoom: lerp(from.zoom, to.zoom),
    pitch: lerp(from.pitch ?? 0, to.pitch),
    bearing: (from.bearing ?? 0) + angleDiffDeg(from.bearing ?? 0, to.bearing) * w,
    elevation: lerp(0, to.elevation),
  };
}

const lngLatArray = center => {
  if (Array.isArray(center)) return [center[0], center[1]];
  return center && Number.isFinite(center.lng) && Number.isFinite(center.lat) ? [center.lng, center.lat] : null;
};

// What a notice calls the followed aircraft, as its data block does: its flight number, callsign, registration or
// ADS-B address.
function followedName(item) {
  const name = [item?.flightNumber, item?.callsign, item?.registration, item?.hex?.toUpperCase()]
    .find(value => typeof value === 'string' && value.trim() !== '');
  return name ? name.trim() : '—';
}

// The camera follow mode aims at (kinematics/followCamera.js): a 'center' framing as it is; a 'bounds' one fitted by the
// map in the area the insets leave (plus a margin) at the bearing on screen, its zoom capped. `null` when it cannot be
// fitted. The bearing is the person's: follow mode never turns the map.
// R4-SEGUIR: with `mapPadding` (the stage insets the map is framed in, which `padding` widens by the docked data block)
// the target is drawn in the middle of the area `padding` leaves, with the map's padding as it is (centerForPadding).
function followTarget(engine, framing, current, padding, { mapPadding = null } = {}) {
  const shifted = target => (target === null || mapPadding === null ? target : {
    ...target, center: centerForPadding(target.center, { zoom: target.zoom, bearing: current.bearing ?? 0, padding,
      mapPadding }),
  });
  if (framing.kind !== 'bounds') {
    return shifted({ center: [framing.center[0], framing.center[1]], zoom: framing.zoom, pitch: framing.pitch });
  }
  const fitted = engine.cameraForBounds(framing.bounds, {
    padding: addPadding(padding, FOLLOW_MARGIN_PX), absolutePadding: true, bearing: current.bearing ?? 0,
    maxZoom: framing.maxZoom,
  });
  const center = lngLatArray(fitted?.center);
  if (center === null || !Number.isFinite(fitted?.zoom)) return null;
  return shifted({ center, zoom: Math.min(fitted.zoom, framing.maxZoom), pitch: framing.pitch });
}

// Whether a camera is where follow mode wants it (FOLLOW_SETTLED).
function settledAt(camera, target) {
  const px = haversineM(camera.center, target.center) / metresPerPixel(camera.zoom, camera.center[1]);
  return px < FOLLOW_SETTLED.px && Math.abs(camera.zoom - target.zoom) < FOLLOW_SETTLED.zoom
    && Math.abs((camera.pitch ?? 0) - (target.pitch ?? 0)) < FOLLOW_SETTLED.pitch;
}

// Whether the system asks for reduced motion (prefers-reduced-motion), as a MediaQueryList whose `matches` follows the
// setting; null where it cannot say (jsdom has no matchMedia). Since 9 December 2026 it makes the one-off moves instant
// and holds the weather loop, never the aircraft or the cameras that follow them («Siempre fluido»).
function reducedMotionQuery() {
  return typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(prefers-reduced-motion: reduce)') : null;
}

/**
 * «Seguir» and «Seguir en 3D» (CN-30, PR M2): the followed aircraft where this frame draws it. The chosen aircraft of
 * the last write moved to where its keyframes put it at `tMs` (the model is posed there, and the camera pivots on it or
 * frames it, every frame); where the write left it no pair, where that write drew it.
 * C4F (2026-12-09): whether the 3D layer animates the traffic or not. On 7-dic the camera of a demo or estimated
 * aircraft (CM9007, CM9009) moved only at each write (2 to 15 a second) whenever the layer stopped animating.
 */
function followedItemAt(applied, tMs) {
  const item = applied.chosen;
  if (!item) return null;
  const at = interpolateOne(applied.keyframes, item.id, tMs);
  if (at === null) return item;
  return { ...item, lon: at.lon, lat: at.lat, altM: at.altM, gsMs: at.gsMs, trackDeg: at.trackDeg, onGround: at.onGround };
}

/**
 * 10 December 2026 («Reproducción exacta del tráfico real»): where a route (the route source's data, kinematics/
 * flightRoute.js) ends what the aircraft `hex` flew, `[lng, lat]`, or null: its estimated part from the last observed
 * point to the aircraft ('flownEstimated' n = 1), else its last observed part, else its estimated part from the origin
 * (no trail). The map lab's playback measurement (trailEnd).
 */
function routeFlownEnd(route, hex) {
  let observed = null;
  let since = null;
  let fromOrigin = null;
  for (const feature of route?.features ?? EMPTY) {
    const { part, hex: owner, id } = feature?.properties ?? {};
    const coordinates = feature?.geometry?.type === 'LineString' ? feature.geometry.coordinates : null;
    if (owner !== hex || !Array.isArray(coordinates) || coordinates.length === 0) continue;
    const end = coordinates[coordinates.length - 1];
    if (part === 'flownObserved') observed = end;
    else if (part === 'flownEstimated' && String(id).endsWith(':1')) since = end;
    else if (part === 'flownEstimated') fromOrigin = end;
  }
  return since ?? observed ?? fromOrigin;
}

/**
 * C4F (2026-12-09): the followed aircraft's own GeoJSON point moved to where this frame draws it (followedItemAt), so its
 * silhouette, tag, selection ring, estimated ring and «Demo» plate go with the camera every frame instead of jumping at
 * each write (2 to 15 a second; 7-dic: a doubled «CM9007» tag and a blinking ring). Only while the 3D layer does not
 * draw them itself (`applied.animatedIds`, the write's), at most every FOLLOWED_MARKS_MS and once the point moved
 * FOLLOWED_MARKS_PX on screen (CN-18: never every frame). What the source holds (`applied.trafficById`) says so, so the
 * next write's diff starts from there.
 */
function moveFollowedMarks(engine, applied, item, tMs) {
  if (!item || !applied.drawsTraffic || applied.animatedIds?.has?.(item.id) === true) return;
  if (!Number.isFinite(item.lon) || !Number.isFinite(item.lat)) return;
  const last = applied.followedMarksAt;
  if (Number.isFinite(tMs) && Number.isFinite(last) && tMs >= last && tMs - last < FOLLOWED_MARKS_MS) return;
  const feature = applied.trafficById?.get(item.id);
  const zoom = engine.getCamera?.()?.zoom;
  if (!feature || !Number.isFinite(zoom)) return;
  const point = [item.lon, item.lat];
  const movedPx = haversineM(feature.geometry.coordinates, point) / metresPerPixel(zoom, item.lat);
  if (!(movedPx >= FOLLOWED_MARKS_PX)) return;
  const geometry = { type: 'Point', coordinates: point };
  const change = { id: item.id, newGeometry: geometry };
  let { properties } = feature;
  const trk = Number.isFinite(item.trackDeg) ? Math.round(item.trackDeg * 10) / 10 : properties.trk;
  if (trk !== properties.trk) {
    properties = { ...properties, trk };
    change.addOrUpdateProperties = [{ key: 'trk', value: trk }];
  }
  applied.trafficById.set(item.id, { ...feature, properties, geometry });
  applied.followedMarksAt = Number.isFinite(tMs) ? tMs : null;
  engine.updateData(TRAFFIC_SOURCE, { add: [], update: [change], remove: [] })
    .catch(error => console.error('The OCC map could not move the followed aircraft.', error));
}

/**
 * How long until the next write of the moving traffic (core/frameLoop.js, CN-18): the time the fastest aircraft drawn
 * in the area in sight takes to move a pixel on screen, 2 to 15 writes a second.
 */
function writeIntervalFor(engine, aircraft, padding) {
  const bounds = engine.getVisibleBounds(padding);
  const zoom = engine.getCamera()?.zoom;
  if (bounds === null || !Number.isFinite(zoom)) return updateIntervalMs();
  let fastest = 0;
  for (const item of aircraft) {
    if (!isDrawn(item) || !isInBounds([item.lon, item.lat], bounds)) continue;
    if (Number.isFinite(item.gsMs) && item.gsMs > 0) fastest = Math.max(fastest, item.gsMs / metresPerPixel(zoom, item.lat));
  }
  return updateIntervalMs({ fastestPxPerSecond: fastest });
}

// The area in sight widened by `share` of its size on every side (TRAFFIC_MARGIN), or null.
function widenBounds(bounds, share) {
  if (!Array.isArray(bounds)) return null;
  const [[west, south], [east, north]] = bounds;
  const dx = (east - west) * share;
  const dy = (north - south) * share;
  return [[west - dx, south - dy], [east + dx, north + dy]];
}

// SEG-02 (2026-11-28): how far round the aircraft «Seguir en 3D» follows the traffic counts as in sight, in metres.
const FOLLOW_3D_TRAFFIC_ZONE_M = 10_000;

/**
 * Where the traffic of a write counts as in sight (CN-18): the area in sight widened by TRAFFIC_MARGIN, or null (all of
 * it) without one. SEG-02 (2026-11-28): while «Seguir en 3D» follows `followed` (`{ lon, lat }`, as the last write drew
 * it) the box FOLLOW_3D_TRAFFIC_ZONE_M round it counts too (cameraPresets.js: withFollowedZone). With the pivot at
 * cruise the area in sight of a tilted camera shrinks to a speck of ground under the camera (0.001° at pitch 72 and
 * 11.6 km in the QA), far from the aircraft, so neither the followed aircraft nor its neighbours were sampled again: the
 * model, the camera and the panel stood still.
 */
function trafficZone(engine, inset, followed = null) {
  const zone = widenBounds(engine.getVisibleBounds(inset), TRAFFIC_MARGIN);
  return withFollowedZone(zone, followed ? [followed.lon, followed.lat] : null, FOLLOW_3D_TRAFFIC_ZONE_M);
}

// Whether the camera is too far from the aircraft to fly in to its orbit (FOLLOW_3D_ENTRY_MAX_M).
function flyInTooFar(camera, item) {
  const center = Array.isArray(camera?.center) ? camera.center : [camera?.center?.lng, camera?.center?.lat];
  if (!item || !Number.isFinite(item.lon) || !Number.isFinite(item.lat) || !center.every(Number.isFinite)) return false;
  return haversineM(center, [item.lon, item.lat]) > FOLLOW_3D_ENTRY_MAX_M;
}

// The aircraft «Seguir en 3D» follows, as the last write drew it (SEG-02), or null.
const followed3d = applied => (applied.follow3d?.on === true ? applied.chosen ?? null : null);

// What says where the camera is, to know when it moved since the last write.
function cameraKey(camera) {
  if (!camera) return '';
  const [lng, lat] = Array.isArray(camera.center) ? camera.center : [camera.center?.lng, camera.center?.lat];
  return `${lng}|${lat}|${camera.zoom}|${camera.bearing}|${camera.pitch}`;
}

// Where the tooltip of the airfield sits: at the pixel it points at, on the side of the visible area's middle that has
// room for it, so the card stays inside the map.
function tooltipPlacement(engine, padding, point) {
  const bounds = engine.getVisibleBounds(padding);
  const middle = bounds === null ? null : engine.project(boundsCenter(bounds));
  return {
    x: point.x,
    y: point.y,
    alignX: middle !== null && point.x > middle.x ? 'end' : 'start',
    alignY: middle !== null && point.y > middle.y ? 'end' : 'start',
  };
}

// Where the tooltip of a stand sits: under the stand's box on screen (its polygon's pixels), or over it when the stand
// is in the lower half of the visible area, starting at the box's outer side and running towards the middle. A stand's
// label is centred on its box and may be wider than it, so the card never covers the stand or its label. `null`
// without a polygon, or when the box takes more than half the height in sight (the card then follows the pointer).
function standTooltipPlacement(engine, padding, polygon) {
  const points = (Array.isArray(polygon) ? polygon : []).map(point => engine.project(point)).filter(Boolean);
  const bounds = engine.getVisibleBounds(padding);
  if (points.length === 0 || bounds === null) return null;
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const corners = [bounds[0], bounds[1]].map(corner => engine.project(corner)).filter(Boolean);
  const middle = engine.project(boundsCenter(bounds));
  if (corners.length < 2 || !middle || bottom - top > Math.abs(corners[0].y - corners[1].y) / 2) return null;
  const toRight = (left + right) / 2 > middle.x;
  const above = (top + bottom) / 2 > middle.y;
  return { x: toRight ? right : left, y: above ? top : bottom, alignX: toRight ? 'end' : 'start', alignY: above ? 'end' : 'start' };
}

// Whether the map has drawn everything it was given, on its root: `false` from a camera move or a data write until the
// next frame MapLibre draws with nothing left to load, place or fade (its `idle`), then `true`. Written straight to the
// DOM, without a render: the visual suite waits on it before a screenshot of a screen that exposes no handle.
const markSettled = (root, settled) => root?.setAttribute('data-occ-settled', settled ? 'true' : 'false');
// What the globe of a map with the world (M8) draws at `zoom` (perf lane of 2026-11-28): 'globe', 'blend' or
// 'mercator', straight to the DOM for the visual suite; a map without the globe carries none.
const projectionAt = (zoom, blend) => {
  if (!Number.isFinite(zoom)) return null;
  if (zoom <= blend.globe) return 'globe';
  return zoom >= blend.mercator ? 'mercator' : 'blend';
};
const markProjection = (root, zoom, blend) => {
  const value = blend ? projectionAt(zoom, blend) : null;
  if (value !== null && root?.getAttribute('data-occ-projection') !== value) root?.setAttribute('data-occ-projection', value);
};
// C4F (9-dic): which path the moving traffic took at its last write, straight to the DOM for a live report (no text
// in OCC): `data-occ-traffic-animated` whether the 3D layer animated it ('true' / 'false') and
// `data-occ-traffic-write-ms` the interval until the next write (ms). Written only when they change.
const markTrafficWrite = (root, animated, intervalMs) => {
  const flag = animated ? 'true' : 'false';
  if (root?.getAttribute('data-occ-traffic-animated') !== flag) root?.setAttribute('data-occ-traffic-animated', flag);
  const interval = Number.isFinite(intervalMs) ? String(Math.round(intervalMs)) : null;
  if (interval !== null && root?.getAttribute('data-occ-traffic-write-ms') !== interval) {
    root?.setAttribute('data-occ-traffic-write-ms', interval);
  }
};

const requestFrame = callback => (typeof globalThis.requestAnimationFrame === 'function'
  ? globalThis.requestAnimationFrame(callback)
  : globalThis.setTimeout(callback, 16));
const cancelFrame = handle => (typeof globalThis.cancelAnimationFrame === 'function'
  ? globalThis.cancelAnimationFrame(handle)
  : globalThis.clearTimeout(handle));

const initialSnapshot = basemap => ({
  engineStatus: 'starting',
  basemapStatus: basemap ? 'loading' : 'off',
  activeView: null,
  fits: null,
  thresholds: null,
  standsOnScreen: EMPTY,
  chipsOnScreen: EMPTY,
  standMarksOnScreen: EMPTY,
  flightsOnScreen: EMPTY,
  airfieldOnScreen: EMPTY,
  // The map tooltip of a runway or a taxiway: what it shows, where, and whether a click holds it.
  tooltip: null,
  // The traffic drawn in the area the insets leave in sight (PR M5): its kinds, tags and trails.
  trafficOnScreen: NO_TRAFFIC_ON_SCREEN,
  // The keys of the layers menu this map's style has layers for (PR M5, core/layersMenu.js).
  layerKeys: EMPTY,
  // How far in each of those keys draws (POS-07): the menu leaves out the keys the camera's lowest zoom never reaches.
  layerCeilings: NO_CEILINGS,
  // The references drawn in that area (PR M8): their legend kinds and the runway in use.
  referencesOnScreen: NO_REFERENCES_ON_SCREEN,
  // The motion of the traffic (PR M6): whether this map moves it, whether «Pausar movimiento» holds it and since when,
  // and the server instant of the newest data it draws.
  motion: MOTION_OFF,
  // The 3D aircraft (PR M7): the controller's state (core/aircraft3d.js).
  view3d: VIEW_3D_OFF,
});

// What the engine reports, kept outside React state: an engine event is not a render, and the component subscribes
// with useTransitionSnapshot, so it renders only when a value it shows changes (never per frame), and as a transition
// (PERF-FLUIDEZ, 2026-11-29): what comes into sight while the map moves or resizes renders the legend and the panels in
// slices the map draws between.
function createViewStore(initial) {
  let snapshot = initial;
  const listeners = new Set();
  return {
    get: () => snapshot,
    set(patch) {
      const changed = Object.entries(patch).filter(([key, value]) => !Object.is(snapshot[key], value));
      if (changed.length === 0) return;
      snapshot = { ...snapshot, ...Object.fromEntries(changed) };
      listeners.forEach(listener => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// «Ir a los controles del mapa» (TRA-02): hidden until it has the focus, then a raised slab at the top left of the map,
// above its panels, as the frame's «Saltar al contenido» (admin-occ/shell/OccSkipLink.jsx).
const SKIP_TO_DOCK = 'sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-40 focus:rounded '
  + 'focus:border focus:border-occ-line-strong focus:bg-occ-panel-raised focus:px-3 focus:py-2 focus:text-sm '
  + 'focus:font-semibold focus:text-occ-text';
// The controls of the rail the skip button can focus, in the order of the rail.
const DOCK_FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// What the attribution of a map was written from: the weather's credit with its label (none without weather) and the
// words of the link «Créditos y licencias».
function attributionKeyOf(weatherCreditKey, weatherLabel, creditsLabel) {
  return weatherCreditKey === '' ? `|${creditsLabel}` : `${weatherCreditKey}|${weatherLabel}|${creditsLabel}`;
}

// The words MapLibre puts on its canvas and controls, in the screen's language.
function engineLocale(t, mapLabel) {
  return {
    'Map.Title': mapLabel ?? t('map.label'),
    'NavigationControl.ZoomIn': t('controls.zoomIn'),
    'NavigationControl.ZoomOut': t('controls.zoomOut'),
    'NavigationControl.ResetBearing': t('controls.resetBearing'),
    'AttributionControl.ToggleAttribution': t('controls.attribution'),
    'ScaleControl.NauticalMiles': t('controls.nauticalMiles'),
    'ScaleControl.Meters': t('controls.metres'),
    'ScaleControl.Kilometers': t('controls.kilometres'),
  };
}

function findStand(stands, code) {
  const wanted = mapStandCode(code);
  return stands.find(stand => stand != null && !isRetired(stand) && mapStandCode(standCodeOf(stand)) === wanted) ?? null;
}

// Where a stand is: the centre of the box the map draws for it, else its own location.
const standPointOf = stand => stand?.geometry?.center ?? lngLatOf(stand);

// Whether the stand drawn as `polygon` lies outside the safe part of the area `room` leaves in sight (restos B, 2 December
// 2026): asked on screen, where the map draws it (stands/standInteractions.js: isOutsideRoomOnScreen), so a turned or
// tilted map does not count a stand under the legend or a panel as in sight; in longitude and latitude
// (isOutsideSafeArea) only when the screen cannot tell. `null` when neither can.
function standOutOfRoom(engine, polygon, room) {
  const viewport = engine.getViewport?.() ?? null;
  const points = viewport === null || typeof engine.project !== 'function' ? [] : polygon.map(point => engine.project(point));
  const onScreen = isOutsideRoomOnScreen(points, viewport, room);
  if (onScreen !== null) return onScreen;
  const bounds = engine.getVisibleBounds(room);
  return bounds === null ? null : isOutsideSafeArea(boxOfPoints(polygon), bounds);
}

/**
 * Props:
 * - `defaultView` ('ramp'), `layout` (the airport layout the map draws its airfield from and frames the airport views
 *   with: the MDPC dataset by default; `null` draws no airfield of its own, keeps the tile aeroway at every zoom and
 *   frames the views with the stand points; the airfield it draws is the one given at start, the views follow the
 *   prop), `presetStands` (the stands that frame the views without a layout; `stands` when absent), `stands` (the
 *   stands of the screen, with `status` and, when the screen derived it, `displayStatus`, `signals` and `display`
 *   (useStandDisplay); given at start, the map draws them as polygons, with `standLabels` 'default' or 'dashboard'),
 *   `frozenAt` (milliseconds: the instant the stand countdowns are counted at, the map lab's frozen clock; without it
 *   the minute clock runs; on a map without the motion's clock, also the instant of the sun of its sky and its 3D
 *   aircraft, read as the engine starts: D14), `flights` (given at start, the map draws those with a position);
 * - `overlays` for buildOccStyle and `basemap`, `interactive` and `mapOptions` (extra MapLibre options, such as the
 *   map lab's `fadeDuration: 0`; the map keeps its own locale): read once, when the map starts, as are whether
 *   `stands` and `flights` are given and `standLabels`;
 * - `overlayData` (`{ [sourceId]: FeatureCollection }`): the data of the sources of `overlays`, one setData for each
 *   source whose features change, as for the stands and the flights;
 * - `selection` (`{ kind, id }` or null) and `onSelect({ kind, id } | null)`; a selected stand outside the area in
 *   sight brings the camera to it at the same zoom (never the stand flyToStand was just asked for); a click on a
 *   terminal chip opens that terminal's view; `onPick(hit)` for a click on anything else a layer lets pick
 *   (`{ kind, id, feature }` as the engine answers it: not a stand, a flight, an aircraft, a terminal, a runway or a
 *   taxiway); `initialCamera` and `onCameraChange(camera)`;
 * - placing a stand (ADR-0027): `placing` (a crosshair, and a click gives `onMapClick({ latitude, longitude })`), or
 *   `placingStand` (`{ code, sizeHint }`: also the stand's box at the pointer, and the click gives
 *   `onMapClick({ latitude, longitude, snapped })`, the layout's centre when the box snapped to it), `pendingLocation`
 *   (`{ latitude, longitude }`, the pending box) and `onCancelPlacing()`, which Esc calls before it would clear the
 *   selection;
 * - `pitchMode` ('2d' | '3d'), `groups` ({ 'buildings-3d': true }), `insets` ({ top, right, bottom, left } in px);
 * - `testId` of the host that holds the canvas, `labels` ({ unavailableTitle, unavailableDescription,
 *   unavailableList, map }), `fallbackItems` ([{ id, label, kind }]) and `onFallbackSelect(id, item)`;
 * - `isShortcutBlocked()` (an open drawer that is not a modal dialog), `className`, `children` (DOM overlays);
 * - `focusStandOnStart`: a stand selected when the map starts is brought to the centre once the map is ready.
 * - `views` (M9, M8): the views the map offers, from those it can show (the four, and the world first on a map with the
 *   globe): a view left out is not flown to, its key does nothing and a `view=` of it in the URL is ignored;
 *   ui/MapPresetSwitcher.jsx shows only these. Without it the map offers every view it can show (Panorama the four,
 *   Monitoreo the world and the four); Mapa de posiciones keeps Aeródromo and Rampa.
 * - A map fixed on the airport (M9, Mapa de posiciones): `views` (above) and `airfieldCentre` (`[lng, lat]`: Aeródromo
 *   is centred on that point, core/cameraPresets.js);
 *   `mapOptions` then carries its bounds and minimum zoom (cameraPresets.js: airportLockOptions); and `structures`
 *   (read at start): the airfield also draws the airport in 3D, its taxiway pavement, raised terminals and jet bridges
 *   at their estimated sizes (airport/structures.js, style/airfieldLayers.js), listed in the legend.
 *   `followLimits` (`{ maxBounds, minZoom, maxZoom }`, cameraPresets.js: airportFollowLimits) are the camera's limits
 *   while it follows an aircraft («Seguir» and «Seguir en 3D»): the held camera lets go so a departure or an arrival
 *   further out stays on screen, and the limits of `mapOptions` come back when following ends (after the camera's
 *   flight back, if there is one). Without it follow mode keeps the limits the map has.
 * - `aircraft3d` (read at start): `{ governor }` false switches the 3D governor off (the map lab), and `{ liveries }`
 *   (M9, Mapa de posiciones) dresses the 3D aircraft in their airlines' liveries and draws the other traffic on the
 *   ground near the airfield in 3D too (core/aircraft3d.js: createAircraft3dController).
 * - `projection` (M8, read once, at start): 'mercator' (the default, Panorama and Mapa de posiciones) or 'globe'
 *   (Monitoreo): the style then carries the globe and its atmosphere (style/occStyle.js, never a setStyle), and the map
 *   can show the world view, «0 Mundo», before the four (`views`, the key 0, `view=world`); a map in Mercator reads
 *   `view=world` as no view. The globe is drawn only from afar (perf lane of 2026-11-28): it blends into Mercator
 *   between the zooms core/cameraPresets.js derives from the fits (globeBlendFromFits: all globe in «0 Mundo», all
 *   Mercator from just under the region fit), set with the engine's setProjection (GLOBE_BLEND_ZOOMS before the fits).
 *   The blend stays while it still serves the fits (stableGlobeBlend): a new one rebuilds MapLibre's projection and
 *   reloads every source, so insets and resizes within its margins leave it.
 *   While the projection is not all Mercator the three.js aircraft wait, their frames being Mercator's, and so does
 *   the animated traffic (PR M2): there the GeoJSON icons draw every aircraft (core/aircraft3d.js: projected3d).
 *   `defaultView` may also be 'rd', the framing of the Dominican Republic and Puerto Rico (core/cameraPresets.js).
 * - `reframe` (QA of 2026-11-28: MON-03, TRB-02, TRB-03): a view the camera still holds as it was framed (nobody moved
 *   it since: no person, no follow mode, no stand, flight or box flown to) is framed again when its room changes:
 *   'room' (the default) for new insets or a new size of the map, at once when the size changed; 'size' only for a new
 *   size (Panorama's console frames its views in a new room of the panels itself, ConsolePage.jsx). The camera's
 *   padding keeps clear of the control column too (MON-14): its measured reserve at the right, the inset variables
 *   staying the panels'.
 * - `flightEmphasis` (M8, Monitoreo's board filter): `null` (no filter) or the flight keys of the map flights the board
 *   keeps. Every other AVIAM aircraft of `traffic` is dimmed through the feature state `outside` of the traffic source
 *   (traffic/trafficLayers.js: OUTSIDE_FILTER_OPACITY), so a new filter writes no data; OccMapContext's `boardFilter`
 *   says whether a filter dims anything, for the legend.
 * - `traffic` (PR M5): `{ aircraft, trails, route, source, flights }` from the map situation (useMapSituation: the
 *   aircraft of traffic/situationModel.js, the trails FeatureCollection, the chosen flight's route, the air picture's
 *   source and, from PR M8, the rows of the map flights, whose counterparts the references emphasise).
 *   Whether it is given is read at start, as for the stands and the flights: the map then draws the traffic overlay,
 *   one updateData per change of the aircraft (a selection, the aircraft under the pointer and the shown groups
 *   included), lists the traffic on screen for the legend, and names its source for the credit line
 *   (ui/MapSourceStatus.jsx) while traffic is on screen. The chosen aircraft is drawn larger in cyan with the
 *   selection ring, both layers of the traffic overlay in the selection slot (traffic/trafficLayers.js), so they move
 *   in the aircraft's own updateData and the selection source keeps the stands and the flights; while its route
 *   shows, its trail gives way to the route's flown part.
 * - The layers menu (PR M5, core/layersMenu.js, ui/MapLayersMenu.jsx): the map keeps the person's choices (only what
 *   differs from the defaults of the view on screen, in `localStorage`) and shows or hides the groups they name, except
 *   a group the page sets in `groups`, which wins. The menu reads them from OccMapContext; L opens and closes a menu on
 *   screen and Esc closes an open one before it clears the selection.
 * - The references (PR M8, style/referenceLayers.js): `weather` (what useMdpcWeather answers, or null) gives the wind of
 *   a live METAR for the runway in use, after the recent live arrivals of `traffic` (the aircraft seen on final in the
 *   last ten minutes of the server's clock) and before the usual 08 (contracts 2.3); `traffic.flights` the counterparts
 *   of today's flights. The reference point and the rings are written once; the source of what is drawn from
 *   OurAirports (the centrelines with the runway in use, the airports and the navaids), which carries its credit, again
 *   only when the runway in use, the counterparts or the language change; and the night shade on the minute of the
 *   server's clock (`frozenAt` holds it in the map lab). The legend lists the references on screen, read back from the
 *   map.
 * - The weather (PR M8, traffic/weatherLayers.js). Whether `weather` is given (null while there is no reading) is read at
 *   start, as for the traffic: the map then draws the wind of its METAR at the airfield, written again only when what it
 *   draws changes, with its tooltip and, while it is on screen, the credit «Clima: NOAA Aviation Weather Center»; and
 *   the satellite clouds and rain of NASA GIBS, read (useSatelliteImagery, through `satelliteService`, by default the
 *   browser's) only while the layers menu shows one and the map is in Región or Aproximación, and shown only once its
 *   tiles are pinned to the time GIBS reports. `layerOverrides` (read once, at start) replaces the choices kept in the
 *   account, which then stay as they are: the scenes of the map lab open with their own layers. Without it, the choices
 *   of the layers menus are the screen's (10 December 2026, core/mapLayerPreferences.js: `weatherMemory`, else
 *   DEFAULT_LAYER_SCREEN): its own, else the account's general ones, followed as they change.
 * - The regional weather (lane M7, core/regionalWeather.js): `regionWeather` (what features/weather/useRegionWeather.js
 *   answers), given at start with `weather`, adds the regional layers (traffic/weatherLayers.js: regionalOverlay): the
 *   GOES-East loop (its frames pinned to the latest time GIBS reports, run by opacity), the radar frames of the API, the
 *   METAR stations and the SIGMETs, in Región and Aproximación, each shown only once it has something pinned, listed in
 *   the legend and explained in the layers menu; the radar's provider joins the attribution while it is on screen.
 *   `regional3d` tilts Región and Aproximación too in 3D (cameraPresets.js: CAMERA_3D_WIDE).
 * - The weather is optional (CLIMA-OPCIONAL, 29 November 2026): every weather key opens off, and while none is on the
 *   map holds no weather source or layer (the engine's optional part `weather`, core/mapEngine.js: setOptionalShown),
 *   runs no regional loop and reads nothing of GIBS. The first key turned on adds the weather overlay where the style
 *   puts it, without a setStyle, and the last one turned off takes it out. The weather keys a person turns on are
 *   choices of the screen as any other (`weatherMemory`, core/mapLayerPreferences.js); a page that gives its own layers
 *   keeps them until the page closes.
 * - The motion of the traffic (PR M6, design H): when `traffic.motion` is given at start (traffic/motionStore.js, with
 *   its render clock as `motion.clock`), the map runs one frame loop for the life of its engine (core/frameLoop.js).
 *   A frame whose write is due samples the aircraft at the render clock's time and writes them with one updateData of
 *   what changed: never every frame, at half the fastest one's pixels per second (2 to 15 Hz, CN-18), and twice a second
 *   while the 3D layer animates the traffic from the keyframes of each write (PR M2), «Seguir en 3D» included.
 *   The loop asks for frames only while something moves, wakes for a new situation, a selection, the groups, the
 *   language or a camera move, and stops in a hidden tab; it draws every frame whatever the system asks
 *   (prefers-reduced-motion, «Siempre fluido» of 9 December 2026). React renders nothing per frame. OccMapContext's
 *   `motion` offers «Pausar movimiento» (ui/MapMotionControl.jsx). Without
 *   `traffic.motion` the traffic is drawn where the situation puts it, as in PR M5.
 * - The chosen flight's route (PR M6, design E5): `traffic.route` is drawn as it comes (its parts are listed for the
 *   legend); with motion, `traffic.routeAt(tMs, [lng, lat])` rebuilds it where the frame draws the chosen aircraft, so
 *   the split between flown and still to fly follows it: at most once a second below the airfield threshold, and from
 *   it every frame the aircraft moves on screen.
 * - Follow mode (PR M6, design A6, contracts 2.1 and 2.2): `follow=1` in the URL (useMapSelection), the S key, and
 *   OccMapContext's `follow` (`{ available, following, canFollow, toggle }`, ui/MapFollowButton.jsx and the data
 *   block's «Seguir»). It needs the motion's frame loop and a chosen flight or aircraft the map draws; it follows the
 *   selection as long as it names one, so a flight keeps being followed through its import (its flightKey stays) and a
 *   3-N07 link (its old key resolves through its proposalId), and a selection that names nothing or a stand ends it. It
 *   engages with one move of the map to the aircraft and its next objective, then each frame eases the camera there
 *   (kinematics/followCamera.js: followCamera, stepCamera; a 'bounds' framing fitted with cameraForBounds inside the
 *   insets and its zoom capped). When the system asks for reduced motion it engages with one jump, and the frames ease
 *   the camera after the aircraft all the same (9 December 2026). A person's drag ends it with «Dejaste de seguir a
 *   … Pulsa Seguir para volver.», as does a view asked for; a person's zoom or tilt keeps following with that zoom or
 *   tilt; a change of `pitchMode` engages it again with the new tilt; nothing moves the camera while a person moves the
 *   map.
 * - The stands fed by the flights (PR M6, design D1 to D3): a stand whose display names an aircraft type draws it to
 *   scale from the codes threshold on (solid on the stand, dashed while it comes) and, with an aircraft on it, the
 *   progress of its turnaround from the three-line labels on; the legend explains both while they are in sight. One
 *   owner per aircraft (design F4): where the stands are drawn (from the polygons threshold on), an ELEVANT aircraft
 *   parked in the stand that shows it (its glyph, and from the codes on its footprint) is the stand's
 *   (stands/standFeatures.js: parkedAircraftIds), so every write of the traffic flags it (`parkedOnStand`) and its
 *   symbol gives way, unless it is the chosen one; a zoom across the polygons threshold, a new fit or new stands write
 *   the traffic again for it.
 */
const OccMapView = forwardRef(function OccMapView({
  theme = 'dark',
  resumeCameraRef,
  defaultView = 'ramp',
  layout = MDPC_LAYOUT,
  presetStands,
  stands: standsProp,
  standLabels = 'default',
  frozenAt = null,
  flights: flightsProp,
  traffic,
  weather,
  regionWeather,
  regional3d = false,
  satelliteService = remoteSatelliteImagery,
  layerOverrides: layerOverridesProp,
  weatherMemory = null,
  overlays = EMPTY,
  overlayData,
  selection = null,
  onSelect,
  onPick,
  onMapClick,
  placing = false,
  placingStand = null,
  pendingLocation = null,
  onCancelPlacing,
  initialCamera,
  onCameraChange,
  pitchMode: pitchModeProp,
  onPitchModeChange,
  aircraft3d: aircraft3dOptions,
  groups = NO_GROUPS,
  insets,
  interactive = true,
  basemap = true,
  mapOptions,
  followLimits = null,
  testId = 'occ-map-host',
  labels,
  fallbackItems,
  onFallbackSelect,
  isShortcutBlocked,
  focusStandOnStart = false,
  views: viewsProp,
  airfieldCentre = null,
  structures = false,
  projection = 'mercator',
  reframe: reframeOn = 'room',
  flightEmphasis = null,
  className = '',
  children,
}, ref) {
  const { t, language } = useTranslation(mapMessages);
  const { markReady } = useOccBoot();
  // The projection of this map (M8), read once: the globe brings the world view with it.
  const [mapProjection] = useState(() => (PROJECTIONS.includes(projection) ? projection : 'mercator'));
  const hasWorld = mapProjection === 'globe';
  // Where this map's globe blends into Mercator (perf lane of 2026-11-28): the fallback until the fits give their own.
  const globeBlendRef = useRef(hasWorld ? GLOBE_BLEND_ZOOMS : null);
  // The views this map offers (M8, M9): those it can show (the world only on the globe), or the ones of `views` among
  // them; a `view=` of another one in the URL is not this map's to fly to.
  const shownViews = hasWorld ? MAP_VIEWS : VIEW_NAMES;
  const viewsKey = (Array.isArray(viewsProp) ? shownViews.filter(view => viewsProp.includes(view)) : shownViews).join(',');
  const views = useMemo(() => Object.freeze(viewsKey === '' ? [...shownViews] : viewsKey.split(',')),
    [viewsKey, shownViews]);
  const { view: urlViewAny, terminal: urlTerminalAny, setView, follow: urlFollow, setFollow } = useMapSelection();
  // Review of D11, round 2: the query this render shows (handOverFollow: a URL written since may have chosen another).
  const renderedQuery = useSearchParams().toString();
  const urlView = urlViewAny !== null && views.includes(urlViewAny) ? urlViewAny : null;
  const urlTerminal = urlView === null ? null : urlTerminalAny;
  const [store] = useState(() => createViewStore(initialSnapshot(basemap)));
  // PR M2: the frames MapLibre really draws (core/frameMeter.js), for the hidden meter (Ctrl+Alt+F) and the map lab.
  const [frameMeter] = useState(() => createFrameMeter());
  const renderListenersRef = useRef(new Set());
  const [frameMeterOn, setFrameMeterOn] = useState(false);
  const snapshot = useTransitionSnapshot(store.subscribe, store.get);
  const stands = standsProp ?? EMPTY;
  const flights = flightsProp ?? EMPTY;
  // 2D or 3D (PR M7, contracts 2.3): the page's `pitchMode` when it sets one, else the browser's remembered choice, 3D
  // by default where the browser can draw it. D and the dock's control change it, the page's through onPitchModeChange.
  const [stored3d, setStored3d] = useState(() => readMode3d(layerStorage()));
  const pitchMode = pitchModeProp ?? (stored3d ? '3d' : '2d');
  const toggles3d = pitchModeProp === undefined || typeof onPitchModeChange === 'function';
  // Follow mode (PR M6): the aircraft the selection names, when the map draws it, and whether the map can follow it
  // (it moves its traffic frame by frame); following while the URL says so.
  const trafficAircraft = traffic?.aircraft ?? EMPTY;
  const selectionKey = selection ? `${selection.kind}:${selection.id}` : '';
  const followedId = useMemo(() => (selection?.kind === 'flight' || selection?.kind === 'aircraft'
    ? selectedAircraftId(trafficAircraft, selection) : null), [trafficAircraft, selection]);
  const followAvailable = snapshot.motion.available && snapshot.engineStatus !== 'unavailable';
  const canFollow = followAvailable && followedId !== null;
  const followingNow = followAvailable && urlFollow === true;
  // D11, round 2: the map has handed the follow over (onSelect) and the page's selection has not landed yet: the flight
  // the selection still names is not «waiting for a position» meanwhile, the map follows its aircraft.
  const [handoffPending, setHandoffPending] = useState(false);
  // D11, round 2 (12 December 2026, measured in the map lab): the selection whose aircraft this follow has had drawn
  // (applied.followSeen, which the writes keep; here for the render), and whether the read in hand already hands it
  // over: the render that brings the read without the followed flight comes before the write that hands the follow
  // over, and said for that moment that the flight waited for a position.
  const [followSeenKey, setFollowSeenKey] = useState(null);
  // Review of round 2: the selection a write found it could not hand over (applied.handoffMiss: the read names the
  // aircraft its flight goes on as, the motion does not draw it). The render reads the read's aircraft, the write the
  // ones the motion draws: from that write on the flight waits for a position, and the map says so (SEG-07).
  const [handoffMissKey, setHandoffMissKey] = useState(null);
  const handoffAhead = followingNow && followedId === null && followSeenKey !== null && followSeenKey === selectionKey
    && handoffMissKey !== selectionKey
    && followHandoff({ selection, drawn: trafficAircraft, flights, trafficFlights: traffic?.flights,
      aircraftOfFlight: typeof traffic?.motion?.aircraftOfFlight === 'function'
        ? key => traffic.motion.aircraftOfFlight(key) : null }) !== null;
  // SEG-07: following a chosen flight or aircraft the traffic, once read, does not draw: the map says it waits for it.
  const followWaits = followingNow && followedId === null && snapshot.motion.dataAt != null
    && (selection?.kind === 'flight' || selection?.kind === 'aircraft') && !handoffAhead;
  const [followNotice, setFollowNotice] = useState(null);
  // M4: a «Seguir en 3D» waiting for its selection (startFollow3dOn below).
  const pendingFollow3dRef = useRef(null);
  // «Seguir en 3D» (CN-30): what its panel shows of the orbit (`{ view, auto }`, null while off), and the aircraft it
  // follows, read by the panel from its own store.
  const [follow3dUi, setFollow3dUi] = useState(null);
  const [followSubject] = useState(createSubjectStore);
  // Where each stand is drawn, and what the stand layers draw at the map's minute: the countdowns change on the
  // minute, and a re-read of the same positions builds the same features.
  const attached = useMemo(() => attachStandGeometry(stands, layout), [stands, layout]);
  // M4: the traffic aircraft parked on each stand, which a double click on the stand or its inspector's «Seguir en 3D»
  // follows; kept while what it says does not change, so the map context does not change with every read.
  const parkedTargetsNow = useMemo(() => parkedTrafficByStand(attached, trafficAircraft,
    parkedAircraftIds(trafficAircraft, attached)), [attached, trafficAircraft]);
  const parkedTargetsKey = JSON.stringify([...parkedTargetsNow]);
  const parkedTargets = useMemo(() => new Map(JSON.parse(parkedTargetsKey)
    .map(([code, target]) => [code, Object.freeze(target)])), [parkedTargetsKey]);
  const clock = useMinuteClock({ frozenAt: standsProp === undefined ? NO_CLOCK : frozenAt });
  const standFeatures = useMemo(() => buildStandFeatures(attached, { nowMs: clock, language, labels: standLabels }),
    [attached, clock, language, standLabels]);
  // The references (PR M8): the runway in use from the recent live arrivals of the traffic (the aircraft seen on final
  // in the last ten minutes of the server's clock, useRecentArrivals), then the wind of a live METAR (no older than the
  // API's live limit at the server's minute), then the usual 08; the counterparts of today's flights; and the night
  // shade at the server's minute (the map lab's frozen instant when it has one). The reference point and the rings are
  // built once; what is drawn from OurAirports again only when the runway in use, the counterparts or the language
  // change.
  const referenceMinute = useMinuteClock({ frozenAt, clock: serverClock });
  const referenceAircraft = traffic?.aircraft ?? EMPTY;
  const arrivals = useRecentArrivals(referenceAircraft, { layout, nowMs: referenceMinute });
  // The weather (PR M8): whether the map draws it is read at start; a map without it still takes no wind for the runway.
  const [drawsWeather] = useState(() => weather !== undefined);
  // The airport in 3D (M9): whether the airfield draws its structures is read at start.
  const [drawsStructures] = useState(() => structures === true);
  const weatherNow = weather ?? null;
  // The regional weather (lane M7): drawn by a map given it at start, with the weather.
  const [drawsRegional] = useState(() => weather !== undefined && regionWeather !== undefined);
  // The frames of the satellite loop whose tiles failed at the time they are pinned to (hotfix of 2026-11-28, step 2):
  // `{ [sourceId]: tileTemplate }`, skipped by the loop until the frame is pinned to a new time.
  const [loopMissing, setLoopMissing] = useState(NO_LOOP_MARKS);
  // What the loop drawn before put on each of its sources (TRB-05, 2026-11-29): `{ [sourceId]: tileTemplate }`, so a
  // new GIBS instant keeps the others on the sources that hold them and re-pins only one.
  const [loopPinned, setLoopPinned] = useState(null);
  const runway = useMemo(() => mapRunwayInUse({ layout, arrivals, weather: weatherNow, nowMs: referenceMinute }),
    [layout, arrivals, weatherNow, referenceMinute]);
  const { arrival: runwayArrival, departure: runwayDeparture, source: runwaySource } = runway;
  // The runway in use the map draws, for the panels over it (OccMapContext's `runwayInUse`, 2026-11-28): the same object
  // while it names the same runways for the same reason.
  const runwayInUse = useMemo(() => Object.freeze({ arrival: runwayArrival, departure: runwayDeparture,
    source: runwaySource }), [runwayArrival, runwayDeparture, runwaySource]);
  const counterpartsKey = counterpartCodes(traffic?.flights).join('|');
  const referenceData = useMemo(() => referenceFeatures(), []);
  const ourAirportsData = useMemo(() => ourAirportsFeatures({
    layout,
    runway: { arrival: runwayArrival, departure: runwayDeparture, source: runwaySource },
    counterparts: counterpartsKey === '' ? EMPTY : counterpartsKey.split('|'),
    language,
    // The globe (M8): the world's airports too, the Dominican ones emphasised.
    world: hasWorld ? WORLD_AIRPORTS : null,
  }), [layout, runwayArrival, runwayDeparture, runwaySource, counterpartsKey, language, hasWorld]);
  const nightWord = t('reference.night');
  const nightData = useMemo(() => nightShadeFeatures(referenceMinute, { label: nightWord }), [referenceMinute, nightWord]);
  // The wind at the airfield (PR M8), from the METAR of the weather with the runway in use, at the server's minute (a
  // live METAR kept after failed refreshes ages into a stale one).
  const windData = useMemo(() => windFeatures({ reading: weatherNow, runway: runwayArrival, layout, language,
    nowMs: referenceMinute }), [weatherNow, runwayArrival, layout, language, referenceMinute]);

  // What the page's panels cover (`insets`, the inset variables of the controls), and the camera's padding: the same
  // with the control column's reserve at the right (MON-14).
  const panelKey = insetsKey(normalizeInsets(insets));
  const panelInsets = useMemo(() => insetsFromKey(panelKey), [panelKey]);
  const [rail, setRail] = useState(NO_RAIL);
  const paddingKey = insetsKey(withRail(panelInsets, rail));
  const padding = useMemo(() => insetsFromKey(paddingKey), [paddingKey]);
  const referenceStands = presetStands ?? stands;
  const centreLng = airfieldCentre?.[0];
  const centreLat = airfieldCentre?.[1];
  const targets = useMemo(() => presetTargets({ stands: referenceStands, layout,
    airfieldCentre: Number.isFinite(centreLng) && Number.isFinite(centreLat) ? [centreLng, centreLat] : null }),
  [referenceStands, layout, centreLng, centreLat]);
  const groupsKey = JSON.stringify(groups ?? NO_GROUPS);

  // The layers menu (PR M5, core/layersMenu.js): the person's choices, resolved for the view on screen. The groups they
  // show join the page's own `groups`, which win for a group the page sets itself. Choices a page gives (the map lab's
  // scenes, PR M8) are not the account's: they last until the page closes and are never written back.
  const [pageOverrides, setPageOverrides] = useState(() => (layerOverridesProp === undefined
    ? cleanOverrides(null) : cleanOverrides(layerOverridesProp)));
  const [keepsLayers] = useState(() => layerOverridesProp === undefined);
  // Capas en la cuenta (10 December 2026, core/mapLayerPreferences.js): the choices are the screen's (`weatherMemory`,
  // else DEFAULT_LAYER_SCREEN, read once), the weather keys among them: its own, else the general ones of the account,
  // followed as they change in this tab, another or on another device. The view on screen gives only the defaults of
  // the keys nobody chose, so a zoom, a view, «Seguir» or a panel never changes them.
  const [layerScreen] = useState(() => (keepsLayers
    ? (typeof weatherMemory === 'string' && weatherMemory !== '' ? weatherMemory : DEFAULT_LAYER_SCREEN) : null));
  const layerPreferences = useMapLayerPreferences(layerScreen);
  // Where the menus of this map keep a choice: «Solo esta pantalla» (`screen`) or «Todas las pantallas» (`general`), one
  // field for both menus; a screen the account does not keep (the map lab's «mapa») keeps everything as its own.
  const [layerScopeChosen, setLayerScopeChosen] = useState('screen');
  const layerScope = layerPreferences.scoped ? layerScopeChosen : 'screen';
  const setLayerScope = useCallback(scope => {
    if (LAYER_SCOPES.includes(scope)) setLayerScopeChosen(scope);
  }, []);
  // How the choices are kept, for the menus (ui/LayerScopeField.jsx): where a choice goes, «Restablecer» (the scope in
  // use unless another is given) and whether it would change anything (`resettable`), the state of the account's copy
  // (`saved`, `saving`, `loading`, `offline`, `retrying`, `local` with its `reason`, or `memory`) and where each chosen
  // key comes from. Null on a map whose page gives its own layers.
  const { scoped: layerScoped, status: layerStatus, reason: layerReason, account: layerAccount,
    origins: layerOrigins, resettable: layerResettable, reset: resetLayerScope } = layerPreferences;
  const resetLayers = useCallback(scope => resetLayerScope(LAYER_SCOPES.includes(scope) ? scope : layerScope),
    [resetLayerScope, layerScope]);
  const layerSaving = useMemo(() => (layerScreen === null ? null : Object.freeze({
    screen: layerScreen, scoped: layerScoped, scope: layerScope, setScope: setLayerScope, reset: resetLayers,
    status: layerStatus, reason: layerReason, account: layerAccount, origins: layerOrigins, resettable: layerResettable,
  })), [layerScreen, layerScoped, layerScope, setLayerScope, resetLayers, layerStatus, layerReason, layerAccount,
    layerOrigins, layerResettable]);
  const [layersMenuOpen, setLayersMenuOpenState] = useState(false);
  const layersMenusRef = useRef(0);
  // The weather menu of the rail (CLIMA-OPCIONAL, ui/MapWeatherMenu.jsx) flies out where «Capas» does: opening one
  // closes the other, and both fold the legend (ui/MapLegend.jsx).
  const [weatherMenuOpen, setWeatherMenuOpenState] = useState(false);
  const setLayersMenuOpen = useCallback(open => {
    setLayersMenuOpenState(open === true);
    if (open === true) setWeatherMenuOpenState(false);
  }, []);
  const setWeatherMenuOpen = useCallback(open => {
    setWeatherMenuOpenState(open === true);
    if (open === true) setLayersMenuOpenState(false);
  }, []);
  // A menu on screen registers itself: L opens one only while one is there, and the last one to go closes it.
  const registerLayersMenu = useCallback(() => {
    layersMenusRef.current += 1;
    return () => {
      layersMenusRef.current -= 1;
      if (layersMenusRef.current === 0) setLayersMenuOpenState(false);
    };
  }, []);
  // The control rail registers itself (ui/MapDock.jsx): while one is on screen, the map's first focusable control is
  // «Ir a los controles del mapa», which takes the keyboard to it past the canvas and the page's panels (TRA-02).
  const [hasDock, setHasDock] = useState(false);
  const docksRef = useRef(0);
  const registerDock = useCallback(() => {
    docksRef.current += 1;
    setHasDock(true);
    return () => {
      docksRef.current -= 1;
      if (docksRef.current === 0) setHasDock(false);
    };
  }, []);
  const focusDock = useCallback(() => {
    const dock = rootRef.current?.querySelector('.occ-map-dock');
    const first = dock?.querySelector(DOCK_FOCUSABLE);
    first?.focus();
  }, []);
  const layerView = snapshot.activeView ?? defaultView;
  const chosenLayers = layerScreen === null ? pageOverrides : layerPreferences.chosen;
  const resolvedLayers = useMemo(() => resolveLayers(layerView, chosenLayers), [layerView, chosenLayers]);
  const menuGroups = useMemo(() => engineGroupsFor(resolvedLayers), [resolvedLayers]);
  // Whether the weather overlay is in the map (CLIMA-OPCIONAL): while a weather key this map draws is on.
  const [weatherKeysHere] = useState(() => (drawsWeather
    ? availableLayerKeys({ layers: weatherOverlay({ regional: drawsRegional }).layers }) : EMPTY));
  const weatherOn = weatherKeysHere.some(key => resolvedLayers[key] === true);
  // The satellite images (PR M8): read only while the menu shows one and the map is in Región or Aproximación, and
  // shown only once their tiles are pinned to the time GIBS reports.
  const wanted = wantedImagery({ groups: menuGroups, view: layerView, drawsWeather });
  // The satellite loop (lane M7) runs the images GIBS has of the band of the hour (its DescribeDomains, hotfix of
  // 2026-11-28): read only while the loop is wanted.
  const wantedWide = wantedRegional({ groups: menuGroups, view: layerView, drawsRegional });
  const imagery = useSatelliteImagery({ goes: wanted.goes, imerg: wanted.imerg,
    loop: wantedWide.loop ? loopBandAt(referenceMinute) : null, service: satelliteService });
  const regional = useMemo(() => (drawsRegional ? regionalDrawing({ regionWeather, loopImages: imagery.loop, loopMissing,
    loopPinned, nowMs: referenceMinute, language }) : null),
  [drawsRegional, regionWeather, imagery.loop, loopMissing, loopPinned, referenceMinute, language]);
  // The loop's sources as this drawing pins them, kept for the next (a value from the render before, React's «storing
  // information from previous renders»): once kept, the drawing again assigns the same sources and this stops.
  const drawnLoopPinned = regional !== null && regional.loop.frames.length > 0 ? loopPinnedOf(regional.loop.frames) : null;
  if (drawnLoopPinned !== null && JSON.stringify(drawnLoopPinned) !== JSON.stringify(loopPinned)) setLoopPinned(drawnLoopPinned);
  const menuGroupsKey = JSON.stringify(withPinnedRegional(withPinnedImagery(menuGroups, imagery), regional));
  const shownGroups = useMemo(() => ({ ...JSON.parse(menuGroupsKey), ...JSON.parse(groupsKey) }),
    [menuGroupsKey, groupsKey]);
  // What the traffic draws depends on its own groups only: the references and the weather (PR M8), whose defaults follow
  // the view, never rewrite it (nor wake the frame loop).
  const trafficGroupsKey = JSON.stringify(Object.entries(shownGroups).filter(([group]) => !group.startsWith('reference.')
    && !group.startsWith('weather.') && !NON_TRAFFIC_GROUPS.has(group)));
  // The trails and the chosen flight's route (PR M5): while the route shows, the chosen aircraft's trail gives way to
  // its flown part, so it is drawn once, in the selection's cyan.
  const trafficTrails = traffic?.trails ?? null;
  const trafficRoute = traffic?.route ?? null;
  const routeShown = shownGroups.route !== false;
  const shownTrails = useMemo(() => (routeShown ? trailsBesideRoute(trafficTrails, trafficRoute) : trafficTrails),
    [routeShown, trafficTrails, trafficRoute]);

  const rootRef = useRef(null);
  const hostRef = useRef(null);
  const engineRef = useRef(null);
  const latest = useRef(null);
  const lastViewRef = useRef(null);
  // A view that could not be framed yet because the map has no size (a hidden or collapsed container): it is framed,
  // without animation, as soon as the map has room.
  const pendingViewRef = useRef(null);
  // QA of 2026-11-28 (MON-03, TRB-02, TRB-03): the view the camera holds as it was framed (`{ view, terminal, room }`,
  // `room` the padding and the size of the map it was framed in) until anything else moves it: a person, follow mode, a
  // stand, a flight or a box flown to. While it holds, a new room (the panels measured, a window resized) frames the
  // same view again in it, so the opening, the rail and the camera never keep the framing of the old room.
  const framedRef = useRef(null);
  // applyView, for the callbacks declared before it (holdCamera).
  const applyViewRef = useRef(null);
  // QA of 2026-11-29 (POS-ENCUADRE): the camera a move of the code is on its way to (moveCamera), while MapLibre still
  // moves it. A new room set while it flies (the inspector a chosen stand opens) stops the flight (map.setPadding is a
  // jumpTo), so the insets effect flies on to the same place in the new room.
  const motionRef = useRef(null);
  // What the current engine was given or drew last; reset whenever an engine starts.
  const appliedRef = useRef({ padding: null, pitchMode: null, groups: null, selection: null });
  const pointerRef = useRef({ event: null, frame: 0 });
  // The stand flyToStand was last asked for: when the selection then comes to it, the camera is already on its way.
  const focusRef = useRef(null);
  const placingNow = placing || placingStand !== null;

  // The newest props for engine callbacks and imperative calls; assigned after each render, never during it.
  useLayoutEffect(() => {
    // SEG-04: a follow write the URL has not taken yet (writeFollow) outlives the renders until it lands.
    const written = latest.current?.followWritten ?? null;
    latest.current = {
      stands, attached, standFeatures, presetStands: presetStands ?? EMPTY, flights, selection, onSelect, onPick,
      onMapClick, placing: placingNow, placingStand, onCancelPlacing, onCameraChange, isShortcutBlocked, pitchMode,
      padding, panelInsets, reframe: reframeOn, targets, urlView, urlTerminal, defaultView, initialCamera, basemap, overlays, interactive,
      mapOptions, views, followLimits,
      layout, t, language, theme, resumeCameraRef, projection: mapProjection, hasWorld,
      locale: engineLocale(t, labels?.map),
      aircraftDataLabel: t('attribution.aircraftData'),
      creditsLabel: t('attribution.credits'),
      drawsStands: standsProp !== undefined, drawsFlights: flightsProp !== undefined, standLabels,
    };
    // The traffic (PR M5): what it draws, the groups the map shows (the page's and the layers menu's), the words of its
    // tags, the trails it draws beside the chosen flight's route, and the layers menu the map keys open and close.
    Object.assign(latest.current, { traffic: traffic ?? null, drawsTraffic: traffic !== undefined, groups: shownGroups,
      language, shownTrails, layersMenuOpen, setLayersMenuOpen, weatherMenuOpen, setWeatherMenuOpen });
    // The weather (PR M8): whether the map draws it, the satellite images and the wind it draws; and whether a weather
    // key is on (CLIMA-OPCIONAL), so the overlay is in the map.
    Object.assign(latest.current, { drawsWeather, imagery, windData, drawsStructures, weatherOn });
    // The regional weather (lane M7): what it draws, and whether Región and Aproximación tilt in 3D.
    Object.assign(latest.current, { drawsRegional, regional, regional3d: regional3d === true });
    // The map lab's fixed instant (`frozenAt`, null elsewhere): it holds the regional loop on its latest frame and, on
    // an engine without the motion's clock, it is the instant of the sun (D14).
    Object.assign(latest.current, { frozenAt });
    // Follow mode (PR M6): what the URL says and how to change it.
    Object.assign(latest.current, { urlFollow: urlFollow === true, setFollow, selectionKey, renderedQuery,
      followWritten: written === (urlFollow === true) ? null : written });
    // The 3D aircraft (PR M7): whether they are on, and how the page or the browser changes it.
    Object.assign(latest.current, { pitchModeProp, onPitchModeChange, aircraft3dOptions: aircraft3dOptions ?? null });
  });

  // A choice of the layers menus: the screen's, kept where the field says (core/mapLayerPreferences.js), whatever the
  // view on screen, so the clicks on Monitoreo's own framing (`rd`) are kept too. A page's own layers last until the
  // page closes, as differences from the view on screen.
  const setLayer = useCallback((key, on) => {
    if (layerScreen !== null) {
      setMapLayerPreference(layerScreen, layerScope, key, on);
      return;
    }
    const view = store.get().activeView ?? latest.current?.defaultView ?? null;
    setPageOverrides(current => setLayerOverride(current, view, key, on));
  }, [store, layerScreen, layerScope]);

  // SEG-04 (QA-SEGUIR3D, 2026-11-29): follow mode in the URL. The URL takes a write a render or more later (the router), so
  // two writes in one turn (A's 3D ending, B's starting) answer to the last one written, not to the URL of this render.
  const writeFollow = useCallback(on => {
    const props = latest.current;
    if (!props?.setFollow || (props.followWritten ?? props.urlFollow) === on) return;
    props.followWritten = on;
    props.setFollow(on);
  }, []);

  // Follow mode ends (PR M6): at once for the frames, then in the URL; `notice` says so to the person who moved the
  // camera away («Dejaste de seguir a … Pulsa Seguir para volver.»).
  // «Seguir en 3D» ends (CN-30): the gestures go back to MapLibre and, when `restore`, the camera flies back to where it
  // was before it started; a view or a stand asked for takes the camera instead.
  const endFollow3d = useCallback(({ restore = false } = {}) => {
    const applied = appliedRef.current;
    const f3 = applied.follow3d;
    if (!f3?.on) return;
    const saved = f3.saved;
    applied.follow3d = { ...FOLLOW_3D_OFF };
    const engine = engineRef.current;
    engine?.setOrbitMode(false);
    // SEG-03: the room the orbit made for its panel goes back to the stage insets before the camera flies back.
    if (f3.padding && engine?.map) engine.setInsets(latest.current?.padding);
    // M4: the labels hidden close up come back, and the sky goes with the 3D follow unless the 3D views keep it.
    engine?.setCloseUp?.(false);
    syncSky(engine, applied, latest.current?.theme);
    // The next write plans no followed aircraft: its detailed model goes.
    applied.loop?.wake();
    // Fix M4: the camera it flies back to is kept for the 3D that may take over while it flies (another aircraft's
    // double click): that one goes back to the view from before the first 3D, not to a camera partway through this ease.
    applied.lastFollow3dSaved = restore && saved ? { saved, at: performance.now() } : null;
    if (restore && saved && engine?.map) {
      engine.easeTo({ center: saved.center, zoom: saved.zoom, bearing: saved.bearing ?? 0, pitch: saved.pitch ?? 0,
        duration: FOLLOW_3D_RESTORE_MS, essential: false });
    }
    followSubject.set(null);
    setFollow3dUi(null);
  }, [followSubject]);

  // A map fixed on the airport (M9, `followLimits`): following lets the held camera go, and the end of it holds the
  // camera again with the limits of `mapOptions`, once the move on the way (the flight back, a drag) is over.
  const releaseCamera = useCallback(() => {
    const applied = appliedRef.current;
    const limits = latest.current?.followLimits;
    if (!limits || applied.limitsReleased) return;
    applied.limitsReleased = true;
    engineRef.current?.setCameraLimits(limits);
  }, []);
  // QA of 2026-11-28 (TRA-01): with `back`, following that ends without a camera of its own to go to (S, «Seguir», the
  // URL letting go) flies back to the view the map showed when it began, so the rail and the legend have a view of the
  // map's own again (Aeródromo or Rampa), not the lock's floor.
  const holdCamera = useCallback(({ back = false } = {}) => {
    const applied = appliedRef.current;
    if (!applied.limitsReleased) return;
    applied.limitsReleased = false;
    // The flight back first: the limits then wait for its end, so they never clamp it on its way.
    const before = applied.viewBeforeFollow;
    applied.viewBeforeFollow = null;
    if (back && before) applyViewRef.current?.(before.view, { terminal: before.terminal });
    const { maxBounds = null, minZoom = null, maxZoom = null } = latest.current?.mapOptions ?? {};
    engineRef.current?.setCameraLimits({ maxBounds, minZoom, maxZoom }, { afterMove: true });
  }, []);

  // D11, round 2: a handoff the page took, or that no longer counts (the follow ended, another selection), is forgotten
  // with its timer.
  const noteHandoffMiss = useCallback(key => {
    const applied = appliedRef.current;
    if ((applied.handoffMiss ?? null) === key) return;
    applied.handoffMiss = key;
    setHandoffMissKey(key);
  }, []);
  const dropHandoff = useCallback(() => {
    const applied = appliedRef.current;
    if (applied.followHandoff?.timer != null) clearTimeout(applied.followHandoff.timer);
    applied.followHandoff = null;
    setHandoffPending(false);
  }, []);

  const stopFollowing = useCallback(({ notice = false, restore = false, back = false } = {}) => {
    const applied = appliedRef.current;
    const state = applied.follow;
    const wasOn = state?.on === true;
    // «Seguir en 3D» flies back to its own camera when it restores (CN-30).
    const restores3d = restore && applied.follow3d?.on === true;
    endFollow3d({ restore });
    if (state) Object.assign(state, { on: false, engage: false, transition: false });
    // D11: a follow that ends forgets the aircraft it handed over to and the handoffs it told.
    dropHandoff();
    applied.followNoticed = null;
    // Review of round 2: what this follow had drawn is forgotten with it, so a follow written again later (a page's
    // follow=1) hands over only once it has drawn that selection's aircraft itself.
    applied.followSeen = null;
    setFollowSeenKey(null);
    noteHandoffMiss(null);
    // SEG-07: only for an aircraft the map drew (never «Dejaste de seguir a —» while the traffic still loads).
    if (notice && wasOn && applied.chosen !== null) setFollowNotice({ name: followedName(applied.chosen) });
    holdCamera({ back: back && !restores3d });
    writeFollow(false);
  }, [endFollow3d, holdCamera, writeFollow, dropHandoff, noteHandoffMiss]);

  // The camera that frames `bounds` in the area the insets leave free, plus `extra` pixels on every side (or
  // `{ top, right, bottom, left }`).
  const cameraFor = useCallback((bounds, extra = 0) => {
    const engine = engineRef.current;
    if (!engine?.map || !bounds) return null;
    const current = latest.current.padding;
    const camera = engine.cameraForBounds(bounds, {
      padding: hasPadding(extra) ? addPadding(current, extra) : current, absolutePadding: true, bearing: 0,
    });
    return Number.isFinite(camera?.zoom) ? { center: camera.center, zoom: camera.zoom, padding: current } : null;
  }, []);

  // The room a view is framed in: the camera padding and the size of the map.
  const roomKey = useCallback(() => {
    const viewport = engineRef.current?.getViewport();
    return `${insetsKey(latest.current.padding)}@${viewport?.width ?? 0}x${viewport?.height ?? 0}`;
  }, []);

  // The camera of a view's box (PAN-08, 29 November 2026): fitted at the bearing the view turns to, in the camera's
  // padding (the panels and the control column's measured reserve, MON-14: withRail), and lowered so the box still fits
  // once the camera tilts to the view's pitch (cameraPresets.js: tiltedFitZoom).
  const viewCamera = useCallback((bounds, { bearing = 0, pitch = 0 } = {}) => {
    const engine = engineRef.current;
    if (!engine?.map || !bounds) return null;
    const current = latest.current.padding;
    const camera = engine.cameraForBounds(bounds, { padding: current, absolutePadding: true, bearing });
    if (!Number.isFinite(camera?.zoom)) return null;
    // The cap of the tilt is measured from the fit north up, the one the fits and thresholds come from (refit).
    const flatZoom = bearing === 0 ? camera.zoom
      : engine.cameraForBounds(bounds, { padding: current, absolutePadding: true, bearing: 0 })?.zoom;
    const zoom = tiltedFitZoom(camera.zoom, {
      bounds, bearing, pitch, viewport: engine.getViewport?.(), padding: current, flatZoom,
    });
    return { center: camera.center, zoom, padding: current };
  }, []);

  const moveCamera = useCallback((camera, { animate = true } = {}) => {
    const engine = engineRef.current;
    if (!engine?.map) return;
    // A move that is not a view's (applyView marks its own after) takes the camera from the framed view.
    framedRef.current = null;
    motionRef.current = null;
    if (!animate) {
      engine.jumpTo(camera);
      return;
    }
    const { method, ...transition } = transitionFor(engine.getCamera()?.zoom, camera.zoom);
    engine[method]({ ...camera, ...transition });
    // Noted after the call: MapLibre's stop of the move before ends it first, and a move that ended at once is done.
    if (engine.isMoving?.()) motionRef.current = camera;
  }, []);

  const applyView = useCallback((view, { terminal = null, animate = true } = {}) => {
    // Another view closes the map tooltip, held or not.
    store.set({ tooltip: null });
    const target = view === WORLD_VIEW && !latest.current.hasWorld ? null : targetFor(latest.current.targets, view, terminal);
    // The world (M8) is a camera of its own; every other view frames its box at the angles it is shown with.
    const angles = cameraAngles(view, latest.current.pitchMode, { wide: latest.current.regional3d });
    const camera = Number.isFinite(target?.zoom) && engineRef.current?.map
      ? { center: targetCenter(target), padding: latest.current.padding,
        // At the zoom that keeps its centre in this room (QA of 29 November 2026: «0 Mundo» at 1920).
        zoom: worldCameraZoom(target.zoom, { center: target.center, viewport: engineRef.current.getViewport?.(),
          padding: latest.current.padding }) }
      : viewCamera(target?.bounds, angles);
    if (!camera) {
      if (target && engineRef.current?.map) pendingViewRef.current = { view, terminal };
      return false;
    }
    pendingViewRef.current = null;
    moveCamera({ ...camera, ...angles }, { animate });
    framedRef.current = { view, terminal, room: roomKey() };
    return true;
  }, [viewCamera, moveCamera, roomKey, store]);
  useLayoutEffect(() => {
    applyViewRef.current = applyView;
  });

  // A move to somewhere else, asked for by a person or a page, ends follow mode first (PR M6) and says so.
  const flyToPreset = useCallback((view, { terminal = null } = {}) => {
    stopFollowing({ notice: true });
    return applyView(view, { terminal });
  }, [applyView, stopFollowing]);

  // A view asked for by a person: fly now (also to the view already in the URL after a free zoom) and write `view=`.
  const requestView = useCallback((view, { terminal = null } = {}) => {
    if (!(latest.current?.views ?? VIEW_NAMES).includes(view)) return;
    stopFollowing({ notice: true });
    const viewTerminal = view === 'ramp' ? terminal : null;
    lastViewRef.current = viewKey(view, viewTerminal);
    applyView(view, { terminal: viewTerminal });
    setView(view, { terminal: viewTerminal });
  }, [applyView, setView, stopFollowing]);

  const flyToStand = useCallback((code, { minZoom } = {}) => {
    const engine = engineRef.current;
    const { attached: drawn, presetStands: reference, padding: inset } = latest.current ?? {};
    const point = standPointOf(findStand([...(drawn ?? EMPTY), ...(reference ?? EMPTY)], code));
    const camera = engine?.getCamera();
    if (!point || !camera) return false;
    stopFollowing({ notice: true });
    const fits = store.get().fits;
    const focus = Number.isFinite(minZoom) ? minZoom : fits ? fits.ramp + STAND_FOCUS_OVER_RAMP : camera.zoom;
    focusRef.current = mapStandCode(code) || null;
    moveCamera({ center: point, zoom: Math.max(camera.zoom, focus), padding: inset });
    return true;
  }, [moveCamera, store, stopFollowing]);

  // Centres a flight that has a position (by any id matchFlight reads), keeping the zoom unless `minZoom` asks for more.
  // While follow mode frames the selection the camera is already on its way (PR M6): nothing more to do.
  const flyToFlight = useCallback((id, { minZoom } = {}) => {
    const engine = engineRef.current;
    if (appliedRef.current.follow?.on && engine?.map) return true;
    const { flights: current, padding: inset } = latest.current ?? {};
    const flight = matchFlight(current ?? EMPTY, id);
    // A flight the traffic draws (PR M5) is where its aircraft is drawn now (PR M6: where its last frame put it).
    const drawnAircraft = appliedRef.current.sampledAircraft ?? latest.current?.traffic?.aircraft;
    const point = lngLatOf(flight?.position ?? flight) ?? trafficPoint(drawnAircraft, id);
    const camera = engine?.getCamera();
    if (!point || !camera) return false;
    const zoom = Number.isFinite(minZoom) ? Math.max(camera.zoom, minZoom) : camera.zoom;
    moveCamera({ center: point, zoom, padding: inset });
    return true;
  }, [moveCamera]);

  // Frames `[[lng, lat], …]` with `padding` pixels to spare inside the insets (a number, or one per side).
  const flyToBounds = useCallback((coords, { padding: extra = BOUNDS_PADDING_PX } = {}) => {
    const boxes = (Array.isArray(coords) ? coords : [])
      .map(point => lngLatOf({ longitude: point?.[0], latitude: point?.[1] }))
      .filter(Boolean)
      .map(point => [point, point]);
    const camera = cameraFor(unionBounds(...boxes), extra);
    if (!camera) return false;
    stopFollowing({ notice: true });
    const view = presetForZoom(camera.zoom, store.get().fits) ?? 'ramp';
    moveCamera({ ...camera, ...cameraAngles(view, latest.current.pitchMode, { wide: latest.current.regional3d }) });
    return true;
  }, [cameraFor, moveCamera, store, stopFollowing]);

  const flyToAll = useCallback(() => flyToPreset('ramp'), [flyToPreset]);
  const flyToPuj = useCallback(() => flyToPreset('airfield'), [flyToPreset]);
  const resetNorth = useCallback(() => {
    engineRef.current?.easeTo({ bearing: 0, duration: NORTH_EASE_MS, essential: false });
  }, []);
  const getCamera = useCallback(() => engineRef.current?.getCamera() ?? null, []);
  // Puts the camera at once at `{ center, zoom, bearing, pitch }` (any of them), without a move a person sees: the map
  // lab and the visual suite set a zoom between two thresholds with it. False without a map.
  const jumpTo = useCallback(camera => {
    if (!engineRef.current?.map) return false;
    framedRef.current = null;
    motionRef.current = null;
    engineRef.current.jumpTo(camera);
    return true;
  }, []);
  // The map lab's free camera (Modelos 3D v2, PR 5: the low view of the models' parts sheet): `true` lets the camera
  // tilt to 85°, come to zoom 22 and look at a centre off the ground, as «Seguir en 3D» does (mapEngine.js
  // setOrbitMode); `false` gives the map its limits back. False without a map or while «Seguir en 3D» holds the camera.
  const setFreeCamera = useCallback(on => {
    const engine = engineRef.current;
    if (!engine?.map || appliedRef.current.follow3d?.on) return false;
    engine.setOrbitMode(on === true);
    return true;
  }, []);
  const getViewport = useCallback(() => engineRef.current?.getViewport() ?? null, []);
  // The pixel of `[lng, lat]` inside the map, as `{ x, y }` from its top-left corner, or null without a map (the
  // visual suite clicks a stand where the map draws it).
  const project = useCallback(lngLat => {
    const point = engineRef.current?.project(lngLat);
    return point ? { x: point.x, y: point.y } : null;
  }, []);
  // Resolves true once the map has drawn a frame with nothing left to load or move, false without a map.
  const whenIdle = useCallback(() => engineRef.current?.whenIdle() ?? Promise.resolve(false), []);
  // Where the last traffic write drew an aircraft (its id), as `[lng, lat]`, or null: the map lab's motion measurements
  // read what the map holds, not a new sample.
  const drawnPosition = useCallback(id => {
    const drawn = appliedRef.current?.sampledAircraft ?? latest.current?.traffic?.aircraft ?? EMPTY;
    const item = drawn.find(entry => entry?.id === id);
    return item && Number.isFinite(item.lon) && Number.isFinite(item.lat) ? [item.lon, item.lat] : null;
  }, []);
  // 10 December 2026 («Reproducción exacta del tráfico real»): where the map ends the path an aircraft (its address)
  // flew as it last wrote it, as `[lng, lat]`, or null: the end of the newest part of its trail, tips included
  // (writeTrailTips), or, for the chosen aircraft, whose trail gives way to its route (trailsBesideRoute), where the
  // route's flown part ends (routeFlownEnd). The map lab's playback measurement reads that it never runs ahead of the
  // aircraft.
  const trailEnd = useCallback(hex => {
    const applied = appliedRef.current;
    const address = typeof hex === 'string' ? hex.toLowerCase() : null;
    if (address === null || address === '') return null;
    let end = null;
    for (const feature of applied?.trailsWritten?.features ?? EMPTY) {
      const coordinates = feature?.properties?.hex === address ? feature.geometry?.coordinates : null;
      if (Array.isArray(coordinates) && coordinates.length > 0) end = coordinates[coordinates.length - 1];
    }
    end ??= routeFlownEnd(applied?.routeWritten, address);
    return end === null ? null : [end[0], end[1]];
  }, []);

  // The traffic (PR M5). The aircraft of other traffic under the pointer, whose tag shows while it is there.
  const trafficFocusRef = useRef(null);
  // The code of the route from Punta Cana under the pointer (style/routeLayers.js), or null.
  const routeHoverRef = useRef(null);

  // The 3D aircraft of a write (PR M7, core/aircraft3d.js): the aircraft it drew and those the stands draw, planned at the
  // camera's zoom from the polygons threshold on; answers the ids the 3D draws, whose 2D silhouettes give way. PR M2: a
  // write of moving traffic hands over its keyframes too, so the layer animates every aircraft each frame.
  const plan3d = useCallback((drawn, selectedId = null, { animated = false } = {}) => {
    const applied = appliedRef.current;
    const controller = applied.aircraft3d;
    if (!controller) return NO_IDS;
    const zoom = engineRef.current?.getCamera()?.zoom;
    // «Seguir en 3D» (CN-30): the followed aircraft gets its detailed model at any zoom, even with the 3D off or paused.
    // Under the globe (M8) the 3D waits for the zoom where the globe is Mercator again: the layer's frames are Mercator's.
    // Integration of M8 with M2: under the globe the layer animates no traffic below that zoom either (`animates`): the
    // GeoJSON icons draw it there, so no aircraft goes missing in Monitoreo's world view.
    const { minZoom, followedId, animates } = projected3d({
      projection: latest.current?.projection, zoom, minZoom: store.get().thresholds?.polygons,
      followedId: applied.follow3d?.on ? selectedId : null, globeMercatorZoom: globeBlendRef.current?.mercator,
    });
    applied.reached3d = Number.isFinite(zoom) && Number.isFinite(minZoom) && zoom >= minZoom;
    applied.animates3d = animates;
    const parked = applied.drawsStands ? parkedFromStands(latest.current.attached, drawn, applied.parkedIds ?? NO_IDS) : EMPTY;
    const animation = animated && animates && applied.keyframes ? { keyframes: applied.keyframes } : null;
    // PR M2: what the animated tags need, as the GeoJSON layers read it: the aircraft under the pointer, the groups the
    // layers menu shows, and other traffic (its ground aircraft, all its tags) only from the airfield threshold up.
    const { groups: shown, language: words } = latest.current;
    const airfield = store.get().thresholds?.airfield;
    return controller.plan({ aircraft: drawn, parked, zoom, minZoom, selectedId, followedId, animation,
      parkedIds: applied.parkedIds ?? NO_IDS, focusId: trafficFocusRef.current,
      labelsOn: shown?.['traffic.labels'] === true, language: words,
      shown: { aviam: shown?.['traffic.aviam'] !== false, other: shown?.['traffic.other'] !== false },
      otherGroundMinZoom: airfield, otherTagsMinZoom: airfield });
  }, [store]);

  // The aircraft of a write where they are drawn at `t` (CN-18): those in or around the area in sight
  // (TRAFFIC_MARGIN, where the last write drew them) are sampled again; the others keep where the last write drew them,
  // until the camera moves, a read brings new aircraft or FULL_SAMPLE_MS passed, when every one is sampled and only
  // those that came near the area in sight move. Only those around the area in sight count as moving. SEG-02: the
  // aircraft «Seguir en 3D» follows, and the traffic round it, always count as in sight (trafficZone).
  const sampleTraffic = useCallback((motion, aircraft, t, engine, inset) => {
    const applied = appliedRef.current;
    const followed = followed3d(applied);
    const zone = trafficZone(engine, inset, followed);
    const relevant = item => zone === null || (followed !== null && item?.id === followed.id)
      || isInBounds([item.lon, item.lat], zone);
    const viewKey = cameraKey(engine.getCamera());
    const last = applied.sampledById;
    // In «Seguir en 3D» the camera moves every frame (CN-30): that alone samples no more than the area around it.
    const moved = viewKey !== applied.trafficViewKey && applied.follow3d?.on !== true;
    const full = last === null || aircraft !== applied.sampledFrom || moved
      || !Number.isFinite(applied.fullSampleAt) || t < applied.fullSampleAt || t - applied.fullSampleAt >= FULL_SAMPLE_MS;
    let result;
    if (full) {
      result = motion.sample(aircraft, t, { relevant });
      applied.fullSampleAt = t;
      // What stays away from the area in sight keeps where it was written: moving it there changes nothing anyone
      // sees and would only make MapLibre lay out and draw the traffic again.
      if (last !== null) {
        result = result.map((item, index) => {
          const before = last.get(aircraft[index]?.id);
          return item && before && !relevant(item) && !relevant(before) ? before : item;
        });
      }
    } else {
      const due = aircraft.filter(item => {
        const before = last.get(item?.id);
        return before === undefined || relevant(before);
      });
      const fresh = new Map(motion.sample(due, t, { relevant }).map((item, index) => [due[index]?.id, item]));
      result = aircraft.map(item => (fresh.has(item?.id) ? fresh.get(item.id) : last.get(item?.id) ?? null));
    }
    applied.sampledById = new Map(aircraft.map((item, index) => [item?.id, result[index] ?? undefined])
      .filter(([, item]) => item !== undefined && item !== null));
    applied.sampledFrom = aircraft;
    applied.trafficViewKey = viewKey;
    return result;
  }, []);

  const writeTrafficKeyframes = useCallback((motion, drawn, t, engine, inset) => {
    const applied = appliedRef.current;
    if (!applied.keyframes) applied.keyframes = createKeyframes();
    const t1 = t + applied.trafficIntervalMs;
    let ahead = null;
    if (applied.trafficIntervalMs > 0 && typeof motion.sampleAhead === 'function') {
      // SEG-02: the aircraft followed in 3D, and the traffic round it, get where they will be (trafficZone).
      const followed = followed3d(applied);
      const zone = trafficZone(engine, inset, followed);
      const due = zone === null ? drawn : drawn.filter(item => (followed !== null && item?.id === followed.id)
        || isInBounds([item.lon, item.lat], zone));
      ahead = new Map(motion.sampleAhead(due, t1).filter(Boolean).map(item => [item.id, item]));
    }
    writeKeyframes(applied.keyframes, { t0Ms: t, t1Ms: t1, from: drawn, ahead });
  }, []);

  // The tips of the trails (10 December 2026, traffic/trailStore.js: trailTips): a trail is cut once per read where its
  // aircraft was drawn then, and each write of the traffic cuts it again where it draws the aircraft now, so it runs
  // through every point the aircraft passed and never ahead of it. One setData of the trails when a tip moved.
  const writeTrailTips = useCallback((engine, drawn) => {
    const applied = appliedRef.current;
    if (!Array.isArray(applied.trails)) return;
    const trails = { type: 'FeatureCollection', features: applied.trails };
    const tips = trailTips(trails, drawn);
    if (sameTrailTips(tips, applied.trailTips)) return;
    applied.trailTips = tips;
    applied.trailsWritten = withTrailTips(trails, tips);
    engine.setData(TRAILS_SOURCE, applied.trailsWritten);
  }, []);

  // D11 (11 December 2026): following a flight whose aircraft the matcher no longer gives it while the aircraft goes on
  // under another id (traffic/motionStore.js: goesOnElsewhere, aircraftOfFlight), the write that no longer draws the
  // flight hands the selection over to that aircraft (core/followHandoff.js), once: the page is told (onSelect) and the
  // person too («… ya no tiene avión emparejado: sigues a su avión, ahora …»), out of the frame path, and the 2D and 3D
  // follow effects keep their camera for that new selection (applied.followHandoff). Answers the id of the aircraft the
  // follow goes on with, or null: from the write that decides until the page's selection lands, the writes follow that
  // aircraft (review of D11: the camera, the route and the 3D model never lose their subject in between). Never twice
  // from one selection while the page has not chosen the new one; the notice once per pair of ids in a follow
  // (applied.followNoticed), so a matcher that flaps hands the aircraft back without telling it again and again.
  // Round 2 (12 December 2026, on the real Monitoreo de vuelos): only a follow that has had this selection's aircraft
  // drawn hands it over (applied.followSeen), so a reload of the old flight with follow=1, or that flight chosen again
  // once its aircraft goes on elsewhere, waits for it as before (SEG-07) and never hands over in a loop. The notice
  // shows when the page's selection lands (the follow effect below), never for a selection the page did not take; a page
  // that does not take it within FOLLOW_HANDOFF_LAND_MS gets its own selection back, which then waits as before.
  const handOverFollow = useCallback((drawn, selection) => {
    const applied = appliedRef.current;
    if (applied.follow?.on !== true && applied.follow3d?.on !== true) return null;
    const from = followSelectionKey(selection);
    if (from === '') return null;
    const pending = applied.followHandoff;
    if (pending?.from === from) return drawn.some(item => item?.id === pending.toId) ? pending.toId : null;
    if (applied.followSeen !== from) return null;
    const { flights: rows, traffic: current } = latest.current ?? {};
    const motion = current?.motion ?? null;
    const next = followHandoff({ selection, drawn, flights: rows, trafficFlights: current?.flights,
      aircraftOfFlight: typeof motion?.aircraftOfFlight === 'function' ? key => motion.aircraftOfFlight(key) : null });
    // Review of round 2: the render took the read for a handoff (handoffAhead); this write, which draws what the motion
    // draws, cannot make it: the flight waits for a position, and the map says so, until a write can.
    if (next === null) {
      noteHandoffMiss(from);
      return null;
    }
    noteHandoffMiss(null);
    const handoff = { from, to: followSelectionKey(next.selection), toId: next.toId, selection: next.selection,
      pair: `${next.fromId}>${next.toId}`, notice: { kind: 'handoff', flight: next.flight, name: followedName(next.item) },
      timer: null };
    applied.followHandoff = handoff;
    queueMicrotask(() => {
      const props = latest.current;
      const now = appliedRef.current;
      if (now.followHandoff !== handoff) return;
      // Review of round 2: a URL written since the last render (the person's click on the board, its render still to
      // come: useAppSearchParams writes the history at once, Next renders it later) may have chosen something else; the
      // handoff never overrides it. The next write decides again, against the selection the page then renders.
      const urlAhead = typeof window !== 'undefined' && typeof props?.renderedQuery === 'string'
        && new URLSearchParams(window.location.search).toString() !== props.renderedQuery;
      if (props?.selectionKey !== from || urlAhead || (now.follow?.on !== true && now.follow3d?.on !== true)) {
        now.followHandoff = null;
        return;
      }
      setHandoffPending(true);
      handoff.timer = setTimeout(() => {
        const later = appliedRef.current;
        if (later.followHandoff !== handoff) return;
        // The page kept its selection: the follow forgets the aircraft and waits for that flight, as before.
        later.followHandoff = null;
        later.followSeen = null;
        setFollowSeenKey(null);
        setHandoffPending(false);
        later.loop?.wake();
      }, FOLLOW_HANDOFF_LAND_MS);
      props.onSelect?.({ kind: next.selection.kind, id: next.selection.id });
    });
    return next.toId;
  }, [noteHandoffMiss]);

  // The traffic's features from the newest props: one updateData with what changed since the last write. With motion
  // (PR M6) the aircraft are those of the situation where they are drawn at `tMs` (the frame's instant, else the render
  // clock's now), and the write says how long until the next one is due.
  // R4-SEGUIR: while following (or about to, `hold`) the chosen aircraft is drawn where it was last seen when the motion
  // no longer draws it (traffic/trafficFeatures.js: withChosenHeld), so «Seguir» and «Seguir en 3D» always have it.
  const writeTraffic = useCallback((tMs = null, { hold = false } = {}) => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    // A map without traffic plans the aircraft its stands draw only (PR M7).
    if (engine && !applied.drawsTraffic) plan3d(EMPTY);
    if (!engine || !applied.drawsTraffic) return;
    const { traffic: current, selection: chosen, groups: shown, language: words, padding: inset } = latest.current;
    const motion = applied.loop ? current?.motion ?? null : null;
    const aircraft = current?.aircraft ?? EMPTY;
    let drawn = aircraft;
    if (motion) {
      const t = Number.isFinite(tMs) ? tMs : applied.loop.now();
      const sampled = sampleTraffic(motion, aircraft, t, engine, inset);
      const holds = hold || applied.follow?.on === true || applied.follow3d?.on === true;
      drawn = (holds ? withChosenHeld(sampled, aircraft, chosen) : sampled).filter(Boolean);
      applied.trafficWrittenAt = t;
      // CN-18: two pixels of the fastest aircraft in sight, 2 to 15 writes a second; while the layer animates the
      // traffic, twice a second (PR M2). «Seguir en 3D» (CN-30) is no exception any more: its camera and the followed
      // model take the followed aircraft from the keyframes every frame (followedItemAt).
      const interval = writeIntervalFor(engine, drawn, inset);
      const layerAnimates = applied.aircraft3d?.animating?.() === true;
      applied.trafficIntervalMs = layerAnimates ? Math.max(ANIMATED_TRAFFIC_WRITE_MS, interval) : interval;
      markTrafficWrite(rootRef.current, layerAnimates, applied.trafficIntervalMs);
      // The keyframes of this write (PR M2, traffic/keyframes.js): each aircraft in or around the area in sight where it
      // is drawn now and where it will be at the next write, for the frames in between; the others hold.
      writeTrafficKeyframes(motion, drawn, t, engine, inset);
      // Only what moves in or around the area in sight keeps the frames going (CN-18): what moves now, or what its
      // keyframes move before the next write. 9 December 2026: an aircraft that sets off from a stop (a push-back, the
      // end of a wait) is still too slow to count as moving at that write, and the frames stopped until the next read.
      applied.trafficMoving = motion.isAnimating?.(t) === true || keyframesMoving(applied.keyframes, t);
      writeTrailTips(engine, drawn);
    }
    applied.sampledAircraft = motion ? drawn : null;
    // The chosen aircraft where this write draws it (PR M6): its route and follow mode go with it.
    // D11: a followed flight no longer drawn goes on with its aircraft under its new id, if the motion names one.
    const ownId = selectedAircraftId(drawn, chosen);
    // D11, round 2: the selection whose aircraft this follow has had drawn (handOverFollow hands over only from it).
    // Review of round 2: only while something is followed; a selection drawn before the follow began does not count.
    const chosenKey = followSelectionKey(chosen);
    const followsNow = applied.follow?.on === true || applied.follow3d?.on === true;
    let seen = applied.followSeen;
    if (!followsNow) seen = null;
    else if (ownId !== null) seen = chosenKey;
    else if (seen !== chosenKey) seen = null;
    if (ownId !== null || !followsNow) noteHandoffMiss(null);
    if (seen !== applied.followSeen) {
      applied.followSeen = seen;
      setFollowSeenKey(seen);
    }
    const handedId = ownId === null && motion ? handOverFollow(drawn, chosen) : null;
    const chosenId = ownId ?? handedId;
    const shownSelection = handedId === null ? chosen : applied.followHandoff?.selection ?? chosen;
    applied.chosen = chosenId === null ? null : drawn.find(item => item.id === chosenId) ?? null;
    // One owner per aircraft (PR M6, design F4): where the stands are drawn, an ELEVANT aircraft parked in the stand that
    // shows it is the stand's, and its symbol gives way to the stand's footprint or glyph.
    const standsShown = applied.drawsStands === true && standsDrawnAt(engine.getCamera()?.zoom, store.get().thresholds);
    applied.standsShown = standsShown;
    applied.parkedIds = standsShown ? parkedAircraftIds(drawn, latest.current.attached) : NO_IDS;
    const modelIds = plan3d(drawn, chosenId, { animated: Boolean(motion) });
    // PR M2: the aircraft the layer animates leave it their dashed ring and «Demo» plate too.
    const animatedIds = applied.aircraft3d?.animating?.() ? modelIds : null;
    applied.animatedIds = animatedIds;
    const data = trafficFeatures(drawn, {
      selection: shownSelection, focusId: trafficFocusRef.current, labelsOn: shown?.['traffic.labels'] === true, language: words,
      parkedIds: applied.parkedIds, modelIds, animatedIds,
    });
    const diff = trafficDiff(applied.trafficById, data.features);
    if (isEmptyDiff(diff)) return;
    applied.trafficById = featuresById(data);
    engine.updateData(TRAFFIC_SOURCE, diff).catch(error => console.error('The OCC map could not update its traffic.', error));
  }, [store, plan3d, sampleTraffic, writeTrafficKeyframes, writeTrailTips, handOverFollow, noteHandoffMiss]);

  // A camera or a fit that takes the zoom across the polygons threshold shows or hides the stands and the aircraft on
  // them (PR M6): the parked aircraft's symbols go or come back with them, in one write.
  const syncParkedTraffic = useCallback(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine) return;
    // The 3D aircraft come and go at the same threshold (PR M7), on a map with or without stands; under the globe (M8)
    // the animated traffic comes and goes where the globe is all Mercator too (integration with M2), in the same frame.
    const zoom = engine.getCamera()?.zoom;
    const { minZoom, animates } = projected3d({ projection: latest.current?.projection, zoom,
      minZoom: store.get().thresholds?.polygons, globeMercatorZoom: globeBlendRef.current?.mercator });
    const reached3d = Number.isFinite(zoom) && Number.isFinite(minZoom) && zoom >= minZoom;
    if (applied.aircraft3d && (reached3d !== applied.reached3d
      || (applied.animates3d !== undefined && animates !== applied.animates3d))) {
      writeTraffic();
      return;
    }
    if (!applied.drawsTraffic || !applied.drawsStands) return;
    if (standsDrawnAt(zoom, store.get().thresholds) !== applied.standsShown) writeTraffic();
  }, [store, writeTraffic]);

  // The chosen flight's route where the last write drew its aircraft (PR M6, design E5): `traffic.routeAt` rebuilds it
  // so the split follows the aircraft, at most once a second below the airfield threshold and from it every frame the
  // aircraft moved half a pixel on screen. One setData; the route the props bring is written by its own effect, here
  // when the frames can write it (10 December 2026). While the layer animates the traffic (PR M2), where this frame draws
  // the aircraft (followedItemAt), between the writes too, at most every ANIMATED_ROUTE_MS. Answers whether it wrote.
  const writeFrameRoute = useCallback(tMs => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    const { traffic: current, groups: shown } = latest.current ?? {};
    const item = followedItemAt(applied, tMs);
    if (!engine?.map || !applied.drawsTraffic || typeof current?.routeAt !== 'function' || !item || shown?.route === false) {
      return false;
    }
    const zoom = engine.getCamera()?.zoom;
    if (!Number.isFinite(zoom)) return false;
    const point = [item.lon, item.lat];
    const last = applied.routeFrame;
    if (last !== null && last.id === item.id) {
      const movedPx = haversineM(last.point, point) / metresPerPixel(zoom, item.lat);
      if (movedPx < ROUTE_MOVE_PX) return false;
      const airfield = store.get().thresholds?.airfield;
      const everyFrame = Number.isFinite(airfield) && zoom >= airfield;
      if (!everyFrame && tMs - last.at < ROUTE_FRAME_MS) return false;
      if (applied.aircraft3d?.animating?.() === true && tMs - last.at < ANIMATED_ROUTE_MS) return false;
    }
    applied.routeFrame = { id: item.id, at: tMs, point };
    // What the source holds is no longer what the props brought: their next route is written again.
    applied.route = null;
    // CN-29: with its track, speed and ground flag, so an arrival off its plan flies its own approach.
    const state = { trackDeg: item.trackDeg ?? null, gsMs: item.gsMs ?? null, onGround: item.onGround === true };
    applied.routeWritten = current.routeAt(tMs, point, state) ?? EMPTY_COLLECTION;
    engine.setData(ROUTE_SOURCE, applied.routeWritten);
    return true;
  }, [store]);

  // The traffic drawn in `bounds` (the area the insets leave in sight), for the legend and the credit: where the last
  // write drew it when it moves.
  const updateTrafficOnScreen = useCallback((bounds, zoom, thresholds) => {
    const current = latest.current?.traffic;
    const drawn = appliedRef.current.sampledAircraft ?? current?.aircraft ?? EMPTY;
    const next = appliedRef.current.drawsTraffic && bounds !== null
      ? trafficOnScreenOf(drawn, bounds, {
        groups: latest.current.groups, zoom, thresholds, trails: latest.current.shownTrails ?? null,
        route: current?.route ?? null, parkedIds: appliedRef.current.parkedIds ?? null,
        // MON-04: on the globe other traffic is a dot below WORLD_TRAFFIC_ZOOM, and the legend says so.
        worldDotsBelow: latest.current.hasWorld === true ? WORLD_TRAFFIC_ZOOM : null,
        // CN-73: the aircraft «Seguir en 3D» follows is in sight in every view, so its scale and credit stay.
        inSightId: followed3d(appliedRef.current)?.id ?? null,
      })
      : NO_TRAFFIC_ON_SCREEN;
    if (onScreenKey(next) !== onScreenKey(store.get().trafficOnScreen)) store.set({ trafficOnScreen: next });
  }, [store]);

  // What is drawn in the area the insets leave in sight (the page's panels hide what lies under them), for the legend,
  // which explains only what is on screen (contracts 2.4): the stands whose polygon reaches into that area from the
  // polygon threshold on, the terminal chips drawn there below it with the arrow over a chip whose terminal has a stand
  // in «Llegando», the combined links, narrow-body boxes and same-agent rings drawn there, the flights drawn there and
  // the airfield items drawn there. The stands and the chips are known from their own geometry; the airfield is read
  // back from the map from its threshold on, and right after a move the tiles of the new zoom may still be loading, so
  // it is read again when the map settles (onIdle). They change only when the camera, the insets, the thresholds, the
  // stands, the flights or what the map draws do, and a list keeps its identity while what the legend reads of it stays
  // the same.
  const updateOnScreen = useCallback(() => {
    const engine = engineRef.current;
    const { padding, attached: drawnStands, standFeatures: features } = latest.current;
    const bounds = engine?.getVisibleBounds(padding) ?? null;
    const { drawsStands, drawsFlights, drawsAirfield } = appliedRef.current;
    const zoom = engine?.getCamera()?.zoom;
    const { thresholds } = store.get();
    const display = bounds === null || !drawsStands ? 'hidden' : standDisplayAt(zoom, thresholds);
    const polygons = display === 'polygons';
    const next = polygons ? standsDrawnIn(drawnStands, bounds) : EMPTY;
    const chipsInSight = display === 'chips' ? featuresIn(features.groups, bounds) : EMPTY;
    const chips = chipsInSight.map(chip => chip.id);
    // The narrow-body boxes are drawn from the codes threshold on, the combined links with the polygons.
    const codesShown = !Number.isFinite(thresholds?.codes) || zoom >= thresholds.codes;
    const drawsAux = (kind, from) => from && featuresIn(features.aux, bounds, { kind }).length > 0;
    // The ring of the same agent is explained from what the feature-state draws (applyStandFlags): while it rings a
    // polygon in sight, with whose agent it follows, the stand under the pointer or the selected one (sameAgentMark). A
    // stand under the pointer without an agent rings nothing, so nothing is explained. The placing boxes at every
    // zoom, while they are in sight.
    const { standFlags: flags = NO_FLAGS, ghost, pendingGhost } = appliedRef.current;
    const ringMark = sameAgentMark(flags);
    const ringed = ringMark === null ? NO_CODES : new Set(flags.sameAgent);
    const ringInSight = polygons && ringMark !== null
      && standsDrawnIn(drawnStands.filter(stand => ringed.has(mapStandCode(standCodeOf(stand)))), bounds).length > 0;
    const boxInSight = box => bounds !== null && Array.isArray(box?.polygon) && boxesMeet(boxOfPoints(box.polygon), bounds);
    // The aircraft to scale are drawn from the codes threshold on, the progress bars with the three-line labels (PR M6).
    const footprintKinds = new Set(polygons && codesShown && features.footprints
      ? featuresIn(features.footprints, bounds).map(item => item.properties?.kind) : EMPTY);
    const threeLineShown = !Number.isFinite(thresholds?.threeLine) || zoom >= thresholds.threeLine;
    const marks = [
      // The arrow over a chip is drawn with the chips (stands/standLayers.js: occ-stand-groups-arriving).
      ...(chipsInSight.some(chip => chip.properties?.arriving === true) ? ['chipArriving'] : []),
      ...(footprintKinds.has('solid') ? ['footprint'] : []),
      ...(footprintKinds.has('planned') ? ['footprintPlanned'] : []),
      ...(drawsAux('progressTrack', polygons && threeLineShown) ? ['progress'] : []),
      ...(drawsAux('combinedLink', polygons) ? ['combined'] : []),
      ...(drawsAux('narrowInner', polygons && codesShown) ? ['narrowbody'] : []),
      ...(ringInSight ? [ringMark] : []),
      ...(boxInSight(ghost) ? ['ghost'] : []),
      ...(boxInSight(pendingGhost) ? ['pending'] : []),
    ];
    // Only a map that started with flights draws them.
    const flights = bounds === null || !drawsFlights ? EMPTY : flightsInView(latest.current.flights, bounds);
    // Below its threshold the airfield is not drawn: nothing to ask the map.
    const airfieldDrawn = drawsAirfield && bounds !== null && !(zoom < thresholds?.airfield);
    const airfield = airfieldDrawn ? airfieldKindsOnScreen(engine.renderedFeatures(AIRFIELD_LEGEND_LAYER_IDS, padding)) : EMPTY;
    // The references drawn there (PR M8), read back from the map as the airfield is, for the groups that are shown.
    const referenceIds = bounds === null ? EMPTY : referenceLayersShown(latest.current.groups);
    const references = referenceIds.length === 0
      ? NO_REFERENCES_ON_SCREEN
      : referencesOnScreenOf(engine.renderedFeatures(referenceIds, padding));
    // The weather drawn there (PR M8): the wind, read back from the map; a satellite image while its group is shown
    // (once pinned) below the airfield threshold, as a raster is not read back. Listed after the references.
    const { groups: shown, imagery: images, regional: wide } = latest.current;
    const belowAirfield = !(zoom >= thresholds?.airfield);
    const drawsWide = wide != null && belowAirfield;
    const weatherShown = appliedRef.current.drawsWeather && bounds !== null ? weatherOnScreen({
      wind: shown?.['weather.wind'] === false ? EMPTY : engine.renderedFeatures(WIND_LAYER_IDS, padding),
      rasters: Object.fromEntries([...SATELLITE_KEYS, 'loop', 'radar'].map(key => [key,
        shown?.[`weather.${key}`] === true && belowAirfield])),
      imagery: images,
      // The regional weather (lane M7): the frames pinned, and the stations and SIGMETs read back from the map.
      loop: wide?.loop ?? null,
      radar: wide?.radar ?? null,
      stations: drawsWide && shown?.['weather.stations'] === true
        ? engine.renderedFeatures(STATION_LAYER_IDS, padding) : EMPTY,
      sigmets: drawsWide && shown?.['weather.sigmet'] === true
        ? engine.renderedFeatures(SIGMET_LAYER_IDS, padding) : EMPTY,
    }) : null;
    const onScreen = weatherShown === null || weatherShown.kinds.length === 0
      ? references
      : { kinds: [...references.kinds, ...weatherShown.kinds], runway: references.runway, imagery: weatherShown.imagery };
    const previous = store.get();
    store.set({
      ...(standsKey(next) === standsKey(previous.standsOnScreen) ? {} : { standsOnScreen: next.length === 0 ? EMPTY : next }),
      ...(sameList(chips, previous.chipsOnScreen) ? {} : { chipsOnScreen: chips.length === 0 ? EMPTY : chips }),
      ...(sameList(marks, previous.standMarksOnScreen) ? {} : { standMarksOnScreen: marks.length === 0 ? EMPTY : marks }),
      ...(flightsKey(flights) === flightsKey(previous.flightsOnScreen)
        ? {}
        : { flightsOnScreen: flights.length === 0 ? EMPTY : flights }),
      ...(sameList(airfield, previous.airfieldOnScreen) ? {} : { airfieldOnScreen: airfield.length === 0 ? EMPTY : airfield }),
      ...(referencesKey(onScreen) === referencesKey(previous.referencesOnScreen)
        ? {}
        : { referencesOnScreen: onScreen.kinds.length === 0 ? NO_REFERENCES_ON_SCREEN : onScreen }),
    });
    updateTrafficOnScreen(bounds, zoom, thresholds);
  }, [store, updateTrafficOnScreen]);

  // The framed view in a new room (framedRef) is framed again there: at once when the map changed size (a window
  // resized: no flight from a framing of the old canvas) or before the map is ready (the opening, whose panels are
  // measured after it starts), else with the usual move. Never while following or while a person moves the map.
  const reframe = useCallback(() => {
    const framed = framedRef.current;
    const engine = engineRef.current;
    if (!framed || !engine?.map || appliedRef.current.follow?.on || engine.isInteracting()) return;
    const room = roomKey();
    if (room === framed.room) return;
    const resized = framed.room.split('@')[1] !== room.split('@')[1];
    // A page that frames its views in a new room itself (Panorama's console) leaves only a new canvas to the map.
    if (!resized && latest.current.reframe === 'size') return;
    applyView(framed.view, { terminal: framed.terminal, animate: !resized && store.get().engineStatus === 'ready' });
  }, [applyView, roomKey, store]);

  // The fitted zoom of each view in the room the insets leave; the thresholds follow them (contracts 2.3).
  const refit = useCallback(() => {
    const engine = engineRef.current;
    if (!engine?.map) return;
    const { padding: inset, targets: current } = latest.current;
    // TRB (QA of 29 November 2026, «Map cannot fit within canvas»): a canvas not sized yet, or one the padding fills,
    // has no room to fit a view in; the fits stay as they were until the resize that gives it room refits (onResize).
    if (engine.canFit?.(inset) === false) return;
    const fits = fitZooms((bounds, options) => engine.cameraForBounds(bounds, {
      ...options, padding: inset, absolutePadding: true,
    }), current, { world: latest.current.hasWorld === true, viewport: engine.getViewport?.(), padding: inset });
    // The globe (M8) blends into Mercator against these fits (perf lane of 2026-11-28). The blend stays while it still
    // serves them (stableGlobeBlend): in MapLibre 6.16 a new expression projection rebuilds the projection and reloads
    // every source, so an inset (the inspector, the board) or a resize must not move it. A map re-created for the theme
    // starts with it in its style, and the engine sets nothing then.
    if (latest.current.hasWorld === true) {
      const blend = stableGlobeBlend(globeBlendRef.current ?? GLOBE_BLEND_ZOOMS, fits);
      globeBlendRef.current = blend;
      engine.setProjection(globeProjection(blend));
      markProjection(rootRef.current, engine.getCamera()?.zoom, blend);
    }
    if (sameFits(fits, store.get().fits)) {
      reframe();
      return;
    }
    const thresholds = thresholdsFromFits(fits);
    // Without its own airfield the map leaves the tile aeroway at every zoom.
    if (thresholds) engine.applyThresholds(appliedRef.current.drawsAirfield ? thresholds : withoutAirfield(thresholds));
    store.set({ fits, thresholds, activeView: presetForZoom(engine.getCamera()?.zoom, fits) });
    // New thresholds may draw the stands on screen in another way (hidden, as chips or as polygons), and their aircraft
    // to scale from another zoom.
    updateOnScreen();
    syncParkedTraffic();
    const pending = pendingViewRef.current;
    if (fits && pending) applyView(pending.view, { terminal: pending.terminal, animate: false });
    else reframe();
  }, [store, applyView, reframe, updateOnScreen, syncParkedTraffic]);

  // The map tooltip after a move: a card that follows the pointer goes with the move (the pointer shows the next one);
  // a held card moves with the point it was held at while that stays in sight, and closes when it leaves.
  const followTooltip = useCallback(() => {
    const tooltip = store.get().tooltip;
    if (tooltip === null) return;
    const engine = engineRef.current;
    const { padding } = latest.current;
    const bounds = tooltip.pinned ? engine?.getVisibleBounds(padding) ?? null : null;
    const point = bounds !== null && isInBounds(tooltip.lngLat, bounds) ? engine.project(tooltip.lngLat) : null;
    if (point === null) {
      store.set({ tooltip: null });
      return;
    }
    const placement = tooltipPlacement(engine, padding, point);
    if (Object.entries(placement).every(([key, value]) => tooltip[key] === value)) return;
    store.set({ tooltip: { ...tooltip, ...placement } });
  }, [store]);

  const handleCamera = useCallback((camera, details) => {
    if (!camera) return;
    const applied = appliedRef.current;
    // A person moved the map: a view still waiting for room is no longer wanted.
    if (details?.byUser) {
      pendingViewRef.current = null;
      framedRef.current = null;
    }
    // A move of the code that ended has nowhere left to fly on to.
    if (details?.byUser || !engineRef.current?.isMoving?.()) motionRef.current = null;
    // The zoom is written straight to the DOM, without a render: the visual suite reads it to see the camera move.
    rootRef.current?.setAttribute('data-occ-zoom', camera.zoom.toFixed(2));
    markProjection(rootRef.current, camera.zoom, globeBlendRef.current);
    markSettled(rootRef.current, false);
    store.set({ activeView: presetForZoom(camera.zoom, store.get().fits) });
    followTooltip();
    syncParkedTraffic();
    // Follow mode moves the camera every frame (PR M6): what is on screen, and the page, hear of it at most once a
    // second then, and again when the map settles.
    if (applied.followMoving) {
      const at = applied.followFrameAt;
      const recent = Number.isFinite(applied.followOnScreenAt) && at >= applied.followOnScreenAt
        && at - applied.followOnScreenAt < FOLLOW_ON_SCREEN_MS;
      if (recent) return;
      applied.followOnScreenAt = at;
      updateOnScreen();
      latest.current?.onCameraChange?.(camera, details);
      return;
    }
    // The move that engaged follow mode is over: the frames take the camera from here.
    if (applied.follow?.transition) applied.follow.transition = false;
    updateOnScreen();
    // What is in sight sets how often the moving traffic is written (PR M6): one frame reads it again.
    applied.loop?.wake();
    latest.current?.onCameraChange?.(camera, details);
  }, [store, followTooltip, updateOnScreen, syncParkedTraffic]);

  const handleStatus = useCallback(status => {
    store.set({ engineStatus: status.engine, basemapStatus: status.basemap });
  }, [store]);

  // Shows the tooltip of a runway, a taxiway or a stand picked at `point` (a pixel of the map) and `lngLat`: next to the
  // pointer, or beside the stand's box for a stand.
  const showTooltip = useCallback((info, point, lngLat, pinned) => {
    const engine = engineRef.current;
    if (!engine || !point || !lngLat) return;
    const { padding, attached: drawn } = latest.current;
    const polygon = info.kind === 'stand' ? findStandByCode(drawn, info.id)?.geometry?.polygon : null;
    const placement = standTooltipPlacement(engine, padding, polygon) ?? tooltipPlacement(engine, padding, point);
    store.set({ tooltip: { ...info, pinned, lngLat, ...placement } });
  }, [store]);

  // The tooltip of the stand `code` among the stands drawn now, in the screen's language (null when none is drawn).
  const standTooltipOf = useCallback(code => {
    const { attached: drawn, t: translate, language: words } = latest.current;
    return standTooltip(code, drawn, translate, words);
  }, []);

  // The tooltip of the wind (PR M8) a hit names: what the wind the map draws says now, in the screen's language, or null
  // for anything else.
  const windTooltipOf = useCallback(hit => {
    if (hit?.kind !== 'wind') return null;
    const { windData: data, language: words } = latest.current;
    const info = windTooltip(data?.features?.[0]?.properties, words);
    return info === null ? null : { kind: 'wind', id: WIND_FEATURE_ID, title: info.title, detail: info.detail,
      reasons: info.lines.map(text => ({ signal: null, text })) };
  }, []);

  // The wind's tooltip says what the wind says now: a new METAR, the runway in use or the language change its words, and
  // a wind that is no longer drawn closes it.
  const refreshWindTooltip = useCallback(() => {
    const tooltip = store.get().tooltip;
    if (tooltip?.kind !== 'wind') return;
    const info = windTooltipOf(tooltip);
    if (info === null) store.set({ tooltip: null });
    else if (JSON.stringify(info) !== JSON.stringify({ kind: tooltip.kind, id: tooltip.id, title: tooltip.title,
      detail: tooltip.detail, reasons: tooltip.reasons })) store.set({ tooltip: { ...tooltip, ...info } });
  }, [store, windTooltipOf]);

  // A stand's tooltip says what the stand says now: a board refresh, the minute or the language change its words, and a
  // stand that is no longer drawn closes it.
  const refreshStandTooltip = useCallback(() => {
    const tooltip = store.get().tooltip;
    if (tooltip?.kind !== 'stand') return;
    const info = standTooltipOf(tooltip.id);
    if (info === null) {
      store.set({ tooltip: null });
      return;
    }
    if (info.title === tooltip.title && info.detail === tooltip.detail
      && JSON.stringify(info.reasons) === JSON.stringify(tooltip.reasons)) return;
    store.set({ tooltip: { ...tooltip, ...info } });
  }, [store, standTooltipOf]);

  // The flags of the stand polygons (hover, selected, related, same agent), written as their feature-state: only what
  // changed (stands/standInteractions.js: featureStatePlan), so a pointer or a selection never rewrites the data. The
  // legend explains the same-agent ring the flags draw, and whose agent it follows: when the pointer or the selection
  // moves the ring, or makes it follow another stand, what is on screen is read again.
  const applyStandFlags = useCallback(next => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.drawsStands) return;
    const previous = applied.standFlags ?? NO_FLAGS;
    const plan = featureStatePlan(previous, next);
    applied.standFlags = next;
    if (plan.length === 0) return;
    for (const step of plan) {
      if (step.op === 'remove') engine.removeFeatureState(STAND_SOURCE, step.id, step.key);
      else engine.setFeatureState(STAND_SOURCE, step.id, step.state);
    }
    markSettled(rootRef.current, false);
    const ringMoved = plan.some(step => step.key === 'sameAgent' || step.state?.sameAgent === true);
    if (ringMoved || sameAgentMark(previous) !== sameAgentMark(next)) updateOnScreen();
  }, [updateOnScreen]);

  // The stand under the pointer (`null` when there is none, or a drag), with the stands its agent covers.
  const hoverStand = useCallback(code => {
    const current = appliedRef.current.standFlags ?? NO_FLAGS;
    const hover = code == null ? null : mapStandCode(code) || null;
    if (hover === current.hover) return;
    applyStandFlags(standFlags({ hover, selected: current.selected, related: current.related, stands: latest.current.attached }));
  }, [applyStandFlags]);

  // The boxes of «Ubicar en el mapa» (the one at the pointer and the pending location): one setData of their own source
  // when they change, never one of the stand sources.
  const writeGhost = useCallback(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.drawsStands) return;
    const data = ghostFeatures({ ghost: applied.ghost, pending: applied.pendingGhost });
    const key = JSON.stringify(data.features);
    if (applied.ghostKey === key) return;
    applied.ghostKey = key;
    engine.setData(STAND_GHOST_SOURCE, data);
    markSettled(rootRef.current, false);
  }, []);

  // The box of the stand being placed at the pointer of `event` (none when the pointer left the map); the legend hears
  // when it comes or goes.
  const moveGhost = useCallback(event => {
    const { placingStand: stand, layout: plan } = latest.current;
    const applied = appliedRef.current;
    const ghost = stand && event?.lngLat
      ? placingGhost({ code: stand.code, pointer: event.lngLat, layout: plan, sizeHint: stand.sizeHint })
      : null;
    const shown = (ghost !== null) !== (applied.ghost !== null);
    applied.ghost = ghost;
    writeGhost();
    if (shown) updateOnScreen();
  }, [writeGhost, updateOnScreen]);

  const handleClick = useCallback(({ point, lngLat, hit }) => {
    const props = latest.current;
    if (props.placing) {
      if (!lngLat) return;
      // The click gives the centre of the box at the pointer: the layout's centre when it snapped to the stand's outline.
      // Without a stand to place (`placing` alone) it gives the clicked point, as it always did.
      if (props.placingStand) {
        const ghost = placingGhost({
          code: props.placingStand.code, pointer: lngLat, layout: props.layout, sizeHint: props.placingStand.sizeHint,
        });
        props.onMapClick?.(placedLocation(ghost) ?? { latitude: lngLat[1], longitude: lngLat[0], snapped: false });
      } else props.onMapClick?.({ latitude: lngLat[1], longitude: lngLat[0] });
      return;
    }
    // A click on a runway or a taxiway holds its tooltip, so nothing depends on hovering alone; a click anywhere else
    // closes it (a stand's says what its drawer says). The wind's is held the same way (PR M8).
    const info = airfieldTooltip(hit) ?? windTooltipOf(hit);
    if (info !== null) {
      showTooltip(info, point, lngLat, true);
      return;
    }
    if (store.get().tooltip !== null) store.set({ tooltip: null });
    if (!hit || hit.id == null) return;
    // A terminal chip opens that terminal's view, as the view selector would.
    if (hit.kind === 'terminal') requestView('ramp', { terminal: String(hit.id) });
    else if (SELECTABLE_KINDS.has(hit.kind)) props.onSelect?.({ kind: hit.kind, id: String(hit.id) });
    // Anything else a screen's own layer lets pick (the graph nodes of the map lab's layout review) is the screen's.
    else props.onPick?.(hit);
  }, [store, showTooltip, requestView, windTooltipOf]);

  // A double click (M4): on an aircraft (its 2D symbol, its 3D model, or a stand it is parked on) it chooses it and
  // starts «Seguir en 3D», and MapLibre does not zoom; anywhere else MapLibre zooms in as always.
  const handleDoubleClick = useCallback(event => {
    const props = latest.current;
    if (!event || props?.placing) return;
    const { hit } = event;
    const three = props.followInfo?.three;
    if (!hit || hit.id == null || !three) return;
    let target = null;
    if (hit.kind === 'flight' || hit.kind === 'aircraft') target = { kind: hit.kind, id: String(hit.id) };
    else if (hit.kind === 'stand') target = three.parkedAt(String(hit.id));
    // M4: the double click flies in to «Muy cerca».
    if (target !== null && three.startOn(target, { view: 'close' })) event.preventDefault?.();
  }, []);

  // The card of the aircraft whose traffic feature is `id`, as the last write drew it (owner request of 2026-11-15:
  // ui/aircraftCard.js), with its flight among the screen's map flights; null when the map draws no such aircraft.
  const aircraftTooltipOf = useCallback(id => {
    const { traffic: current, flights: rows, t: translate, language: words } = latest.current ?? {};
    const drawn = appliedRef.current.sampledAircraft ?? current?.aircraft ?? EMPTY;
    const item = id == null ? null : drawn.find(candidate => candidate?.id === id) ?? null;
    if (item === null) return null;
    const flight = flightRowOf(rows, item.flightKey) ?? flightRowOf(current?.flights, item.flightKey);
    return aircraftCard(item, flight, { t: translate, language: words, locale: words === 'en' ? 'en-US' : 'es-DO' });
  }, []);

  // The tooltip of what is under the pointer, unless a click holds one: written to the store only when the runway, the
  // taxiway, the stand or the aircraft under the pointer changes, never on every frame. A drag (a button held down)
  // shows none.
  const hoverTooltip = useCallback((event, hit) => {
    const current = store.get().tooltip;
    if (current?.pinned) return;
    let info = null;
    const fromTraffic = hit?.feature?.source === TRAFFIC_SOURCE
      || String(hit?.feature?.layer?.id ?? '').startsWith('occ-traffic-');
    const trafficId = fromTraffic ? hit.feature?.properties?.id ?? null : null;
    // The wind's tooltip (PR M8) shows on the same terms as a runway's.
    if (event && !event.originalEvent?.buttons) {
      if (trafficId !== null) info = aircraftTooltipOf(trafficId);
      else info = hit?.kind === 'stand' ? standTooltipOf(hit.id) : (windTooltipOf(hit) ?? airfieldTooltip(hit));
    }
    if (info === null) {
      if (current !== null) store.set({ tooltip: null });
      return;
    }
    if (current?.kind === info.kind && current.id === info.id) return;
    showTooltip(info, event.point, event.lngLat, false);
  }, [store, showTooltip, standTooltipOf, windTooltipOf, aircraftTooltipOf]);

  // Other traffic shows its tag while the pointer is on it (contracts 2.4: tag on demand), written with updateData.
  const focusTraffic = useCallback(hit => {
    const next = hit?.kind === 'aircraft' ? hit.feature?.properties?.id ?? null : null;
    if (trafficFocusRef.current === next) return;
    trafficFocusRef.current = next;
    writeTraffic();
  }, [writeTraffic]);

  // «Rutas desde Punta Cana» (owner decision of 2026-11-28, QA PAN-04): thin and unlabelled, but the route under the
  // pointer and the chosen flight's drawn bright with their label, through the filter of the shown layers, written
  // only when the routes shown change. A map without the routes has none of those layers: nothing is set.
  const applyRoutes = useCallback(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied) return;
    const { selection: chosen, flights: rows, traffic: current } = latest.current ?? {};
    const flight = chosenFlightOf(chosen, { flights: rows, trafficFlights: current?.flights, aircraft: current?.aircraft });
    const codes = shownRouteCodes({ hovered: routeHoverRef.current, flight });
    const key = codes.join('|');
    if (applied.routesShown === key) return;
    applied.routesShown = key;
    const filter = routeShownFilter(codes);
    for (const id of ROUTE_SHOWN_LAYER_IDS) engine.setFilter(id, filter);
  }, []);

  // The route under the pointer, when no pickable thing is (style/routeLayers.js). QA-PANORAMA-3: a map without the
  // routes, or with them hidden, asks MapLibre nothing.
  const hoverRoute = useCallback(event => {
    const engine = engineRef.current;
    const point = event?.point;
    const shown = engine?.layerShown?.(ROUTE_LINE_LAYER_ID) === true;
    if (!shown && routeHoverRef.current === null) return;
    let code = null;
    if (shown && point && !event?.hit && !event?.originalEvent?.buttons) {
      const box = [[point.x - ROUTE_HOVER_PX, point.y - ROUTE_HOVER_PX], [point.x + ROUTE_HOVER_PX, point.y + ROUTE_HOVER_PX]];
      const [feature] = engine.featuresIn?.(box, [ROUTE_LINE_LAYER_ID]) ?? [];
      code = feature?.properties?.code ?? null;
    }
    if (routeHoverRef.current === code) return;
    routeHoverRef.current = code;
    applyRoutes();
  }, [applyRoutes]);

  // The cursor, the hover tooltip, the hovered stand and the focused traffic follow what is under the pointer, picked
  // once per frame; while a stand is placed, its box follows the pointer instead.
  const handlePointer = useCallback(event => {
    const pointer = pointerRef.current;
    pointer.event = event;
    if (pointer.frame) return;
    pointer.frame = requestFrame(() => {
      pointer.frame = 0;
      const engine = engineRef.current;
      if (!engine) return;
      if (latest.current.placing) {
        engine.setCursor('crosshair');
        moveGhost(pointer.event);
        return;
      }
      const hit = pointer.event?.hit;
      // A pick the screen hears (onPick) is something to click as well.
      const clickable = hit && (POINTER_KINDS.has(hit.kind) || (hit.id != null && latest.current.onPick));
      engine.setCursor(clickable ? 'pointer' : '');
      hoverTooltip(pointer.event, hit);
      focusTraffic(pointer.event ? hit : null);
      const dragging = Boolean(pointer.event?.originalEvent?.buttons);
      hoverStand(hit?.kind === 'stand' && hit.id != null && !dragging ? String(hit.id) : null);
      hoverRoute(pointer.event);
    });
  }, [hoverTooltip, focusTraffic, hoverStand, moveGhost, hoverRoute]);

  // A stand selected outside the area in sight brings the camera to it at the same zoom, inside the insets
  // (stands/standInteractions.js: isOutsideSafeArea); one in sight leaves the camera where it is.
  const easeToStand = useCallback(code => {
    const engine = engineRef.current;
    const { attached: drawn, padding: inset } = latest.current;
    const geometry = findStandByCode(drawn, code)?.geometry;
    const camera = engine?.getCamera();
    if (!camera || !Array.isArray(geometry?.polygon)) return false;
    if (standOutOfRoom(engine, geometry.polygon, inset) !== true) return false;
    moveCamera({ center: geometry.center, zoom: camera.zoom, padding: inset });
    return true;
  }, [moveCamera]);

  // Whether the chosen stand is in sight in the room `inset` leaves: `true` without a chosen stand, a map or a box to
  // tell (review of 1 December 2026: a new room keeps in sight only a stand that was in sight).
  const chosenStandInSight = useCallback(inset => {
    const engine = engineRef.current;
    const { selection: chosen, attached: drawn } = latest.current ?? {};
    const code = chosen?.kind === 'stand' ? mapStandCode(chosen.id) || null : null;
    const geometry = code === null ? null : findStandByCode(drawn, code)?.geometry;
    if (!engine?.map || !inset || !Array.isArray(geometry?.polygon)) return true;
    return standOutOfRoom(engine, geometry.polygon, inset) !== true;
  }, []);

  // QA of 2026-11-29 (POS-ENCUADRE, POS-LEYENDA): the chosen stand, when the room the insets leave (or less: `clear`,
  // `{ top, right, bottom, left }` in px from the map's edges, what a menu of the rail covers too) no longer has it in
  // sight, is eased into that room at the same zoom; the map's own padding stays the insets'. False when nothing moves.
  const keepStandInSight = useCallback((clear = null) => {
    const engine = engineRef.current;
    const { selection: chosen, attached: drawn, padding: inset } = latest.current ?? {};
    const code = chosen?.kind === 'stand' ? mapStandCode(chosen.id) || null : null;
    const geometry = code === null ? null : findStandByCode(drawn, code)?.geometry;
    const camera = engine?.map ? engine.getCamera() : null;
    if (!camera || !Array.isArray(geometry?.polygon)) return false;
    const room = clear === null ? inset
      : Object.fromEntries(INSET_SIDES.map(side => [side, Math.max(inset[side], Math.max(0, Number(clear?.[side]) || 0))]));
    if (standOutOfRoom(engine, geometry.polygon, room) !== true) return false;
    // The centre of that room, from the centre of the insets' room.
    const offset = [(room.left - room.right - inset.left + inset.right) / 2, (room.top - room.bottom - inset.top + inset.bottom) / 2];
    moveCamera({ center: geometry.center, zoom: camera.zoom, padding: inset,
      ...(offset[0] !== 0 || offset[1] !== 0 ? { offset } : {}) });
    return true;
  }, [moveCamera]);

  // «Seguir en 3D», one frame (CN-30, kinematics/orbitCamera.js): what the person holds and the automatic turn move the
  // orbit by the frame's time; the camera flies in from where it was, then eases every frame onto the orbit round the
  // aircraft where this frame draws it (followedItemAt: the pivot, at its height above the field), so it never jitters or jumps;
  // when the system asks for reduced motion (`instant`) the fly-in and the room of the panels are instant, and the orbit
  // eases after the aircraft every frame all the same (9 December 2026). The panel reads the aircraft twice a second.
  const follow3dFrame = useCallback((tMs, { dtMs = 0, instant = false, item }) => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    const f3 = applied.follow3d;
    const dtS = Math.max(0, dtMs) / 1_000;
    // SEG-01: a tilt held from under the floor of the air starts where the camera is.
    if (f3.hold?.tilt) f3.orbit = liftedToFloor(f3);
    f3.orbit = orbitAdvance(f3.orbit, dtS, f3.hold);
    // M4: past zoom 19.5 the camera would end inside a long fuselage; the orbit stops where the type's length allows.
    const closest = closestZoomOf(f3, item, engine);
    if (f3.orbit.zoom > closest) f3.orbit = orbitZoom(f3.orbit, closest - f3.orbit.zoom);
    const fieldElevationM = (latest.current?.layout?.meta?.elevationFt ?? 0) * METRES_PER_FOOT;
    // The 3D model moves with the camera every frame, and the camera pivots at the height the model is drawn at
    // (aircraft/attitude.js: never under the runway).
    const controller = applied.aircraft3d;
    controller?.poseFollowed?.(item);
    const pose = controller?.followedPose?.() ?? null;
    const heightM = pose?.id === item.id && Number.isFinite(pose.heightM) ? pose.heightM : null;
    const target = orbitTarget(f3.orbit, item, { fieldElevationM, heightM });
    if (target === null) return;
    // The lift the air adds to the tilt (QA-CAMARA-CRUCERO): the next tilt of the person is clamped to what they see.
    f3.orbit = orbitLift(f3.orbit, target.liftDeg);
    let next;
    if (f3.entry !== null && !instant) {
      if (!Number.isFinite(f3.entry.startMs)) f3.entry.startMs = tMs;
      const u = (tMs - f3.entry.startMs) / FOLLOW_3D_ENTRY_MS;
      next = entryCamera(f3.entry.from, target, u);
      if (u >= 1) f3.entry = null;
    } else {
      f3.entry = null;
      next = f3.camera === null ? target : stepOrbitCamera(f3.camera, target, dtS);
    }
    // SEG-01 (kinematics/orbitCamera.js: airPitchFloor): with the pivot in the air the camera never tilts down to where
    // MapLibre would cover the ground far below at the aircraft's zoom, in the fly-in too.
    const sizing = { latDeg: item.lat, viewportHeightPx: engine.getViewport?.()?.height ?? null };
    next = withAirPitchFloor(next, sizing);
    f3.pitchFloor = airPitchFloor({ heightM: next.elevation, zoom: next.zoom, ...sizing });
    f3.camera = next;
    // M4: close up (past zoom 19.5, a fifth of a level back before it lets go, so a zoom resting on it does not flicker)
    // the map hides the labels that would crowd the aircraft; the engine changes nothing while the answer stays.
    engine.setCloseUp?.(next.zoom > CLOSE_UP_ZOOM - (engine.isCloseUp?.() ? CLOSE_UP_RELEASE : 0));
    // SEG-03, MON-01: the aircraft sits in the middle of the area the floating panels leave free, the open follow panel
    // included (ui/stageInsets.js: followPanelPadding); a fold or a panel that comes eases the room over a few frames.
    // MON-07: folded, the panel's header is room too, and so is the docked data block that comes back then
    // (followBlockPadding), so the aircraft is framed under neither. Open, the panel alone takes room, as before MON-07:
    // a block left over the map beside it (the map lab's) does not move the orbit.
    const viewport = engine.getViewport?.() ?? null;
    const panelRoom = followPanelPadding(latest.current?.padding, viewport, applied.follow3dPanel);
    const room = applied.dataBlock && applied.follow3dPanel?.folded === true
      ? followBlockPadding(panelRoom, viewport, applied.dataBlock) : panelRoom;
    f3.padding = easePadding(f3.padding, room, dtS, { reduced: instant });
    applied.followMoving = true;
    applied.followFrameAt = tMs;
    try {
      engine.jumpTo({ center: next.center, zoom: next.zoom, pitch: next.pitch, bearing: next.bearing,
        elevation: next.elevation, padding: f3.padding });
    } finally {
      applied.followMoving = false;
    }
    if (!Number.isFinite(f3.subjectAt) || tMs - f3.subjectAt >= FOLLOW_3D_SUBJECT_MS || tMs < f3.subjectAt) {
      f3.subjectAt = tMs;
      // QA-CAMARA-CRUCERO: the sky follows the part of the day while the camera looks at it (no change, no write).
      syncSky(engine, applied, latest.current?.theme);
      followSubject.set(Object.freeze({ item, atMs: tMs, orbit: f3.orbit }));
    }
  }, [followSubject]);

  // Follow mode, one frame (PR M6, design A6): the camera framing the chosen aircraft where this frame draws it
  // and its next objective (kinematics/followCamera.js, the targets of the motion store), the zoom or tilt a person set
  // kept. Engaging is one move of the map's own, whose end gives the camera to the frames, or one jump when the system
  // asks for reduced motion; then each frame eases it there by the time since the last one (a frame without time jumps:
  // the clock is paused or frozen), whatever the system asks («Siempre fluido», 9 December 2026: under reduced motion
  // the camera had stayed put until the aircraft neared the edge of the area in sight, then jumped). Nothing moves while
  // a person moves the map, and nothing without a drawn aircraft.
  const followFrame = useCallback((tMs, { dtMs = 0 } = {}) => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    const state = applied.follow;
    // What the system asks makes the one-off moves instant: engaging, a new tilt, the fly-in of «Seguir en 3D».
    const instant = applied.reducedMotion?.matches === true;
    // Where this frame draws the aircraft (PR M2): from its keyframes while the layer animates the traffic, in 2D too.
    const item = followedItemAt(applied, tMs);
    if (!engine?.map || !state?.on || !item) return;
    // C4F: its marks go where this frame draws it, also while a person zooms or tilts.
    moveFollowedMarks(engine, applied, item, tMs);
    if (engine.isInteracting()) return;
    releaseCamera();
    const current = engine.getCamera();
    if (!current) return;
    // «Seguir en 3D» (CN-30): the orbit round the aircraft instead of the framing.
    if (applied.follow3d?.on) {
      follow3dFrame(tMs, { dtMs, instant, item });
      return;
    }
    const { traffic: now, padding: stageInset, pitchMode: mode } = latest.current;
    // R4-SEGUIR: the docked data block of the followed aircraft is room the framing leaves too (followBlockPadding), so
    // the aircraft is never framed under it, whatever its bearing from PUJ.
    // CN-74: so is the key of the map at the bottom left (the altitude scale over the credit, followKeyPadding), first,
    // so the block chooses its edge in the area the key leaves.
    const block = applied.dataBlock ?? null;
    const key = applied.altitudeKey ?? null;
    const viewport = block === null && key === null ? null : (engine.getViewport?.() ?? null);
    const keyInset = key === null ? stageInset : followKeyPadding(stageInset, viewport, key);
    const inset = block === null ? keyInset : followBlockPadding(keyInset, viewport, block);
    const targets = now?.motion?.followTargets?.(item.flightKey ?? null) ?? { airport: PUJ_ARP };
    const framing = followCamera({ aircraft: item, phase: item.phase ?? null, targets, mode3d: mode === '3d' });
    const target = framing === null ? null
      : followTarget(engine, framing, current, inset,
        { mapPadding: block === null && key === null ? null : stageInset });
    if (target === null) return;
    if (state.zoomFrozen) target.zoom = current.zoom;
    if (state.pitchFrozen) target.pitch = current.pitch;
    const jump = camera => {
      applied.followMoving = true;
      applied.followFrameAt = tMs;
      try {
        engine.jumpTo({ center: camera.center, zoom: camera.zoom, pitch: camera.pitch });
      } finally {
        applied.followMoving = false;
      }
    };
    if (state.engage) {
      state.engage = false;
      if (instant) {
        jump(target);
        state.converged = true;
        return;
      }
      state.transition = true;
      const { method, ...transition } = transitionFor(current.zoom, target.zoom);
      // The map keeps the stage insets as its padding: the block's room is in the target's centre already.
      engine[method]({ center: target.center, zoom: target.zoom, pitch: target.pitch, padding: stageInset, ...transition });
      return;
    }
    if (state.transition) return;
    const next = dtMs > 0 ? stepCamera(current, target, dtMs / 1_000) : target;
    jump(next);
    state.converged = settledAt(next, target);
  }, [follow3dFrame, releaseCamera]);

  // Whether follow mode still has the camera to move: while it engages or has not reached the aircraft's framing.
  const followAnimating = useCallback(tMs => {
    const applied = appliedRef.current;
    const state = applied.follow;
    // In «Seguir en 3D» (CN-30) the camera moves with the aircraft every frame.
    if (state?.on === true && applied.chosen !== null && applied.follow3d?.on) return true;
    if (state?.on !== true || applied.chosen === null) return false;
    // C4F: the 2D camera eases after the aircraft where each frame draws it (followedItemAt) while it moves.
    return state.engage || state.transition || !state.converged
      || keyframeMoving(applied.keyframes, applied.chosen.id, tMs);
  }, []);

  // A person moves the map (core/mapEngine.js: onUserGesture). While following, a drag ends follow mode and says so; a
  // zoom or a tilt keeps following with what the person chose; a rotation is the person's anyway.
  const handleGesture = useCallback(({ kind }) => {
    const applied = appliedRef.current;
    // QA of 2026-11-29 (MON-RUEDA): a pan, a zoom (the wheel, a trackpad), a rotation or a tilt is the person's move
    // from its start: the framed view no longer holds, so a panel folded or a window resized keeps their camera.
    framedRef.current = null;
    pendingViewRef.current = null;
    motionRef.current = null;
    const state = applied.follow;
    if (!state?.on) return;
    state.transition = false;
    state.converged = false;
    if (kind === 'pan') {
      stopFollowing({ notice: true });
      return;
    }
    if (kind === 'zoom') state.zoomFrozen = true;
    if (kind === 'pitch') state.pitchFrozen = true;
    applied.loop?.wake();
  }, [stopFollowing]);

  // A click or a pointer move picks the 3D aircraft first (PR M7, design G3), translated to what the 2D picking names
  // (core/aircraft3d.js: translatePick); where the 3D draws nothing under the pointer, the 2D pick stands.
  const with3dHit = useCallback(event => {
    const controller = appliedRef.current.aircraft3d;
    // PR M2: the animated traffic draws its 2D aircraft in the layer too, so they are picked there.
    if (!event || !(controller?.state().enabled || controller?.animating?.())) return event;
    let hit;
    const base = { point: event.point, lngLat: event.lngLat, originalEvent: event.originalEvent };
    // A double click's (M4) keeps the call that cancels MapLibre's zoom.
    if (typeof event.preventDefault === 'function') base.preventDefault = event.preventDefault;
    return Object.defineProperty(base, 'hit', {
      enumerable: true,
      get() {
        if (hit === undefined) {
          const picked = event.point ? controller.pick(event.point) : null;
          const drawn = appliedRef.current.sampledAircraft ?? latest.current?.traffic?.aircraft ?? EMPTY;
          hit = (picked && translatePick(picked, drawn)) ?? event.hit;
        }
        return hit;
      },
    });
  }, []);

  // One engine for the life of the component. A StrictMode remount destroys the first one before the second starts.
  useEffect(() => {
    const props = latest.current;
    const pointer = pointerRef.current;
    store.set(initialSnapshot(props.basemap));
    appliedRef.current = {
      padding: props.padding, pitchMode: props.pitchMode, groups: null, selection: null, standFeatures: null, flights: null,
      overlayData: {}, drawsStands: props.drawsStands, drawsFlights: props.drawsFlights, standLabels: props.standLabels,
      drawsAirfield: Boolean(props.layout),
      // The feature-state flags of the stands (the legend reads the same-agent ring from them) and the placing boxes;
      // the stand selected when the map starts is framed by the view, not eased to. The stand labels start without a
      // filter: no stand's label is left out yet (N29).
      standFlags: NO_FLAGS, ghost: null, pendingGhost: null, ghostKey: '[]', placingCode: null,
      easedFor: props.selection?.kind === 'stand' ? mapStandCode(props.selection.id) || null : null,
      labelsWithout: null,
    };
    // The traffic of this engine: what its source holds, and the trails and route written.
    Object.assign(appliedRef.current, { drawsTraffic: props.drawsTraffic, trafficById: new Map(), trails: null,
      trailTips: null, trailsWritten: null, route: null, routeWritten: null });
    // The ELEVANT aircraft the stands draw instead (PR M6), and whether the stands were drawn at the last write.
    Object.assign(appliedRef.current, { parkedIds: NO_IDS, standsShown: null });
    // Its motion (PR M6): one frame loop for the life of the engine, on the render clock of the motion it was given.
    // «Siempre fluido» (9 December 2026): the loop draws every frame whatever the system asks. With the animation effects
    // of Windows off, Chrome asks for reduced motion, and the loop ticked once a second: 3 repaints a second against 60
    // on the same machine, so every aircraft and both follow cameras looked frozen. What the system asks, read live
    // (`reducedMotion`), still makes the one-off moves instant (followFrame) and holds the weather loop.
    const motionClock = props.drawsTraffic && props.traffic?.motion ? props.traffic.motion.clock ?? createRenderClock() : null;
    const loop = motionClock ? createFrameLoop({ clock: motionClock }) : null;
    Object.assign(appliedRef.current, { loop, reducedMotion: reducedMotionQuery(), sampledAircraft: null,
      trafficWrittenAt: null, trafficIntervalMs: 0,
      trafficOnScreenAt: null, trafficMoving: false, sampledById: null, sampledFrom: null, trafficViewKey: '',
      fullSampleAt: null, keyframes: createKeyframes() });
    // The chosen aircraft as the last write drew it, its route as the frames last wrote it, and follow mode (PR M6).
    Object.assign(appliedRef.current, { chosen: null, routeFrame: null, follow: { ...FOLLOW_OFF }, followMoving: false,
      followFrameAt: null, followOnScreenAt: null, follow3d: { ...FOLLOW_3D_OFF }, limitsReleased: false });
    const motionState = () => ({ available: true, paused: motionClock.isPaused?.() === true,
      pausedAt: motionClock.pausedAt?.() ?? null, dataAt: latest.current?.traffic?.motion?.dataAt?.() ?? null });
    store.set({ motion: loop ? motionState() : MOTION_OFF });
    // Each frame writes the traffic when its write is due, with the chosen flight's route where it drew its aircraft,
    // and the legend reads it at most once a second.
    const onFrame = tMs => {
      const applied = appliedRef.current;
      if (Number.isFinite(applied.trafficWrittenAt) && tMs - applied.trafficWrittenAt < applied.trafficIntervalMs) {
        // A newly chosen aircraft gets its route at once, where the last write drew it; while the layer animates the
        // traffic (PR M2) its route follows it between the writes too (writeFrameRoute keeps its own pace).
        if (applied.chosen && (applied.routeFrame?.id !== applied.chosen.id
          || applied.aircraft3d?.animating?.() === true)) writeFrameRoute(tMs);
        return;
      }
      writeTraffic(tMs);
      writeFrameRoute(tMs);
      if (Number.isFinite(applied.trafficOnScreenAt) && tMs - applied.trafficOnScreenAt < MOVING_ON_SCREEN_MS) return;
      applied.trafficOnScreenAt = tMs;
      const current = engineRef.current;
      updateTrafficOnScreen(current?.getVisibleBounds(latest.current.padding) ?? null, current?.getCamera()?.zoom,
        store.get().thresholds);
    };
    // The traffic keeps the frames going while something moves around the area in sight at its last write (CN-18): a
    // frame between two writes asks nothing of the motion store.
    const stopFrames = loop?.subscribe(onFrame, {
      isAnimating: () => Boolean(latest.current?.traffic?.motion) && appliedRef.current.trafficMoving === true,
    });
    // Follow mode after the traffic in every frame, so the camera frames the aircraft where that frame drew it.
    const stopFollowFrames = loop?.subscribe(followFrame, { isAnimating: followAnimating });
    // PR M2: while an aircraft the 3D layer animates moves, one repaint per frame (the layer interpolates its keyframes
    // at the loop's instant); when nothing moves the map rests.
    const animationMoving = tMs => appliedRef.current.aircraft3d?.animationMoving?.(tMs) === true;
    const stopAnimationFrames = loop?.subscribe(tMs => {
      if (animationMoving(tMs)) engineRef.current?.map?.triggerRepaint?.();
    }, { isAnimating: animationMoving });
    // PR M2: what the map draws, read back when it settles; while the traffic moves at most once a second, the last
    // settle read when its second is up.
    let idleOnScreenAt = null;
    let idleTimer = null;
    const clockMs = () => globalThis.performance?.now?.() ?? Date.now();
    const readIdleOnScreen = () => {
      idleTimer = null;
      idleOnScreenAt = clockMs();
      updateOnScreen();
    };
    const idleOnScreen = () => {
      const waitMs = idleOnScreenAt === null ? 0 : IDLE_ON_SCREEN_MS - (clockMs() - idleOnScreenAt);
      if (appliedRef.current.trafficMoving !== true || waitMs <= 0) {
        if (idleTimer !== null) clearTimeout(idleTimer);
        readIdleOnScreen();
        return;
      }
      idleTimer ??= setTimeout(readIdleOnScreen, waitMs);
    };
    const stopClock = motionClock?.subscribe?.(() => store.set({ motion: motionState() }));
    // The weather of this engine (PR M8): the wind written, the tiles each satellite image is pinned to, and the credit
    // shown (the key of the attribution it starts with), and the words it was given (TRA-09); and whether its overlay
    // is in the map (CLIMA-OPCIONAL: only while a weather key is on).
    const weatherShown = props.drawsWeather === true && props.weatherOn === true;
    Object.assign(appliedRef.current, { drawsWeather: props.drawsWeather, wind: null, rasterTiles: {},
      credit: attributionKeyOf('', '', props.creditsLabel), localeKey: JSON.stringify(props.locale), weatherShown });
    // The regional weather of this engine (lane M7): what it was given, and its frame loop (started below).
    Object.assign(appliedRef.current, { regional: props.drawsRegional ? createRegionalApplied() : null,
      regionalLoop: null });
    focusRef.current = null;
    pendingViewRef.current = null;
    framedRef.current = null;
    // The camera of the map this one replaces after a theme change (OccMap), else the URL view, else the camera the
    // page kept, else the default view.
    const kept = props.resumeCameraRef?.current;
    const resume = kept && kept.theme !== props.theme && kept.camera ? kept.camera : null;
    // SEG-08: the «Seguir en 3D» of the map this one replaces, taken up once it can follow again (below).
    appliedRef.current.resumeFollow3d = kept && kept.theme !== props.theme ? kept.follow3d ?? null : null;
    if (props.resumeCameraRef) props.resumeCameraRef.current = null;
    const initialView = resume ? null : props.urlView ?? (props.initialCamera ? null : props.defaultView);
    const initialTerminal = props.urlView ? props.urlTerminal : null;
    const angles = cameraAngles(initialView ?? props.defaultView, props.pitchMode, { wide: props.regional3d });
    // A view starts over its target, so a map that has no size yet waits there and not at MapLibre's [0, 0].
    const start = initialView === null
      ? { ...angles, ...(resume ?? props.initialCamera) }
      : { ...angles, center: targetCenter(targetFor(props.targets, initialView, initialTerminal)) ?? undefined };

    // The airfield goes before the references: they share the airfield slot, and the mark of PUJ stays above the
    // pavement.
    const weather = props.drawsWeather ? weatherOverlay({ regional: props.drawsRegional }) : null;
    const overlays = [
      selectionOverlay(),
      ...(props.layout ? [airfieldOverlay({ structures: props.drawsStructures === true })] : []),
      // The globe (M8): the world from afar (Blue or Black Marble of NASA GIBS), under the night of the references.
      ...(props.hasWorld ? [worldBaseOverlay({ theme: props.theme })] : []),
      // The region's airports with the traffic they are context for (owner request of 2026-11-15), and on the globe the
      // world's, the Dominican ones emphasised (M8).
      referenceOverlay({ airports: props.drawsTraffic, theme: props.theme, world: props.hasWorld }),
      ...(props.drawsStands ? [standOverlay({ labels: props.standLabels, theme: props.theme })] : []),
      ...(props.drawsFlights ? [flightOverlay()] : []),
      ...(props.drawsTraffic ? [trafficOverlay({ theme: props.theme, world: props.hasWorld })] : []),
      // The weather (PR M8): the satellite images under the references, the wind over the stands.
      ...(weather ? [weather] : []),
      ...props.overlays,
    ];
    // The keys of the layers menu this style has layers for (PR M5).
    const styleLayers = { layers: overlays.flatMap(overlay => overlay.layers ?? []) };
    store.set({ layerKeys: availableLayerKeys(styleLayers), layerCeilings: layerKeyCeilings(styleLayers) });
    // A loop frame whose tiles failed (hotfix of 2026-11-28, step 2): marked at the tiles this engine pinned it to, so
    // the loop skips it; an error of any other source is the engine's to log.
    const pinnedLoopFrame = sourceId => {
      const pinned = appliedRef.current.regional?.tiles;
      return isLoopFrameSource(sourceId) && typeof pinned?.[sourceId] === 'string' ? pinned : null;
    };
    const markLoopFrame = sourceId => {
      const pinned = pinnedLoopFrame(sourceId);
      if (pinned === null) return false;
      setLoopMissing(marks => markLoopFrameMissing(marks, pinned, sourceId));
      return true;
    };
    // A skipped loop frame whose tiles load again (HOTFIX-GOES-2: a pan, a context restore, the loop's retry) is shown
    // again, without a new read of GIBS's domain.
    const unmarkLoopFrame = sourceId => setLoopMissing(marks => unmarkLoopFrameMissing(marks, sourceId));
    // An error event of a loop frame's tile (HOTFIX-GOES-2) is handled, not logged, and marks nothing by itself: MapLibre
    // leaves that tile `errored`, so the loop's tick counts it and skips the frame only when most of its tiles failed.
    const loopFrameError = sourceId => pinnedLoopFrame(sourceId) !== null;
    const engine = createMapEngine({
      maplibre,
      host: hostRef.current,
      style: buildOccStyle({
        basemap: props.basemap, overlays, theme: props.theme, projection: props.projection,
        globeBlend: globeBlendRef.current ?? GLOBE_BLEND_ZOOMS,
      }),
      camera: start,
      interactive: props.interactive,
      attribution: buildAttribution([], { aircraftDataLabel: props.aircraftDataLabel, creditsLabel: props.creditsLabel }),
      imageResolver: createImageResolver({ theme: props.theme }),
      mapOptions: { ...props.mapOptions, locale: props.locale },
      onStatus: handleStatus,
      onCamera: handleCamera,
      // What the map draws is final once it settles: the legend reads it again then, at most once a second while the
      // traffic moves (IDLE_ON_SCREEN_MS), with one read after the last.
      onIdle: () => {
        idleOnScreen();
        markSettled(rootRef.current, true);
      },
      onRender: () => {
        const at = globalThis.performance?.now() ?? Date.now();
        frameMeter.frame(at);
        for (const listener of renderListenersRef.current) listener(at);
      },
      // The control column is measured again too (MON-14), and the framed view framed in the new canvas (TRB-03).
      onResize: () => {
        const next = railReserveOf(rootRef.current);
        setRail(current => (sameRail(current, next) ? current : next));
        refit();
      },
      onClick: event => handleClick(with3dHit(event)),
      onDoubleClick: event => handleDoubleClick(with3dHit(event)),
      onPointerMove: event => handlePointer(with3dHit(event)),
      onUserGesture: handleGesture,
      onSourceError: ({ sourceId }) => loopFrameError(sourceId),
      // The weather overlay (CLIMA-OPCIONAL) is in the map only while a weather key is on.
      optional: weather ? { weather: { sources: Object.keys(weather.sources), layers: weather.layers.map(layer => layer.id),
        shown: weatherShown } } : undefined,
    });
    engineRef.current = engine;
    // The clock of this engine's sun, which tints its sky (syncSky) and lights its 3D aircraft: the motion's render
    // clock, else the map lab's fixed instant (`frozenAt`, as the engine starts), else the server's time. D14
    // (13 December 2026): `latest.current` carried `frozenAt` only as `regionalFrozenAt`, so a map without the motion's
    // clock (the lab's night ramp, with its stands alone) followed the server's time whatever instant the lab fixed.
    const sunClock = motionClock ?? createRenderClock({ frozenAt: Number.isFinite(props.frozenAt) ? props.frozenAt : null });
    // The 3D aircraft of this engine (PR M7): fed by the writes of its traffic on its one frame loop, lit by the sun at
    // the instant of `sunClock`, re-created with the engine for another theme.
    const aircraft3d = props.drawsTraffic || props.drawsStands ? createAircraft3dController({
      engine,
      originLngLat: props.layout?.meta?.arp ?? PUJ_ARP,
      fieldElevationM: (props.layout?.meta?.elevationFt ?? 0) * METRES_PER_FOOT,
      theme: props.theme,
      getNow: () => sunClock.now(),
      governor: props.aircraft3dOptions?.governor !== false,
      liveries: props.aircraft3dOptions?.liveries === true,
      // PR M2: the traffic animated by the layer at the loop's instant, for what is in or around the area in sight.
      animate: loop !== null && props.aircraft3dOptions?.animate !== false,
      frameTime: () => loop?.now() ?? sunClock.now(),
      // «Siempre fluido» (9 December 2026): the loop draws every frame whatever the system asks, so the watchdog of
      // «Seguir en 3D» hears the frames under reduced motion too (it heard the long tasks alone while the loop ticked
      // once a second).
      reducedMotion: () => false,
      // ANTICONGELAMIENTO-3D (2026-11-29): while «Seguir en 3D» orbits at 72°, the area in sight MapLibre answers left
      // out every other aircraft, so the frames drew only the followed one; the traffic round it counts as in sight
      // here too, as it does for the samples and the keyframes (SEG-02: trafficZone).
      frameZone: () => trafficZone(engine, latest.current?.padding, followed3d(appliedRef.current)),
      onChange: () => {
        if (appliedRef.current.aircraft3d !== aircraft3d) return;
        store.set({ view3d: aircraft3d.state() });
        writeTraffic();
      },
    }) : null;
    Object.assign(appliedRef.current, { aircraft3d, reached3d: null, animates3d: undefined,
      sky: { now: () => sunClock.now(), at: props.layout?.meta?.arp ?? PUJ_ARP } });
    // The board's filter (M8) as the last engine had it dims the new one's animated aircraft too.
    aircraft3d?.setOutside?.(appliedRef.current.outsideIds ?? null);
    aircraft3d?.setEnabled(props.pitchMode === '3d');
    syncSky(engine, appliedRef.current, props.theme);
    if (props.layout) engine.setData(AIRFIELD_SOURCE, airfieldFeatures(props.layout));
    if (props.layout && props.drawsStructures) engine.setData(AIRFIELD_STRUCTURES_SOURCE, airportStructures(props.layout));
    engine.setInsets(props.panelInsets, props.padding);
    refit();
    lastViewRef.current = props.urlView === null ? null : viewKey(props.urlView, props.urlTerminal);
    if (initialView === null) handleCamera(engine.getCamera(), { byUser: false });
    else applyView(initialView, { terminal: initialTerminal, animate: false });
    if (props.placing) engine.setCursor('crosshair');
    // The loop of the regional frames (lane M7): held on the latest frame under reduced motion or a frozen clock; it runs
    // only while the weather overlay is in the map (CLIMA-OPCIONAL), so it starts again when a weather key comes on.
    const startLoop = () => startRegionalLoop(engine, {
      getDrawing: () => latest.current?.regional ?? null,
      isStill: () => Number.isFinite(latest.current?.frozenAt) || reducedMotionQuery()?.matches === true,
      onFrameFailed: markLoopFrame,
      onFrameRecovered: unmarkLoopFrame,
    });
    appliedRef.current.startRegionalLoop = props.drawsRegional ? startLoop : null;
    appliedRef.current.regionalLoop = props.drawsRegional && weatherShown ? startLoop() : null;

    return () => {
      appliedRef.current.regionalLoop?.stop();
      appliedRef.current.regionalLoop = null;
      appliedRef.current.startRegionalLoop = null;
      if (pointer.frame) cancelFrame(pointer.frame);
      pointer.frame = 0;
      pointer.event = null;
      stopFrames?.();
      stopFollowFrames?.();
      stopAnimationFrames?.();
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = null;
      // «Seguir en 3D» (CN-30) does not outlive its engine (a theme change re-creates the map); SEG-08: the map re-created
      // for another theme takes it up again where it was (its orbit, its view, the camera it returns to).
      appliedRef.current.lastFollow3dSaved = null;
      const f3 = appliedRef.current.follow3d;
      const follow3dKept = f3?.on && f3.orbit
        ? { key: latest.current?.selectionKey ?? '', orbit: f3.orbit, saved: f3.saved ?? null } : null;
      if (appliedRef.current.follow3d?.on) {
        appliedRef.current.follow3d = { ...FOLLOW_3D_OFF };
        setFollow3dUi(null);
      }
      stopClock?.();
      loop?.dispose();
      if (appliedRef.current.loop === loop) appliedRef.current.loop = null;
      // Read before teardown: a map re-created for another theme opens where this one was.
      const resumeRef = latest.current?.resumeCameraRef;
      if (resumeRef) {
        resumeRef.current = { theme: latest.current.theme, camera: engine.getCamera(), follow3d: follow3dKept };
      }
      // The 3D layer goes with its renderer before the map (PR M7).
      aircraft3d?.dispose();
      if (appliedRef.current.aircraft3d === aircraft3d) appliedRef.current.aircraft3d = null;
      engine.destroy();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [store, applyView, handleCamera, handleClick, handleDoubleClick, handlePointer, handleStatus, refit, updateOnScreen,
    writeTraffic, updateTrafficOnScreen, writeFrameRoute, followFrame, followAnimating, handleGesture, with3dHit,
    frameMeter]);

  // The URL view: fly only when it differs from the last view applied, so a view this map asked for flies once.
  useEffect(() => {
    if (urlView === null) {
      lastViewRef.current = null;
      return;
    }
    const key = viewKey(urlView, urlTerminal);
    if (key === lastViewRef.current) return;
    lastViewRef.current = key;
    // A view another part of the screen asked for takes the camera from follow mode (PR M6).
    stopFollowing({ notice: true });
    applyView(urlView, { terminal: urlTerminal });
  }, [urlView, urlTerminal, applyView, stopFollowing]);

  // The control column (MON-14): measured at start and whenever the engine's state changes (it goes when the map cannot
  // draw), and again on every resize of the map (onResize).
  const railEngineStatus = snapshot.engineStatus;
  useLayoutEffect(() => {
    const next = railReserveOf(rootRef.current);
    setRail(current => (sameRail(current, next) ? current : next));
  }, [railEngineStatus]);

  // The insets: camera padding and control positions, new fits and thresholds, and what is left on screen; follow mode
  // frames its aircraft in the new room.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || applied.padding === padding) return;
    // Review of 1 December 2026: a stand the person moved out of sight (a drag to another apron) stays out of sight
    // when a panel folds, the window resizes or the inspector grows; only one in sight in the old room is kept.
    const wasInSight = chosenStandInSight(applied.padding);
    applied.padding = padding;
    // QA of 2026-11-29 (POS-ENCUADRE): a move of the code still on its way (a stand chosen in the search or the list,
    // whose inspector makes this new room) is stopped by the new padding; it flies on to the same place in the new
    // room, clear of the panel. Not a view's (framedRef: framed again below) nor follow mode's.
    const flying = framedRef.current === null && !applied.follow?.on && engine.isMoving?.() && !engine.isInteracting()
      ? motionRef.current : null;
    engine.setInsets(latest.current.panelInsets, padding);
    // A window resized in one step measures the panels before MapLibre resizes its canvas (TRB-02): the map takes its
    // new size first, and its resize refits (onResize); else the fits follow the new room here.
    if (!engine.syncSize()) refit();
    if (flying) moveCamera({ ...flying, padding });
    else if (wasInSight && framedRef.current === null && !applied.follow?.on && !engine.isInteracting()) keepStandInSight();
    updateOnScreen();
    if (applied.follow?.on) {
      applied.follow.converged = false;
      applied.loop?.wake();
    }
  }, [padding, refit, updateOnScreen, moveCamera, keepStandInSight, chosenStandInSight]);

  // New stands may change what frames the views and what is on screen.
  useEffect(() => {
    refit();
  }, [targets, refit]);

  // New stands or flights may change what is on screen: a flight that moves in or out of sight changes the legend, and
  // a stand's tooltip says what the stand says now.
  useEffect(() => {
    updateOnScreen();
    refreshStandTooltip();
  }, [attached, standFeatures, flights, updateOnScreen, refreshStandTooltip]);

  // The drawn stands: one setData per source when the map starts, then one updateData per source with only the
  // features that changed (a board refresh, a minute's countdowns), never a new map. A re-read of the same positions
  // writes nothing.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.drawsStands || applied.standFeatures === standFeatures) return;
    const previous = applied.standFeatures;
    applied.standFeatures = standFeatures;
    if (previous === null) {
      for (const name of STAND_FEATURE_COLLECTIONS) engine.setData(STAND_SOURCES[name], standFeatures[name]);
      markSettled(rootRef.current, false);
      return;
    }
    const diff = diffStandFeatures(previous, standFeatures);
    if (diff !== null) markSettled(rootRef.current, false);
    for (const name of STAND_FEATURE_COLLECTIONS) {
      if (!diff?.[name]) continue;
      engine.updateData(STAND_SOURCES[name], diff[name]).catch(error => {
        console.error('An OCC map could not update its stands.', error);
      });
    }
  }, [standFeatures]);

  // The flights: one setData when what they draw changes, never a new map. A re-read of the same flights in new
  // objects writes nothing.

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !appliedRef.current.drawsFlights) return;
    const data = toFlightFeatures(flights);
    const key = JSON.stringify(data.features);
    if (appliedRef.current.flights === key) return;
    appliedRef.current.flights = key;
    engine.setData(FLIGHT_SOURCE, data);
    markSettled(rootRef.current, false);
  }, [flights]);

  // The references (PR M8): one setData of their source when the map starts; one of the OurAirports source then, and
  // again only when the runway in use, the counterparts or the language change what it draws; the night shade once a
  // minute. Never a new map.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || applied.references === referenceData) return;
    applied.references = referenceData;
    engine.setData(REFERENCE_SOURCE, referenceData);
    markSettled(rootRef.current, false);
  }, [referenceData]);
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || applied.ourAirports === ourAirportsData) return;
    applied.ourAirports = ourAirportsData;
    engine.setData(OURAIRPORTS_SOURCE, ourAirportsData);
    markSettled(rootRef.current, false);
  }, [ourAirportsData]);
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || applied.night === nightData) return;
    applied.night = nightData;
    engine.setData(NIGHT_SOURCE, nightData);
    markSettled(rootRef.current, false);
  }, [nightData]);

  // The weather overlay in or out of the map (CLIMA-OPCIONAL): in with the first weather key turned on, with nothing
  // written yet (the wind, the images and the regional weather are written again just after, `weatherEpoch`) and the
  // regional loop started; out with the last one turned off, the loop stopped.
  const [weatherEpoch, setWeatherEpoch] = useState(0);
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.drawsWeather || applied.weatherShown === weatherOn) return;
    applied.weatherShown = weatherOn;
    engine.setOptionalShown('weather', weatherOn);
    applied.regionalLoop?.stop();
    applied.regionalLoop = null;
    if (weatherOn) {
      Object.assign(applied, { wind: null, rasterTiles: {} });
      if (applied.regional) applied.regional = createRegionalApplied();
      applied.regionalLoop = applied.startRegionalLoop?.() ?? null;
      setWeatherEpoch(epoch => epoch + 1);
    }
    markSettled(rootRef.current, false);
  }, [weatherOn]);

  // The weather (PR M8): the wind, one setData when what it draws changes (a new METAR, the runway in use, the language,
  // a METAR that ages), never on a read that brings the same; its tooltip follows.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.drawsWeather || !applied.weatherShown) return;
    const key = JSON.stringify(windData.features);
    if (applied.wind === key) return;
    applied.wind = key;
    engine.setData(WIND_SOURCE, windData);
    markSettled(rootRef.current, false);
    refreshWindTooltip();
  }, [windData, refreshWindTooltip, weatherEpoch]);
  // Each satellite image pinned to the time GIBS reports, once per image and before the layers menu shows it (this
  // effect runs before the menu's); the legend follows.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.drawsWeather || !applied.weatherShown) return;
    for (const key of SATELLITE_KEYS) {
      const tiles = imagery[key].status === 'ready' ? satelliteTiles(key, imagery[key]) : null;
      if (tiles === null || applied.rasterTiles[key] === tiles[0]) continue;
      applied.rasterTiles[key] = tiles[0];
      engine.setRasterTiles(SATELLITE_SOURCES[key], tiles);
      markSettled(rootRef.current, false);
    }
    updateOnScreen();
  }, [imagery, updateOnScreen, weatherEpoch]);
  // The regional weather (lane M7): the stations and the SIGMETs when their features change, each frame source pinned
  // once, the loop's band; then its frame loop writes the opacities again and the legend follows.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.regional || regional === null || !applied.weatherShown) return;
    if (applyRegionalDrawing(engine, applied.regional, regional)) markSettled(rootRef.current, false);
    applied.regionalLoop?.rewrite();
    updateOnScreen();
  }, [regional, updateOnScreen, weatherEpoch]);

  // The traffic (PR M5): the aircraft, again whenever the selection, the shown groups or the language change what
  // they draw, then what is on screen. A read that moved nothing writes nothing. With motion (PR M6) the write is at
  // the render clock's now, the loop wakes (it runs on while something moves), and the motion says how new its data is.
  useEffect(() => {
    writeTraffic();
    updateOnScreen();
    const applied = appliedRef.current;
    if (!applied.loop) return;
    applied.loop.wake();
    const dataAt = latest.current?.traffic?.motion?.dataAt?.() ?? null;
    const motion = store.get().motion;
    if (motion.dataAt !== dataAt) store.set({ motion: { ...motion, dataAt } });
  }, [trafficAircraft, selection, trafficGroupsKey, language, writeTraffic, updateOnScreen, store]);

  // A stand that turns occupied or lets its aircraft go changes whose symbol gives way to a footprint (PR M6): the traffic
  // is written again with the stands, which a re-read of the same stands leaves as it is.
  useEffect(() => {
    const applied = appliedRef.current;
    // The stands' aircraft are 3D models too (PR M7), on a map with or without traffic.
    if (applied.drawsStands && (applied.drawsTraffic || applied.aircraft3d)) writeTraffic();
  }, [attached, writeTraffic]);

  // The trails and the chosen flight's route: one setData when what they draw changes. A new route from the props is
  // the frames' to follow from their next frame on (PR M6), and written where the last write drew the aircraft when they
  // can (10 December 2026).
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || !applied.drawsTraffic) return;
    for (const [sourceId, slot, data] of [[TRAILS_SOURCE, 'trails', shownTrails], [ROUTE_SOURCE, 'route', trafficRoute]]) {
      const collection = data ?? EMPTY_COLLECTION;
      // PR M2: compared feature by feature, never by a JSON string of every trail on each read.
      const features = collection.features ?? EMPTY;
      if (applied[slot] !== null && sameData(applied[slot], features)) {
        // 10 December 2026: the same trails, with the newest points of their parts for the next tips (writeTrailTips).
        if (slot === 'trails') applied.trails = features;
        continue;
      }
      applied[slot] = features;
      if (slot === 'trails') {
        // 10 December 2026: cut again where the last write drew each aircraft (writeTrailTips), never ahead of it.
        applied.trailTips = trailTips(collection, applied.sampledAircraft ?? EMPTY);
        applied.trailsWritten = withTrailTips(collection, applied.trailTips);
        engine.setData(sourceId, applied.trailsWritten);
        continue;
      }
      if (slot === 'route') {
        applied.routeFrame = null;
        // 10 December 2026 («Reproducción exacta del tráfico real»): while the frames write the chosen flight's route
        // where they draw its aircraft (writeFrameRoute), a new route from the props is written at once where the last
        // write drew it, never with the read's own split: that is where the situation has the aircraft, its newest fix,
        // which a real aircraft played back a few seconds late has not reached (the lab measured its trail some 34 m
        // ahead of it for a frame at every read, map-lab.playback.spec.mjs).
        if (Number.isFinite(applied.trafficWrittenAt) && writeFrameRoute(applied.trafficWrittenAt)) continue;
        applied.routeWritten = collection;
      }
      engine.setData(sourceId, collection);
    }
    updateOnScreen();
  }, [shownTrails, trafficRoute, updateOnScreen, writeFrameRoute]);

  // Follow mode (PR M6) engages when the URL asks for it on a map that can follow, again for each new selection, and
  // ends when the URL lets it go. The selection's key is what is followed: a flight imported or linked under 3-N07 keeps
  // its selection, and so its camera.
  useEffect(() => {
    const applied = appliedRef.current;
    const state = applied.follow;
    if (!state) return;
    // D11: the selection the map handed over to when the followed flight lost its aircraft is that same aircraft, under
    // the page's id for it (Monitoreo de vuelos chooses a flight by its leg): the follow goes on with its camera, no new
    // engage, and the notice that says so stays. Review of D11: the 2D framing keeps its zoom and tilt too (the new id
    // may have no stand or threshold to frame with, nor a phase), so only the centre goes on after the aircraft.
    const handoff = applied.followHandoff;
    const handedOver = state.on && handoff != null && state.key === handoff.from
      && handoffLanded(handoff, latest.current?.selection, applied.sampledAircraft ?? latest.current?.traffic?.aircraft);
    if (!followingNow) {
      // SEG-04: a follow just written (a double click's 3D) is not ended by the URL of a render before it lands.
      if (latest.current?.followWritten === true) return;
      // Review of D11: a page may end the follow as it takes the aircraft (Monitoreo de vuelos clears the flight, and
      // `follow` with it, before it selects an address). The follow this handoff keeps is written again, from the URL
      // the page has just written, and goes on below.
      if (!handedOver) {
        Object.assign(state, { on: false, engage: false, transition: false });
        endFollow3d({ restore: false });
        holdCamera({ back: true });
        return;
      }
      writeFollow(true);
    }
    if (state.on && state.key === selectionKey) return;
    if (handedOver) {
      Object.assign(state, { key: selectionKey, converged: false });
      if (applied.follow3d?.on !== true) Object.assign(state, { zoomFrozen: true, pitchFrozen: true });
      // Round 2: said once the page has taken it, once per pair of ids in this follow.
      if (!applied.followNoticed?.has(handoff.pair)) {
        applied.followNoticed = new Set([...(applied.followNoticed ?? []), handoff.pair]);
        setFollowNotice(handoff.notice);
      }
      writeTraffic(null, { hold: true });
      applied.loop?.wake();
      return;
    }
    applied.followNoticed = null;
    // The view the map shows as following begins (TRA-01): framed, or the one its zoom shows, among those it offers.
    if (!state.on) {
      const offered = latest.current?.views ?? VIEW_NAMES;
      const framed = framedRef.current;
      const shown = store.get().activeView;
      const view = framed && offered.includes(framed.view) ? framed.view
        : offered.includes(shown) ? shown : latest.current?.defaultView ?? null;
      applied.viewBeforeFollow = view === null ? null
        : { view, terminal: framed?.view === view ? framed.terminal ?? null : null };
    }
    framedRef.current = null;
    Object.assign(state, { ...FOLLOW_OFF, on: true, key: selectionKey, engage: true, converged: false });
    setFollowNotice(null);
    // R4-SEGUIR: a write now, so an aircraft the motion no longer draws (stale) is held where it was last seen and the
    // first frame has it to frame, whatever moves or not in the traffic.
    writeTraffic(null, { hold: true });
    applied.loop?.wake();
  }, [followingNow, selectionKey, endFollow3d, holdCamera, store, writeTraffic, writeFollow]);

  // A selection that no longer names an aircraft (cleared, or a stand chosen) leaves nothing to follow.
  const lastSelectionRef = useRef(undefined);
  useEffect(() => {
    const previous = lastSelectionRef.current;
    lastSelectionRef.current = selectionKey;
    if (previous === undefined || previous === selectionKey) return;
    // D11: a selection handed over to the followed aircraft under its new id keeps «Seguir en 3D» as it is.
    const applied = appliedRef.current;
    const handoff = applied.followHandoff;
    dropHandoff();
    if (handoff?.from === previous && handoffLanded(handoff, latest.current?.selection,
      applied.sampledAircraft ?? latest.current?.traffic?.aircraft)) return;
    // Another aircraft chosen ends «Seguir en 3D» (CN-30): the camera flies back and nothing is followed. SEG-04: unless a
    // double click hands the 3D over to it (pendingFollow3dRef): A's 3D ends, the follow stays, and B's starts below.
    if (appliedRef.current.follow3d?.on) {
      const pending = pendingFollow3dRef.current;
      if (pending?.handoff && pending.id === followedId) {
        endFollow3d({ restore: true });
        return;
      }
      stopFollowing({ notice: false, restore: true });
      return;
    }
    const kind = latest.current?.selection?.kind ?? null;
    if (kind !== 'flight' && kind !== 'aircraft') writeFollow(false);
  }, [selectionKey, followedId, endFollow3d, stopFollowing, writeFollow, dropHandoff]);

  // «Dejaste de seguir a …» stays a few seconds.
  useEffect(() => {
    if (followNotice === null) return undefined;
    const timer = setTimeout(() => setFollowNotice(null), FOLLOW_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [followNotice]);

  // D and the dock's 2D/3D control (PR M7, contracts 2.2 and 2.3): the page's onPitchModeChange when the page sets the
  // mode, else the browser's choice, remembered. «Volver a 3D» after the governor paused the 3D.
  const toggle3d = useCallback(() => {
    const { pitchModeProp: controlled, onPitchModeChange: change, pitchMode: mode } = latest.current ?? {};
    const next = mode === '3d' ? '2d' : '3d';
    if (controlled !== undefined) {
      change?.(next);
      return;
    }
    writeMode3d(layerStorage(), next === '3d');
    setStored3d(next === '3d');
  }, []);
  const resume3d = useCallback(() => appliedRef.current.aircraft3d?.resume(), []);
  // ANTICONGELAMIENTO-3D: «Restaurar», the full quality of «Seguir en 3D» back after the watchdog lowered it.
  const restoreQuality3d = useCallback(() => appliedRef.current.aircraft3d?.restoreQuality?.(), []);
  const view3dState = snapshot.view3d;
  const view3d = useMemo(() => Object.freeze({
    available: toggles3d && snapshot.engineStatus !== 'unavailable', on: pitchMode === '3d', toggle: toggle3d,
    status: view3dState.status, notice: view3dState.notice, resume: resume3d,
    // CN-30: the followed aircraft's own 3D («Seguir en 3D»): off, loading, ready or failed.
    follow: view3dState.follow ?? 'off',
    // ANTICONGELAMIENTO-3D: whether the watchdog holds «Seguir en 3D» lower than its GPU profile, and «Restaurar».
    qualityReduced: view3dState.quality?.reduced === true, restoreQuality: restoreQuality3d,
    // M9 with PR M5: whether the 3D aircraft wear their airlines' liveries (aircraft3d={{ liveries }}), for the legend.
    liveries: aircraft3dOptions?.liveries === true,
  }), [toggles3d, snapshot.engineStatus, pitchMode, toggle3d, view3dState, resume3d, restoreQuality3d,
    aircraft3dOptions?.liveries]);
  useLayoutEffect(() => {
    latest.current.view3d = view3d;
  });

  // S and the follow buttons: on while a drawn aircraft is chosen, off whenever it is on.
  const toggleFollow = useCallback(() => {
    const info = latest.current?.followInfo;
    if (!info?.available) return;
    if (info.following) stopFollowing({ notice: false, back: true });
    else if (info.canFollow) writeFollow(true);
  }, [stopFollowing, writeFollow]);
  // «Seguir en 3D» (CN-30): starts on the chosen aircraft the map draws (following it, in the URL too), with the camera
  // of «Persecución» flown in from where it was, the 3D aircraft on for it whatever the 2D/3D choice, and MapLibre's own
  // gestures handed to the orbit; «Dejar de seguir», Esc or another aircraft chosen end it and fly the camera back.
  // `view` (M4) is the view it starts in: «Persecución» unless it names another (the double click: «Muy cerca»).
  // `handoff` says it takes over from a 3D that ended for it (a double click waiting for its selection).
  const startFollow3d = useCallback((view, { handoff = false, kept = null } = {}) => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    const info = latest.current?.followInfo;
    if (!engine?.map || !applied.follow3d || applied.follow3d.on || !(info?.canFollow || info?.following)) return;
    const camera = engine.getCamera();
    if (!camera) return;
    // R4-SEGUIR: the chosen aircraft, held where it was last seen when the motion no longer draws it (a stale one); never
    // a panel «Seguimiento en 3D de —» over a camera that does not move: without it nothing starts.
    if (!applied.chosen) writeTraffic(null, { hold: true });
    if (!applied.chosen) return;
    // A click handler passes its event: only a view's name is one.
    const start = typeof view === 'string' && Object.hasOwn(ORBIT_VIEWS, view) ? view : 'chase';
    // Taking over from a 3D still flying back (or one that ended for it), it keeps that one's camera to return to; the
    // entry flies from where the camera is now.
    const last = applied.lastFollow3dSaved;
    applied.lastFollow3dSaved = null;
    const resumed = last && (handoff || performance.now() - last.at < FOLLOW_3D_RESTORE_MS) ? last.saved : null;
    // SEG-08: a 3D kept across a theme change (`kept`) goes on with its orbit, its camera to return to and no fly-in.
    const orbit = kept?.orbit ?? orbitFor(start, { item: applied.chosen, engine,
      trackDeg: applied.chosen?.trackDeg ?? camera.bearing ?? 0 });
    applied.follow3d = {
      ...FOLLOW_3D_OFF, on: true, saved: kept?.saved ?? resumed ?? camera,
      entry: kept || flyInTooFar(camera, applied.chosen) ? null : { from: camera, startMs: null }, orbit, subjectAt: null,
      // SEG-03: the orbit's padding starts at the stage insets, so the room for the panel eases in.
      padding: latest.current.padding ?? null,
    };
    // SEG-04: the 3D follows through follow mode, so follow mode is on for what is chosen now, whatever the URL said in
    // the meantime (another aircraft's 3D that ended a moment ago turned it off).
    const key = latest.current.selectionKey ?? '';
    if (applied.follow && !(applied.follow.on && applied.follow.key === key)) {
      Object.assign(applied.follow, { ...FOLLOW_OFF, on: true, key, engage: false, converged: true });
    }
    engine.setOrbitMode(true);
    syncSky(engine, applied, latest.current.theme);
    writeFollow(true);
    setFollowNotice(null);
    // R4-SEGUIR: the panel opens with the followed aircraft (its flight in the title), not with «—» until a frame.
    followSubject.set(Object.freeze({ item: applied.chosen, atMs: applied.loop?.now?.() ?? null, orbit }));
    setFollow3dUi({ view: orbit.view ?? start, auto: orbit.auto === true });
    applied.loop?.wake();
  }, [writeFollow, writeTraffic, followSubject]);
  const stopFollow3d = useCallback(() => {
    stopFollowing({ notice: false, restore: true });
  }, [stopFollowing]);
  // M4: «Seguir en 3D» on an aircraft that may not be chosen yet (a double click, a stand's inspector): `target` is the
  // selection a click on it makes. Chosen and drawn, it starts now; else the map chooses it (onSelect) and starts once
  // the selection names it (pendingFollow3dRef). Answers whether the map takes it: false for something it cannot follow.
  // `view` is the view it starts in (the double click: «Muy cerca»).
  const startFollow3dOn = useCallback((target, { view = 'chase' } = {}) => {
    const props = latest.current;
    if (!props?.followInfo?.available || !target || target.id == null) return false;
    const id = selectedAircraftId(props.traffic?.aircraft ?? EMPTY, target);
    if (id === null) return false;
    const current = props.selection;
    const currentId = current?.kind === 'flight' || current?.kind === 'aircraft'
      ? selectedAircraftId(props.traffic?.aircraft ?? EMPTY, current) : null;
    if (currentId === id) {
      pendingFollow3dRef.current = null;
      if (!appliedRef.current.follow3d?.on) startFollow3d(view);
      return true;
    }
    pendingFollow3dRef.current = { id, view, from: current ? `${current.kind}:${current.id}` : '',
      handoff: appliedRef.current.follow3d?.on === true };
    props.onSelect?.({ kind: target.kind, id: String(target.id) });
    return true;
  }, [startFollow3d]);
  const parkedAt = useCallback(code => parkedTargets.get(mapStandCode(code)) ?? null, [parkedTargets]);
  // A change of the orbit from the panel or a gesture: `change(orbit)` gives the next one.
  const changeOrbit = useCallback(change => {
    const applied = appliedRef.current;
    const f3 = applied.follow3d;
    if (!f3?.on || !f3.orbit) return;
    let next = change(f3.orbit);
    // SEG-01: a tilt (a step, a drag) from under the floor of the air starts where the camera is (liftedToFloor); a new
    // view, a turn or a zoom keeps the orbit's own tilt. The changes are pure.
    const lifted = liftedToFloor(f3);
    if (lifted !== f3.orbit && next.view === f3.orbit.view && next.pitch !== f3.orbit.pitch) next = change(lifted);
    if (next === f3.orbit) return;
    f3.orbit = next;
    setFollow3dUi(ui => (ui && (ui.view !== next.view || ui.auto !== next.auto) ? { view: next.view, auto: next.auto } : ui));
    applied.loop?.wake();
  }, []);
  // SEG-03, MON-01 (QA-SEGUIR3D, 2026-11-29): where the open panel of «Seguir en 3D» sits (ui/Follow3dPanel.jsx reports
  // it, `{ fromRight, fromBottom, width, height }` in px from the map's right and bottom edges, `folded` when only its
  // header stays (MON-07, 2026-12-01), or null gone); the orbit's camera leaves it room (follow3dFrame:
  // followPanelPadding).
  const setFollowPanel = useCallback(panel => {
    const applied = appliedRef.current;
    const sides = ['fromRight', 'fromBottom', 'width', 'height'];
    const next = panel && sides.every(side => Number.isFinite(panel[side]))
      ? Object.freeze({ ...Object.fromEntries(sides.map(side => [side, Math.round(panel[side])])),
        folded: panel.folded === true }) : null;
    const previous = applied.follow3dPanel ?? null;
    if (next === previous || (next && previous && sides.every(side => next[side] === previous[side])
      && next.folded === previous.folded)) return;
    applied.follow3dPanel = next;
    applied.loop?.wake();
  }, []);
  // R4-SEGUIR: where the docked data block of the chosen aircraft sits (ui/FlightDataBlock.jsx reports it, `{ left, top,
  // right, bottom }` in px from the map's top-left corner, or null hidden or gone); the 2D «Seguir» frames the aircraft
  // out from under it (followFrame: followBlockPadding).
  // CN-74 (2 December 2026): the same for the key of the map, the altitude scale (ui/AltitudeLegend.jsx reports it,
  // null gone); the 2D «Seguir» frames the aircraft over it (followFrame: followKeyPadding).
  const setRoomRect = useCallback((field, rect) => {
    const applied = appliedRef.current;
    const sides = ['left', 'top', 'right', 'bottom'];
    const next = rect && sides.every(side => Number.isFinite(rect[side])) && rect.right > rect.left
      && rect.bottom > rect.top ? Object.freeze(Object.fromEntries(sides.map(side => [side, Math.round(rect[side])])))
      : null;
    const previous = applied[field] ?? null;
    if (next === previous || (next && previous && sides.every(side => next[side] === previous[side]))) return;
    applied[field] = next;
    if (applied.follow?.on) applied.follow.converged = false;
    applied.loop?.wake();
  }, []);
  const setDataBlock = useCallback(block => setRoomRect('dataBlock', block), [setRoomRect]);
  const setAltitudeKey = useCallback(key => setRoomRect('altitudeKey', key), [setRoomRect]);
  const follow3d = useMemo(() => Object.freeze({
    on: follow3dUi !== null,
    view: follow3dUi?.view ?? null,
    auto: follow3dUi?.auto === true,
    subject: followSubject,
    start: startFollow3d,
    stop: stopFollow3d,
    setView: view => changeOrbit(orbit => orbitFor(view, { item: appliedRef.current.chosen, engine: engineRef.current,
      trackDeg: appliedRef.current.chosen?.trackDeg ?? 0, auto: orbit.auto })),
    rotate: sign => changeOrbit(orbit => orbitRotate(orbit, Math.sign(sign) * ORBIT.rotateStepDeg)),
    tilt: sign => changeOrbit(orbit => orbitTilt(orbit, Math.sign(sign) * ORBIT.tiltStepDeg)),
    zoom: sign => changeOrbit(orbit => orbitZoom(orbit, Math.sign(sign) * ORBIT.zoomStep)),
    // Press and hold: `kind` 'rotate', 'tilt' or 'zoom' turns at its rate while `sign` is -1 or 1, and stops with 0.
    hold: (kind, sign) => {
      const f3 = appliedRef.current.follow3d;
      if (!f3?.on || !(kind in NO_HOLD)) return;
      f3.hold = { ...f3.hold, [kind]: Math.sign(sign) || 0 };
      appliedRef.current.loop?.wake();
    },
    reset: () => changeOrbit(orbit => orbitFor(orbit.view === 'orbit' ? 'chase' : orbit.view, {
      item: appliedRef.current.chosen, engine: engineRef.current, trackDeg: appliedRef.current.chosen?.trackDeg ?? 0 })),
    setAuto: on => changeOrbit(orbit => orbitAuto(orbit, on)),
    // M4: start on an aircraft by the selection a click on it makes, and the aircraft parked on a stand.
    startOn: startFollow3dOn,
    parkedAt,
    setPanel: setFollowPanel,
  }), [follow3dUi, followSubject, startFollow3d, stopFollow3d, changeOrbit, startFollow3dOn, parkedAt, setFollowPanel]);
  // R4-SEGUIR: why the chosen flight or aircraft cannot be followed ('noPosition': none known at all), for the titles
  // of the disabled buttons; null when it can, or when nothing is chosen.
  const followBlocked = followAvailable && followedId === null
    && (selection?.kind === 'flight' || selection?.kind === 'aircraft') ? 'noPosition' : null;
  const followInfo = useMemo(() => Object.freeze({
    available: followAvailable, following: followingNow, canFollow, blocked: followBlocked, toggle: toggleFollow,
    three: follow3d, setBlock: setDataBlock, setKey: setAltitudeKey,
  }), [followAvailable, followingNow, canFollow, followBlocked, toggleFollow, follow3d, setDataBlock, setAltitudeKey]);
  useLayoutEffect(() => {
    latest.current.followInfo = followInfo;
  });
  // A «Seguir en 3D» waiting for its selection (M4) starts once the selection names its aircraft and the map can follow
  // it; another choice in between forgets it. After the effect above that ends the 3D of an aircraft no longer chosen,
  // so following B from A's 3D lands on B: the URL keeps following (that effect let it go).
  useEffect(() => {
    const pending = pendingFollow3dRef.current;
    if (pending === null) return;
    if (followedId === pending.id) {
      if (!canFollow) return;
      pendingFollow3dRef.current = null;
      if (appliedRef.current.follow3d?.on) return;
      startFollow3d(pending.view, { handoff: pending.handoff });
      return;
    }
    if (selectionKey !== pending.from) pendingFollow3dRef.current = null;
  }, [followedId, canFollow, selectionKey, startFollow3d]);
  // SEG-08 (QA-SEGUIR3D, 2026-11-29): a theme change re-creates the map; the «Seguir en 3D» it had goes on in the new one
  // with its view and its orbit, without a new fly-in, once the new map is ready and draws the same chosen aircraft. A
  // selection changed or follow mode ended in between forgets it.
  const engineReady = snapshot.engineStatus === 'ready';
  useEffect(() => {
    const applied = appliedRef.current;
    const kept = applied.resumeFollow3d;
    if (!kept) return;
    if (kept.key !== selectionKey || (urlFollow !== true && latest.current?.followWritten !== true)) {
      applied.resumeFollow3d = null;
      return;
    }
    if (!canFollow || !engineReady || applied.follow3d?.on) return;
    applied.resumeFollow3d = null;
    startFollow3d(kept.orbit.view, { kept });
  }, [selectionKey, urlFollow, canFollow, engineReady, startFollow3d]);

  // The source of the aircraft data on screen (owner decision 6, contracts 2.5), while traffic is on screen. Its credit,
  // «Datos de aeronaves: {source}» with its links, is the one line ui/MapSourceStatus.jsx draws at the bottom left of
  // the map: the attribution keeps the base map's credits only, so the credit shows once and the dock never covers it.
  const trafficShown = snapshot.trafficOnScreen;
  const creditKey = trafficShown.kinds.length > 0 ? creditKeyOf(traffic?.source) : '';
  const trafficSource = useMemo(() => {
    if (creditKey === '') return null;
    const [name, homeUrl, licenseName, licenseUrl] = JSON.parse(creditKey);
    return Object.freeze({ name, homeUrl, licenseName, licenseUrl });
  }, [creditKey]);
  const aircraftDataLabel = t('attribution.aircraftData');
  // The credit of the aerodrome weather (PR M8): «Clima: NOAA Aviation Weather Center» in the map's attribution while
  // the wind is on screen (the aircraft data keep their one line in ui/MapSourceStatus.jsx).
  const windOnScreen = snapshot.referencesOnScreen.kinds.some(kind => kind === 'wind' || kind === 'windStale');
  const windCreditKey = windOnScreen ? creditKeyOf(weatherNow?.source) : '';
  // The radar's provider (lane M7) joins it while the radar is on screen.
  const radarOnScreen = snapshot.referencesOnScreen.kinds.includes('radar');
  const radarSource = radarOnScreen ? radarCredit(snapshot.referencesOnScreen.imagery?.radar?.provider) : null;
  const weatherCreditKey = windCreditKey === '' && radarSource === null ? ''
    : `${windCreditKey}#${radarSource?.name ?? ''}`;
  const weatherLabel = t('attribution.weather');
  const radarLabel = t('attribution.radar');
  const creditsLabel = t('attribution.credits');
  const weatherSources = useMemo(() => {
    const list = [];
    if (windCreditKey !== '') {
      const [name, homeUrl] = JSON.parse(windCreditKey);
      list.push(Object.freeze({ name, homeUrl, label: weatherLabel }));
    }
    if (radarSource !== null) list.push(Object.freeze({ ...radarSource, label: radarLabel }));
    return list;
  }, [windCreditKey, weatherLabel, radarSource, radarLabel]);
  // The words of MapLibre's canvas and controls follow the screen's language (TRA-09, PAN-14, POS-08; QA of
  // 2026-11-28): the map starts with them (mapOptions.locale) and takes the new ones in place when the language
  // changes. This effect runs before the attribution's, so an attribution added again is worded in the new language.
  const localeKey = JSON.stringify(engineLocale(t, labels?.map));
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || applied.localeKey === localeKey) return;
    applied.localeKey = localeKey;
    engine.setLocale?.(JSON.parse(localeKey));
  }, [localeKey]);
  // The attribution is written again when its credits or its words change: the weather's credit, and the link
  // «Créditos y licencias» in the screen's language on every map, with weather or without (TRA-09). The engine starts
  // with the key of its first attribution (attributionKeyOf), so nothing is written again at the start.
  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    const key = attributionKeyOf(weatherCreditKey, weatherLabel, creditsLabel);
    if (!engine || applied.credit === key) return;
    applied.credit = key;
    engine.setAttribution(buildAttribution(weatherSources, { aircraftDataLabel, creditsLabel }));
  }, [aircraftDataLabel, creditsLabel, weatherCreditKey, weatherLabel, weatherSources]);

  // The board's filter (M8): the AVIAM aircraft it leaves out are dimmed by feature state, written only for the keys
  // whose state changes (a filter taken away clears every key it dimmed).
  const emphasisKey = Array.isArray(flightEmphasis) ? [...new Set(flightEmphasis.map(String))].sort().join('|') : null;
  const mapFlightKeys = (Array.isArray(traffic?.flights) ? traffic.flights : EMPTY)
    .map(row => row?.flightKey).filter(key => typeof key === 'string' && key !== '').sort().join('|');
  // What this engine was given: a map started again (after a lost engine) starts with nothing dimmed.
  const dimmedRef = useRef({ engine: null, ids: new Set() });
  const dimmedKey = useMemo(() => {
    if (emphasisKey === null || mapFlightKeys === '') return '';
    const kept = new Set(emphasisKey === '' ? [] : emphasisKey.split('|'));
    return mapFlightKeys.split('|').filter(key => !kept.has(key)).join('|');
  }, [emphasisKey, mapFlightKeys]);
  const boardFilter = dimmedKey !== '';
  const engineState = snapshot.engineStatus;
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = new Set(dimmedKey === '' ? [] : dimmedKey.split('|').map(key => `f:${key}`));
    const previous = dimmedRef.current.engine === engine ? dimmedRef.current.ids : new Set();
    for (const id of previous) if (!next.has(id)) engine.setFeatureState(TRAFFIC_SOURCE, id, { outside: false });
    for (const id of next) if (!previous.has(id)) engine.setFeatureState(TRAFFIC_SOURCE, id, { outside: true });
    dimmedRef.current = { engine, ids: next };
    // Integration of M8 with M2: the animated layer dims the same aircraft (its silhouettes, plates and tags).
    appliedRef.current.outsideIds = next;
    appliedRef.current.aircraft3d?.setOutside?.(next);
  }, [dimmedKey, engineState]);

  // «Créditos y licencias» (PR M5): the link at the end of the attribution (core/attribution.js: creditsLink) opens the
  // dialog of the map's credits (ui/MapCreditsDialog.jsx) on a click, or on Enter or Space while it has the focus (it
  // has the role of a button); the page never follows its hash. MapLibre writes the attribution again whenever its text
  // changes, so the map listens on its root instead of on the link.
  const [creditsOpen, setCreditsOpen] = useState(false);
  const closeCredits = useCallback(() => setCreditsOpen(false), []);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const listener = event => {
      if (creditsLinkOf(event) === null) return;
      if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      setCreditsOpen(true);
    };
    root.addEventListener('click', listener);
    root.addEventListener('keydown', listener);
    return () => {
      root.removeEventListener('click', listener);
      root.removeEventListener('keydown', listener);
    };
  }, []);

  // A screen's own overlays: one setData for each source whose features changed, keyed like the stands and flights.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !overlayData) return;
    const applied = appliedRef.current.overlayData;
    for (const [sourceId, data] of Object.entries(overlayData)) {
      if (!data) continue;
      const key = JSON.stringify(data.features ?? []);
      if (applied[sourceId] === key) continue;
      applied[sourceId] = key;
      engine.setData(sourceId, data);
    }
  }, [overlayData]);

  // The selection: one feature in the selection source (a stand's label point with its texts, a flight's ring),
  // written only when it changes; the filter that leaves the selected stand's own label out of the stand labels (N29),
  // written only when the stand changes; the flags of the stands as feature state (the casing of the selected stand, the
  // stand of a selected flight, and the stands covered by the same agent as the hovered or selected one), written only
  // where they change; and, once per newly selected stand, the camera when that stand lies outside the area in sight.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const applied = appliedRef.current;
    const data = selectionFeatures(selection, {
      stands: [...attached, ...(presetStands ?? EMPTY)], flights, standLabels: standFeatures.labels,
    });
    const key = JSON.stringify(data.features);
    if (applied.selection !== key) {
      applied.selection = key;
      engine.setData(SELECTION_SOURCE, data);
      markSettled(rootRef.current, false);
    }
    if (!applied.drawsStands) return;
    const code = selection?.kind === 'stand' ? mapStandCode(selection.id) || null : null;
    // The selected stand's cyan label is the selection source's: its own label leaves the stand labels by their
    // filter, so it never shows beside the cyan one, and the cyan one needs no wide margin that would push the labels
    // of the stands beside it away. MapLibre keeps the filter through a context loss.
    if (applied.labelsWithout !== code) {
      applied.labelsWithout = code;
      const filter = standLabelFilter(code);
      for (const id of STAND_LABEL_LAYER_IDS) engine.setFilter(id, filter);
      markSettled(rootRef.current, false);
    }
    // The stand of a chosen flight: from the flights the map draws, else (PR M6) from the aircraft its traffic draws for it.
    const related = selection?.kind === 'flight'
      ? relatedEntities(selection, { flights }).standCode ?? trafficStandOf(trafficAircraft, selection) : null;
    const { hover } = applied.standFlags ?? NO_FLAGS;
    applyStandFlags(standFlags({ hover, selected: code, related, stands: attached }));
    if (code === applied.easedFor) return;
    applied.easedFor = code;
    // QA of 2026-11-29 (POS-ENCUADRE): a stand chosen takes the camera from the framed view, so the room its inspector
    // makes frames no view again over it; the stand is what the camera keeps in sight from now on.
    if (code !== null) framedRef.current = null;
    const focused = focusRef.current;
    focusRef.current = null;
    if (code !== null && focused !== code) easeToStand(code);
  }, [selection, attached, presetStands, flights, trafficAircraft, standFeatures, applyStandFlags, easeToStand]);

  // The chosen flight's route from Punta Cana, bright and labelled (style/routeLayers.js).
  useEffect(() => {
    applyRoutes();
  }, [selection, flights, trafficAircraft, applyRoutes]);

  useEffect(() => {
    const engine = engineRef.current;
    const applied = appliedRef.current;
    if (!engine || applied.pitchMode === pitchMode) return;
    applied.pitchMode = pitchMode;
    syncSky(engine, applied, latest.current?.theme);
    // While following, the tilt of 2D or 3D is follow mode's to set (PR M6): the change a person asked for engages it
    // again, one move of the map's own to the aircraft's framing with the new tilt (one jump when the system asks for
    // reduced motion). A tilt the person set gives way; their zoom stays.
    if (applied.follow?.on) {
      Object.assign(applied.follow, { engage: true, converged: false, pitchFrozen: false });
      applied.loop?.wake();
      return;
    }
    const view = store.get().activeView ?? 'ramp';
    engine.easeTo({ ...cameraAngles(view, pitchMode, { wide: latest.current.regional3d }), duration: PITCH_EASE_MS,
      essential: false });
  }, [pitchMode, store]);

  // The 3D aircraft follow the mode (PR M7); while a flight is followed the governor never pauses them (contracts 2.3).
  useEffect(() => {
    appliedRef.current.aircraft3d?.setEnabled(pitchMode === '3d');
  }, [pitchMode]);
  useEffect(() => {
    // Review of D11: a follow written again after a handoff (above) is still the follow while the URL takes it.
    appliedRef.current.aircraft3d?.setFollowing(followingNow || latest.current?.followWritten === true);
  }, [followingNow]);
  // The orbit's gestures (CN-30) while «Seguir en 3D» has them: a drag (any button) turns the camera round the aircraft
  // and tilts it, two fingers turn, pinch and tilt it, the wheel brings it closer. A click without a drag still chooses.
  const follow3dOn = follow3dUi !== null;
  useEffect(() => {
    const element = engineRef.current?.container;
    if (!follow3dOn || !element) return undefined;
    return attachOrbitGestures(element, changeOrbit);
  }, [follow3dOn, changeOrbit]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = JSON.parse(groupsKey);
    const applied = appliedRef.current.groups ?? {};
    for (const [group, visible] of Object.entries(next)) {
      if (applied[group] !== Boolean(visible)) engine.setGroupVisibility(group, Boolean(visible));
    }
    appliedRef.current.groups = Object.fromEntries(Object.entries(next).map(([group, visible]) => [group, Boolean(visible)]));
  }, [groupsKey]);

  // The groups the layers menu shows or hides (PR M5), except those the page sets itself: one call per change. A group
  // the page lets go is the menu's again.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const page = JSON.parse(groupsKey);
    const applied = appliedRef.current.menuGroups ?? {};
    const next = {};
    for (const [group, visible] of Object.entries(JSON.parse(menuGroupsKey))) {
      if (Object.hasOwn(page, group)) continue;
      if (applied[group] !== visible) engine.setGroupVisibility(group, visible);
      next[group] = visible;
    }
    appliedRef.current.menuGroups = next;
  }, [groupsKey, menuGroupsKey]);

  // While a stand is being placed a click gives its point: no tooltip stays open over the map and no stand stays marked
  // as under the pointer.
  useEffect(() => {
    engineRef.current?.setCursor(placingNow ? 'crosshair' : '');
    if (!placingNow) return;
    store.set({ tooltip: null });
    hoverStand(null);
  }, [placingNow, store, hoverStand]);

  // The pending location of the stand being placed, drawn as its box, and the box at the pointer, which goes when the
  // placing ends or moves to another stand (the next pointer move draws that one).
  const pendingKey = placingStand && pendingLocation
    ? `${pendingLocation.longitude}|${pendingLocation.latitude}`
    : null;
  const placingCode = placingStand ? mapStandCode(placingStand.code) || null : null;
  const placingSize = placingStand?.sizeHint ?? null;
  useEffect(() => {
    const applied = appliedRef.current;
    if (!engineRef.current || !applied.drawsStands) return;
    const point = pendingKey === null ? null : pendingKey.split('|').map(Number);
    const pending = point === null || placingCode === null
      ? null
      : placingGhost({ code: placingCode, pointer: point, layout, sizeHint: placingSize });
    const shown = (pending !== null) !== (applied.pendingGhost !== null) || (placingCode !== applied.placingCode && applied.ghost !== null);
    applied.pendingGhost = pending;
    if (placingCode !== applied.placingCode) {
      applied.placingCode = placingCode;
      applied.ghost = null;
    }
    writeGhost();
    if (shown) updateOnScreen();
  }, [pendingKey, placingCode, placingSize, layout, writeGhost, updateOnScreen]);

  // The map keys (contracts 2.2) on keydown at the map's root, in the bubble phase, never on document. 0 to 4 are
  // the views the map offers while it can draw; Esc cancels the placing of a stand first, then clears a selection,
  // after a drawer or dialog has closed on its own Esc. No key of its own is added for the placing.
  useEffect(() => {
    const root = rootRef.current;
    const handlers = {};
    // The world (M8, key 0) only on a map with the globe; a view the map does not offer (M8, M9) leaves its key alone.
    for (const view of MAP_VIEWS) {
      Object.defineProperty(handlers, `view.${view}`, {
        enumerable: true,
        get: () => (store.get().engineStatus === 'unavailable' || !(latest.current?.views ?? VIEW_NAMES).includes(view)
          ? undefined : () => requestView(view)),
      });
    }
    // Follow mode (PR M6): S follows the chosen aircraft the map draws, and stops following; with nothing to follow the
    // key is left alone.
    Object.defineProperty(handlers, 'toggleFollow', {
      enumerable: true,
      get: () => {
        const info = latest.current?.followInfo;
        if (store.get().engineStatus === 'unavailable' || !info?.available) return undefined;
        return info.following || info.canFollow ? () => latest.current.followInfo.toggle() : undefined;
      },
    });
    // 2D/3D (PR M7): D, while the map can draw and its mode is the map's or the page lets it change.
    Object.defineProperty(handlers, 'toggle3d', {
      enumerable: true,
      get: () => (latest.current?.view3d?.available ? () => latest.current.view3d.toggle() : undefined),
    });
    // The layers menu (PR M5): L opens and closes it while the map shows one and can draw.
    Object.defineProperty(handlers, 'toggleLayers', {
      enumerable: true,
      get: () => (layersMenusRef.current > 0 && store.get().engineStatus !== 'unavailable'
        ? () => latest.current?.setLayersMenuOpen(!latest.current.layersMenuOpen)
        : undefined),
    });
    Object.defineProperty(handlers, 'clearSelection', {
      enumerable: true,
      get: () => {
        // An open layers menu closes first (PR M5); then Esc stops the placing of a stand (PR M4); the selection waits
        // for the next Esc.
        if (latest.current?.layersMenuOpen) return () => latest.current.setLayersMenuOpen(false);
        // So does an open weather menu (CLIMA-OPCIONAL).
        if (latest.current?.weatherMenuOpen) return () => latest.current.setWeatherMenuOpen(false);
        // «Seguir en 3D» (CN-30): Esc stops following and flies the camera back.
        if (appliedRef.current.follow3d?.on) return () => latest.current.followInfo?.three?.stop();
        const { selection: current, onSelect: select, placing: placingStandNow, onCancelPlacing: cancel } = latest.current ?? {};
        if (placingStandNow && cancel) return () => cancel();
        return current && select ? () => select(null) : undefined;
      },
    });
    const handle = createOccShortcutHandler(handlers, { isBlocked: () => Boolean(latest.current?.isShortcutBlocked?.()) });
    // A child of the map that is not the map's own chrome opts out with `data-occ-map-keys="off"` (the console's status
    // bar, M1): its popovers close on their own Esc and its buttons and nested maps keep their keys, so the map neither
    // clears its selection nor changes its view under them.
    const listener = event => {
      const optOut = typeof event.target?.closest === 'function' ? event.target.closest('[data-occ-map-keys="off"]') : null;
      if (optOut !== null && optOut !== root && root.contains(optOut)) return;
      handle(event);
    };
    root.addEventListener('keydown', listener);
    return () => root.removeEventListener('keydown', listener);
  }, [requestView, store]);

  // The 3D aircraft for the map lab and the visual suite (PR M7): their state, the layer's stats, and the governor's pause.
  const aircraft3d = useCallback(() => {
    const controller = appliedRef.current.aircraft3d;
    return controller ? { ...controller.state(), stats: controller.stats(), pause: () => controller.pause(),
      resume: () => controller.resume(),
      // Modelos 3D v2 (PR 4): the laboratory forces the models' moving parts and lights (aircraft3dLayer.js).
      setPartsOverride: override => controller.setPartsOverride?.(override) ?? false,
      setDetailOverride: level => controller.setDetailOverride?.(level) ?? false } : null;
  }, []);

  // PR M2: what the screen shows of the traffic. Where the last frame drew an aircraft (the animated layer's
  // interpolated position, or the last write's without it), the frames MapLibre draws (`onRender(listener)` hears each,
  // with its instant; answers the call that stops), the GPU and the meter's reading.
  const framePosition = useCallback(id => appliedRef.current.aircraft3d?.framePosition?.(id) ?? drawnPosition(id),
    [drawnPosition]);
  const onRender = useCallback(listener => {
    renderListenersRef.current.add(listener);
    return () => renderListenersRef.current.delete(listener);
  }, []);
  const rendererInfo = useCallback(() => engineRef.current?.rendererInfo?.() ?? null, []);
  const renderStats = useCallback(() => engineRef.current?.renderStats?.() ?? null, []);
  // Where the globe blends into Mercator (perf lane of 2026-11-28), a copy, or null on a map without the globe.
  const projectionBlend = useCallback(() => (globeBlendRef.current ? { ...globeBlendRef.current } : null), []);
  const readFrameMeter = useCallback(() => {
    const applied = appliedRef.current;
    const framed = applied.aircraft3d?.framedCount?.() ?? 0;
    const aircraft = framed > 0 ? framed : (applied.sampledAircraft?.length ?? 0);
    return { ...frameMeter.read(globalThis.performance?.now() ?? Date.now()), renderer: rendererInfo()?.renderer ?? null,
      aircraft };
  }, [frameMeter, rendererInfo]);
  // Ctrl+Alt+F anywhere on the page shows or hides the meter: a key for the presentation and the VPS, kept out of the
  // OCC's key table (occ-ui/occShortcuts.js).
  useEffect(() => {
    const target = rootRef.current?.ownerDocument?.defaultView;
    if (!target) return undefined;
    const listener = event => {
      if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey || event.code !== 'KeyF') return;
      event.preventDefault();
      setFrameMeterOn(on => !on);
    };
    target.addEventListener('keydown', listener);
    return () => target.removeEventListener('keydown', listener);
  }, []);

  useImperativeHandle(ref, () => ({
    flyToPreset, flyToStand, flyToFlight, flyToBounds, flyToAll, flyToPuj, resetNorth, getCamera, jumpTo, project, whenIdle,
    aircraft3d, drawnPosition, framePosition, onRender, rendererInfo, renderStats, frameMeter: readFrameMeter,
    projectionBlend, trailEnd, setFreeCamera, getViewport,
  }), [flyToPreset, flyToStand, flyToFlight, flyToBounds, flyToAll, flyToPuj, resetNorth, getCamera, jumpTo, project, whenIdle,
    aircraft3d, drawnPosition, framePosition, onRender, rendererInfo, renderStats, readFrameMeter, projectionBlend,
    trailEnd, setFreeCamera, getViewport]);

  // The overlays read only these: the tooltip, which changes with the pointer, renders here and re-renders none of them.
  const {
    engineStatus, basemapStatus, activeView, fits, thresholds, standsOnScreen, chipsOnScreen, standMarksOnScreen,
    flightsOnScreen, airfieldOnScreen,
  } = snapshot;

  // `focusStandOnStart` (U5, Mapa de posiciones): the stand a link selects (`stand=`) is brought to the centre once the
  // map can draw and knows its fits, as a row of the page's list does (flyToStand), instead of being left to the view.
  // Once, on the map's first start: a map re-created for the theme resumes its camera instead.
  const startStandRef = useRef(focusStandOnStart && selection?.kind === 'stand' && !resumeCameraRef?.current
    ? String(selection.id) : null);
  useEffect(() => {
    const code = startStandRef.current;
    if (code === null || engineStatus !== 'ready' || !fits) return;
    startStandRef.current = null;
    flyToStand(code);
  }, [engineStatus, fits, flyToStand]);
  const context = useMemo(() => ({
    engineStatus,
    basemapStatus,
    activeView,
    views,
    fits,
    thresholds,
    standsOnScreen,
    chipsOnScreen,
    standMarksOnScreen,
    flightsOnScreen,
    airfieldOnScreen,
    requestView,
    flyToPreset,
    flyToStand,
    flyToFlight,
    keepStandInSight,
  }), [
    engineStatus, basemapStatus, activeView, views, fits, thresholds, standsOnScreen, chipsOnScreen, standMarksOnScreen,
    flightsOnScreen, airfieldOnScreen, requestView, flyToPreset, flyToStand, flyToFlight, keepStandInSight,
  ]);
  // With the traffic on screen and its source (PR M5), for the legend and the status over the map, and the layers menu;
  // and the references on screen (PR M8), for the legend.
  // A map whose camera never goes under a zoom (Mapa de posiciones, M9) lists only the keys it can draw (POS-07).
  const { layerKeys: styleLayerKeys, layerCeilings, referencesOnScreen } = snapshot;
  const lowestZoom = mapOptions?.minZoom ?? null;
  const layerKeys = useMemo(() => reachableLayerKeys(styleLayerKeys, layerCeilings, { thresholds, minZoom: lowestZoom }),
    [styleLayerKeys, layerCeilings, thresholds, lowestZoom]);
  // What the layers menu says under a weather key that is on and shows nothing (PR M8): why, or the time of its image;
  // the same words keep the same object, so the minute does not re-render the menu.
  const layerNotesKey = drawsWeather ? JSON.stringify(weatherLayerNotes({ layers: resolvedLayers, view: layerView, imagery,
    weather: weatherNow, regional: regional?.notes ?? null, nowMs: referenceMinute, language })) : '';
  const layerNotes = useMemo(() => (layerNotesKey === '' ? NO_NOTES : Object.freeze(JSON.parse(layerNotesKey))),
    [layerNotesKey]);
  const layers = useMemo(() => Object.freeze({ keys: layerKeys, values: resolvedLayers, notes: layerNotes,
    saving: layerSaving }), [layerKeys, resolvedLayers, layerNotes, layerSaving]);
  // The motion of the traffic (PR M6): «Pausar movimiento» freezes the render clock, «Reanudar movimiento» goes back to
  // the server's time; the reads go on meanwhile.
  const pauseMotion = useCallback(() => appliedRef.current.loop?.pause(), []);
  const resumeMotion = useCallback(() => appliedRef.current.loop?.resume(), []);
  const motionSnapshot = snapshot.motion;
  const motion = useMemo(() => Object.freeze({ ...motionSnapshot, pause: pauseMotion, resume: resumeMotion }),
    [motionSnapshot, pauseMotion, resumeMotion]);
  const mapContext = useMemo(() => ({
    ...context, trafficOnScreen: trafficShown, trafficSource, layers, setLayer, layersMenuOpen, setLayersMenuOpen,
    weatherMenuOpen, setWeatherMenuOpen,
    registerLayersMenu, motion, follow: followInfo, referencesOnScreen, runwayInUse, view3d, boardFilter, registerDock,
  }), [context, trafficShown, trafficSource, layers, setLayer, layersMenuOpen, setLayersMenuOpen, weatherMenuOpen,
    setWeatherMenuOpen, registerLayersMenu, motion, followInfo, referencesOnScreen, runwayInUse, view3d, boardFilter,
    registerDock]);

  // The list of the fallback: the adapter's own items, else the stands of the screen, else those that frame the views.
  const listedStands = stands.length > 0 ? stands : referenceStands;
  const items = useMemo(() => fallbackItems ?? standsInView(listedStands)
    .map(stand => ({ id: standCodeOf(stand), label: standCodeOf(stand), kind: 'stand' }))
    .filter(item => item.id !== ''), [fallbackItems, listedStands]);
  const selectFallback = (id, item) => {
    if (onFallbackSelect) onFallbackSelect(id, item);
    else onSelect?.({ kind: item?.kind ?? 'stand', id });
  };
  // Contract 2.6: the OCC boot screen (PR U4) waits for the first screen with its data on screen. The map reports
  // once its engine settles: `ready` (the style loaded, so the airfield and the stands draw even without the base map)
  // or `unavailable` (the fallback list is what the screen shows). Outside the OCC frame markReady is a no-op, and
  // the provider counts only the first report.
  useEffect(() => {
    if (engineStatus === 'ready' || engineStatus === 'unavailable') markReady('map');
  }, [engineStatus, markReady]);
  const unavailable = engineStatus === 'unavailable';

  return (
    <OccMapContext.Provider value={mapContext}>
      <div
        ref={rootRef}
        data-testid="occ-map"
        data-occ-engine={engineStatus}
        data-occ-basemap={basemapStatus}
        data-occ-view={activeView ?? undefined}
        data-occ-3d={view3d.on ? view3dState.status : 'off'}
        className={`occ-map absolute inset-0 overflow-hidden bg-occ-canvas ${className}`.trim()}
        style={insetVariables(panelInsets)}
      >
        {/* Before the canvas, the first stop of the map (TRA-02): hidden until it has the focus. */}
        {!unavailable && hasDock && (
          <button type="button" data-occ-map-skip="" onClick={focusDock} className={SKIP_TO_DOCK}>
            {t('controls.skipToDock')}
          </button>
        )}
        <div ref={hostRef} data-testid={testId} className="occ-map-host h-full w-full" />
        {unavailable && (
          <MapUnavailable
            title={labels?.unavailableTitle ?? t('unavailable.title')}
            description={labels?.unavailableDescription ?? t('unavailable.description')}
            listLabel={labels?.unavailableList ?? t('unavailable.list')}
            items={items}
            selectedId={selection?.id ?? null}
            onSelect={selectFallback}
          />
        )}
        {!unavailable && basemapStatus === 'degraded' && (
          <p role="status" className="occ-map-chip rounded-md border border-occ-line bg-occ-panel-float px-3 py-2 text-sm text-occ-text">
            {t('basemap.degraded')}
          </p>
        )}
        {/* Before the page's own overlays, so the dock's panels a person opens stay over it. */}
        {!unavailable && followNotice !== null && (
          <p role="status"
            className="occ-map-notice rounded-md border border-occ-line bg-occ-panel-float px-3 py-2 text-sm text-occ-text">
            {followNotice.kind === 'handoff'
              ? t('follow.handoff', { flight: followNotice.flight, name: followNotice.name })
              : t('follow.stopped', { id: followNotice.name })}
          </p>
        )}
        {/* SEG-07: following a chosen flight the traffic read has no position for (a reload of follow=1): it waits. */}
        {!unavailable && followNotice === null && followWaits && !handoffPending && (
          <p role="status" data-follow-waiting=""
            className="occ-map-notice rounded-md border border-occ-line bg-occ-panel-float px-3 py-2 text-sm text-occ-text">
            {t('follow.noPosition')}
          </p>
        )}
        {/* The 3D aircraft (PR M7): paused by the governor, with «Volver a 3D», or drawn in 2D after a failure. */}
        {/* A state of the map, at the top centre (the altitude scale holds the bottom left), unless the base map's. */}
        {!unavailable && basemapStatus !== 'degraded' && view3d.on && view3d.notice !== null && (
          <p role="status" data-occ-3d-notice={view3d.notice}
            className="occ-map-chip flex items-center gap-3 rounded-md border border-occ-line bg-occ-panel-float px-3 py-2 text-sm text-occ-text">
            {t(`view3d.${view3d.notice}`)}
            {view3d.notice === 'paused' && (
              <button type="button" onClick={resume3d}
                className="min-h-9 shrink-0 rounded border border-occ-line bg-occ-panel px-3 text-sm font-semibold text-occ-text hover:bg-occ-panel-raised">
                {t('view3d.resume')}
              </button>
            )}
          </p>
        )}
        {/* The altitude scale of the traffic (owner request of 2026-11-15), under the page's overlays and its dock. */}
        {!unavailable && traffic !== undefined && <AltitudeLegend theme={theme} />}
        {children}
        {!unavailable && <MapTooltip tooltip={snapshot.tooltip} />}
        {!unavailable && frameMeterOn && <FrameMeter read={readFrameMeter} />}
        <MapCreditsDialog open={creditsOpen} onClose={closeCredits} aircraftSource={trafficSource} />
      </div>
    </OccMapContext.Provider>
  );
});

/**
 * The OCC map in the theme of the shell (light or dark, dark by default and outside a ThemeProvider). The style is
 * never swapped (contracts 2.4: no setStyle): a theme change re-creates the map, keyed by the theme, and the new one
 * opens on the camera the old one had when it was torn down; the selection lives in the URL and stays.
 */
// Memoised (CN-18): a page that renders again with the same props does not render the map again.
const OccMap = memo(forwardRef(function OccMap(props, ref) {
  const theme = useOptionalTheme()?.theme === 'light' ? 'light' : 'dark';
  const resumeCameraRef = useRef(null);
  return <OccMapView key={theme} ref={ref} {...props} theme={theme} resumeCameraRef={resumeCameraRef} />;
}));

export default OccMap;
