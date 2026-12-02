'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { MAP_VIEWS } from './cameraPresets';
import {
  LAYERS_STORAGE_PREFIX, LAYERS_V1_STORAGE_KEY, LAYER_KEYS, LOCKED_LAYERS, WEATHER_LAYER_KEYS, readLayerOverrides,
} from './layersMenu';
import { WEATHER_SCREENS } from './weatherChoice';

// The choices of the layers menu («Tráfico» and «Referencias») a person keeps on each OCC map (CN-64, Erick, 1 December
// 2026: «no se guardan las configuraciones de las capas»). Each screen (core/weatherChoice.js: WEATHER_SCREENS, the
// same screens that keep their weather) has one entry in the browser (`localStorage`, LAYERS_STORAGE_PREFIX + screen)
// with what the person chose in each view, on or off as it is: `{ [view]: { [key]: boolean } }`. A key nobody touched
// in a view follows that view's default (core/layersMenu.js: layerDefault), so a new default still reaches it.
//
// - Each choice reads the entry as it is now and writes it back with that one key changed (never the copy a map read
//   when it opened), so two maps or two tabs of the same screen never undo each other's choices.
// - Another tab's choice reaches this one through the `storage` event, and the maps of this page through the listeners
//   of this module (useSyncExternalStore).
// - The single entry kept until then for the whole browser (LAYERS_V1_STORAGE_KEY: differences from the view on
//   screen, which applied in every view) is carried over once: its choices become those of every view of each screen
//   with a layers menu (LEGACY_LAYER_SCREENS) that has none yet, then the old entry is removed. A screen without a menu
//   (Planificación, «mapa») gets nothing: no control could ever change or clear a copy there, so it keeps following
//   each view's defaults.
// - The weather keys and «Vuelos de AVIAM» are never kept here: the weather is each screen's own choice
//   (core/weatherChoice.js) and the AVIAM flights always show.
// - This page keeps in memory the choices the browser refused to store, so they still apply until the page closes. No function
//   here ever throws.

/** The screen of a map that names none: the choices of the maps without a screen of their own. */
export const DEFAULT_LAYER_SCREEN = WEATHER_SCREENS.map;

/** The screens whose map shows the layers menu: the only ones the entry of before CN-64 is carried over to. */
export const LEGACY_LAYER_SCREENS = Object.freeze([
  WEATHER_SCREENS.console, WEATHER_SCREENS.monitoring, WEATHER_SCREENS.positions,
]);

const NONE = Object.freeze({});
const listeners = new Set();
const pageChoices = new Map();
const snapshots = new Map();

const isScreen = screen => typeof screen === 'string' && screen.length > 0;
const storageKey = screen => `${LAYERS_STORAGE_PREFIX}${screen}`;
const isKept = key => LAYER_KEYS.includes(key) && !LOCKED_LAYERS.includes(key) && !WEATHER_LAYER_KEYS.includes(key);

function localStore(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Only what a screen can keep: the views of core/cameraPresets.js, each with the keys of the menu that are neither
 * locked nor weather and a boolean, in the menu's order. A view with nothing left is dropped.
 */
export function cleanLayerChoices(choices) {
  if (choices === null || typeof choices !== 'object' || Array.isArray(choices)) return NONE;
  const views = [];
  for (const view of MAP_VIEWS) {
    const chosen = choices[view];
    if (chosen === null || typeof chosen !== 'object' || Array.isArray(chosen)) continue;
    const keys = LAYER_KEYS.filter(key => isKept(key) && typeof chosen[key] === 'boolean');
    if (keys.length > 0) views.push([view, Object.freeze(Object.fromEntries(keys.map(key => [key, chosen[key]])))]);
  }
  return views.length === 0 ? NONE : Object.freeze(Object.fromEntries(views));
}

/** What a screen chose in `view` (`{ [key]: boolean }`), for core/layersMenu.js: resolveLayers. */
export const layerChoicesForView = (choices, view) => choices?.[view] ?? NONE;

const sameChoices = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Carries the browser's entry of before CN-64 over to each screen that keeps nothing yet (its choices in every view, as
 * they applied), then removes it. Nothing to carry, or a storage that refuses, leaves everything as it is.
 */
export function migrateLegacyLayerChoices(storage) {
  const store = localStore(storage);
  try {
    if (typeof store?.getItem(LAYERS_V1_STORAGE_KEY) !== 'string') return;
    const legacy = Object.fromEntries(Object.entries(readLayerOverrides(store)).filter(([key]) => isKept(key)));
    if (Object.keys(legacy).length > 0) {
      const text = JSON.stringify(cleanLayerChoices(Object.fromEntries(MAP_VIEWS.map(view => [view, legacy]))));
      for (const screen of LEGACY_LAYER_SCREENS) {
        if (store.getItem(storageKey(screen)) === null) store.setItem(storageKey(screen), text);
      }
    }
    store.removeItem(LAYERS_V1_STORAGE_KEY);
  } catch {
    // A storage that refuses: the old entry stays until it answers.
  }
}

/**
 * The choices `screen` keeps in `storage` (by default the browser's). A choice of this page the browser refused to
 * store (a private window, a full storage) comes first, even over an entry stored earlier, until a write succeeds.
 */
export function readLayerChoices(screen, storage) {
  if (!isScreen(screen)) return NONE;
  const store = localStore(storage);
  migrateLegacyLayerChoices(store);
  const pending = pageChoices.get(screen);
  if (pending) return pending;
  try {
    const text = store?.getItem(storageKey(screen));
    if (typeof text === 'string') return cleanLayerChoices(JSON.parse(text));
  } catch {
    // Bad JSON or a storage that refuses to answer: nothing kept.
  }
  return NONE;
}

/**
 * Turns `key` on or off in `view` for `screen`: the stored choices as they are now, with that one key changed, written
 * back, and the maps of this page told. A locked key, a weather key, an unknown key or view changes nothing.
 */
export function setLayerChoice(screen, view, key, on, storage) {
  if (!isScreen(screen) || !MAP_VIEWS.includes(view) || !isKept(key)) return;
  const store = localStore(storage);
  const current = readLayerChoices(screen, store);
  if (current[view]?.[key] === Boolean(on)) return;
  const next = cleanLayerChoices({ ...current, [view]: { ...current[view], [key]: Boolean(on) } });
  try {
    if (!store) throw new Error('no storage');
    store.setItem(storageKey(screen), JSON.stringify(next));
    pageChoices.delete(screen);
  } catch {
    // Private windows and full storage: the choice still applies until the page closes.
    pageChoices.set(screen, next);
  }
  listeners.forEach(listener => listener());
}

/**
 * Calls `listener` after every choice written on this page or, through the `storage` event, in another tab of this
 * browser; returns the function that stops it.
 */
export function subscribeLayerChoices(listener) {
  listeners.add(listener);
  const onStorage = event => {
    const key = event?.key;
    if (key === null || key === undefined || key === LAYERS_V1_STORAGE_KEY
      || (typeof key === 'string' && key.startsWith(LAYERS_STORAGE_PREFIX))) listener();
  };
  const target = typeof window === 'undefined' ? null : window;
  target?.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    target?.removeEventListener('storage', onStorage);
  };
}

// The snapshot of `screen`: the same object while its choices say the same.
function snapshotOf(screen) {
  const next = readLayerChoices(screen);
  const last = snapshots.get(screen);
  if (last && sameChoices(last, next)) return last;
  snapshots.set(screen, next);
  return next;
}

/**
 * The choices `screen` keeps (`{ [view]: { [key]: boolean } }`) and the function that turns a key on or off in a view.
 * A `null` screen keeps nothing and changes nothing (a map whose page gives its own layers).
 */
export function useLayerChoices(screen) {
  const remembered = isScreen(screen);
  const choices = useSyncExternalStore(subscribeLayerChoices,
    () => (remembered ? snapshotOf(screen) : NONE), () => NONE);
  const setChoice = useCallback((view, key, on) => {
    if (remembered) setLayerChoice(screen, view, key, on);
  }, [remembered, screen]);
  return [choices, setChoice];
}

/** Forgets every choice of this page and of the browser's storage. For tests. */
export function resetLayerChoicesForTests() {
  const store = localStore();
  for (const screen of new Set([...Object.values(WEATHER_SCREENS), ...pageChoices.keys()])) {
    try {
      store?.removeItem(storageKey(screen));
    } catch {
      // Nothing is stored where storage is refused.
    }
  }
  pageChoices.clear();
  snapshots.clear();
  listeners.forEach(listener => listener());
}
