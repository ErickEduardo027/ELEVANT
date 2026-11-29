import { describe, expect, it, vi } from 'vitest';
import { createGlobeProgramWarmup, GLOBE_SHADER_VARIANT, globeShaderVariant } from './globeProgramWarmup';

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
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle });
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
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle });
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
      const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle, retryMs: 100 });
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

  it('drops a program that fails to link and goes on with the next one', () => {
    const { map, cache, linked } = fakeMap();
    const original = cache.getProgram;
    cache.getProgram = function failing(variant) {
      if (variant.name === 'broken' && variant.projectionShaderVariant.name === 'globe') throw new Error('link');
      return original.call(this, variant);
    };
    const idle = idleQueue();
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle });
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
    const warmup = createGlobeProgramWarmup(map, { requestIdle: idle.requestIdle });
    expect(cache.getProgram).not.toBe(original);
    draw(cache, 'fill');
    warmup.kick();
    map.painter = { programCache: fakeCache().cache };
    idle.runOne();
    expect(cache.getProgram).toBe(original);
    expect(warmup.pendingCount()).toBe(0);

    const second = fakeMap();
    const own = second.cache.getProgram;
    const other = createGlobeProgramWarmup(second.map, { requestIdle: idle.requestIdle });
    draw(second.cache, 'line');
    other.kick();
    other.stop();
    expect(second.cache.getProgram).toBe(own);
    expect(idle.size()).toBe(0);
  });
});
