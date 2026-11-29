import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { useTranslation } from '../../../i18n/LanguageScope';
import { MDPC_LAYOUT } from '../../maps/airport/airportLayout';
import { airportFollowLimits, airportLockOptions, PUJ_ARP } from '../../maps/core/cameraPresets';
import OccMap from '../../maps/core/OccMap';
import { WEATHER_SCREENS } from '../../maps/core/weatherChoice';
import { mapMessages } from '../../maps/mapMessages';
import { STAND_REFERENCE } from '../../maps/stands/standReference';
import MapDock from '../../maps/ui/MapDock';
import MapFollow3dButton from '../../maps/ui/MapFollow3dButton';
import MapFollowButton from '../../maps/ui/MapFollowButton';
import MapLayersMenu from '../../maps/ui/MapLayersMenu';
import MapWeatherMenu from '../../maps/ui/MapWeatherMenu';
import MapLegend from '../../maps/ui/MapLegend';
import MapMotionControl from '../../maps/ui/MapMotionControl';
import MapPresetSwitcher from '../../maps/ui/MapPresetSwitcher';
import { mapStandCode } from '../positionsMapMappers';
import { positionsMapMessages } from '../positionsMapMessages';

const EMPTY = Object.freeze([]);
// The views of a map fixed on the airport (M9): no Región nor Aproximación on Mapa de posiciones.
const AIRPORT_VIEWS = Object.freeze(['airfield', 'ramp']);
// Its camera stays over PUJ: the MDPC box plus 3 km, never under zoom 13 (cameraPresets.js: airportLockOptions).
const AIRPORT_LOCK_OPTIONS = Object.freeze(airportLockOptions({ stands: STAND_REFERENCE, layout: MDPC_LAYOUT }));
// While it follows an aircraft («Seguir», «Seguir en 3D») the lock lets go and the zoom reaches 22; it comes back after.
const AIRPORT_FOLLOW_LIMITS = Object.freeze(airportFollowLimits());
// Mapa de posiciones' 3D aircraft (M9): in their airlines' liveries, with the ground traffic near the field.
const AIRPORT_AIRCRAFT_3D = Object.freeze({ liveries: true });

// The stands map of Mapa de posiciones, Planificación and the console's apron, on the one map engine: a thin adapter
// over OccMap that keeps the props, the imperative handle, the test id and the fallback strings of the map it
// replaces, so its pages need no change. The stands are polygons with their state (PR M4), with a tooltip, the marks of
// the agent who covers them and the camera brought to a selected stand out of sight; the map opens on the ramp of the
// reference catalogue (contracts 2.3), with the view selector and the legend at the bottom. `theme` is accepted and
// ignored: OccMap follows the shell theme on its own. Placing a stand (ADR-0027, Decision D-2): `placing` with
// `onMapClick` gives the clicked point; `placingCode` also draws that stand's box at the pointer and a click gives the
// point it snapped to (`{ latitude, longitude, snapped }`), `pendingLocation` draws the location waiting for «Guardar
// ubicación» and `onCancelPlacing` is what Esc on the map does first. `weather` (PR M8, what useMdpcWeather answers)
// gives the map its wind at the airfield; without it the map draws no weather, as on the console's apron. The wind opens
// off and is the screen's choice (CLIMA-OPCIONAL, 29 November 2026), remembered under `weatherMemory` (a screen of
// maps/core/weatherChoice.js, by default Mapa de posiciones).
// The live traffic (PR M6) is optional and given whole by the screen, inside the OCC frame (maps/MapSituationGate.jsx):
// `traffic` (useMapSituation's, read once when the map starts: the aircraft, their motion and the chosen flight's
// route), `trafficSelection` (the chosen flight or aircraft, `{ kind: 'flight' | 'aircraft', id }`, which takes the
// place of a selected stand: one selection at a time) and `onSelectTraffic(next)` for a click on an aircraft. `children`
// are the screen's overlays on the map (the data block, the traffic's state). The dock adds «Seguir» and «Pausar
// movimiento», which show only on a map that moves its traffic. Without them it is the map it always was.
// `focusSelectedOnStart` (U5): a stand the page opens with (a `stand=` link) is brought to the centre once the map is
// ready, as a row of the list does; it starts with the legend folded. `legendFoldKey` folds the legend when it changes.
// The legend (POS-02 and POS-05, 2026-11-28): `legendDefaultOpen` is how it starts when nothing is remembered (Mapa de
// posiciones folds it up to 1440 px), `legendMemoryId` the id it remembers its button's fold by (occPanelMemory) and
// `rightPanelOpen` says a panel floats open at the right of the map (the stand inspector): the open legend steps aside
// while it is and comes back as the person left it, or flies out to the left of it when its button opens it.
// `railTools` (CN-32) are the screen's own map tools, such as Mapa de posiciones' 2D/3D, «Centrar PUJ» and full screen:
// they go in the map's control rail, after «Seguir» and before the pause.
// `fixedOnAirport` (M9, only Mapa de posiciones; Planificación and the console stay as they are): the camera is held over
// PUJ (the airfield box plus 3 km, zoom 13 at least) except while it follows an aircraft (no bounds, zoom up to 22, the
// hold back when following ends: a departure climbing out stays on screen), the map opens on «Aeródromo» centred on the ARP, offers only
// Aeródromo and Rampa (keys 1 and 2 do nothing) and its rail adds «Capas» (L); its 2D/3D is the screen's own, in
// `railTools`, so the rail shows no second one. `onViewModeChange(next)` lets the D key change the page's `viewMode`.
// It also draws the airport in 3D (OccMap `structures`): taxiway pavement, raised terminals and jet bridges, all est.
// Its 3D aircraft wear their airlines' liveries, and other traffic on the ground near the field is drawn in 3D too
// (OccMap `aircraft3d.liveries`).
// `follow3dButton` (M4) adds «Seguir en 3D» under «Seguir» (Mapa de posiciones opts in; Planificación does not).
// `insets` (M1, optional: { top, right, bottom, left } in px) are what the screen's floating panels cover of a map that
// fills its stage, as Mapa de posiciones measures them; `className` replaces the rounded corners of the framed map
// (Planificación keeps both defaults: no insets, rounded).
const PositionMap = forwardRef(function PositionMap({
  positions = EMPTY, selectedPositionId = null, onSelectPosition, viewMode = '2d', initialCamera, onCameraChange,
  allowBuildingExtrusion = false, dashboardLabels = false, onMapClick, placing = false, placingCode = null,
  pendingLocation = null, onCancelPlacing, weather, traffic, trafficSelection = null, onSelectTraffic,
  focusSelectedOnStart = false, legendFoldKey = null, legendDefaultOpen = true, legendMemoryId = null,
  rightPanelOpen = false, railTools = null, fixedOnAirport = false, onViewModeChange,
  follow3dButton = false, insets, weatherMemory = WEATHER_SCREENS.positions, className = 'rounded-md', children,
}, ref) {
  const { t } = useTranslation(positionsMapMessages);
  const { t: tMap } = useTranslation(mapMessages);
  const mapRef = useRef(null);

  // The map speaks of normalized stand codes; the pages keep their own position ids.
  const positionIdOf = code => positions.find(position => mapStandCode(position.id) === mapStandCode(code))?.id ?? code;
  const selectStand = next => {
    if (next === null) onSelectPosition?.(null);
    else if (next.kind === 'stand') onSelectPosition?.(positionIdOf(next.id));
    else if (next.kind === 'flight' || next.kind === 'aircraft') onSelectTraffic?.(next);
  };
  const trafficKind = trafficSelection?.kind === 'flight' || trafficSelection?.kind === 'aircraft' ? trafficSelection.kind : null;
  const trafficId = trafficKind === null ? null : String(trafficSelection.id);
  const selection = useMemo(() => {
    if (trafficKind !== null) return { kind: trafficKind, id: trafficId };
    return selectedPositionId == null ? null : { kind: 'stand', id: String(selectedPositionId) };
  }, [selectedPositionId, trafficKind, trafficId]);
  const fallbackItems = useMemo(() => positions.map(position => ({
    id: String(position.id), label: String(position.id), kind: 'stand',
  })), [positions]);
  // The stand being placed, with the largest aircraft it takes: a stand the layout does not know gets a box that size.
  const placingStand = useMemo(() => {
    const code = placingCode == null ? '' : mapStandCode(placingCode);
    if (code === '') return null;
    const position = positions.find(item => mapStandCode(item.id) === code);
    return { code, sizeHint: position?.maxAircraftSize ?? null };
  }, [placingCode, positions]);
  const threeD = viewMode === '3d';

  useImperativeHandle(ref, () => ({
    // A stand comes at least a step past the ramp fit (OccMap derives it from the screen).
    flyToPosition: id => mapRef.current?.flyToStand(id),
    flyToBounds: coords => mapRef.current?.flyToBounds(coords),
    // A flight the search found (POS-04), where its aircraft is drawn.
    flyToFlight: id => mapRef.current?.flyToFlight(id),
    // Frames the positions the page shows, as it always did.
    flyToAll: () => mapRef.current?.flyToBounds(positions.map(position => [position.longitude, position.latitude])),
    flyToPuj: () => mapRef.current?.flyToPuj(),
    resetNorth: () => mapRef.current?.resetNorth(),
  }), [positions]);

  return (
    <OccMap
      ref={mapRef}
      testId="position-map-container"
      className={className}
      defaultView={fixedOnAirport ? 'airfield' : 'ramp'}
      views={fixedOnAirport ? AIRPORT_VIEWS : undefined}
      airfieldCentre={fixedOnAirport ? PUJ_ARP : null}
      mapOptions={fixedOnAirport ? AIRPORT_LOCK_OPTIONS : undefined}
      followLimits={fixedOnAirport ? AIRPORT_FOLLOW_LIMITS : null}
      structures={fixedOnAirport}
      aircraft3d={fixedOnAirport ? AIRPORT_AIRCRAFT_3D : undefined}
      insets={insets}
      presetStands={STAND_REFERENCE}
      stands={positions}
      traffic={traffic}
      standLabels={dashboardLabels ? 'dashboard' : 'default'}
      selection={selection}
      onSelect={selectStand}
      onMapClick={onMapClick}
      placing={placing}
      placingStand={placingStand}
      pendingLocation={pendingLocation}
      onCancelPlacing={onCancelPlacing}
      initialCamera={initialCamera}
      onCameraChange={onCameraChange}
      pitchMode={threeD ? '3d' : '2d'}
      onPitchModeChange={onViewModeChange}
      weather={weather}
      weatherMemory={weatherMemory}
      groups={{ 'buildings-3d': allowBuildingExtrusion && threeD }}
      labels={{
        unavailableTitle: t('map.unavailableTitle'),
        unavailableDescription: t('map.unavailableDescription'),
        unavailableList: tMap('unavailable.stands'),
      }}
      focusStandOnStart={focusSelectedOnStart}
      fallbackItems={fallbackItems}
      onFallbackSelect={id => onSelectPosition?.(positionIdOf(id))}
    >
      {/* The control rail first among the map's children: the keyboard reaches it right after MapLibre's controls (TRA-02). */}
      <MapDock>
        <MapPresetSwitcher views={fixedOnAirport ? AIRPORT_VIEWS : undefined} toggle3d={!fixedOnAirport} />
        <MapFollowButton />
        {follow3dButton ? <MapFollow3dButton /> : null}
        {railTools}
        <MapMotionControl />
        {/* «Clima» (CLIMA-OPCIONAL): the wind, chosen here even where «Capas» is not on the rail. */}
        <MapWeatherMenu />
        {fixedOnAirport ? <MapLayersMenu /> : null}
        {/* A stand a link opens with is brought to the centre: the legend starts folded so it does not cover it. */}
        <MapLegend
          defaultOpen={legendDefaultOpen && !dashboardLabels && !(focusSelectedOnStart && selectedPositionId != null)}
          foldKey={legendFoldKey} memoryId={legendMemoryId} besideRightPanel={rightPanelOpen} />
      </MapDock>
      {children}
    </OccMap>
  );
});

export default PositionMap;
