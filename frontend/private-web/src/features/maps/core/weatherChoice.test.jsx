import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAYER_CACHE_PREFIX, readMapLayerPreferences, setMapLayerPreference } from './mapLayerPreferences';
import {
  WEATHER_LAYER_KEYS, WEATHER_SCREENS, WEATHER_STORAGE_PREFIX, anyWeatherOn, cleanWeatherChoice, readWeatherChoice,
  regionReadsWanted, resetWeatherChoicesForTests, setWeatherKey, subscribeWeatherChoice, useWeatherChoice,
  writeWeatherChoice,
} from './weatherChoice';

const ACCOUNT = '2b7c4e1a-9d3f-4c5b-8e6a-1f2d3c4b5a69';

afterEach(() => resetWeatherChoicesForTests());

describe('weather choice (CLIMA-OPCIONAL, 29 November 2026; in the account since 10 December 2026)', () => {
  it('opens with nothing on, on every screen', () => {
    for (const screen of Object.values(WEATHER_SCREENS)) expect(readWeatherChoice(screen)).toEqual({});
    expect(anyWeatherOn(readWeatherChoice(WEATHER_SCREENS.console))).toBe(false);
    expect(regionReadsWanted({})).toEqual({ region: false, sigmets: false, wind: false, radar: false });
    expect(WEATHER_SCREENS).toEqual({ console: 'panorama', monitoring: 'monitoreo', positions: 'posiciones',
      planning: 'planificacion', map: 'mapa' });
    // The browser's entries of before, carried over once to the account (core/mapLayerPreferences.js).
    expect(WEATHER_STORAGE_PREFIX).toBe('elevant-occ-map-weather:v1:');
  });

  it('keeps only weather keys turned on, in the menu order, the same object for the same keys', () => {
    expect(cleanWeatherChoice({ 'weather.radar': true, 'weather.loop': true, route: true, 'weather.wind': false }))
      .toEqual({ 'weather.loop': true, 'weather.radar': true });
    expect(cleanWeatherChoice(['weather.sigmet', 'nope'])).toEqual({ 'weather.sigmet': true });
    expect(cleanWeatherChoice(null)).toEqual({});
    expect(cleanWeatherChoice(['weather.radar', 'weather.loop'])).toBe(cleanWeatherChoice({ 'weather.loop': true,
      'weather.radar': true, rings: false }));
    expect(WEATHER_LAYER_KEYS).toContain('weather.stations');
  });

  it("is each screen's own choice, else the general one of the layers menus", () => {
    setWeatherKey(WEATHER_SCREENS.console, 'weather.radar', true);
    setWeatherKey(WEATHER_SCREENS.monitoring, 'weather.wind', true);
    expect(readWeatherChoice(WEATHER_SCREENS.console)).toEqual({ 'weather.radar': true });
    expect(readWeatherChoice(WEATHER_SCREENS.monitoring)).toEqual({ 'weather.wind': true });
    expect(readWeatherChoice(WEATHER_SCREENS.positions)).toEqual({});
    expect(readMapLayerPreferences(WEATHER_SCREENS.console).origins).toEqual({ 'weather.radar': 'screen' });
    // «Todas las pantallas»: every screen shows it, the screens' own choice of the key goes.
    setMapLayerPreference(WEATHER_SCREENS.positions, 'general', 'weather.radar', true);
    expect(readWeatherChoice(WEATHER_SCREENS.positions)).toEqual({ 'weather.radar': true });
    expect(readWeatherChoice(WEATHER_SCREENS.monitoring)).toEqual({ 'weather.radar': true, 'weather.wind': true });
    // Off for one screen alone.
    setWeatherKey(WEATHER_SCREENS.console, 'weather.radar', false);
    expect(readWeatherChoice(WEATHER_SCREENS.console)).toEqual({});
    expect(readWeatherChoice(WEATHER_SCREENS.positions)).toEqual({ 'weather.radar': true });
    // A key that is not a weather key changes nothing.
    setWeatherKey(WEATHER_SCREENS.console, 'route', false);
    expect(readMapLayerPreferences(WEATHER_SCREENS.console).chosen).toEqual({ 'weather.radar': false });
    writeWeatherChoice(WEATHER_SCREENS.map, ['weather.loop', 'weather.sigmet']);
    writeWeatherChoice(WEATHER_SCREENS.map, ['weather.sigmet']);
    expect(readWeatherChoice(WEATHER_SCREENS.map)).toEqual({ 'weather.sigmet': true });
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
    // Another key of the layers menus leaves the weather as it was: the route asks for nothing new.
    const stations = result.current[0];
    act(() => setMapLayerPreference(WEATHER_SCREENS.console, 'screen', 'rings', false));
    expect(result.current[0]).toBe(stations);
    const none = renderHook(() => useWeatherChoice(null));
    act(() => none.result.current[1]('weather.radar', true));
    expect(none.result.current[0]).toEqual({});
  });

  it('follows what another tab of the account turns on', () => {
    const events = Object.assign(new EventTarget(), { document: new EventTarget() });
    const server = { read: vi.fn(() => new Promise(() => {})), save: vi.fn(() => new Promise(() => {})) };
    resetWeatherChoicesForTests({ adapter: server, storage: window.localStorage, readAccountId: () => ACCOUNT, events });
    const { result } = renderHook(() => useWeatherChoice(WEATHER_SCREENS.monitoring));
    const heard = vi.fn();
    const stop = subscribeWeatherChoice(heard);
    expect(result.current[0]).toEqual({});
    expect(server.read).toHaveBeenCalledTimes(1);
    const key = `${LAYER_CACHE_PREFIX}${ACCOUNT}`;
    act(() => {
      window.localStorage.setItem(key, JSON.stringify({ version: null, updatedAt: null, doc: { general: {}, screens: {} },
        ops: [{ id: 'other-tab-1', at: Date.now(), kind: 'set', scope: 'screen', screen: 'monitoreo',
          key: 'weather.sigmet', on: true }], migratedAt: Date.now(), readAt: Date.now() }));
      events.dispatchEvent(new StorageEvent('storage', { key }));
    });
    expect(result.current[0]).toEqual({ 'weather.sigmet': true });
    expect(regionReadsWanted(result.current[0]).sigmets).toBe(true);
    expect(heard).toHaveBeenCalled();
    stop();
  });
});
