'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from '../../../i18n/LanguageScope';
import { localeFor } from '../../../i18n/languageStore';
import { useOccMap } from '../core/OccMapContext';
import { mapMessages } from '../mapMessages';
import { ALTITUDE_STOPS_FT, altitudeGradient, mapColorsFor } from '../style/mapColors';

// The altitude scale of the traffic (owner request of 2026-11-15): «Altitud (ft)» over the gradient the aircraft are
// coloured with (style/mapColors.js, traffic/trafficLayers.js), its ticks at the stops (0 … 40,000+), and the light grey
// of an aircraft on the ground beside it. It sits at the bottom of the area in sight, just above the map's dock and
// inside the insets (occ-map.css: .occ-map-altitude), only while the map draws traffic on screen. Its own button folds
// it to its title and opens it again; folded it stays out of the way of the panels. Equal steps between the stops, as
// the ADS-B maps the OCC knows draw it: the low altitudes, where the airport works, get as much room as the high ones.

// Which ticks a narrow scale leaves out first (occ-map.css): the minor ones, then all but the ends and 10 000 ft, and
// last 10 000 ft, so the narrowest scale keeps only its ends.
const MINOR_TICKS = new Set([500, 2000, 6000, 30000]);
const MAJOR_TICKS = new Set([0, 10000, 40000]);
const levelOf = feet => {
  if (MAJOR_TICKS.has(feet)) return 'major';
  return MINOR_TICKS.has(feet) ? 'minor' : 'middle';
};
// MON-10 (QA of Monitoreo, 2026-11-28) and PAN-16 (QA of Panorama, 2026-11-29): the ticks in the number format of the
// readings beside them (ui/Follow3dPanel.jsx, one Intl.NumberFormat of the language's locale: «10,000», as every figure
// of the OCC writes it), not a format of their own.
const tickText = (format, feet, last) => `${format.format(feet)}${last ? '+' : ''}`;

// Each number centred on its stop, but the last, «40,000+», ends at the bar's end: centred, it ran out of the box
// (PAN-13 and MON-15, 29 November 2026). And the first, «0», starts at the bar's start (QA of confirmation,
// 2026-11-29): Panorama at 1366 px with «Meteorología PUJ» open leaves the key some 74 px, and with both ends inward
// the bar spans the whole box, so «0» and «40,000+» never print one over the other.
export const tickAlign = tick => {
  if (tick.at >= 100) return '-translate-x-full';
  return tick.at <= 0 ? 'translate-x-0' : '-translate-x-1/2';
};

/**
 * The ticks of the scale in `locale` (the language's, i18n/languageStore.js: localeFor): `[{ feet, text, at }]`, `at` the
 * share of the bar in percent.
 */
export function altitudeTicks(locale = localeFor('es')) {
  const format = new Intl.NumberFormat(locale);
  const last = ALTITUDE_STOPS_FT.length - 1;
  return ALTITUDE_STOPS_FT.map((feet, index) => ({
    feet, text: tickText(format, feet, index === last), at: (index / last) * 100,
  }));
}

// CN-73 (2 December 2026): the custom property of the map root that says how tall the scale is (occ-map.css), so the
// nautical scale of the bottom right corner can stand over it while the open panel of «Seguir en 3D» gives the key the
// whole width of the area in sight (beside it, the key was a column of some 176 px).
export const ALTITUDE_HEIGHT_PROPERTY = '--occ-map-altitude-height';

/**
 * Where the scale `node` sits on the map that holds it, `{ left, top, right, bottom }` in pixels from the map's top-left
 * corner, or null outside a map or without size.
 */
export function keyRoomOf(node) {
  const root = node?.closest?.('.occ-map') ?? null;
  if (!root) return null;
  const map = root.getBoundingClientRect();
  const key = node.getBoundingClientRect();
  if (!(map.width > 0 && map.height > 0 && key.width > 0 && key.height > 0)) return null;
  return { left: key.left - map.left, top: key.top - map.top, right: key.right - map.left, bottom: key.bottom - map.top };
}

// Writes the height of the scale on the map that holds it, and takes it away with the scale. CN-74 (2 December 2026):
// it also tells the map where the scale sits (`report`, the map's follow.setKey), again whenever the scale or the map
// changes size and on every render (the insets move it without a change of size), and null when it goes, so the 2D
// «Seguir» never frames the followed aircraft under the key (core/OccMap.jsx, ui/stageInsets.js: followKeyPadding).
function useAltitudeHeight(report) {
  const release = useRef(null);
  const node = useRef(null);
  const reportRef = useRef(report);
  useLayoutEffect(() => {
    if (reportRef.current !== report) reportRef.current?.(null);
    reportRef.current = report;
    if (node.current) report?.(keyRoomOf(node.current));
  });
  useLayoutEffect(() => () => reportRef.current?.(null), []);
  return useCallback(element => {
    release.current?.();
    release.current = null;
    node.current = element ?? null;
    const root = element?.closest('.occ-map');
    if (!element || !root) return;
    const write = () => {
      root.style.setProperty(ALTITUDE_HEIGHT_PROPERTY, `${Math.ceil(element.getBoundingClientRect().height)}px`);
      reportRef.current?.(keyRoomOf(element));
    };
    write();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(write) : null;
    observer?.observe(element);
    observer?.observe(root);
    release.current = () => {
      observer?.disconnect();
      root.style.removeProperty(ALTITUDE_HEIGHT_PROPERTY);
      reportRef.current?.(null);
    };
  }, []);
}

/** The altitude scale of an OccMap that draws traffic; nothing without traffic on screen or a map that cannot draw. */
export default function AltitudeLegend({ theme = 'dark', defaultOpen = true }) {
  const { trafficOnScreen, engineStatus, follow } = useOccMap();
  const { t, locale } = useTranslation(mapMessages);
  const [open, setOpen] = useState(defaultOpen);
  const heightRef = useAltitudeHeight(typeof follow?.setKey === 'function' ? follow.setKey : null);
  if (engineStatus === 'unavailable' || !(trafficOnScreen?.kinds?.length > 0)) return null;
  const ticks = altitudeTicks(locale);
  const { ground } = mapColorsFor(theme).altitude;
  return (
    <div ref={heightRef} data-testid="altitude-legend" data-open={open ? 'true' : 'false'}
      className="occ-map-altitude rounded-md border border-occ-line bg-occ-panel-float px-2.5 py-1.5 text-occ-text">
      {/* A narrow area in sight (Panorama at 1366 px with «Meteorología PUJ» open) puts «En tierra» under the title, and
          narrower still breaks it in two lines rather than cutting it («On the grou», QA of 2026-11-29). */}
      <div className="flex flex-wrap items-center gap-x-2">
        <button type="button" aria-expanded={open} title={open ? t('altitude.hide') : t('altitude.show')}
          onClick={() => setOpen(value => !value)}
          className="flex min-h-6 items-center gap-1 whitespace-nowrap rounded text-xs font-semibold text-occ-muted hover:text-occ-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-occ-accent">
          <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false" className={`h-2.5 w-2.5 ${open ? '' : '-rotate-90'}`}>
            <path d="M2 3.5 L5 6.5 L8 3.5" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }} />
          </svg>
          {t('altitude.title')}
        </button>
        {open && (
          <span data-altitude-ground-label="" className="ml-auto flex min-w-0 items-center gap-1 text-xs text-occ-muted">
            <span aria-hidden="true" data-altitude-ground="" className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: ground }} />
            {t('altitude.ground')}
          </span>
        )}
      </div>
      {open && (
        <div role="img" aria-label={t('altitude.label')} className="mt-1">
          <div data-altitude-bar="" className="h-2 rounded-sm" style={{ backgroundImage: altitudeGradient(theme) }} />
          <div aria-hidden="true" className="relative mt-0.5 h-3.5 font-mono text-[10px] leading-none text-occ-muted">
            {ticks.map(tick => (
              <span key={tick.feet} data-altitude-tick={tick.feet} data-altitude-level={levelOf(tick.feet)}
                className={`absolute top-0 whitespace-nowrap ${tickAlign(tick)}`} style={{ left: `${tick.at}%` }}>
                {tick.text}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
