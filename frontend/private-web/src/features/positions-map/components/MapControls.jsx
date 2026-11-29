import { CrosshairIcon } from '../../flight-monitoring/components/icons';
import { CubeIcon, LayersIcon, MaximizeIcon, MinimizeIcon } from './icons';
import { useTranslation } from '../../../i18n/LanguageScope';
import { RAIL_ICON_TOOL, RAIL_TOOL_ROW } from '../../maps/ui/railClasses';
import { OCC_SHORTCUTS } from '../../occ-ui/occShortcuts';
import { positionsMapMessages } from '../positionsMapMessages';

// The page's map tools (design B.5): 2D/3D, «Centrar PUJ» and full screen, in the map's control rail (CN-32, PositionMap's
// `railTools`), flat (no shadow, no blur) in one opaque slab, as the map's own control groups: the panel slab with a
// 1 px joint around and between the tools. One slab and not three see-through buttons with gaps, so nothing of the map,
// a label or a «Demo» plate in 3D, shows between or through them (N29). The slab clips nothing, so the focus ring of a
// tool stays whole; the first and last tools round their hover to the slab's inner corners. On a touch screen the
// three stand one under the other, each 44 px high, so the rail keeps its width.

// The 2D/3D tool is a toggle with one name, «Vista 3D», pressed while the map is in 3D, and the D key of the key table
// in its tooltip, as the «3D» of the other maps (TRA-14, QA of 2026-11-28): a name that changed with the state read
// «Cambiar a vista 2D, presionado» in 3D.
const VIEW_KEY = OCC_SHORTCUTS.find(row => row.action === 'toggle3d').key.toUpperCase();

const blockClass = `${RAIL_TOOL_ROW} [@media(pointer:coarse)]:flex-col [@media(pointer:coarse)]:divide-x-0 `
  + '[@media(pointer:coarse)]:divide-y';

export default function MapControls({ viewMode, onToggleViewMode, onCenterPuj, fullscreen, onToggleFullscreen }) {
  const { t } = useTranslation(positionsMapMessages);
  return (
    <div className={blockClass}>
      <button
        type="button"
        onClick={onToggleViewMode}
        title={`${t('controls.view3d')} (${VIEW_KEY})`}
        aria-label={t('controls.view3d')}
        aria-pressed={viewMode === '3d'}
        aria-keyshortcuts={VIEW_KEY}
        className={`${RAIL_ICON_TOOL} ${viewMode === '3d' ? 'bg-occ-accent-soft' : ''}`}
      >
        {viewMode === '3d' ? (
          <CubeIcon className="h-4 w-4 text-occ-accent" />
        ) : (
          <LayersIcon className="h-4 w-4" />
        )}
      </button>
      <button
        type="button"
        onClick={onCenterPuj}
        title={t('controls.centerPuj')}
        aria-label={t('controls.centerPuj')}
        className={RAIL_ICON_TOOL}
      >
        <CrosshairIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={onToggleFullscreen}
        title={fullscreen ? t('controls.exitFullscreen') : t('controls.fullscreen')}
        aria-label={fullscreen ? t('controls.exitFullscreen') : t('controls.fullscreen')}
        className={RAIL_ICON_TOOL}
      >
        {fullscreen ? (
          <MinimizeIcon className="h-4 w-4" />
        ) : (
          <MaximizeIcon className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}
