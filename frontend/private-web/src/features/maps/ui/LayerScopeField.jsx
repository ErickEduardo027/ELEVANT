'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../../i18n/LanguageScope';
import OccButton, { occButtonClass } from '../../occ-ui/OccButton';
import { layerSavingMessages } from './layerSavingMessages';

// Where the layers of an OCC map are kept (Capas en la cuenta, Erick, 10 December 2026: «en la cuenta, por pantalla y
// general»; core/mapLayerPreferences.js), as «Capas» (ui/MapLayersMenu.jsx) and «Clima» (ui/MapWeatherMenu.jsx) show it
// from OccMap's `layers.saving`:
// - «Guardar cambios en»: «Solo esta pantalla» or «Todas las pantallas», one choice for both menus of the map, so a
//   person always knows where the next click goes; a choice for every screen also takes that key out of each screen's
//   own;
// - under it, one line that says how the choices are kept, read out as it changes: «Guardado en tu cuenta»,
//   «Guardando…», «Sin conexión: se guardará al volver» or «Solo en este navegador» with the reason (the API has no
//   layers yet, the session ended, the account may not keep them, or the server refused them), never a silent state;
// - beside each key, where its value comes from (LayerOrigin): «Esta pantalla», «General» or «Por omisión» (the view's
//   default, which changes with the view);
// - «Restablecer» (LayerResetField, in «Capas» only, the menu with every key): it names the scope in use and asks first,
//   in line; with nothing to reset it stays in its place, dimmed and still focusable, and says why.
// None of it shows where nothing is kept in the account: the map lab's «mapa» keeps its choices in memory, and a page
// that gives its own layers (the lab's scenes) keeps none.

const SCOPES = Object.freeze(['screen', 'general']);
const LOCAL_REASONS = Object.freeze(['unsupported', 'unauthorized', 'forbidden', 'rejected']);
// What the store waits for before it tries again; any other reason is the server's own error.
const RETRY_LINES = Object.freeze({ conflict: 'status.conflict', session: 'status.session' });

/** Whether a map's menus offer the field: a screen the account keeps, not the map lab's «mapa» nor a page's layers. */
export const offersLayerScope = saving => saving?.scoped === true;

/**
 * Where the value of `key` comes from on a map that offers the field: `screen` (its own choice), `general` or `default`
 * (the view on screen); `null` on any other map.
 */
export function layerOriginOf(saving, key) {
  if (!offersLayerScope(saving)) return null;
  const origin = saving.origins?.[key];
  return origin === 'screen' || origin === 'general' ? origin : 'default';
}

/**
 * The words of the line under the field for `saving` (`{ status, reason, resettable }`): `{ line, reason, warn }`, the
 * message keys of layerSavingMessages (`reason` null when there is none) and whether the line marks a state that needs
 * the person's eye.
 */
export function layerStatusWords(saving) {
  const reason = LOCAL_REASONS.includes(saving?.reason) ? `reason.${saving.reason}` : null;
  switch (saving?.status) {
    case 'saved':
      return { line: saving.resettable?.general === false ? 'status.fresh' : 'status.saved', reason: null, warn: false };
    case 'saving':
      return { line: 'status.saving', reason: null, warn: false };
    case 'loading':
      return { line: 'status.loading', reason: null, warn: false };
    case 'offline':
      return { line: 'status.offline', reason: null, warn: true };
    case 'retrying':
      return { line: RETRY_LINES[saving.reason] ?? 'status.retrying', reason: null, warn: true };
    case 'local':
      return { line: 'status.local', reason, warn: true };
    default:
      return { line: 'status.memory', reason: null, warn: false };
  }
}

/** Where the value of a key comes from, beside its name; `id` is what its checkbox's `aria-describedby` names. */
export function LayerOrigin({ id, origin }) {
  const { t } = useTranslation(layerSavingMessages);
  return (
    <span id={id} data-layer-origin={origin}
      className={`shrink-0 whitespace-nowrap pt-0.5 text-xs ${origin === 'default' ? 'text-occ-faint' : 'text-occ-muted'}`}>
      {t(`origin.${origin}`)}
    </span>
  );
}

/**
 * «Guardar cambios en» and the line that says how the choices are kept, at the top of a menu of the map's rail.
 * `saving` is OccMap's `layers.saving`; nothing shows on a map that keeps nothing in the account (offersLayerScope).
 */
export default function LayerScopeField({ saving }) {
  const { t } = useTranslation(layerSavingMessages);
  const name = useId();
  if (!offersLayerScope(saving)) return null;
  const words = layerStatusWords(saving);
  return (
    <div data-layer-saving="" className="space-y-2 border-b border-occ-line pb-3">
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-occ-muted">{t('scope.legend')}</legend>
        {SCOPES.map(scope => (
          <label key={scope} className="flex min-h-8 cursor-pointer items-center gap-2 [@media(pointer:coarse)]:min-h-11">
            <input
              type="radio"
              name={name}
              value={scope}
              checked={saving.scope === scope}
              onChange={() => saving.setScope?.(scope)}
              className="h-4 w-4 shrink-0 accent-occ-accent"
            />
            {t(`scope.${scope}`)}
          </label>
        ))}
      </fieldset>
      <p role="status" aria-live="polite" aria-atomic="true" data-layer-status={saving.status ?? 'memory'}
        className="flex items-start gap-1.5 text-xs text-occ-muted">
        {/* A state that needs the eye (no connection, retrying, only in this browser) carries an amber mark; the words
            say it. */}
        {words.warn && <span aria-hidden="true" className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-occ-warn" />}
        <span className="min-w-0">
          <span className="block">{t(words.line)}</span>
          {words.reason !== null && <>{' '}<span className="block">{t(words.reason)}</span></>}
        </span>
      </p>
    </div>
  );
}

// A button that cannot act now stays focusable (aria-disabled): the focus it had after «Restablecer» stays on it, and
// a screen reader reads why beside it.
const RESET_TRIGGER = `${occButtonClass({ variant: 'ghost', size: 'sm' })} -ml-2 aria-disabled:cursor-not-allowed `
  + 'aria-disabled:text-occ-faint aria-disabled:hover:bg-transparent';

/**
 * «Restablecer» at the foot of «Capas»: the screen's own choices («Solo esta pantalla») or every choice («Todas las
 * pantallas»), after a question in line that names what goes. A new scope or a closed menu drops the question (the
 * menu renders it only while open, keyed by the scope).
 */
export function LayerResetField({ saving }) {
  const { t } = useTranslation(layerSavingMessages);
  const [asking, setAsking] = useState(false);
  const triggerRef = useRef(null);
  const cancelRef = useRef(null);
  // Where the focus goes once the question shows or goes: its «Cancelar», or back to «Restablecer».
  const focusNextRef = useRef(null);
  const reasonId = useId();
  const questionId = useId();

  useEffect(() => {
    const next = focusNextRef.current;
    focusNextRef.current = null;
    if (next === 'cancel') cancelRef.current?.focus();
    else if (next === 'trigger') triggerRef.current?.focus();
  }, [asking]);

  if (!offersLayerScope(saving)) return null;
  const scope = saving.scope === 'general' ? 'general' : 'screen';
  const can = saving.resettable?.[scope] === true;
  const ask = () => {
    if (!can) return;
    focusNextRef.current = 'cancel';
    setAsking(true);
  };
  const answer = reset => {
    if (reset) saving.reset?.(scope);
    focusNextRef.current = 'trigger';
    setAsking(false);
  };

  return (
    <div data-layer-reset={scope} className="border-t border-occ-line pt-3">
      {asking ? (
        <div role="group" aria-labelledby={questionId} className="space-y-2">
          <p id={questionId} className="text-xs text-occ-text">
            {t(scope === 'general' ? 'reset.askGeneral' : 'reset.askScreen')}
          </p>
          <div className="flex flex-wrap gap-2">
            <OccButton ref={cancelRef} size="sm" onClick={() => answer(false)}>{t('reset.cancel')}</OccButton>
            <OccButton size="sm" variant="danger" onClick={() => answer(true)}>{t('reset.confirm')}</OccButton>
          </div>
        </div>
      ) : (
        <>
          <button
            ref={triggerRef}
            type="button"
            aria-disabled={can ? undefined : 'true'}
            aria-describedby={can ? undefined : reasonId}
            onClick={ask}
            className={RESET_TRIGGER}
          >
            {t(`reset.${scope}`)}
          </button>
          {!can && (
            <p id={reasonId} className="mt-1 text-xs text-occ-muted">
              {t(scope === 'general' ? 'reset.nothingGeneral' : 'reset.nothingScreen')}
            </p>
          )}
        </>
      )}
    </div>
  );
}
