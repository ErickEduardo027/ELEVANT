import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  WEATHER_LAYER_KEYS, WEATHER_SCREENS, WEATHER_STORAGE_PREFIX, anyWeatherOn, cleanWeatherChoice, readWeatherChoice,
  regionReadsWanted, resetWeatherChoicesForTests, setWeatherKey, useWeatherChoice, writeWeatherChoice,
} from './weatherChoice';

// A Storage in memory that can be told to refuse every call, as a private window may.
function memoryStorage({ refuse = false } = {}) {
  const items = new Map();
  const guard = () => {
    if (refuse) throw new DOMException('The storage refused.', 'SecurityError');
  };
  return {
    items,
    getItem: key => { guard(); return items.has(key) ? items.get(key) : null; },
    setItem: (key, value) => { guard(); items.set(key, String(value)); },
    removeItem: key => { guard(); items.delete(key); },
  };
}

afterEach(() => resetWeatherChoicesForTests());

describe('weather choice (CLIMA-OPCIONAL, 29 November 2026)', () => {
  it('opens with nothing on, on every screen', () => {
    for (const screen of Object.values(WEATHER_SCREENS)) expect(readWeatherChoice(screen)).toEqual({});
    expect(anyWeatherOn(readWeatherChoice(WEATHER_SCREENS.console))).toBe(false);
    expect(regionReadsWanted({})).toEqual({ region: false, sigmets: false, wind: false, radar: false });
  });

  it('keeps only weather keys turned on, in the menu order', () => {
    expect(cleanWeatherChoice({ 'weather.radar': true, 'weather.loop': true, route: true, 'weather.wind': false }))
      .toEqual({ 'weather.loop': true, 'weather.radar': true });
    expect(cleanWeatherChoice(['weather.sigmet', 'nope'])).toEqual({ 'weather.sigmet': true });
    expect(cleanWeatherChoice(null)).toEqual({});
    expect(WEATHER_LAYER_KEYS).toContain('weather.stations');
  });

  it('remembers each screen apart in the browser, and a key off leaves no entry', () => {
    const storage = memoryStorage();
    setWeatherKey(WEATHER_SCREENS.console, 'weather.radar', true, storage);
    setWeatherKey(WEATHER_SCREENS.monitoring, 'weather.wind', true, storage);
    expect(storage.items.get(`${WEATHER_STORAGE_PREFIX}panorama`)).toBe('["weather.radar"]');
    expect(readWeatherChoice(WEATHER_SCREENS.console, storage)).toEqual({ 'weather.radar': true });
    expect(readWeatherChoice(WEATHER_SCREENS.monitoring, storage)).toEqual({ 'weather.wind': true });
    expect(readWeatherChoice(WEATHER_SCREENS.positions, storage)).toEqual({});
    setWeatherKey(WEATHER_SCREENS.console, 'weather.radar', false, storage);
    expect(storage.items.has(`${WEATHER_STORAGE_PREFIX}panorama`)).toBe(false);
    // A key that is not a weather key changes nothing.
    setWeatherKey(WEATHER_SCREENS.console, 'route', true, storage);
    expect(readWeatherChoice(WEATHER_SCREENS.console, storage)).toEqual({});
  });

  it('still applies on this page when the browser refuses storage, and bad JSON reads as nothing', () => {
    const refusing = memoryStorage({ refuse: true });
    expect(() => writeWeatherChoice(WEATHER_SCREENS.positions, ['weather.wind'], refusing)).not.toThrow();
    expect(readWeatherChoice(WEATHER_SCREENS.positions, refusing)).toEqual({ 'weather.wind': true });
    const bad = memoryStorage();
    bad.items.set(`${WEATHER_STORAGE_PREFIX}mapa`, '{not json');
    expect(readWeatherChoice(WEATHER_SCREENS.map, bad)).toEqual({});
  });

  it('the stations need the region, the SIGMETs theirs and the radar its index; nothing reads the wind grid', () => {
    expect(regionReadsWanted({ 'weather.stations': true })).toEqual({ region: true, sigmets: false, wind: false,
      radar: false });
    expect(regionReadsWanted({ 'weather.sigmet': true, 'weather.radar': true })).toEqual({ region: false,
      sigmets: true, wind: false, radar: true });
    expect(regionReadsWanted({ 'weather.loop': true, 'weather.goes': true, 'weather.wind': true })).toEqual({
      region: false, sigmets: false, wind: false, radar: false });
  });

  it('useWeatherChoice follows the screen and changes it; a null screen has no choice', () => {
    const { result } = renderHook(() => useWeatherChoice(WEATHER_SCREENS.console));
    expect(result.current[0]).toEqual({});
    const first = result.current[0];
    act(() => result.current[1]('weather.stations', true));
    expect(result.current[0]).toEqual({ 'weather.stations': true });
    expect(result.current[0]).not.toBe(first);
    expect(readWeatherChoice(WEATHER_SCREENS.console)).toEqual({ 'weather.stations': true });
    const none = renderHook(() => useWeatherChoice(null));
    act(() => none.result.current[1]('weather.radar', true));
    expect(none.result.current[0]).toEqual({});
  });
});
