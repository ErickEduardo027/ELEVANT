'use client';

import { useEffect, useId, useRef } from 'react';
import { useTranslation } from '../../../i18n/LanguageScope';
import { useOccMap } from '../core/OccMapContext';
import { mapMessages } from '../mapMessages';
import LayerScopeField, { LayerOrigin, layerOriginOf } from './LayerScopeField';
import { RAIL_FLYOUT, RAIL_KEY, railToolClass } from './railClasses';

// The weather menu of an OccMap (CLIMA-OPCIONAL, decision of Erick of 29 November 2026: «no literalmente quites el clima
// pero déjalo opcional cliqueable para elegir qué ver del clima»): a «Clima» button in the map's control rail (CN-32)
// and a short panel that flies out to its left (occ-map.css: .occ-map-flyout), where «Capas» and «Leyenda» open, so
// opening one closes the others. It lists, with a checkbox and a short hint each, the weather keys of «Capas» →
// «Meteorología» the map can show, in the order a person looks for them: the satellite loop, the radar, the METAR
// stations, the SIGMETs, the wind and the satellite images. Both menus read and write the same choice (OccMap's
// `layers` and `setLayer`, kept in the account: core/mapLayerPreferences.js), and the legend lists only what is drawn,
// so only what is on. On a screen the account keeps (10 December 2026), the panel opens with the field «Guardar cambios
// en» and the line of how the choices are kept, shared with «Capas», and says beside each key where its value comes
// from (ui/LayerScopeField.jsx); «Restablecer» is «Capas»' own. The weather opens off; a small mark on the button says
// when any of it is on. Esc inside the menu closes it and gives the focus back to its button; on the map Esc closes it
// before it clears the selection (OccMap).

/** The weather keys in the menu's order (the names are «Capas»' own: layers.key.weather.*). */
export const WEATHER_MENU_KEYS = Object.freeze(['weather.loop', 'weather.radar', 'weather.stations', 'weather.sigmet',
  'weather.wind', 'weather.goes', 'weather.imerg']);

// A cloud in the key slot of the rail, as the legend's lines: drawn in the button's colour.
const CLOUD_PATH = 'M3 8.5 H7.6 A1.9 1.9 0 0 0 7.4 4.7 A2.6 2.6 0 0 0 2.6 5.6 A1.5 1.5 0 0 0 3 8.5 Z';

/**
 * The menu goes inside an OccMap, in its MapDock, before «Capas» (it reads the map's layers from OccMapContext). A map
 * that cannot draw, or that shows no weather, shows no button.
 */
export default function MapWeatherMenu({ className = '' }) {
  const { layers, setLayer, weatherMenuOpen: open = false, setWeatherMenuOpen, engineStatus } = useOccMap();
  const { t } = useTranslation(mapMessages);
  const panelId = useId();
  const idPrefix = useId();
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const firstRef = useRef(null);
  const focusFirstRef = useRef(false);
  const keys = WEATHER_MENU_KEYS.filter(key => layers.keys.includes(key));
  const available = engineStatus !== 'unavailable' && keys.length > 0;
  const anyOn = keys.some(key => layers.values[key] === true);

  // A menu that goes while open (the map lost its weather) leaves the place to «Capas» and the legend.
  useEffect(() => (available ? () => setWeatherMenuOpen?.(false) : undefined), [available, setWeatherMenuOpen]);

  // Opened from the keyboard (Enter or Space on the button), the focus goes to the first checkbox.
  useEffect(() => {
    if (!open || !focusFirstRef.current) return;
    focusFirstRef.current = false;
    firstRef.current?.focus();
  }, [open]);

  // Esc inside the menu (its button or a checkbox) closes it, marked as used, and gives the focus back to its button. A
  // listener of its own on the menu runs before the map's keys, which listen further up, on the map's root.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !open) return undefined;
    const onKeyDown = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setWeatherMenuOpen(false);
      buttonRef.current?.focus();
    };
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, [open, setWeatherMenuOpen]);

  if (!available) return null;
  const toggle = event => {
    // A click from the keyboard has no pointer count (`detail` 0).
    focusFirstRef.current = !open && event.detail === 0;
    setWeatherMenuOpen(!open);
  };

  return (
    // No position of its own: the panel is placed against the rail (occ-map.css), as «Capas»' and the legend's.
    <div ref={rootRef} data-testid="map-weather-menu" className={className || undefined}>
      <div
        id={panelId}
        role="group"
        aria-label={t('weatherMenu.menu')}
        hidden={!open}
        className={`${RAIL_FLYOUT} w-72 space-y-1`}
      >
        <LayerScopeField saving={layers.saving ?? null} />
        {keys.map((key, index) => {
          const inputId = `${idPrefix}-${key}`;
          const hintId = `${inputId}-hint`;
          const originId = `${inputId}-origin`;
          const name = key.slice('weather.'.length);
          // What «Capas» says under a key that is on and shows nothing here: why, or the time of its image (PR M8).
          const note = layers.notes?.[key] ?? null;
          // Where its value comes from (10 December 2026), read after its hint.
          const origin = layerOriginOf(layers.saving, key);
          return (
            <div key={key} data-weather-key={key} className="flex min-h-9 items-start gap-2 py-1">
              <input
                ref={index === 0 ? firstRef : undefined}
                id={inputId}
                type="checkbox"
                checked={layers.values[key] === true}
                aria-describedby={origin === null ? hintId : `${hintId} ${originId}`}
                onChange={event => setLayer(key, event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-occ-accent"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <label htmlFor={inputId} className="cursor-pointer">{t(`layers.key.${key}`)}</label>
                  {origin !== null && <LayerOrigin id={originId} origin={origin} />}
                </span>
                <span id={hintId} className="block text-xs text-occ-muted">
                  {t(`weatherMenu.hint.${name}`)}
                  {note !== null && <span className="block">{note}</span>}
                </span>
              </span>
            </div>
          );
        })}
        {!anyOn && <p className="border-t border-occ-line pt-2 text-xs text-occ-muted">{t('weatherMenu.off')}</p>}
      </div>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={anyOn ? `${t('weatherMenu.button')} (${t('weatherMenu.on')})` : undefined}
        title={open ? t('weatherMenu.hide') : t('weatherMenu.show')}
        onClick={toggle}
        className={railToolClass(open)}
      >
        <span aria-hidden="true" className={RAIL_KEY}>
          <svg viewBox="0 0 10 10" focusable="false" className="h-2.5 w-2.5">
            <path d={CLOUD_PATH} style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }} />
          </svg>
        </span>
        {t('weatherMenu.button')}
        {/* Some weather on: a small cyan mark at the end of the button; its name says it for a screen reader. */}
        {anyOn && (
          <span aria-hidden="true" data-weather-on="" className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-occ-accent" />
        )}
      </button>
    </div>
  );
}
