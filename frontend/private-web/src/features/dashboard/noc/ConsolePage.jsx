'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Toast from '../../../components/Toast';
import { MEDIA_QUERIES } from '../../../config/breakpoints';
import { useToast } from '../../../hooks/useToast';
import { useTranslation } from '../../../i18n/LanguageScope';
import { normalizeStandCode } from '../../../services/standCodes';
import { OccBootContext } from '../../admin-occ/boot/occBootContext';
import { AirportDelaysPill } from '../../aviation-reference/AirportDelays';
import { useAirportRoutes } from '../../aviation-reference/useAirportRoutes';
import { STATION_TIME_ZONE } from '../../admin-occ/shell/status/OccClocks';
import { matchFlight, relatedEntities } from '../../maps/core/mapSelection';
import OccMap from '../../maps/core/OccMap';
import { useOccMap } from '../../maps/core/OccMapContext';
import { WEATHER_SCREENS } from '../../maps/core/weatherChoice';
import Follow3dPanel from '../../maps/ui/Follow3dPanel';
import MapDock from '../../maps/ui/MapDock';
import MapFollow3dButton from '../../maps/ui/MapFollow3dButton';
import MapLayersMenu from '../../maps/ui/MapLayersMenu';
import MapWeatherMenu from '../../maps/ui/MapWeatherMenu';
import MapLegend from '../../maps/ui/MapLegend';
import MapMotionControl from '../../maps/ui/MapMotionControl';
import MapPresetSwitcher from '../../maps/ui/MapPresetSwitcher';
import MapSourceStatus from '../../maps/ui/MapSourceStatus';
import { sameInsets } from '../../maps/ui/stageInsets';
import { useStageInsets } from '../../maps/ui/useStageInsets';
import { routesOverlay } from '../../maps/style/routeLayers';
import { useOptionalTheme } from '../../shell/useTheme';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { notificationTargetPath } from '../../notifications/notificationKinds';
import { inTheAirForItsFlight, onTheGroundAtStation } from '../../maps/core/airborneDeparture';
import { useDepartedAirborne, useLandedOnTheGround } from '../../maps/core/airborneMemory';
import { PUJ_ARP } from '../../maps/core/cameraPresets';
import { panelStateOf } from '../../occ-ui/OccPanel';
import ProviderFlightsDialog from '../../planning/components/ProviderFlightsDialog';
import { isInitialAssignmentCandidate, withAssignmentReadiness } from '../../planning/planningMappers';
import { consoleAlerts } from './alertModel';
import AlertsPanel from './AlertsPanel';
import BoardPanel from './BoardPanel';
import { buildBoard, selectionIdOf } from './boardModel';
import ConsoleAssignDrawer from './ConsoleAssignDrawer';
import {
  REVEAL_MARGIN_PX, aimKeyOf, aimVerdict, freeAreaOf, inFreeArea, revealOf, selectionKeyOf, standGeometryOf,
} from './consoleCamera';
import { consoleMessages } from './consoleMessages';
import { buildFigures } from './consoleModel';
import ConsoleOverlay, { CONSOLE_OVERLAY_LAYOUT, CONSOLE_PANEL_EDGES } from './ConsoleOverlay';
import { CONSOLE_ACTION } from './consoleStyles';
import EngineStatusProbe from './EngineStatusProbe';
import FiguresPanel from './FiguresPanel';
import InspectorPanel from './InspectorPanel';
import NewArrivalPill, { useNewDemoArrival } from './NewArrivalPill';
import { buildPending } from './pendingModel';
import PositionsPanel from './PositionsPanel';
import ProvenanceLine from './ProvenanceLine';
import { flightsByTurnaroundOf } from './standTimeline';
import { useConsoleClock } from './useConsoleClock';
import WeatherPanel from './WeatherPanel';
import WeatherPill from './WeatherPill';

// The OCC console, Panorama (contratos 2.5, owner decision 15; CN-32; M1 «pantalla completa con paneles flotantes»):
// the map fills the whole section under the status bar, opening on Región in 3D with the regional weather and
// «Meteorología PUJ» (lane M7; on Rampa until 2026-11-28), and everything floats inside it (ConsoleOverlay.jsx: the
// lists at the left, the figures along the top, the band along the bottom, the inspector at the right from 1536 px,
// «Meteorología PUJ» at the foot of the right column and, at the foot of the map, the console's status bar with the
// provenance line, «Ocultar paneles» and the weather and delays pills), left of the maps lane's control column at the
// true right edge of the map. Presentational:
// the route (ConsoleRoute.jsx) reads and passes everything; this page only holds what the person does on it (the board's
// tab, which dialog is open, what the engine reports). One selection for the map, the board, the band and the inspector: the URL's (contratos 2.1).
//
// When the engine cannot draw, the same panels go into a plain grid beside the map's list (the map stays mounted in
// the same place); with `focus=map` the panels hide behind «Mostrar paneles» and only the status bar stays; on a
// smaller screen most of them open folded.

const EMPTY = Object.freeze([]);
const NO_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
// Below 1440 px (a 1366 px laptop) only «Tablero» opens: the figures, the alerts and the band open folded, so the map
// keeps most of the section in sight (M1). Below 768 px, where the open board would leave the map less than its least
// visible area (maps/ui/stageInsets.js), the board opens folded too.
const COMPACT_QUERY = '(max-width: 1439.98px)';
const NARROW_QUERY = MEDIA_QUERIES.belowMd;
// From 1536 px the inspector takes a column of its own at the right of the map (ConsoleOverlay.jsx).
const WIDE_QUERY = '(min-width: 1536px)';
// Where the pill of a new arrival goes: the top left of the area the panels leave in sight (OccMap's inset variables),
// 12 px in from it at both sides, and so short of where that area ends at the right (--occ-map-clear-right: the map's
// control column at its true right edge, or a panel floating left of it, occ-map.css), so it wraps instead of running
// over them.
const ARRIVAL_PLACE = Object.freeze({
  top: 'calc(var(--occ-map-inset-top, 0px) + 12px)', left: 'calc(var(--occ-map-inset-left, 0px) + 12px)',
  maxWidth: 'calc(100% - var(--occ-map-inset-left, 0px) - var(--occ-map-clear-right, 0px) - 24px)',
});

// The console tells the boot screen when its first data is on screen (ConsoleRoute.jsx). The map it hosts draws from
// the first frame, before that data, so its own report does not end the wait: the console opens with data (contratos 2.6).
const CONSOLE_MAP_BOOT = Object.freeze({ markReady: () => {} });

// Lane M7 (2026-11-28): Panorama opens in Región in 3D with the regional weather; 3 and 4 still go to Aeródromo and Rampa.
export const CONSOLE_DEFAULT_VIEW = 'region';
// «Meteorología PUJ» names the runway in use the map draws (OccMapContext's `runwayInUse`, with the recent live
// arrivals the map saw), so the panel and the map never say two runways (2026-11-28).
function MapWeatherPanel(props) {
  const { runwayInUse } = useOccMap();
  return <WeatherPanel {...props} runway={runwayInUse ?? null} />;
}

const matches = query => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia(query).matches;

const ANSWERED = new Set(['success', 'empty']);

// The map flights before they answer, as the map situation says (useMapSituation): a situation that answered while its
// flights did not is still loading them.
function flightsWaitingOf(live) {
  const status = ANSWERED.has(live.status) ? 'loading' : live.status;
  return { status, staleSince: null, onRetry: live.retry };
}

// The map flights as one of the reads of «Pendientes de la jornada»: they answered once they are here.
const flightsStateOf = live => (live.flights ? { status: 'success', staleSince: null, onRetry: live.retry }
  : flightsWaitingOf(live));

// The board's remote state: the map flights read (useMapSituation), then whether the day has anything to show.
function boardStateOf(live, board) {
  if (!live.flights || board === null) return flightsWaitingOf(live);
  const { arrivals, departures, toImport, visits } = board.counts;
  return { status: arrivals + departures + toImport + visits > 0 ? 'success' : 'empty', staleSince: null,
    onRetry: live.retry };
}

// What the board reads of the aircraft, one `<mark> <flightKey>` per line, sorted: the flights drawn at an estimated
// position (`estimated`) and those whose aircraft is live in the air (`airborne`, boardModel.js: airborneFlightKeys,
// which never reads as landed, note of 28 November 2026; a departure's only when it is outbound, inTheAirForItsFlight)
// and those whose aircraft stands live on the ground at the field (`grounded`, boardModel.js: groundedFlightKeys, an
// arrival that landed before the provider's next read, note of 29 November 2026). CN-65 (2 December 2026): the
// arrivals the screens remember landed on the ground (maps/core/airborneMemory.js: useLandedOnTheGround) stay grounded
// since the instant they were first seen there (`landed <milliseconds> <flightKey>`), also once their aircraft parks
// out of the ADS-B coverage.
function boardAircraftKeysOf(aircraft, landed = EMPTY_LANDED) {
  const lines = (Array.isArray(aircraft) ? aircraft : EMPTY).filter(item => typeof item?.flightKey === 'string')
    .map(item => {
      if (item.quality === 'estimated') return `estimated ${item.flightKey}`;
      if (Object.hasOwn(landed, item.flightKey)) return null;
      if (onTheGroundAtStation(item)) return `grounded ${item.flightKey}`;
      return inTheAirForItsFlight(item) ? `airborne ${item.flightKey}` : null;
    }).filter(Boolean);
  for (const [flightKey, since] of Object.entries(landed ?? EMPTY_LANDED)) {
    if (Number.isFinite(since)) lines.push(`landed ${since} ${flightKey}`);
  }
  return [...new Set(lines)].sort().join('\n');
}

const EMPTY_LANDED = Object.freeze({});
const ON_THE_FIELD = Object.freeze({ quality: 'live', onGround: true, gsMs: 0, lon: PUJ_ARP[0], lat: PUJ_ARP[1] });

const BOARD_AIRCRAFT_OF = {
  estimated: flightKey => ({ quality: 'estimated', flightKey }),
  airborne: flightKey => ({ quality: 'live', onGround: false, flightKey }),
  grounded: flightKey => ({ ...ON_THE_FIELD, flightKey }),
  landed: rest => {
    const space = rest.indexOf(' ');
    return { ...ON_THE_FIELD, groundedSinceMs: Number(rest.slice(0, space)), flightKey: rest.slice(space + 1) };
  },
};

// The first item of `items` for each key, as `Array.prototype.find` would return it.
function firstBy(items, keyOf) {
  const byKey = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!byKey.has(key)) byKey.set(key, item);
  }
  return byKey;
}

// What is chosen, as the map draws it now (consoleCamera.js: revealOf): the stand's outline, the aircraft of a flight
// or else its stand, an aircraft's position; null with nothing chosen or nothing drawn.
function revealNow({ chosen = null, target = null, stands = EMPTY, flights = EMPTY } = {}) {
  if (chosen === null) return null;
  return revealOf({
    selection: chosen, aircraft: target?.aircraft ?? null, flightKey: target?.flight?.flightKey ?? null,
    standCode: chosen.kind === 'flight' ? relatedEntities(chosen, { flights }).standCode : null,
    standGeometry: code => standGeometryOf(stands, code),
  });
}

/**
 * The console page.
 * - `station`: `{ stationId, stationCode }` of the OCC's PUJ scope.
 * - `live`: the map situation (maps/useMapSituation.js), read once for the map, the board and the inspector.
 * - `data`: the console's own reads (useConsoleData: `planning`, `positions`, `reviewQueue`, `readiness`, `notices`).
 * - `stands`: the stands as the map draws them (useStandDisplay over the positions board and the map flights).
 * - `regionWeather`: useRegionWeather's view (lane M7), the regional layers of the map; without it the map draws none.
 * - `weather`: useMdpcWeather's view; `selection`: the URL selection store (maps/core/useMapSelection.js).
 * - `accountId`: the signed-in account, whose closed «Llegada nueva» pills the tab remembers (arrivalMemory.js).
 * - `onShown()`: called once the console is on screen (its route tells the OCC boot screen when its data are too).
 */
export default function ConsolePage({ station, live, data, stands = EMPTY, weather, regionWeather, selection,
  accountId = null, onShown }) {
  const { t } = useTranslation(consoleMessages);
  const router = useRouter();
  const mapRef = useRef(null);
  const [engineStatus, setEngineStatus] = useState('starting');
  const [importOpen, setImportOpen] = useState(false);
  const [assignTurnaroundId, setAssignTurnaroundId] = useState(null);
  // What the assignment drawer reads again with (its options, the incidents, the relieved agents): the console's own
  // changes, an import or an assignment, never the 60 s safety poll of the planning (contratos 2.7).
  const [drawerRevision, setDrawerRevision] = useState(0);
  const { toasts, showToast, dismissToast } = useToast();
  // Read once: the console is a client-only route, so the first render already knows the screen.
  const [compact] = useState(() => matches(COMPACT_QUERY));
  const [narrow] = useState(() => matches(NARROW_QUERY));
  // Followed while the window changes: the inspector moves between the left column and its own.
  const wide = useMediaQuery(WIDE_QUERY);

  const layout = engineStatus === 'unavailable' ? 'grid' : 'map';
  const focusMap = selection.focus === 'map';
  // Measured over the map, also with `focus=map`: the status bar stays there while the panels hide.
  const { insets, rootRef, measure, measured } = useStageInsets({ edges: CONSOLE_PANEL_EDGES, enabled: layout === 'map' });
  const { planning, positions, reviewQueue, readiness, notices } = data;
  const { selection: chosen, selectFlight, selectStand, selectAircraft, clear, setFocus, setFollow, setView } = selection;

  // «Rutas desde Punta Cana» (AeroDataBox, ADR-0043 note of 15 November 2026): its layer is part of the map's style from
  // the start, in the theme the map draws (the map is re-created when it changes), and its data comes with the read.
  const routes = useAirportRoutes(station.stationId);
  const mapTheme = useOptionalTheme()?.theme === 'light' ? 'light' : 'dark';
  const routeOverlays = useMemo(() => (routes.active ? [routesOverlay({ theme: mapTheme })] : EMPTY),
    [routes.active, mapTheme]);

  const timeZone = planning.data?.station?.ianaTimeZone ?? STATION_TIME_ZONE;
  const nowMs = useConsoleClock(live.clock);
  const flightRows = live.flights?.flights;
  const mapFlights = flightRows ?? EMPTY;
  const aircraft = live.situation.aircraft;
  const flightsByTurnaround = flightsByTurnaroundOf(flightRows);
  // The traffic with its motion (PR M6): the hook's own, whose frames move the demo flight on its render clock (it
  // approaches, lands, taxis and parks between two reads) and rebuild the chosen flight's route where it is drawn.
  // A situation without it (a test's) is drawn where it says, as in PR M5.
  const liveTraffic = live.traffic ?? null;
  const traffic = useMemo(() => liveTraffic ?? { aircraft, trails: live.trails, route: live.route,
    source: live.situation.source }, [aircraft, live.route, live.situation.source, live.trails, liveTraffic]);

  const planningFlights = useMemo(() => withAssignmentReadiness(planning.data?.flights ?? EMPTY, readiness.data),
    [planning.data, readiness.data]);
  // The board reads of the aircraft only which flights are drawn at an estimated position and which are live in the air
  // (boardModel.js: buildBoard), so it is rebuilt when those lists change, not on every read of the air picture.
  const landedOnTheGround = useLandedOnTheGround();
  const aircraftKey = boardAircraftKeysOf(aircraft, landedOnTheGround);
  const boardAircraft = useMemo(() => (aircraftKey === '' ? EMPTY : aircraftKey.split('\n').map(line => {
    const space = line.indexOf(' ');
    return BOARD_AIRCRAFT_OF[line.slice(0, space)](line.slice(space + 1));
  })), [aircraftKey]);
  // PAN-02 (note of 29 November 2026): the departures seen in the air today stay «En vuelo» out of ADS-B coverage.
  const departedAirborne = useDepartedAirborne();
  const board = useMemo(() => (flightRows ? buildBoard({ flights: flightRows, aircraft: boardAircraft,
    planningTurnarounds: planning.data?.turnarounds ?? null, nowMs, t, departedAirborne }) : null),
  [boardAircraft, departedAirborne, flightRows, nowMs, planning.data, t]);
  const figures = useMemo(() => buildFigures({ planning: planning.data, reviewQueue: reviewQueue.data,
    flights: live.flights, visits: board?.visits ?? null, aircraft: boardAircraft, nowMs }),
  [board, boardAircraft, live.flights, nowMs, planning.data, reviewQueue.data]);
  const alerts = useMemo(() => consoleAlerts(notices.data ?? EMPTY, { stationCode: station.stationCode }).entries,
    [notices.data, station.stationCode]);
  // CN-45: the positions board takes part only once its read answered and is current (no request of its own).
  const positionsBoard = positions.status === 'success' && !positions.refreshFailed
    ? positions.data?.board ?? null : null;
  const pending = useMemo(() => buildPending({ board, planningFlights: planning.data ? planningFlights : null,
    readiness: readiness.data, reviewQueue: reviewQueue.data, positionsBoard, nowMs, t }),
  [board, nowMs, planning.data, planningFlights, positionsBoard, readiness.data, reviewQueue.data, t]);
  const { arrival, dismiss: dismissArrival } = useNewDemoArrival(flightRows, { clock: live.clock, accountId });

  // What the one selection names, for the board, the band and the inspector.
  const related = useMemo(() => (chosen?.kind === 'stand' ? relatedEntities(chosen, { flights: mapFlights }) : null),
    [chosen, mapFlights]);
  const standFlight = related?.flightKey ? matchFlight(mapFlights, related.flightKey) : null;
  const selectedStand = chosen?.kind === 'stand'
    ? stands.find(stand => normalizeStandCode(stand.id ?? stand.code) === chosen.id) ?? null : null;
  let selectedId = null;
  if (chosen?.kind === 'flight') selectedId = matchFlight(mapFlights, chosen.id)?.flightKey ?? chosen.id;
  else if (chosen?.kind === 'aircraft') selectedId = live.target?.flight?.flightKey ?? null;
  else if (chosen?.kind === 'stand') selectedId = related?.flightKey ?? null;
  const selectedTurnaroundId = chosen?.kind === 'stand'
    ? selectedStand?.display?.visit?.turnaroundId ?? standFlight?.turnaroundId ?? null
    : matchFlight(mapFlights, selectedId)?.turnaroundId ?? null;

  const planningDate = planning.data?.date ?? null;
  const canOpenImport = Boolean(station.stationId && planningDate);
  const showImport = useCallback(() => setImportOpen(true), []);
  const openImport = canOpenImport ? showImport : undefined;
  // The planning's flights and the board's strips by key, built once per read instead of searched on every call.
  const planningByTurnaround = useMemo(() => firstBy(planningFlights, item => item.turnaroundId), [planningFlights]);
  const planningFlightOf = useCallback(turnaroundId => planningByTurnaround.get(turnaroundId) ?? null,
    [planningByTurnaround]);
  const assignFlight = assignTurnaroundId === null ? null : planningFlightOf(assignTurnaroundId);
  const canImport = useCallback(flight => canOpenImport && flight?.imported !== true && flight?.proposalId != null,
    [canOpenImport]);
  const canAssign = useCallback(flight => flight?.imported === true
    && isInitialAssignmentCandidate(planningFlightOf(flight.turnaroundId)), [planningFlightOf]);
  const strips = useMemo(() => (board === null ? null : firstBy([...board.arrivals, ...board.departures,
    ...board.toImport.arrivals, ...board.toImport.departures], item => item.flightKey)), [board]);
  const stripOf = useCallback(flight => strips?.get(flight?.flightKey) ?? null, [strips]);
  // «Seguir en 3D» (CN-30): what the planning knows of the followed flight's operation, its agents and services.
  const followOperational = useCallback(flight => {
    const planned = planningFlightOf(flight?.turnaroundId);
    return planned ? { agents: planned.agents ?? [], services: planned.services ?? [] } : null;
  }, [planningFlightOf]);

  // On screen: the route may now tell the boot screen, as soon as the first data are here too.
  useEffect(() => { onShown?.(); }, [onShown]);

  // The camera and the panels (contratos 2.5; consoleCamera.js). The panels take room from the map, and when that room
  // changes the map's padding changes with it, which MapLibre applies as a jump that also stops a move under way: what
  // sat near the edge of a panel can end up under it. So the console moves the camera only once the panels are measured
  // (useStageInsets: `measured`):
  // - a move it asks for when something is chosen on the console or on the map (an aim) goes once the URL has that
  //   selection, so the inspector that opens with a first selection, beside a folded «Alertas», already counts. A
  //   strip, a turnaround or a pending item flies to its flight, else to its stand; a click on the map or a bar of the
  //   band brings what it chose into sight when the panels cover it; «Ver y seguir» flies to the view that follows its
  //   flight, unless the map shows that view already, and centres the flight once the map settles there;
  // - the opening view is framed in the area the panels leave once the engine is ready, and again when the panels
  //   change the room (a fold, a window resized), as long as nothing is chosen or followed and nothing moved the camera
  //   on purpose since (a person, or a selection the console brought into sight);
  // - when the room changes with something chosen that was in sight and the panels now cover it, it comes back to the
  //   middle of the area in sight, at the same zoom. What a person moved out of sight stays where they left it.
  const framing = useRef({ key: null, moved: false });
  const aim = useRef(null);
  const [aimTick, setAimTick] = useState(0);
  const userMoves = useRef(0);
  const insetsKey = `${insets.top}|${insets.right}|${insets.bottom}|${insets.left}`;
  const framedView = selection.view ?? CONSOLE_DEFAULT_VIEW;
  const framedTerminal = selection.terminal ?? null;
  const held = chosen !== null || selection.follow;
  // The newest selection and what the map draws of it, for the moves that run after this render.
  const latest = useRef({ chosen: null, target: null, stands: EMPTY, flights: EMPTY });
  useLayoutEffect(() => {
    latest.current = { chosen, target: live.target, stands, flights: mapFlights };
  });

  // Whether what is chosen lies, where the map draws it now, in the area that `room` (insets) leaves in sight, `margin`
  // pixels inside it; null when the map cannot tell (no map, no size, nothing of it drawn or placed).
  const chosenInSight = useCallback((room, margin) => {
    const map = mapRef.current;
    const reveal = revealNow(latest.current);
    const area = freeAreaOf(measured(), room);
    if (!map || reveal === null || area === null) return null;
    const pixels = reveal.points.map(point => map.project(point));
    return pixels.every(Boolean) ? inFreeArea(pixels, area, margin) : null;
  }, [measured]);
  // Brings what is chosen to the middle of the area in sight, at the same zoom; whether the camera moved.
  const bringIntoSight = useCallback(() => {
    const map = mapRef.current;
    const reveal = revealNow(latest.current);
    const zoom = map?.getCamera()?.zoom;
    if (!map || reveal === null || !Number.isFinite(zoom)) return false;
    const { move } = reveal;
    let moved;
    if (move.kind === 'stand') moved = map.flyToStand(move.code, { minZoom: zoom });
    else if (move.kind === 'flight') moved = map.flyToFlight(move.id);
    else moved = map.jumpTo({ center: move.center });
    if (moved) framing.current.moved = true;
    return Boolean(moved);
  }, []);
  // An aim, now that the URL has its selection and the panels are measured for it (`room`, the insets).
  const carryOut = useCallback((pending, room) => {
    const map = mapRef.current;
    if (!map) return;
    if (pending.kind === 'flight') {
      if (!map.flyToFlight(pending.id) && pending.standCode) map.flyToStand(pending.standCode);
      return;
    }
    if (pending.kind === 'reveal') {
      if (chosenInSight(room, REVEAL_MARGIN_PX) === false) bringIntoSight();
      return;
    }
    // «Ver y seguir»: the map takes the view from the URL, and the console centres the flight once the map settles there,
    // unless a person moved the camera or chose something else meanwhile. The console never flies to the view itself: a
    // move of the page's own ends follow mode (PR M6), which frames the aircraft from the view on (its flyToFlight then
    // does nothing). A flight whose aircraft the map does not draw stays where the view puts it.
    if (pending.viewShown || pending.view === null) {
      map.flyToFlight(pending.id);
      return;
    }
    const moves = userMoves.current;
    map.whenIdle().then(idle => {
      if (!idle || userMoves.current !== moves || selectionKeyOf(latest.current.chosen) !== pending.key) return;
      mapRef.current?.flyToFlight(pending.id);
    });
  }, [bringIntoSight, chosenInSight]);
  // Waits for the selection `next.key` (consoleCamera.js: aimKeyOf) to carry out `next`.
  const aimAt = useCallback(next => {
    if (!next.key) return;
    if (next.kind !== 'reveal') framing.current.moved = true;
    aim.current = { ...next, from: selectionKeyOf(latest.current.chosen) };
    setAimTick(tick => tick + 1);
  }, []);

  // Whether what is chosen was in sight in the room the map pads with until this render: OccMap takes the room this
  // render measured in its own effects, which run after this one.
  const padded = useRef(NO_INSETS);
  const roomBefore = useRef({ key: null, inSight: false });
  useLayoutEffect(() => {
    if (roomBefore.current.key === insetsKey) return;
    roomBefore.current = { key: insetsKey, inSight: chosenInSight(padded.current, 0) === true };
  }, [chosenInSight, insetsKey]);
  useEffect(() => {
    padded.current = insets;
  }, [insets]);

  useEffect(() => {
    const map = mapRef.current;
    if (layout !== 'map') {
      aim.current = null;
      return;
    }
    if (!map || engineStatus !== 'ready') return;
    // The panels were measured again after this render: the next render has the room the map is about to take.
    if (!sameInsets(measured().insets, insets)) return;
    const state = framing.current;
    const first = state.key === null;
    const roomChanged = state.key !== insetsKey;
    const pending = aim.current;
    const verdict = aimVerdict(pending, chosen);
    if (verdict === 'go') {
      aim.current = null;
      state.key = insetsKey;
      carryOut(pending, insets);
      return;
    }
    if (verdict === 'drop') aim.current = null;
    if (!roomChanged) return;
    state.key = insetsKey;
    // SEG-07 (2026-11-29): a page opened following (`follow=1`, a reload of «Seguir») lets follow mode frame its aircraft;
    // the first framing would end it, with «Dejaste de seguir a —» before the traffic drew the aircraft.
    if ((first && !selection.follow) || (!first && !state.moved && !held)) {
      state.moved = false;
      map.flyToPreset(framedView, { terminal: framedTerminal });
      return;
    }
    const before = roomBefore.current;
    if (chosen === null || before.key !== insetsKey || !before.inSight) return;
    if (chosenInSight(insets, REVEAL_MARGIN_PX) === false) bringIntoSight();
  }, [aimTick, bringIntoSight, carryOut, chosen, chosenInSight, engineStatus, framedTerminal, framedView, held, insets,
    insetsKey, layout, measured, selection.follow]);
  const handleCamera = useCallback((camera, details) => {
    if (!details?.byUser) return;
    framing.current.moved = true;
    userMoves.current += 1;
  }, []);

  // The board, the turnarounds and the pending list select through the URL; the camera follows (an aim).
  const selectItem = useCallback(item => {
    const id = selectionIdOf(item, mapFlights);
    if (id === null) return;
    selectFlight(id);
    aimAt({ kind: 'flight', key: aimKeyOf('flight', id), id, standCode: item.standCode ?? null });
  }, [aimAt, mapFlights, selectFlight]);
  // Nothing chosen: no aim waits for anything either.
  const clearChoice = useCallback(() => {
    aim.current = null;
    clear();
  }, [clear]);
  // A click on the map (OccMap) and a bar of the band select through the URL too.
  const handleMapSelect = useCallback(next => {
    if (next === null) {
      clearChoice();
      return;
    }
    if (next.kind === 'stand') selectStand(next.id);
    else if (next.kind === 'aircraft') selectAircraft(next.id);
    else if (next.kind === 'flight') selectFlight(next.id);
    else return;
    aimAt({ kind: 'reveal', key: aimKeyOf(next.kind, next.id) });
  }, [aimAt, clearChoice, selectAircraft, selectFlight, selectStand]);
  const selectBandStand = useCallback(code => {
    selectStand(code);
    aimAt({ kind: 'reveal', key: aimKeyOf('stand', code) });
  }, [aimAt, selectStand]);
  // «Ver y seguir»: the flight and the view that follows it, written by the console's one store in a row, then follow=1
  // in a later render, once the URL has them (followNext): the map takes the view first, because a view the page asks
  // for ends follow mode (PR M6). `viewShown` says that the map already shows that view.
  const followNext = useRef(null);
  const follow = useCallback((flight, view, { viewShown = false } = {}) => {
    const key = aimKeyOf('flight', flight.flightKey);
    followNext.current = { key, from: selectionKeyOf(latest.current.chosen), view: view ?? null };
    selectFlight(flight.flightKey);
    if (view) setView(view);
    aimAt({ kind: 'follow', key, id: flight.flightKey, view: view ?? null, viewShown: viewShown === true });
  }, [aimAt, selectFlight, setView]);
  // follow=1 once the URL selects the flight and shows its view; another selection meanwhile drops it.
  useEffect(() => {
    const next = followNext.current;
    if (!next) return;
    const verdict = aimVerdict(next, chosen);
    if (verdict === 'drop') followNext.current = null;
    if (verdict !== 'go' || (next.view !== null && selection.view !== next.view)) return;
    followNext.current = null;
    setFollow(true);
  });
  const reread = useCallback(() => {
    planning.refresh?.();
    positions.refresh?.();
    readiness.refresh?.();
    setDrawerRevision(value => value + 1);
  }, [planning, positions, readiness]);

  // The texts of the panels' remote states. A refusal says the plain no-permission sentence of occ-ui, except the
  // planning's: the old Panorama's «No hay una estación OCC autorizada…» answered a refusal of the station's day, which is
  // what that read is, so its figures keep it.
  const remoteLabels = useMemo(() => ({
    loading: t('states.loading'), error: t('states.error'), timeout: t('states.timeout'),
    unauthorized: t('states.unauthorized'), retry: t('states.retry'), stale: t('states.refreshFailed'),
  }), [t]);
  const planningLabels = useMemo(() => ({ ...remoteLabels, forbidden: t('states.forbidden') }), [remoteLabels, t]);
  // The map reads read a refusal as `unauthorized`; the board never says that the session expired for it.
  const boardLabels = useMemo(() => ({ ...remoteLabels, unauthorized: undefined }), [remoteLabels]);
  // The reads «Pendientes de la jornada» comes from, each blanking only its own items (pendingModel.js). The readiness
  // marks belong to the planning's day and wait for it, so they count only once the planning answered.
  const pendingSources = useMemo(() => [
    { id: 'planning', ...panelStateOf(planning) },
    ...(ANSWERED.has(planning.status) ? [{ id: 'readiness', ...panelStateOf(readiness) }] : []),
    { id: 'flights', ...flightsStateOf(live) },
    { id: 'reviewQueue', ...panelStateOf(reviewQueue) },
    // CN-45: «Nadie cubre posiciones hoy» comes from the positions board, so its missing or old read says so too.
    { id: 'positions', ...panelStateOf(positions) },
  ], [live, planning, positions, readiness, reviewQueue]);
  const mapLabels = useMemo(() => ({
    map: t('map.label'), unavailableTitle: t('map.unavailableTitle'),
    unavailableDescription: t('map.unavailableDescription'), unavailableList: t('map.unavailableList'),
  }), [t]);

  // The panels, each element kept while its inputs are the same, so a render of the page that changes nothing of a
  // panel (the map's traffic moving, the clock of another panel) does not render it again.
  const place = layout === 'grid' ? 'grid' : 'float';
  const classes = CONSOLE_OVERLAY_LAYOUT[place];
  // Over the map the panels float on the near-opaque slab (M1); in the fallback they are the plain grid.
  const panelLayout = place;
  const strip = place === 'float';
  const panelRef = panelId => (place === 'float' ? measure(panelId) : undefined);
  const boardRef = panelRef('board');
  const figuresRef = panelRef('figures');
  const alertsRef = panelRef('alerts');
  const inspectorRef = panelRef('inspector');
  const positionsRef = panelRef('positions');
  const statusRef = panelRef('status');
  const showPanelsRef = panelRef('showPanels');
  const weatherRef = panelRef('weather');
  const boardState = useMemo(() => boardStateOf(live, board), [board, live]);
  const planningState = useMemo(() => panelStateOf(planning), [planning]);
  const positionsState = useMemo(() => panelStateOf(positions), [positions]);
  const openNotice = useCallback(entry => router.push(notificationTargetPath(entry.notice)), [router]);
  const assignFlightOf = useCallback(flight => setAssignTurnaroundId(flight.turnaroundId), []);
  const stationAirport = live.flights?.stationAirport ?? null;
  const { target, telemetry } = live;

  const boardPanel = useMemo(() => (
    <BoardPanel board={board} state={boardState} labels={boardLabels} selectedId={selectedId}
      onSelect={selectItem} onImport={openImport} onImportFlight={openImport}
      nowMs={nowMs} timeZone={timeZone} date={planningDate} measureRef={boardRef} layout={panelLayout}
      defaultFolded={narrow} className={classes.boardPanel} />
  ), [board, boardLabels, boardRef, boardState, classes.boardPanel, narrow, nowMs, openImport, panelLayout, planningDate,
    selectItem, selectedId, timeZone]);
  const figuresPanel = useMemo(() => (
    <FiguresPanel figures={figures} state={planningState} labels={planningLabels} timeZone={timeZone}
      measureRef={figuresRef} layout={panelLayout} strip={strip} defaultFolded={compact}
      className={classes.figuresPanel} />
  ), [classes.figuresPanel, compact, figures, figuresRef, panelLayout, planningLabels, planningState, strip, timeZone]);
  const alertsPanel = useMemo(() => (
    <AlertsPanel alerts={alerts} notices={notices} pending={pending} pendingSources={pendingSources}
      labels={remoteLabels} onOpen={openNotice} onSelectPending={selectItem} onAssign={setAssignTurnaroundId}
      onImport={openImport} timeZone={timeZone} measureRef={alertsRef} layout={panelLayout}
      defaultFolded={compact} className={chosen ? classes.alertsPanelWithInspector : classes.alertsPanel} />
  ), [alerts, alertsRef, chosen, classes.alertsPanel, classes.alertsPanelWithInspector, compact, notices, openImport,
    openNotice, panelLayout, pending, pendingSources, remoteLabels, selectItem, timeZone]);
  const inspectorPanel = useMemo(() => (chosen ? (
    <InspectorPanel selection={chosen} target={target} telemetry={telemetry}
      stationAirport={stationAirport} stationId={station.stationId} stand={selectedStand}
      standFlight={standFlight} stripOf={stripOf} mapFlights={mapFlights} canImport={canImport} canAssign={canAssign}
      onImport={openImport} onAssign={assignFlightOf} onClear={clearChoice}
      nowMs={nowMs} timeZone={timeZone} measureRef={inspectorRef} layout={panelLayout}
      className={wide ? classes.inspectorPanelWide : classes.inspectorPanel} />
  ) : null), [assignFlightOf, canAssign, canImport, chosen, classes.inspectorPanel, classes.inspectorPanelWide, clearChoice,
    inspectorRef, mapFlights, nowMs, openImport, panelLayout, selectedStand, standFlight, station.stationId,
    stationAirport, stripOf, target, telemetry, timeZone, wide]);
  const positionsPanel = useMemo(() => (
    // Under the strip of figures over the map (CN-32), the band does not repeat them in its summary.
    <PositionsPanel stands={stands} flightsByTurnaround={flightsByTurnaround} aircraft={aircraft}
      figures={figures} showFigures={!strip}
      state={positionsState} labels={remoteLabels} nowMs={nowMs} timeZone={timeZone}
      selectedBarId={selectedTurnaroundId} onSelectStand={selectBandStand}
      measureRef={positionsRef} layout={panelLayout} className={classes.positionsPanel} />
  ), [aircraft, classes.positionsPanel, figures, flightsByTurnaround, nowMs, panelLayout, positionsRef, positionsState,
    remoteLabels, selectBandStand, selectedTurnaroundId, stands, strip, timeZone]);
  const panels = useMemo(() => ({ board: boardPanel, figures: figuresPanel, alerts: alertsPanel,
    inspector: inspectorPanel, positions: positionsPanel }),
  [alertsPanel, boardPanel, figuresPanel, inspectorPanel, positionsPanel]);
  // The console's status bar: where the map's data come from, «Ocultar paneles» over the map, and the weather and the
  // delays of the airport, whose details open above them. Over the map it floats at the foot of the stage, measured
  // as a panel along the bottom edge; in the fallback it closes the grid.
  const hidePanels = useCallback(() => setFocus('map'), [setFocus]);
  const status = useMemo(() => (
    <>
      <ProvenanceLine stands={stands} picture={live.picture} situation={live.situation} flights={mapFlights}
        clock={live.clock} className="min-w-0 flex-1" />
      {layout === 'map' && !focusMap ? (
        <button type="button" onClick={hidePanels} className={CONSOLE_ACTION}>{t('focus.hide')}</button>
      ) : null}
      <WeatherPill weather={weather} nowMs={nowMs ?? undefined} className="ml-auto" />
      <AirportDelaysPill stationId={station.stationId} label={station.stationCode || 'PUJ'} />
    </>
  ), [focusMap, hidePanels, layout, live.clock, live.picture, live.situation, mapFlights, nowMs, stands,
    station.stationCode, station.stationId, t, weather]);

  const pill = useMemo(() => (arrival ? (
    <NewArrivalPill flight={arrival} onFollow={follow} onDismiss={dismissArrival} />
  ) : null), [arrival, dismissArrival, follow]);
  // OccMap's shortcuts wait while a dialog of the console is open: the same function while that does not change.
  const dialogOpen = importOpen || assignTurnaroundId !== null;
  const isShortcutBlocked = useCallback(() => dialogOpen, [dialogOpen]);
  const showPanels = useCallback(() => setFocus(null), [setFocus]);
  // «Meteorología PUJ» (lane M7) floats over the map at the foot of the right column (ConsoleOverlay.jsx), measured
  // into the insets like the other panels (M1). Below 1440 px it opens folded, as the figures and the alerts do, so the
  // map keeps its free area on a 1366 px laptop.
  const weatherPanel = useMemo(() => (layout === 'map' && weather ? (
    <MapWeatherPanel ref={weatherRef} weather={weather} nowMs={nowMs ?? undefined} panelLayout="float"
      defaultFolded={compact} className={classes.weatherPanel} />
  ) : null), [classes.weatherPanel, compact, layout, nowMs, weather, weatherRef]);
  // What the map hosts, kept while nothing of it changes, so the map is not handed new children on every render.
  const mapChildren = useMemo(() => (
    <>
      <EngineStatusProbe onChange={setEngineStatus} />
      {/* The control rail (CN-32): the views and 3D, «Seguir en 3D» (M4, also a double click on an aircraft), the
          pause, «Clima» (CLIMA-OPCIONAL), «Capas» and «Leyenda». «Seguir» is the S key, «Ver y seguir» and the
          inspector's flight. First among the map's children, so the keyboard reaches it right after MapLibre's
          controls (TRA-02). */}
      <MapDock>
        <MapPresetSwitcher />
        <MapFollow3dButton />
        <MapMotionControl compact />
        <MapWeatherMenu />
        <MapLayersMenu />
        {/* Folded at first: the legend opens over the map beside the panels. */}
        <MapLegend defaultOpen={false} />
      </MapDock>
      {layout === 'map' ? (
        <ConsoleOverlay layout="float" wide={wide} showPanels={!focusMap} status={status} statusRef={statusRef}
          weather={weatherPanel} {...panels} />
      ) : null}
      {/* Measured as the top of the maximised map, so the pill of a new arrival opens under it. */}
      {layout === 'map' && focusMap ? (
        <button ref={showPanelsRef} type="button" onClick={showPanels} data-occ-console-show=""
          className={`absolute left-3 top-3 z-20 bg-occ-panel-float ${CONSOLE_ACTION}`}>
          {t('focus.show')}
        </button>
      ) : null}
      <MapSourceStatus status={live.status} picture={live.picture} sourceState={live.sourceState}
        clock={live.clock} onRetry={live.retry} />
      <Follow3dPanel flights={mapFlights} stationCode={station.stationCode || 'PUJ'} operational={followOperational} />
      {layout === 'map' && pill ? (
        <div data-occ-arrival-place="" className="pointer-events-none absolute z-20" style={ARRIVAL_PLACE}>
          {pill}
        </div>
      ) : null}
    </>
  ), [focusMap, layout, live.clock, live.picture, live.retry, live.sourceState, live.status, panels, pill, showPanels,
    showPanelsRef, status, statusRef, t, wide, mapFlights, station.stationCode, followOperational, weatherPanel]);

  // Over the map, the map is the whole section and everything floats in it (M1); in the fallback, the section scrolls:
  // the map's box with its list, then the grid of panels.
  return (
    <div data-occ-console={layout}
      className={layout === 'grid' ? 'relative flex h-full min-h-0 flex-col overflow-y-auto bg-occ-canvas'
        : 'relative h-full min-h-0 bg-occ-canvas'}>
      <h1 className="sr-only">{t('title')}</h1>
      <div ref={rootRef} data-occ-console-map=""
        className={layout === 'grid' ? 'relative h-80 shrink-0' : 'relative h-full min-h-0'}>
        <OccBootContext.Provider value={CONSOLE_MAP_BOOT}>
          {/* The console frames its views in a new room itself (the room-change effect above); the map, for a new
              canvas (QA of 2026-11-28, TRB-02). */}
          <OccMap ref={mapRef} defaultView={CONSOLE_DEFAULT_VIEW} regional3d weather={weather ?? null} reframe="size"
            weatherMemory={WEATHER_SCREENS.console}
            regionWeather={regionWeather} stands={stands} flights={mapFlights} traffic={traffic}
            selection={chosen} onSelect={handleMapSelect} insets={insets} labels={mapLabels}
            overlays={routeOverlays} overlayData={routes.overlayData}
            onCameraChange={handleCamera} isShortcutBlocked={isShortcutBlocked}>
            {mapChildren}
          </OccMap>
        </OccBootContext.Provider>
      </div>
      {layout === 'grid' ? (
        <>
          {pill ? <div className="px-2 pt-2">{pill}</div> : null}
          <ConsoleOverlay layout="grid" status={status} {...panels} />
        </>
      ) : null}
      {importOpen && canOpenImport ? (
        <ProviderFlightsDialog stationId={station.stationId} date={planningDate} timeZone={timeZone}
          revision={live.flights?.serverTime ?? 0} onClose={() => setImportOpen(false)} onImported={reread} />
      ) : null}
      <ConsoleAssignDrawer flight={assignFlight} onClose={() => setAssignTurnaroundId(null)} onChanged={reread}
        showToast={showToast} dataRevision={drawerRevision} />
      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
