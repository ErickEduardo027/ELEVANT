import { describe, expect, it, vi } from 'vitest';
import {
  createGlobeProgramWarmup, createMercatorSymbolWarmup, GLOBE_ONLY_PROGRAMS, GLOBE_SHADER_VARIANT, globeMaxZoom, globeShaderVariant, symbolProgramVariants,
} from './globeProgramWarmup';

const MERCATOR = Object.freeze({ name: 'mercator', define: '#define MERCATOR', prelude: { vertexSource: 'm' } });
const GLOBE = Object.freeze({ shaderVariantName: 'globe', shaderDefine: '#define GLOBE', shaderPreludeCode: { vertexSource: 'g' } });

// MapLibre 6.16's ProgramCache, in small: it keys a program by name, configuration, projection and defines.
function fakeCache() {
  const linked = [];
  const cache = {
    programs: {},
    getProgram(variant) {
      const key = `${variant.name}${variant.programConfiguration?.cacheKey ?? ''}/${variant.projectionShaderVariant.name}`
        + `${(variant.defines ?? []).join('/')}`;
      if (!this.programs[key]) {
        linked.push(key);
        this.programs[key] = { key };
      }
      return this.programs[key];
    },
  };
  return { cache, linked };
}

function fakeMap({ projection = { name: 'globe', _verticalPerspectiveProjection: GLOBE }, moving = false } = {}) {
  const { cache, linked } = fakeCache();
  const map = { painter: { programCache: cache }, style: { projection }, isMoving: vi.fn(() => moving) };
  return { map, cache, linked };
}

// The idle callbacks, run by hand.
function idleQueue() {
  const tasks = [];
  return {
    requestIdle: task => {
      const entry = { task, cancelled: false };
      tasks.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
    runOne() {
      const entry = tasks.shift();
      if (entry && !entry.cancelled) entry.task();
      return entry !== undefined;
    },
    size: () => tasks.filter(entry => !entry.cancelled).length,
  };
}

const draw = (cache, name, cacheKey = '', projectionShaderVariant = MERCATOR) =>
  cache.getProgram({ name, programConfiguration: cacheKey ? { cacheKey } : null, projectionShaderVariant, defines: [] });

describe('the globe program warm-up (PERF-FLUIDEZ, 2026-11-29)', () => {
  it('reads the globe variant from a GlobeProjection, and none from a Mercator map', () => {
    expect(globeShaderVariant(fakeMap().map)).toEqual({
      name: GLOBE_SHADER_VARIANT, define: '#define GLOBE', prelude: { vertexSource: 'g' },
    });
    expect(globeShaderVariant(fakeMap({ projection: { name: 'mercator' } }).map)).toBeNull();
    expect(globeShaderVariant({})).toBeNull();
  });

  it('does nothing on a Mercator map or without a program cache', () => {
    const mercator = fakeMap({ projection: { name: 'mercator' } });
    const original = mercator.cache.getProgram;
    const warmup = createGlobeProgramWarmup(mercator.map, { requestIdle: idleQueue().requestIdle });
    expect(mercator.cache.getProgram).toBe(original);
    warmup.kick();
    expect(warmup.pendingCount()).toBe(0);
    expect(createGlobeProgramWarmup({ style: { projection: { name: 'globe', _verticalPerspectiveProjection: GLOBE } } })
      .pendingCount()).toBe(0);
  });

  it('links the globe variant of every Mercator program drawn, one per idle callback, and never twice', () => {
    const { map, cache, linked } = fakeMap();
    const idle = idleQueue();
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle, globeOnly: [] });
    draw(cache, 'fill', '/a_color');
    draw(cache, 'line', '/u_width');
    draw(cache, 'fill', '/a_color');
    expect(linked).toEqual(['fill/a_color/mercator', 'line/u_width/mercator']);
    expect(warmup.pendingCount()).toBe(2);

    warmup.kick();
    warmup.kick();
    expect(idle.size()).toBe(1);
    idle.runOne();
    expect(linked.at(-1)).toBe('fill/a_color/globe');
    expect(idle.size()).toBe(1);
    idle.runOne();
    expect(linked.at(-1)).toBe('line/u_width/globe');
    expect(idle.size()).toBe(0);
    expect(warmup.warmedCount()).toBe(2);

    // The world now draws them from the cache: nothing is linked in its frame.
    const before = linked.length;
    draw(cache, 'fill', '/a_color', { name: 'globe', define: '#define GLOBE', prelude: GLOBE.shaderPreludeCode });
    draw(cache, 'line', '/u_width', { name: 'globe', define: '#define GLOBE', prelude: GLOBE.shaderPreludeCode });
    expect(linked.length).toBe(before);
    // Drawn again in Mercator: already warmed, nothing queued.
    draw(cache, 'fill', '/a_color');
    expect(warmup.pendingCount()).toBe(0);
  });

  it('skips what the world already drew itself', () => {
    const { map, cache, linked } = fakeMap();
    const idle = idleQueue();
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle, globeOnly: [] });
    draw(cache, 'circle');
    draw(cache, 'circle', '', { name: 'globe', define: '#define GLOBE', prelude: {} });
    expect(warmup.pendingCount()).toBe(0);
    warmup.kick();
    expect(idle.size()).toBe(0);
    expect(linked).toEqual(['circle/mercator', 'circle/globe']);
  });

  it('waits while the map moves, and tries again later', () => {
    vi.useFakeTimers();
    try {
      const moving = { value: true };
      const { map, cache, linked } = fakeMap();
      map.isMoving = () => moving.value;
      const idle = idleQueue();
      const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle, retryMs: 100, globeOnly: [] });
      draw(cache, 'fill');
      warmup.kick();
      idle.runOne();
      expect(linked).toEqual(['fill/mercator']);
      moving.value = false;
      vi.advanceTimersByTime(100);
      idle.runOne();
      expect(linked).toEqual(['fill/mercator', 'fill/globe']);
    } finally {
      vi.useRealTimers();
    }
  });

  // Integration with SEG-05 (2026-11-29): the Mercator warm-up (programWarmup.js) wraps nothing; while one of its steps
  // is on the map the globe's warm-up neither notes what its frames draw nor links a program.
  it('notes nothing and links nothing while a step of the Mercator warm-up is on the map', () => {
    vi.useFakeTimers();
    try {
      const busy = { value: true };
      const { map, cache, linked } = fakeMap();
      const original = cache.getProgram;
      const idle = idleQueue();
      const warmup = createGlobeProgramWarmup(map, {
        requestIdle: idle.requestIdle, retryMs: 100, globeOnly: [], busy: () => busy.value,
      });
      // One wrapper on the cache.
      expect(cache.getProgram).not.toBe(original);
      draw(cache, 'fillExtrusion', '/a_height');
      expect(warmup.pendingCount()).toBe(0);
      busy.value = false;
      draw(cache, 'fill', '/a_color');
      expect(warmup.pendingCount()).toBe(1);
      // A step that starts meanwhile waits for the Mercator one to end.
      busy.value = true;
      warmup.kick();
      idle.runOne();
      expect(linked).toEqual(['fillExtrusion/a_height/mercator', 'fill/a_color/mercator']);
      busy.value = false;
      vi.advanceTimersByTime(100);
      idle.runOne();
      expect(linked.at(-1)).toBe('fill/a_color/globe');
      // A program first drawn by the Mercator warm-up and then by a layer of the map is noted then.
      draw(cache, 'fillExtrusion', '/a_height');
      expect(warmup.pendingCount()).toBe(1);
      warmup.stop();
      expect(cache.getProgram).toBe(original);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a program that fails to link and goes on with the next one', () => {
    const { map, cache, linked } = fakeMap();
    const original = cache.getProgram;
    cache.getProgram = function failing(variant) {
      if (variant.name === 'broken' && variant.projectionShaderVariant.name === 'globe') throw new Error('link');
      return original.call(this, variant);
    };
    const idle = idleQueue();
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle, globeOnly: [] });
    draw(cache, 'broken');
    draw(cache, 'fill');
    warmup.kick();
    idle.runOne();
    idle.runOne();
    expect(linked).toEqual(['broken/mercator', 'fill/mercator', 'fill/globe']);
    expect(warmup.pendingCount()).toBe(0);
  });

  it('puts the cache back on stop, and ends when the painter is replaced', () => {
    const { map, cache } = fakeMap();
    const original = cache.getProgram;
    const idle = idleQueue();
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle, globeOnly: [] });
    expect(cache.getProgram).not.toBe(original);
    draw(cache, 'fill');
    warmup.kick();
    map.painter = { programCache: fakeCache().cache };
    idle.runOne();
    expect(cache.getProgram).toBe(original);
    expect(warmup.pendingCount()).toBe(0);

    const second = fakeMap();
    const own = second.cache.getProgram;
    const other = createGlobeProgramWarmup(second.map, { requestIdle: idle.requestIdle, globeOnly: [] });
    draw(second.cache, 'line');
    other.kick();
    other.stop();
    expect(second.cache.getProgram).toBe(own);
    expect(idle.size()).toBe(0);
  });
  it('warms first the programs only the globe draws: its depth pass and its atmosphere', () => {
    expect(GLOBE_ONLY_PROGRAMS).toEqual(['depth', 'atmosphere']);
    const { map, linked } = fakeMap();
    const idle = idleQueue();
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle });
    expect(warmup.pendingCount()).toBe(2);
    warmup.kick();
    idle.runOne();
    idle.runOne();
    expect(linked).toEqual(['depth/globe', 'atmosphere/globe']);
  });

  it('plans the symbol programs of the visible layers the globe can draw, as SymbolBucket would ask for them', () => {
    // MapLibre's ProgramConfiguration, in small: its cacheKey names the properties it binds of the filter.
    class Configuration {
      constructor(layer, zoom, filter) {
        this.cacheKey = Object.keys(layer.paintSpec).filter(filter).map(key => `/u_${key}`).join('');
      }
    }
    const symbol = (id, layout, extra = {}) => ({
      type: 'symbol', id, visibility: 'visible', minzoom: undefined, paint: {}, paintSpec: { 'text-color': 1, 'icon-opacity': 1 },
      layout: { get: () => ({ value: { kind: 'constant', value: { name: layout['icon-image'] ?? '' } } }) },
      serialize: () => ({ layout }), ...extra,
    });
    const layers = {
      tags: symbol('tags', { 'text-field': ['format', ['get', 'cs'], ['image', 'plate']] }),
      icons: symbol('icons', { 'icon-image': 'jet' }),
      plain: symbol('plain', { 'icon-image': 'pin' }),
      hidden: symbol('hidden', { 'text-field': 'x' }, { visibility: 'none' }),
      stands: symbol('stands', { 'text-field': 'x' }, { minzoom: 13 }),
      fill: { type: 'fill', id: 'fill', paint: {} },
    };
    const map = {
      getLayersOrder: () => Object.keys(layers),
      getLayer: id => layers[id],
      getZoom: () => 5,
      getProjection: () => ({ type: ['interpolate', ['linear'], ['zoom'], 3.9, 'vertical-perspective', 5.85, 'mercator'] }),
      style: { getImage: name => ({ jet: { sdf: true }, pin: { sdf: false } })[name] ?? null },
    };
    expect(globeMaxZoom(map)).toBe(5.85);
    expect(globeMaxZoom({ getProjection: () => ({ type: 'mercator' }) })).toBe(Infinity);
    expect(symbolProgramVariants(map, Configuration).map(variant => `${variant.name}${variant.programConfiguration.cacheKey}`))
      .toEqual(['symbolSDF/u_text-color', 'symbolTextAndIcon/u_text-color', 'symbolSDF/u_icon-opacity',
        'symbolIcon/u_icon-opacity']);
    expect(symbolProgramVariants({}, Configuration)).toEqual([]);
  });
});

describe('the Mercator symbol warm-up (SEG-05, 1-dic)', () => {
  // MapLibre's ProgramConfiguration, in small: its cacheKey names the properties it binds of the filter.
  class Configuration {
    constructor(layer, zoom, filter) {
      this.cacheKey = Object.keys(layer.paintSpec).filter(filter).map(key => `/u_${key}`).join('');
    }
  }
  const symbol = (id, layout, paintSpec, extra = {}) => ({
    type: 'symbol', id, visibility: 'visible', minzoom: undefined, paint: {}, paintSpec,
    layout: { get: () => ({ value: { kind: 'constant', value: { name: layout['icon-image'] ?? '' } } }) },
    serialize: () => ({ layout }), ...extra,
  });

  function mercatorMap({ moving = false } = {}) {
    const { cache, linked } = fakeCache();
    const layers = {
      tags: symbol('tags', { 'text-field': ['get', 'cs'] }, { 'text-color': 1 }),
      // The ramp's words: from zoom 15, where the globe is long gone; another configuration.
      stands: symbol('stands', { 'text-field': ['get', 'code'] }, { 'text-color': 1, 'text-halo-width': 1 },
        { minzoom: 15 }),
    };
    const map = {
      painter: { programCache: cache },
      style: { projection: { name: 'mercator' } },
      isMoving: vi.fn(() => moving),
      getLayersOrder: () => Object.keys(layers),
      getLayer: id => layers[id],
      getZoom: () => 12,
      getProjection: () => ({ type: 'mercator' }),
    };
    return { map, cache, linked };
  }
  const drawWith = (cache, name, configuration) => cache.getProgram({
    name, programConfiguration: configuration, projectionShaderVariant: MERCATOR, showOverdrawInspector: false,
    useTerrain: false, defines: [],
  });

  it('links at rest, one per idle callback, the symbol programs the map has not drawn yet', () => {
    const { map, cache, linked } = mercatorMap();
    const idle = idleQueue();
    const warmup = createMercatorSymbolWarmup(map, { requestIdle: idle.requestIdle });
    // The first frame draws a fill and the tags: the warm-up learns the configuration and plans the symbols.
    drawWith(cache, 'fill', new Configuration({ paintSpec: { 'fill-color': 1 } }, 12, () => true));
    drawWith(cache, 'symbolSDF', new Configuration({ paintSpec: { 'text-color': 1 } }, 12, () => true));
    expect(warmup.pendingCount()).toBe(1);
    warmup.kick();
    idle.runOne();
    expect(linked.at(-1)).toBe('symbolSDF/u_text-color/u_text-halo-width/mercator');
    expect(warmup.pendingCount()).toBe(0);
    // «Seguir en 3D» reaches the ramp: its words draw from the cache, nothing is linked in that frame.
    const before = linked.length;
    drawWith(cache, 'symbolSDF', new Configuration({ paintSpec: { 'text-color': 1, 'text-halo-width': 1 } }, 15,
      () => true));
    expect(linked.length).toBe(before);
    warmup.stop();
  });

  it('waits while the map moves or a step of the other warm-up is on the map', () => {
    const { map, cache, linked } = mercatorMap({ moving: true });
    const idle = idleQueue();
    let busy = false;
    const warmup = createMercatorSymbolWarmup(map, { requestIdle: idle.requestIdle, retryMs: 10, busy: () => busy });
    drawWith(cache, 'fill', new Configuration({ paintSpec: {} }, 12, () => true));
    const count = linked.length;
    vi.useFakeTimers();
    try {
      warmup.kick();
      idle.runOne();
      expect(linked.length).toBe(count);
      map.isMoving.mockReturnValue(false);
      busy = true;
      vi.advanceTimersByTime(10);
      idle.runOne();
      expect(linked.length).toBe(count);
      busy = false;
      vi.advanceTimersByTime(10);
      idle.runOne();
      expect(linked.length).toBe(count + 1);
    } finally {
      vi.useRealTimers();
      warmup.stop();
    }
  });

  it('puts the cache back on stop, and does nothing without a program cache', () => {
    const { map, cache } = mercatorMap();
    const original = cache.getProgram;
    const warmup = createMercatorSymbolWarmup(map, { requestIdle: idleQueue().requestIdle });
    expect(cache.getProgram).not.toBe(original);
    warmup.stop();
    expect(cache.getProgram).toBe(original);
    expect(createMercatorSymbolWarmup({}).pendingCount()).toBe(0);
  });

  it('keeps, for the Mercator plan, the layers that start where the globe is Mercator again', () => {
    const layers = { stands: symbol('stands', { 'text-field': 'x' }, { 'text-color': 1 }, { minzoom: 13 }) };
    const map = {
      getLayersOrder: () => Object.keys(layers),
      getLayer: id => layers[id],
      getZoom: () => 5,
      getProjection: () => ({ type: ['interpolate', ['linear'], ['zoom'], 3.9, 'vertical-perspective', 5.85, 'mercator'] }),
    };
    expect(symbolProgramVariants(map, Configuration)).toEqual([]);
    expect(symbolProgramVariants(map, Configuration, { onGlobeOnly: false }).map(variant => variant.name))
      .toEqual(['symbolSDF']);
  });
});
