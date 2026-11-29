import { useEffect } from 'react';
import { useOccMap } from '../core/OccMapContext';

/**
 * The control rail of an OccMap (CN-32): one column at the true right edge of the map, under MapLibre's zoom group and
 * as wide as it (occ-map.css places it there, M1: it never moves with the insets, and the panels that float at the
 * right of the map sit left of it, --occ-map-rail-reserve). A screen puts its controls in it in this order,
 * each group one slab: the view selector with 3D (ui/MapPresetSwitcher.jsx), «Seguir» (ui/MapFollowButton.jsx), the
 * screen's own tools, the pause (ui/MapMotionControl.jsx), «Clima» (ui/MapWeatherMenu.jsx, on a map with weather),
 * «Capas» (ui/MapLayersMenu.jsx) and «Leyenda»
 * (ui/MapLegend.jsx), whose menus fly out to the left of the column. A map that cannot draw shows its fallback list
 * instead, so the rail is not rendered then.
 */
export default function MapDock({ children }) {
  const { engineStatus, registerDock } = useOccMap();
  const shown = engineStatus !== 'unavailable';
  // TRA-02: the map offers «Ir a los controles del mapa» while the rail is on screen. The screens put the rail first
  // among the map's children, so the focus reaches it right after MapLibre's own controls.
  useEffect(() => (shown && typeof registerDock === 'function' ? registerDock() : undefined), [shown, registerDock]);
  if (!shown) return null;
  return <div className="occ-map-dock">{children}</div>;
}
