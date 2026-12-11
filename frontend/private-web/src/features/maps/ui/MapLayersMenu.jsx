'use client';

import { memo, useEffect, useId, useRef } from 'react';
import { useTranslation } from '../../../i18n/LanguageScope';
import { OCC_SHORTCUTS } from '../../occ-ui/occShortcuts';
import { LAYER_GROUPS, LOCKED_LAYERS } from '../core/layersMenu';
import { useOccMap } from '../core/OccMapContext';
import { mapMessages } from '../mapMessages';
import LayerScopeField, { LayerOrigin, LayerResetField, layerOriginOf } from './LayerScopeField';
import { RAIL_FLYOUT, RAIL_KEY, railToolClass } from './railClasses';

// The layers menu of an OccMap (design E7): a «Capas» button in the map's control rail (CN-32) and a panel that flies out
// to the left of the rail (occ-map.css: .occ-map-flyout), with one fieldset per group of core/layersMenu.js, listing
// only the keys the map can show. It and the legend share that place, so opening one closes the other (ui/MapLegend.jsx).
// The choices live in OccMap, and the menu only draws them: since 10 December 2026 (Capas en la cuenta) they are the
// account's (core/mapLayerPreferences.js), per screen and in a general set for every screen, never per view, so a zoom,
// a view, «Seguir» or a panel never changes them. On a screen the account keeps, the panel opens with «Guardar cambios
// en» («Solo esta pantalla» or «Todas las pantallas», shared with «Clima») and the line that says how the choices are
// kept, says beside each key where its value comes from («Esta pantalla», «General» or «Por omisión») and ends with
// «Restablecer» (ui/LayerScopeField.jsx); the map lab keeps its choices in memory, without them. L opens and closes it
// from the map (contracts 2.2), and Esc closes it first, so one Esc never also clears the selection.

const SHORTCUT = OCC_SHORTCUTS.find(row => row.action === 'toggleLayers');

/**
 * The menu goes inside an OccMap, in its MapDock (it reads the map's layers from OccMapContext). A map that cannot draw,
 * or that has none of the menu's layers, shows no menu.
 */
export default function MapLayersMenu({ className = '' }) {
  const { layers, setLayer, layersMenuOpen, setLayersMenuOpen, registerLayersMenu, engineStatus } = useOccMap();
  // PERF-FLUIDEZ (2026-11-29): the menu renders only when what it reads of the map's context changes.
  return (
    <LayersPanel className={className} layers={layers} setLayer={setLayer} open={layersMenuOpen}
      setLayersMenuOpen={setLayersMenuOpen} registerLayersMenu={registerLayersMenu} engineStatus={engineStatus} />
  );
}

const LayersPanel = memo(function LayersPanel({
  className, layers, setLayer, open, setLayersMenuOpen, registerLayersMenu, engineStatus,
}) {
  const { t, language } = useTranslation(mapMessages);
  const panelId = useId();
  const idPrefix = useId();
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const groups = LAYER_GROUPS
    .map(group => ({ id: group.id, keys: group.keys.filter(key => layers.keys.includes(key)) }))
    .filter(group => group.keys.length > 0);
  const available = engineStatus !== 'unavailable' && groups.length > 0;
  const saving = layers.saving ?? null;

  // L works only while a menu is on screen: the map counts the menus it shows.
  useEffect(() => (available ? registerLayersMenu() : undefined), [available, registerLayersMenu]);

  // Esc inside the menu (its button or a checkbox) closes it, marked as used, and gives the focus back to its button. A
  // listener of its own on the menu runs before the map's keys, which listen further up, on the map's root.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !open) return undefined;
    const onKeyDown = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setLayersMenuOpen(false);
      buttonRef.current?.focus();
    };
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, [open, setLayersMenuOpen]);

  if (!available) return null;
  const key = SHORTCUT.key.toUpperCase();

  return (
    // No position of its own: the panel is placed against the rail (occ-map.css), as the legend's.
    <div ref={rootRef} data-testid="map-layers-menu" className={className || undefined}>
      <div
        id={panelId}
        role="group"
        aria-label={t('layers.menu')}
        hidden={!open}
        className={`${RAIL_FLYOUT} w-72 space-y-3`}
      >
        <LayerScopeField saving={saving} />
        {groups.map(group => (
          <fieldset key={group.id} className="space-y-1">
            <legend className="mb-1 text-xs font-semibold text-occ-muted">{t(`layers.group.${group.id}`)}</legend>
            {group.keys.map(layer => {
              const locked = LOCKED_LAYERS.includes(layer);
              const inputId = `${idPrefix}-${layer}`;
              const hintId = `${inputId}-hint`;
              const originId = `${inputId}-origin`;
              // What a weather key that is on says when the map shows nothing of it, or the time of its image (PR M8).
              const note = locked ? null : layers.notes?.[layer] ?? null;
              // Where its value comes from (10 December 2026); a locked key is always on, from nobody's choice.
              const origin = locked ? null : layerOriginOf(saving, layer);
              const describedBy = [locked || note !== null ? hintId : null, origin === null ? null : originId]
                .filter(Boolean).join(' ');
              return (
                <div key={layer} className="flex min-h-9 items-start gap-2 py-1">
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={layers.values[layer] === true}
                    disabled={locked}
                    aria-describedby={describedBy || undefined}
                    onChange={event => setLayer(layer, event.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-occ-accent disabled:cursor-not-allowed"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <label htmlFor={inputId} className={locked ? 'cursor-not-allowed' : 'cursor-pointer'}>
                        {t(`layers.key.${layer}`)}
                      </label>
                      {origin !== null && <LayerOrigin id={originId} origin={origin} />}
                    </span>
                    {locked && <span id={hintId} className="block text-xs text-occ-muted">{t('layers.locked')}</span>}
                    {note !== null && <span id={hintId} className="block text-xs text-occ-muted">{note}</span>}
                  </span>
                </div>
              );
            })}
          </fieldset>
        ))}
        {/* Only while open, and anew for each scope: a question left open never waits for the next visit. */}
        {open && <LayerResetField key={saving?.scope ?? 'none'} saving={saving} />}
      </div>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-keyshortcuts={key}
        title={open ? t('layers.hide') : t('layers.show')}
        onClick={() => setLayersMenuOpen(!open)}
        className={railToolClass(open)}
      >
        <span aria-hidden="true" className={RAIL_KEY}>{key}</span>
        {SHORTCUT[language] ?? SHORTCUT.es}
      </button>
    </div>
  );
});
