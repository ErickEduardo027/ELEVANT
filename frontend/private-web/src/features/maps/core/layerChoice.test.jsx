import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYER_SCREEN, cleanLayerChoices, layerChoicesForView, migrateLegacyLayerChoices, readLayerChoices,
  resetLayerChoicesForTests, setLayerChoice, useLayerChoices,
} from './layerChoice';
import { LAYERS_STORAGE_PREFIX, LAYERS_V1_STORAGE_KEY, resolveLayers } from './layersMenu';
import { WEATHER_SCREENS } from './weatherChoice';

// A Storage in memory that can be told to refuse every call, as a private window may.
function memoryStorage(initial = {}, { refuse = false } = {}) {
  const items = new Map(Object.entries(initial));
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

const keyOf = screenId => `${LAYERS_STORAGE_PREFIX}${screenId}`;

beforeEach(() => {
  window.localStorage.clear();
  resetLayerChoicesForTests();
});
afterEach(() => {
  window.localStorage.clear();
  resetLayerChoicesForTests();
});

describe('layer choices per screen (CN-64)', () => {
  it('keeps each view of each screen apart, as chosen, even when a choice equals the default', () => {
    const storage = memoryStorage();
    // The rings off in Región, then on and off again in Aeródromo (off is its default): Región keeps its own.
    setLayerChoice('panorama', 'region', 'rings', false, storage);
    setLayerChoice('panorama', 'airfield', 'rings', true, storage);
    setLayerChoice('panorama', 'airfield', 'rings', false, storage);
    expect(storage.items.get(keyOf('panorama'))).toBe('{"region":{"rings":false},"airfield":{"rings":false}}');
    const choices = readLayerChoices('panorama', storage);
    expect(resolveLayers('region', layerChoicesForView(choices, 'region')).rings).toBe(false);
    expect(resolveLayers('approach', layerChoicesForView(choices, 'approach')).rings).toBe(true);
    // Another screen keeps nothing of it.
    expect(readLayerChoices('monitoreo', storage)).toEqual({});
    expect(storage.items.has(keyOf('monitoreo'))).toBe(false);
  });

  it('writes over what is stored now, never over an old copy (two tabs)', () => {
    const storage = memoryStorage();
    setLayerChoice('monitoreo', 'region', 'traffic.labels', true, storage);
    // Another tab writes its own choice in the meantime.
    storage.setItem(keyOf('monitoreo'), '{"region":{"traffic.labels":true},"approach":{"navaids":false}}');
    setLayerChoice('monitoreo', 'region', 'route', false, storage);
    expect(JSON.parse(storage.items.get(keyOf('monitoreo')))).toEqual({
      region: { 'traffic.labels': true, route: false }, approach: { navaids: false },
    });
  });

  it('never keeps a locked key, a weather key, an unknown key or view', () => {
    const storage = memoryStorage();
    setLayerChoice('mapa', 'region', 'traffic.aviam', false, storage);
    setLayerChoice('mapa', 'region', 'weather.radar', true, storage);
    setLayerChoice('mapa', 'region', 'fir', true, storage);
    setLayerChoice('mapa', 'moon', 'rings', true, storage);
    setLayerChoice('', 'region', 'rings', true, storage);
    expect(storage.items.size).toBe(0);
    expect(cleanLayerChoices({ region: { rings: 'no', route: false, 'weather.goes': true }, moon: { rings: true }, ramp: [] }))
      .toEqual({ region: { route: false } });
    for (const text of ['{not json', '[]', '"route"', 'null', '42']) {
      expect(readLayerChoices('mapa', memoryStorage({ [keyOf('mapa')]: text })), text).toEqual({});
    }
  });

  it('tolerates a storage that refuses: the choice lasts on this page', () => {
    const refusing = memoryStorage({}, { refuse: true });
    expect(() => setLayerChoice('posiciones', 'airfield', 'navaids', false, refusing)).not.toThrow();
    expect(readLayerChoices('posiciones', refusing)).toEqual({ airfield: { navaids: false } });
    expect(() => migrateLegacyLayerChoices(refusing)).not.toThrow();
  });

  it('a full storage that still reads: the refused choice applies over the stored entry until a write succeeds', () => {
    const full = memoryStorage({ [keyOf('panorama')]: '{"region":{"route":true}}' });
    full.setItem = () => { throw new DOMException('The quota was exceeded.', 'QuotaExceededError'); };
    setLayerChoice('panorama', 'region', 'route', false, full);
    expect(readLayerChoices('panorama', full)).toEqual({ region: { route: false } });
    // The next choice starts from this page's, not from the stored entry.
    setLayerChoice('panorama', 'region', 'rings', false, full);
    expect(readLayerChoices('panorama', full)).toEqual({ region: { rings: false, route: false } });
    expect(full.items.get(keyOf('panorama'))).toBe('{"region":{"route":true}}');
    // Once the browser stores again, the stored entry is the choice.
    full.setItem = (key, value) => { full.items.set(key, String(value)); };
    setLayerChoice('panorama', 'region', 'route', true, full);
    expect(readLayerChoices('panorama', full)).toEqual({ region: { rings: false, route: true } });
    expect(JSON.parse(full.items.get(keyOf('panorama')))).toEqual({ region: { rings: false, route: true } });
  });

  it('carries the browser entry of before CN-64 over to every view of the screens with a menu once, then removes it', () => {
    const storage = memoryStorage({
      [LAYERS_V1_STORAGE_KEY]: '{"rings":false,"traffic.labels":true,"weather.goes":true,"traffic.aviam":false}',
      // A screen that already keeps its own choices keeps them.
      [keyOf('panorama')]: '{"ramp":{"route":false}}',
    });
    expect(readLayerChoices('monitoreo', storage).region).toEqual({ 'traffic.labels': true, rings: false });
    expect(storage.items.has(LAYERS_V1_STORAGE_KEY)).toBe(false);
    for (const screenId of ['monitoreo', 'posiciones']) {
      const choices = JSON.parse(storage.items.get(keyOf(screenId)));
      expect(Object.keys(choices), screenId).toEqual(['world', 'region', 'approach', 'airfield', 'ramp']);
      expect(choices.approach, screenId).toEqual({ 'traffic.labels': true, rings: false });
    }
    expect(storage.items.get(keyOf('panorama'))).toBe('{"ramp":{"route":false}}');
    // Planificación and «mapa» show no layers menu: a copy there could never be changed, so they keep the defaults.
    for (const screenId of ['planificacion', 'mapa']) {
      expect(storage.items.has(keyOf(screenId)), screenId).toBe(false);
      expect(readLayerChoices(screenId, storage), screenId).toEqual({});
    }
    // Once: a later choice is never overwritten by it.
    setLayerChoice('posiciones', 'region', 'rings', true, storage);
    expect(readLayerChoices('posiciones', storage).region.rings).toBe(true);
    // An old entry with nothing to carry is only removed.
    const empty = memoryStorage({ [LAYERS_V1_STORAGE_KEY]: '{"weather.goes":true}' });
    migrateLegacyLayerChoices(empty);
    expect([...empty.items.keys()]).toEqual([]);
  });

  it('the screens are those that keep their weather, and maps without one share «mapa»', () => {
    expect(DEFAULT_LAYER_SCREEN).toBe(WEATHER_SCREENS.map);
  });

  function Probe({ screenId }) {
    const [choices, setChoice] = useLayerChoices(screenId);
    return (
      <button type="button" data-testid={`probe-${screenId ?? 'none'}`} data-choices={JSON.stringify(choices)}
        onClick={() => setChoice('region', 'rings', false)}>
        Elegir
      </button>
    );
  }
  const choicesOf = id => JSON.parse(screen.getByTestId(id).getAttribute('data-choices'));

  it('the maps of this page and of another tab follow each choice', () => {
    render(<><Probe screenId="panorama" /><Probe screenId="panorama" /><Probe screenId={null} /></>);
    const [first, second] = screen.getAllByTestId('probe-panorama');
    act(() => first.click());
    expect(JSON.parse(second.getAttribute('data-choices'))).toEqual({ region: { rings: false } });
    // A map whose page gives its own layers keeps nothing.
    act(() => screen.getByTestId('probe-none').click());
    expect(choicesOf('probe-none')).toEqual({});
    expect(window.localStorage.getItem(keyOf('panorama'))).toBe('{"region":{"rings":false}}');

    // Another tab of this browser writes: the storage event brings it here.
    act(() => {
      window.localStorage.setItem(keyOf('panorama'), '{"region":{"rings":true},"approach":{"navaids":false}}');
      window.dispatchEvent(new StorageEvent('storage', { key: keyOf('panorama') }));
    });
    expect(JSON.parse(second.getAttribute('data-choices'))).toEqual({ region: { rings: true }, approach: { navaids: false } });
    // Another tab clears the storage.
    act(() => {
      window.localStorage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    expect(JSON.parse(first.getAttribute('data-choices'))).toEqual({});
  });
});
