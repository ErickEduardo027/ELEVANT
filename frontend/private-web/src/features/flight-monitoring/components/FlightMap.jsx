import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../../../i18n/LanguageScope';
import { useOptionalOccShellChannel } from '../../admin-occ/shell/occShellContext';
import { useOccStation } from '../../admin-occ/useOccStation';
import { airborneFlightKeys } from '../../dashboard/noc/boardModel';
import { useDepartedAirborne } from '../../maps/core/airborneMemory';
import { counterpartPoint } from '../../maps/airport/worldAirports';
import { PUJ_ARP, defaultFlightView, lngLatOf } from '../../maps/core/cameraPresets';
import { matchFlight } from '../../maps/core/mapSelection';
import OccMap from '../../maps/core/OccMap';
import { useOccMap } from '../../maps/core/OccMapContext';
import { WEATHER_SCREENS } from '../../maps/core/weatherChoice';
import { useMapSelection } from '../../maps/core/useMapSelection';
import { mapMessages } from '../../maps/mapMessages';
import { STAND_REFERENCE } from '../../maps/stands/standReference';
import { FLIGHT_ROUTES_SOURCE, flightRouteFeatures, flightRoutesOverlay } from '../../maps/style/flightRouteLayers';
import { isDrawn } from '../../maps/traffic/trafficFeatures';
import FlightDataBlock from '../../maps/ui/FlightDataBlock';
import Follow3dPanel from '../../maps/ui/Follow3dPanel';
import MapDock from '../../maps/ui/MapDock';
import MapFollow3dButton from '../../maps/ui/MapFollow3dButton';
import MapFollowButton from '../../maps/ui/MapFollowButton';
import MapLayersMenu from '../../maps/ui/MapLayersMenu';
import MapWeatherMenu from '../../maps/ui/MapWeatherMenu';
import MapLegend from '../../maps/ui/MapLegend';
import MapMotionControl from '../../maps/ui/MapMotionControl';
import MapPresetSwitcher from '../../maps/ui/MapPresetSwitcher';
import MapSourceStatus from '../../maps/ui/MapSourceStatus';
import { RAIL_ICON_TOOL, RAIL_TOOL_ROW } from '../../maps/ui/railClasses';
import { useMapSituation } from '../../maps/useMapSituation';
import { useOptionalTheme } from '../../shell/useTheme';
import { useMdpcWeather } from '../../weather/useMdpcWeather';
import { flightMonitoringMessages } from '../flightMonitoringMessages';
import { CrosshairIcon, RotateCcwIcon } from './icons';

const EMPTY = Object.freeze([]);
// Room left around the flights and PUJ when «Restablecer vista» frames them, inside the area the panels and the control
// column leave (OccMap's camera padding); at the bottom it also clears the key of the map, the altitude scale over the
// credit of the aircraft data, and MapLibre's scale (QA of 2026-11-28, MON-02).
const RESET_MARGIN_PX = 60;
const RESET_KEY_STRIP_PX = 100;
const RESET_PADDING = Object.freeze({
  top: RESET_MARGIN_PX, right: RESET_MARGIN_PX, bottom: RESET_MARGIN_PX + RESET_KEY_STRIP_PX, left: RESET_MARGIN_PX,
});
// The data block is docked at the top left of the area the page's floating panels leave in sight (OccMap's inset
// variables, M1), so it never follows the aircraft on screen and never goes under the board.
const DOCKED_BLOCK_STYLE = Object.freeze({
  top: 'calc(var(--occ-map-inset-top, 0px) + 12px + var(--occ-map-docked-drop, 0px))', left: 'calc(var(--occ-map-inset-left, 0px) + 12px)',
  maxWidth: 'calc(100% - var(--occ-map-inset-left, 0px) - var(--occ-map-clear-right, 0px) - 24px)',
});

// Monitoreo looks at the world (M8): the globe with its atmosphere, a zoom out to 1 (the engine's own limits stay for
// the other screens) and an opening on the Dominican Republic and Puerto Rico.
const MONITORING_MAP_OPTIONS = Object.freeze({ minZoom: 1 });
const OPENING_VIEW = 'rd';

const findFlight = (flights, id) => (id == null ? null : flights.find(flight => String(flight.id) === String(id)) ?? null);


// The map of Monitoreo de vuelos on the one map engine: a thin adapter over OccMap over the NOC style, on the globe with
// the world view «0 Mundo» (M8). It opens on the Dominican Republic and Puerto Rico (M8; the region before), or on the
// approach when the linked flight is within 40 NM (contracts 2.3), draws the flights that carry a
// position as symbols, which its legend explains while one is on screen, and keeps «Restablecer vista» and «Centrar
// PUJ». Inside the OCC shell it also draws the live traffic, the data block of the chosen aircraft, the layers menu and
// (PR M6) follow mode, «Seguir» beside the view selector (LiveFlightMap). `detail` is the page's own card of its selected
// flight: the plain map shows it, the live map only for a flight it does not know. `theme` is accepted and ignored: the
// OCC maps follow the shell theme on their own (OccMap). `follow3dButton` (M4) adds «Seguir en 3D» under «Seguir» in the
// rail (Monitoreo de vuelos opts in). The map fills the page's stage (M1, «pantalla completa con paneles flotantes»):
// `panels`, the page's floating panels, float inside it, under its cards and its control column, and `insets` (what
// they cover, measured by the page) frame its views, place its controls and keep the chosen flight in sight.
function FlightMapView({
  flights = EMPTY, selectedFlightId = null, onSelectFlight, traffic, weather, drawnFlights, selection: chosen,
  onSelect, framePoints = EMPTY, overlays, overlayData, flightEmphasis = null, follow3dButton = false, insets,
  panels = null, children,
}) {
  const { t } = useTranslation(flightMonitoringMessages);
  const { t: tMap } = useTranslation(mapMessages);
  const mapRef = useRef(null);
  const [defaultView] = useState(() => defaultFlightView(findFlight(flights, selectedFlightId), { wide: OPENING_VIEW }));
  // The flight the map last flew to; the one it opens with is framed by its view.
  const flownRef = useRef(selectedFlightId);

  const flightSelection = useMemo(() => (selectedFlightId == null ? null : { kind: 'flight', id: String(selectedFlightId) }),
    [selectedFlightId]);
  const selection = chosen === undefined ? flightSelection : chosen;
  const fallbackItems = useMemo(() => flights.map(flight => ({
    id: String(flight.id), label: flight.flightNumber ?? String(flight.id), kind: 'flight',
  })), [flights]);
  // The page keeps its own flight ids (numbers in the planning feed); the map speaks of them as text.
  const selectFlight = id => onSelectFlight?.(findFlight(flights, id)?.id ?? id);
  const handleSelect = next => {
    if (next === null) onSelectFlight?.(null);
    else if (next.kind === 'flight') selectFlight(next.id);
  };

  // A newly selected flight is brought to the centre once it has a position: its own, or its aircraft's.
  const trafficAircraft = traffic?.aircraft;
  useEffect(() => {
    if (selectedFlightId == null || flownRef.current === selectedFlightId) {
      flownRef.current = selectedFlightId;
      return;
    }
    if (mapRef.current?.flyToFlight(String(selectedFlightId))) flownRef.current = selectedFlightId;
  }, [selectedFlightId, flights, trafficAircraft]);

  // «Restablecer vista»: with an empty board, the opening framing of the Dominican Republic and Puerto Rico (ADR-0043
  // M8; QA of 2026-11-28, MON-02: not every AVIAM aircraft the traffic draws, which may be anywhere in the world); else
  // PUJ with the board's flights and the AVIAM aircraft the traffic draws for them.
  function resetView() {
    const points = flights.length === 0 ? EMPTY : [...flights.map(lngLatOf).filter(Boolean), ...framePoints];
    if (points.length === 0) mapRef.current?.flyToPreset(OPENING_VIEW);
    else mapRef.current?.flyToBounds([PUJ_ARP, ...points], { padding: RESET_PADDING });
  }

  return (
    <OccMap
      ref={mapRef}
      testId="flight-map-container"
      defaultView={defaultView}
      projection="globe"
      mapOptions={MONITORING_MAP_OPTIONS}
      insets={insets}
      presetStands={STAND_REFERENCE}
      overlays={overlays}
      overlayData={overlayData}
      flightEmphasis={flightEmphasis}
      flights={drawnFlights ?? flights}
      traffic={traffic}
      weather={weather}
      weatherMemory={WEATHER_SCREENS.monitoring}
      selection={selection}
      onSelect={onSelect ?? handleSelect}
      labels={{
        unavailableTitle: t('map.unavailableTitle'),
        unavailableDescription: t('map.unavailableDescription'),
        unavailableList: tMap('unavailable.flights'),
      }}
      fallbackItems={fallbackItems}
      onFallbackSelect={selectFlight}
    >
      {/* The control rail (CN-32): the views and 3D, «Seguir», the screen's two framing tools in one slab, the pause,
          «Capas» and «Leyenda». First among the map's
          children, so the keyboard reaches it right after MapLibre's controls (TRA-02). */}
      <MapDock>
        <MapPresetSwitcher />
        <MapFollowButton />
        {follow3dButton ? <MapFollow3dButton /> : null}
        <div className={RAIL_TOOL_ROW}>
          <button type="button" onClick={resetView} title={t('map.resetView')} aria-label={t('map.resetView')}
            className={RAIL_ICON_TOOL}>
            <RotateCcwIcon className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => mapRef.current?.flyToPreset('approach')} title={t('map.centerPuj')}
            aria-label={t('map.centerPuj')} className={RAIL_ICON_TOOL}>
            <CrosshairIcon className="h-4 w-4" />
          </button>
        </div>
        <MapMotionControl />
        <MapWeatherMenu />
        <MapLayersMenu />
        {/* Folded at first (CN-32): it flies out over the map, which opens clear. */}
        <MapLegend defaultOpen={false} />
      </MapDock>
      {panels}
      {children}
    </OccMap>
  );
}

/**
 * The flight keys of every map flight that shares a visit with one of `keys` (`null` for no filter): the air picture
 * draws a visit's aircraft under the key of its arrival or of its departure, so a kept leg keeps the aircraft of both.
 */
function visitKeysOf(keys, mapFlights) {
  if (!Array.isArray(keys)) return null;
  const flights = Array.isArray(mapFlights) ? mapFlights.filter(flight => flight != null) : [];
  const visitOf = flight => flight.visitKey ?? (flight.turnaroundId == null ? null : `t:${String(flight.turnaroundId)}`);
  const kept = new Set(keys.map(String));
  const visits = new Set(flights.filter(flight => kept.has(String(flight.flightKey))).map(visitOf).filter(Boolean));
  for (const flight of flights) {
    if (flight.flightKey != null && visits.has(visitOf(flight))) kept.add(String(flight.flightKey));
  }
  return [...kept];
}

/**
 * Monitoreo inside the OCC shell: the same map with the live traffic of the station (useMapSituation over the air
 * picture and the map flights, at the cadences of contracts 2.7). The page's flights (ids are leg ids) are joined to
 * the map flights with matchFlight: a flight whose aircraft the traffic draws is drawn once, as traffic, and a click on
 * it selects the page's flight; one with no page row is selected by its key. A click on other traffic writes `hex=`.
 * It also reads the aerodrome weather of the station (useMdpcWeather, its own 10-minute poll), whose live wind the map
 * uses for the runway in use and draws at the airfield, with the satellite clouds and rain its layers menu offers, and
 * gives the map its flights, whose counterparts the references emphasise (PR M8). The plain map draws no weather.
 * The state of the traffic (from the air picture alone, its age on the server's clock), the credit of its source and,
 * apart, a failed read of the AVIAM flights sit over the map (MapSourceStatus). The chosen flight or
 * aircraft has its data block (FlightDataBlock) and its route on the map: inside the page's side panel when the page
 * gives its `dataBlockSlot` (CN-32; the flight's inspector, so the flight has one card), else docked at the top left
 * of the area the page's panels leave in sight (M1), as for another aircraft; a flight of the page the map does not know (outside its window, or while the map
 * cannot read its flights) keeps the page's own card, as does every flight of the page while the map cannot draw.
 */
function LiveFlightMap({
  flights = EMPTY, selectedFlightId = null, onSelectFlight, detail = null, onSelectionFlights, dataBlockSlot = null,
  emphasisedFlightIds = null, follow3dButton = false, insets, panels = null,
}) {
  const { stationId } = useOccStation();
  const { selection: urlSelection, selectAircraft, clear } = useMapSelection();
  const selectedHex = urlSelection?.kind === 'aircraft' ? urlSelection.id : null;
  // One selection at a time: the page's flight, else the aircraft of the URL.
  const selection = useMemo(() => {
    if (selectedFlightId != null) return { kind: 'flight', id: String(selectedFlightId) };
    return selectedHex === null ? null : { kind: 'aircraft', id: selectedHex };
  }, [selectedFlightId, selectedHex]);
  // Every trail is read: the layers menu shows the other traffic's only while «Estelas de todo el tráfico» is on.
  const live = useMapSituation({ stationId, selectedHex, selection, allTrails: true });
  const weather = useMdpcWeather({ stationId, enabled: Boolean(stationId) });
  // The traffic with its motion (PR M6): the map moves it frame by frame on the hook's render clock, with the map
  // flights (PR M8).
  const { situation, target, traffic } = live;
  const mapFlights = situation.flights;
  // The chosen flight as the map flights know it, with every map flight (U5): the page's inspector reads its milestones
  // from them (both legs of a visit share its operation), with no read of its own. Told again on each new read.
  const chosenMapFlight = selectedFlightId == null ? null : matchFlight(mapFlights, String(selectedFlightId)) ?? null;
  // PAN-02: the map flights whose aircraft is live in the air, kept by their keys so a new position of the same
  // aircraft tells the page nothing new. A departure seen in the air today stays in the air once its aircraft leaves
  // the ADS-B coverage (note of 29 November 2026, maps/core/airborneMemory.js).
  const departedAirborne = useDepartedAirborne();
  const airborneKey = [...new Set([...airborneFlightKeys(situation.aircraft), ...departedAirborne])].sort().join(' ');
  const airborneKeys = useMemo(() => (airborneKey === '' ? EMPTY : airborneKey.split(' ')), [airborneKey]);
  useEffect(() => {
    onSelectionFlights?.({ flight: chosenMapFlight, flights: mapFlights, airborneKeys });
  }, [onSelectionFlights, chosenMapFlight, mapFlights, airborneKeys]);
  // The ELEVANT flights the traffic draws, by key: the page does not draw them a second time.
  const drawnKeys = useMemo(() => new Set(situation.aircraft
    .filter(item => item.kind === 'aviam' && isDrawn(item)).map(item => item.flightKey)), [situation]);
  const drawnFlights = useMemo(() => flights.filter(flight => !drawnKeys.has(matchFlight(mapFlights, flight.id)?.flightKey)),
    [drawnKeys, flights, mapFlights]);
  const framePoints = useMemo(() => situation.aircraft.filter(item => item.kind === 'aviam' && isDrawn(item))
    .map(item => [item.lon, item.lat]), [situation]);

  useEffect(() => {
    if (selectedFlightId != null && selectedHex !== null) clear();
  }, [clear, selectedFlightId, selectedHex]);

  // The board's filter on the map (M8): the map flights of the strips it keeps, by key, and the chosen flight always;
  // `null` while the board keeps every flight. The routes are the kept legs'; the aircraft, every leg of a kept visit,
  // since the air picture draws one aircraft per visit under the key of either leg (traffic/situationModel.js).
  const chosenKey = chosenMapFlight?.flightKey ?? null;
  const emphasis = useMemo(() => {
    if (!Array.isArray(emphasisedFlightIds)) return null;
    const keys = emphasisedFlightIds.map(id => matchFlight(mapFlights, String(id))?.flightKey).filter(Boolean);
    return chosenKey === null ? keys : [...keys, chosenKey];
  }, [emphasisedFlightIds, mapFlights, chosenKey]);
  const aircraftEmphasis = useMemo(() => visitKeysOf(emphasis, mapFlights), [emphasis, mapFlights]);
  // The great circles of every AVIAM flight (M8), the chosen one's left to its own route; the board's filter dims the
  // others. Written again only when the map flights, the filter or the chosen flight change.
  const theme = useOptionalTheme()?.theme === 'light' ? 'light' : 'dark';
  const routeOverlays = useMemo(() => [flightRoutesOverlay({ theme })], [theme]);
  const stationAirport = live.flights?.stationAirport ?? null;
  const routeData = useMemo(() => ({
    [FLIGHT_ROUTES_SOURCE]: flightRouteFeatures(mapFlights, {
      station: counterpartPoint(stationAirport) ?? PUJ_ARP, emphasised: emphasis, exclude: chosenKey,
    }),
  }), [mapFlights, stationAirport, emphasis, chosenKey]);

  const handleSelect = next => {
    if (next?.kind === 'aircraft') {
      onSelectFlight?.(null);
      selectAircraft(next.id);
      return;
    }
    if (selectedHex !== null) clear();
    if (next === null) {
      onSelectFlight?.(null);
      return;
    }
    if (next.kind !== 'flight') return;
    // A flight key from the traffic names the page's flight through its leg; without a page row it keeps its key.
    const page = findFlight(flights, next.id) ?? findFlight(flights, matchFlight(mapFlights, next.id)?.legId);
    onSelectFlight?.(page?.id ?? next.id);
  };

  // The page's card only once the map has answered: for a page flight it does not know, or while it cannot draw.
  const pageDetail = selectedFlightId != null && live.status !== 'loading' ? detail : null;
  return (
    <FlightMapView flights={flights} selectedFlightId={selectedFlightId} onSelectFlight={onSelectFlight} traffic={traffic}
      weather={weather} drawnFlights={drawnFlights} selection={selection} onSelect={handleSelect} framePoints={framePoints}
      overlays={routeOverlays} overlayData={routeData} flightEmphasis={aircraftEmphasis} follow3dButton={follow3dButton}
      insets={insets} panels={panels}>
      <MapSourceStatus status={live.status} picture={live.picture} sourceState={live.sourceState} clock={live.clock}
        onRetry={live.retry} />
      <SelectionCard target={target} detail={pageDetail} telemetry={live.telemetry} slot={dataBlockSlot}
        station={live.flights?.stationAirport ?? null} stationId={stationId} onClose={() => handleSelect(null)} />
      {/* «Seguir en 3D» (CN-30): the followed aircraft's panel, while the map orbits it. */}
      <Follow3dPanel flights={live.flights} stationCode={live.flights?.stationCode || 'PUJ'} />
    </FlightMapView>
  );
}

/**
 * The card of the live map's selection: the data block of what the map knows, with «Seguir» when the map can follow
 * (PR M6). With a `slot` (CN-32, the page's side panel of the chosen flight) it is the live part of that panel, rendered
 * there through a portal so it keeps the map's context; without one it is docked at the top left of the map. The page's
 * own card (`detail`) shows for a page flight the map does not know, and while the map cannot draw (its fallback list
 * covers the map, and the data block is one of the map's overlays).
 */
function SelectionCard({ target, detail, slot = null, ...block }) {
  const { engineStatus, follow } = useOccMap();
  if (target === null || engineStatus === 'unavailable') return detail;
  const followProps = { onFollow: follow.available ? follow.toggle : null, following: follow.following };
  if (slot) return createPortal(<FlightDataBlock target={target} variant="embedded" {...followProps} {...block} />, slot);
  // MON-07: docked, it gives way to the open panel of «Seguir en 3D» and drops under its folded header when both would
  // meet (occ-map.css: .occ-map-docked-block, --occ-map-docked-drop).
  return <FlightDataBlock target={target} style={DOCKED_BLOCK_STYLE} className="occ-map-docked-block" {...followProps}
    {...block} />;
}

/**
 * The map of Monitoreo de vuelos. Inside the OCC shell (its channel present) it draws the live traffic of the station
 * (LiveFlightMap); elsewhere (isolated screens and the tests) the same map without live traffic, with the page's card
 * of its selected flight (`detail`). `onSelectionFlights({ flight, flights, airborneKeys })` (U5) hears, inside the
 * shell, the chosen flight as the map flights know it (`null` when they do not), the map flights themselves, after
 * each read, and the keys of those whose aircraft is live in the air (PAN-02, boardModel.js: airborneFlightKeys).
 * `dataBlockSlot` (CN-32), an element of the page's side panel, receives the chosen flight's live data block.
 * `emphasisedFlightIds` (M8), the ids of the page's flights the board's filter keeps (`null` for every flight): inside
 * the shell the map dims the other AVIAM aircraft and their routes.
 * `panels` (M1) are the page's floating panels, rendered inside the map, and `insets` ({ top, right, bottom, left } in
 * px, optional) what they cover of it.
 */
export default function FlightMap({ detail = null, ...props }) {
  const channel = useOptionalOccShellChannel();
  return channel ? <LiveFlightMap {...props} detail={detail} /> : <FlightMapView {...props}>{detail}</FlightMapView>;
}
