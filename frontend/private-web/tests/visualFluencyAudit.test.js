import { describe, expect, it } from 'vitest';
import { FLUENCY_GATES, fluencyGateFailures, sourceOf, summarizeProfile } from './visual/support/fluencyAudit.mjs';

// The pure half of the fluency audit of the three OCC maps (tests/visual/support/fluencyAudit.mjs): where a profiled
// function comes from, and the summary of a CPU profile that the note «Fluidez de los tres mapas» of ADR-0043 reads.

describe('sourceOf', () => {
  it('names a file of the app by its path from src, without the query', () => {
    expect(sourceOf('http://localhost:4471/_next/static/chunks/src/features/maps/core/mapEngine.js?v=1'))
      .toBe('src/features/maps/core/mapEngine.js');
  });

  it('names a package by its name, scoped or not', () => {
    expect(sourceOf('http://localhost:4471/_next/static/chunks/node_modules/maplibre-gl/dist/maplibre-gl.js'))
      .toBe('maplibre-gl');
    expect(sourceOf('http://localhost:4471/x/node_modules/@turf/helpers/dist/index.js')).toBe('@turf/helpers');
  });

  it('names React and its scheduler by the compiled copy inside Next', () => {
    expect(sourceOf('http://localhost:4471/x/node_modules/next/dist/compiled/react-dom/cjs/react-dom.development.js'))
      .toBe('react-dom');
    expect(sourceOf('http://localhost:4471/x/node_modules/next/dist/compiled/scheduler/index.js')).toBe('scheduler');
  });

  it('keeps the shared client by its package path and leaves native frames without a source', () => {
    expect(sourceOf('http://localhost:4471/x/packages/api-client/src/index.ts?t=2')).toBe('packages/api-client/src/index.ts');
    expect(sourceOf('')).toBe('');
  });
});

// A profile of the shape Profiler.stop returns: (root) → work → [app, maplibre], with idle samples between.
function profileOf(samples) {
  const nodes = [
    { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2, 3, 6] },
    { id: 2, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } },
    { id: 3, callFrame: { functionName: 'work', url: 'http://h/src/features/maps/core/OccMap.jsx', lineNumber: 9 }, children: [4, 5] },
    { id: 4, callFrame: { functionName: 'planSprites', url: 'http://h/src/features/maps/aircraft/instancePlan.js', lineNumber: 671 } },
    { id: 5, callFrame: { functionName: 'render', url: 'http://h/node_modules/maplibre-gl/dist/maplibre-gl.js', lineNumber: 0 } },
    { id: 6, callFrame: { functionName: '(garbage collector)', url: '', lineNumber: -1 } },
  ];
  // Each sample stands for 10 ms (its time until the next one).
  return { nodes, samples, timeDeltas: [0, ...samples.map(() => 10_000)], startTime: 0, endTime: samples.length * 10_000 };
}

describe('summarizeProfile', () => {
  it('ranks the own and total time by function with its file and line, a package by its name', () => {
    const summary = summarizeProfile(profileOf([4, 4, 4, 5, 2, 6]));
    expect(summary.busyMs).toBe(50);
    expect(summary.idleMs).toBe(10);
    expect(summary.gcMs).toBe(10);
    expect(summary.selfTop[0]).toEqual({ fn: 'planSprites · src/features/maps/aircraft/instancePlan.js:672', ms: 30 });
    expect(summary.selfTop).toContainEqual({ fn: 'render · maplibre-gl', ms: 10 });
    expect(summary.totalTop[0]).toEqual({ fn: 'work · src/features/maps/core/OccMap.jsx:10', ms: 40 });
    expect(summary.bySource).toContainEqual({ source: 'src/features/maps/aircraft/instancePlan.js', ms: 30 });
  });

  it('cuts the work into stretches at the idle samples and keeps those over 50 ms with what ran in them', () => {
    // 60 ms of work, idle, 20 ms of work.
    const summary = summarizeProfile(profileOf([4, 4, 4, 5, 5, 5, 2, 4, 4]));
    expect(summary.stretches.over50).toBe(1);
    expect(summary.stretches.over200).toBe(0);
    expect(summary.stretches.longest).toHaveLength(1);
    expect(summary.stretches.longest[0].ms).toBe(60);
    expect(summary.stretches.longest[0].self.map(entry => entry.fn)).toEqual([
      'planSprites · src/features/maps/aircraft/instancePlan.js:672', 'render · maplibre-gl',
    ]);
  });
});

describe('fluencyGateFailures (PERF-FLUIDEZ, step 2)', () => {
  const result = (scenario, fps, p95Ms, maxMs) => ({ scenario: `monitoreo-${scenario}`, fps, p95Ms,
    longTasks: { over50: 1, over200: maxMs > 200 ? 1 : 0, maxMs } });

  it('passes at 30 fps, a p95 of 33 ms and a 200 ms task', () => {
    expect(FLUENCY_GATES).toMatchObject({ minFps: 30, maxP95Ms: 33, maxTaskMs: 200 });
    expect(fluencyGateFailures('monitoreo', result('drag', 30, 33, 200))).toEqual([]);
  });

  it('names every broken gate of a scenario', () => {
    expect(fluencyGateFailures('monitoreo', result('views', 29.5, 38, 1161))).toEqual([
      'monitoreo views: 29.5 fps < 30', 'monitoreo views: p95 38 ms > 33', 'monitoreo views: a long task of 1161 ms > 200',
    ]);
  });

  it('allows a long task at rest, never while the person interacts', () => {
    expect(fluencyGateFailures('panorama', { ...result('refresh', 80, 15, 250), scenario: 'panorama-refresh' })).toEqual([]);
    expect(fluencyGateFailures('panorama', { ...result('idle', 80, 15, 250), scenario: 'panorama-idle' })).toEqual([]);
    for (const scenario of FLUENCY_GATES.interacting) {
      expect(fluencyGateFailures('panorama', { ...result(scenario, 80, 15, 250), scenario: `panorama-${scenario}` }),
        scenario).toHaveLength(1);
    }
  });

  it('fails a scenario with no frames measured', () => {
    expect(fluencyGateFailures('posiciones', { scenario: 'posiciones-idle', fps: null, p95Ms: null, longTasks: {} }))
      .toHaveLength(2);
  });
});
