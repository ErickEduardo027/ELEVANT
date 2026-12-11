'use client';

import { useCallback, useMemo } from 'react';
import { MAP_LAYER_SCREENS, WEATHER_LAYER_KEYS, WEATHER_V1_STORAGE_PREFIX } from './layersMenu';
import {
  readMapLayerPreferences, resetMapLayerPreferencesForTests, setMapLayerPreference, subscribeMapLayerPreferences,
  useMapLayerPreferences,
} from './mapLayerPreferences';

// The weather a person chose to see on each OCC map (CLIMA-OPCIONAL, decision of Erick of 29 November 2026: «no
// literalmente quites el clima pero déjalo opcional cliqueable para elegir qué ver del clima… ahora mismo quiero
// rendimiento fluido en todos los mapas»). Every weather key of the layers menu opens off on the three maps
// (core/layersMenu.js). Since 10 December 2026 what a person turns on is one more choice of the layers kept in the
// account (core/mapLayerPreferences.js: the screen's own choice, else the general one), so this module only reads it
// for the routes: the route of a screen asks only for the reads of the keys that are on (regionReadsWanted), and with
// nothing on, no weather is read. No function here ever throws.

export { WEATHER_LAYER_KEYS };

/** The screens of the OCC maps (core/layersMenu.js: MAP_LAYER_SCREENS). */
export const WEATHER_SCREENS = MAP_LAYER_SCREENS;

/** Where each screen kept the weather keys it turned on until 10 December 2026, carried over once to the account. */
export const WEATHER_STORAGE_PREFIX = WEATHER_V1_STORAGE_PREFIX;

const NONE = Object.freeze({});
// One object per set of keys on, so a route sees the same choice while its weather says the same.
const choices = new Map();

const isScreen = screen => typeof screen === 'string' && screen.length > 0;

/** Only weather keys turned on, as `{ [key]: true }` in the menu's order. Anything else is dropped. */
export function cleanWeatherChoice(choice) {
  if (choice === null || typeof choice !== 'object') return NONE;
  const on = Array.isArray(choice) ? new Set(choice) : new Set(Object.keys(choice).filter(key => choice[key] === true));
  const keys = WEATHER_LAYER_KEYS.filter(key => on.has(key));
  if (keys.length === 0) return NONE;
  const text = keys.join(',');
  if (!choices.has(text)) choices.set(text, Object.freeze(Object.fromEntries(keys.map(key => [key, true]))));
  return choices.get(text);
}

/** The weather keys `screen` shows now (`{ [key]: true }`): its own choice, else the general one. */
export function readWeatherChoice(screen) {
  return isScreen(screen) ? cleanWeatherChoice(readMapLayerPreferences(screen).chosen) : NONE;
}

/** Turns one weather key on or off for `screen` alone. A key that is not a weather key changes nothing. */
export function setWeatherKey(screen, key, on) {
  if (!isScreen(screen) || !WEATHER_LAYER_KEYS.includes(key)) return;
  if ((readWeatherChoice(screen)[key] === true) === Boolean(on)) return;
  setMapLayerPreference(screen, 'screen', key, Boolean(on));
}

/** Shows for `screen` the weather keys of `choice` and none other. */
export function writeWeatherChoice(screen, choice) {
  if (!isScreen(screen)) return;
  const wanted = cleanWeatherChoice(choice);
  for (const key of WEATHER_LAYER_KEYS) setWeatherKey(screen, key, wanted[key] === true);
}

/** Calls `listener` after every change of the layers; returns the function that stops it. */
export const subscribeWeatherChoice = listener => subscribeMapLayerPreferences(null, listener);

/**
 * The weather `screen` shows (`{ [key]: true }` for each key on) and the function that turns a key on or off for that
 * screen. A `null` screen has no choice and changes nothing (a map whose page gives its own layers).
 */
export function useWeatherChoice(screen) {
  const named = isScreen(screen) ? screen : null;
  const { chosen } = useMapLayerPreferences(named);
  const choice = useMemo(() => (named === null ? NONE : cleanWeatherChoice(chosen)), [named, chosen]);
  const setKey = useCallback((key, on) => {
    if (named !== null) setWeatherKey(named, key, on);
  }, [named]);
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

/** Forgets every choice of this page and of the browser's storage (core/mapLayerPreferences.js). For tests. */
export function resetWeatherChoicesForTests(options) {
  resetMapLayerPreferencesForTests(options);
}
