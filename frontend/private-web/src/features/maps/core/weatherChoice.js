'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { WEATHER_LAYER_KEYS } from './layersMenu';

// The weather a person chose to see on each OCC map (CLIMA-OPCIONAL, decision of Erick of 29 November 2026: «no
// literalmente quites el clima pero déjalo opcional cliqueable para elegir qué ver del clima… ahora mismo quiero
// rendimiento fluido en todos los mapas»). Every weather key of the layers menu opens off on the three maps
// (core/layersMenu.js), and what a person turns on is remembered per screen in the browser (`localStorage`, as the 2D or
// 3D of core/aircraft3d.js), so Panorama keeps its radar on while Monitoreo keeps its own choice. The choice is the keys
// turned on, the same in every view; the map draws a key only where it can (the regional weather in Región and
// Aproximación). The route of a screen reads the same choice to ask only for the reads of the keys that are on
// (regionReadsWanted): with nothing on, no weather is read. This page also keeps the choice in memory, so a choice
// still applies when the browser refuses storage. No function here ever throws.

export { WEATHER_LAYER_KEYS };

/** The screens whose maps remember a weather choice of their own. */
export const WEATHER_SCREENS = Object.freeze({
  console: 'panorama',
  monitoring: 'monitoreo',
  positions: 'posiciones',
  planning: 'planificacion',
  map: 'mapa',
});

/** Where a screen keeps its choice: one entry per screen. */
export const WEATHER_STORAGE_PREFIX = 'elevant-occ-map-weather:v1:';

const NONE = Object.freeze({});
const listeners = new Set();
// The choice of each screen on this page, for when storage is missing or refuses to answer; and the snapshot each
// screen last read, kept while nothing changes (useSyncExternalStore).
const pageChoices = new Map();
const snapshots = new Map();

const isScreen = screen => typeof screen === 'string' && screen.length > 0;
const storageKey = screen => `${WEATHER_STORAGE_PREFIX}${screen}`;

function localStore(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Only weather keys turned on, as `{ [key]: true }` in the menu's order. Anything else is dropped. */
export function cleanWeatherChoice(choice) {
  if (choice === null || typeof choice !== 'object') return NONE;
  const on = Array.isArray(choice) ? new Set(choice) : new Set(Object.keys(choice).filter(key => choice[key] === true));
  const keys = WEATHER_LAYER_KEYS.filter(key => on.has(key));
  return keys.length === 0 ? NONE : Object.freeze(Object.fromEntries(keys.map(key => [key, true])));
}

const sameChoice = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/** The choice `screen` keeps in `storage` (by default the browser's), or this page's when storage cannot be read. */
export function readWeatherChoice(screen, storage) {
  if (!isScreen(screen)) return NONE;
  const store = localStore(storage);
  try {
    const text = store?.getItem(storageKey(screen));
    if (typeof text === 'string') return cleanWeatherChoice(JSON.parse(text));
  } catch {
    // Bad JSON or a storage that refuses to answer: this page's choice.
  }
  return pageChoices.get(screen) ?? NONE;
}

/** Keeps `choice` for `screen` (nothing on removes the entry) and tells the maps and routes of this page. */
export function writeWeatherChoice(screen, choice, storage) {
  if (!isScreen(screen)) return;
  const clean = cleanWeatherChoice(choice);
  pageChoices.set(screen, clean);
  const store = localStore(storage);
  try {
    if (Object.keys(clean).length === 0) store?.removeItem(storageKey(screen));
    else store?.setItem(storageKey(screen), JSON.stringify(Object.keys(clean)));
  } catch {
    // Private windows and full storage: the choice still applies until the page closes.
  }
  listeners.forEach(listener => listener());
}

/** Turns one weather key of `screen` on or off. A key that is not a weather key changes nothing. */
export function setWeatherKey(screen, key, on, storage) {
  if (!isScreen(screen) || !WEATHER_LAYER_KEYS.includes(key)) return;
  const current = readWeatherChoice(screen, storage);
  if ((current[key] === true) === Boolean(on)) return;
  writeWeatherChoice(screen, { ...current, [key]: Boolean(on) }, storage);
}

/** Calls `listener` after every choice written on this page; returns the function that stops it. */
export function subscribeWeatherChoice(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// The snapshot of `screen`: the same object while its choice says the same.
function snapshotOf(screen) {
  const next = readWeatherChoice(screen);
  const last = snapshots.get(screen);
  if (last && sameChoice(last, next)) return last;
  snapshots.set(screen, next);
  return next;
}

/**
 * The weather `screen` shows (`{ [key]: true }` for each key on) and the function that turns a key on or off. A
 * `null` screen has no choice and changes nothing (a map whose page gives its own layers).
 */
export function useWeatherChoice(screen) {
  const remembered = isScreen(screen);
  const choice = useSyncExternalStore(subscribeWeatherChoice,
    () => (remembered ? snapshotOf(screen) : NONE), () => NONE);
  const setKey = useCallback((key, on) => {
    if (remembered) setWeatherKey(screen, key, on);
  }, [remembered, screen]);
  return [choice, setKey];
}

/** Whether any weather key is on in `choice`. */
export const anyWeatherOn = choice => WEATHER_LAYER_KEYS.some(key => choice?.[key] === true);

/**
 * The regional reads (features/weather/useRegionWeather.js) the keys on in `choice` need: the METAR stations read the
 * region, the SIGMETs theirs and the radar its index; the wind grid is drawn by no key yet, so it is never read.
 */
export function regionReadsWanted(choice) {
  const on = key => choice?.[key] === true;
  return Object.freeze({ region: on('weather.stations'), sigmets: on('weather.sigmet'), wind: false,
    radar: on('weather.radar') });
}

/** Forgets every choice of this page and of the browser's storage. For tests. */
export function resetWeatherChoicesForTests() {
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
