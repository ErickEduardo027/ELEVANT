import fs from 'node:fs';

// The fluency audit of the three OCC maps (lane PERF-FLUIDEZ, 2026-11-29): what a scenario costs the page and where the
// main thread spends it. `installFluencyProbes` runs in the page before the app loads and, only while a window is open,
// counts:
// - the frames MapLibre's canvas draws (the first WebGL call of a task on a `maplibregl-canvas` marks one, as in
//   occ-maps.drag-perf.spec.mjs), so the count needs no hook in the app;
// - the long tasks (PerformanceObserver), with their start;
// - the GeoJSON writes MapLibre sends its worker (`setData` ends in an actor message of type `LD`): the source, the
//   features and the time the main thread spent posting it;
// - the reads the page fetched, by path, with when they answered;
// - React's commits, through the DevTools global hook every React build calls: their render time (actualDuration, in a
//   development build) and the components that rendered in them, by name, with their own time.
// `measureScenario` opens a window, starts a CPU profile through the Chrome DevTools Protocol (Profiler), runs the
// scenario, and returns the frames, long tasks, writes, reads, commits and a summary of the profile: the top
// main-thread costs by function and source file, by file or package, and the longest stretches of work with what ran in
// them. Measured on `next dev` (React's development build): renders cost more than in production, and the order of the
// costs is what the audit reads.

/** In the page, before the app: the probes of the audit, idle until `window.__occFluency.on`. */
export function installFluencyProbes() {
  const state = {
    on: false, startedAt: 0, frames: [], longTasks: [], writes: {}, fetches: [], commits: [], components: {},
  };
  window.__occFluency = state;
  const clearPending = () => {
    state.pending = false;
  };
  const mark = gl => {
    if (!state.on || state.pending) return;
    if (!gl.canvas?.classList?.contains('maplibregl-canvas')) return;
    state.pending = true;
    state.frames.push(performance.now());
    queueMicrotask(clearPending);
  };
  const names = ['clear', 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements'];
  for (const proto of [globalThis.WebGL2RenderingContext?.prototype, globalThis.WebGLRenderingContext?.prototype]) {
    if (!proto) continue;
    for (const name of names) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      proto[name] = function counted(a, b, c, d, e, f) {
        mark(this);
        return original.call(this, a, b, c, d, e, f);
      };
    }
  }
  try {
    new PerformanceObserver(list => {
      if (!state.on) return;
      for (const entry of list.getEntries()) state.longTasks.push({ at: entry.startTime, ms: entry.duration });
    }).observe({ type: 'longtask' });
  } catch {
    // A browser without long tasks: none are counted.
  }
  // setData: MapLibre's GeoJSON source posts its data to a worker as an actor message of type LD.
  const post = globalThis.Worker?.prototype?.postMessage;
  if (typeof post === 'function') {
    globalThis.Worker.prototype.postMessage = function posted(message, transfer) {
      if (!state.on || message?.type !== 'LD') return post.call(this, message, transfer);
      const began = performance.now();
      const result = post.call(this, message, transfer);
      const ms = performance.now() - began;
      const params = message.data ?? {};
      const source = String(params.source ?? '?');
      // A whole collection (setData) or a diff (updateData: the features added, updated and removed).
      const diff = params.dataDiff;
      const count = list => (Array.isArray(list) ? list.length : 0);
      const features = Array.isArray(params.data?.features) ? params.data.features.length
        : count(diff?.add) + count(diff?.update) + count(diff?.remove);
      const entry = state.writes[source] ?? (state.writes[source] = { writes: 0, features: 0, maxFeatures: 0, diffs: 0, postMs: 0 });
      entry.writes += 1;
      entry.features += features;
      entry.maxFeatures = Math.max(entry.maxFeatures, features);
      if (diff) entry.diffs += 1;
      entry.postMs += ms;
      return result;
    };
  }
  const fetchOriginal = globalThis.fetch;
  if (typeof fetchOriginal === 'function') {
    globalThis.fetch = function fetched(input, init) {
      const url = typeof input === 'string' ? input : input?.url ?? String(input);
      const began = performance.now();
      const promise = fetchOriginal.call(this, input, init);
      if (state.on) {
        promise.then(() => {
          if (!state.on) return;
          let path = url;
          try {
            path = new URL(url, location.href).pathname;
          } catch {
            // Keep the raw text.
          }
          state.fetches.push({ path, at: performance.now(), ms: performance.now() - began });
        }, () => {});
      }
      return promise;
    };
  }
  // React's commits. React DOM calls the hook on every commit; react-refresh (next dev) wraps the same hook.
  const componentName = fiber => {
    const type = fiber.type;
    if (typeof type === 'function') return type.displayName || type.name || null;
    if (type && typeof type === 'object') {
      const inner = type.render ?? type.type;
      return type.displayName || inner?.displayName || inner?.name || null;
    }
    return null;
  };
  // A fiber worked on in this commit started its timer after the root's (a fiber React skipped keeps its old times).
  const onCommit = root => {
    if (!state.on) return;
    const top = root?.current;
    const ms = typeof top?.actualDuration === 'number' ? top.actualDuration : -1;
    state.commits.push({ at: performance.now(), ms });
    if (ms <= 0) return;
    // The components that rendered in this commit, with their own time: a walk down the fibers that took time.
    const since = typeof top.actualStartTime === 'number' ? top.actualStartTime - 1 : -Infinity;
    const rendered = fiber => typeof fiber.actualStartTime === 'number' && fiber.actualStartTime >= since;
    const stack = [top];
    let visited = 0;
    while (stack.length > 0 && visited < 4_000) {
      const fiber = stack.pop();
      visited += 1;
      let childrenMs = 0;
      for (let child = fiber.child; child !== null; child = child.sibling) {
        if (typeof child.actualDuration !== 'number' || child.actualDuration < 0.05 || !rendered(child)) continue;
        childrenMs += child.actualDuration;
        stack.push(child);
      }
      const name = componentName(fiber);
      if (name === null) continue;
      const entry = state.components[name] ?? (state.components[name] = { renders: 0, selfMs: 0 });
      entry.renders += 1;
      entry.selfMs += Math.max(0, fiber.actualDuration - childrenMs);
    }
  };
  const existing = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (existing && typeof existing === 'object') {
    const original = existing.onCommitFiberRoot;
    existing.onCommitFiberRoot = function committed(id, root, ...rest) {
      onCommit(root);
      return typeof original === 'function' ? original.call(this, id, root, ...rest) : undefined;
    };
  } else {
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers: new Map(),
      supportsFiber: true,
      inject(renderer) {
        const id = this.renderers.size + 1;
        this.renderers.set(id, renderer);
        return id;
      },
      onScheduleFiberRoot() {},
      onCommitFiberRoot(id, root) {
        onCommit(root);
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
    };
  }
}

const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

function quantile(values, q) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

async function openWindow(page) {
  await page.evaluate(() => {
    const state = window.__occFluency;
    Object.assign(state, { frames: [], longTasks: [], writes: {}, fetches: [], commits: [], components: {} });
    state.startedAt = performance.now();
    state.on = true;
  });
}

// The window's numbers, read in the page (its raw lists stay there).
async function closeWindow(page) {
  const raw = await page.evaluate(() => {
    const state = window.__occFluency;
    state.on = false;
    return {
      elapsedMs: performance.now() - state.startedAt,
      startedAt: state.startedAt,
      frames: state.frames,
      longTasks: state.longTasks,
      writes: state.writes,
      fetches: state.fetches,
      commits: state.commits,
      components: state.components,
    };
  });
  const gaps = raw.frames.slice(1).map((at, index) => at - raw.frames[index]);
  const seconds = raw.elapsedMs / 1_000;
  const longMs = raw.longTasks.map(task => task.ms);
  const reads = {};
  for (const read of raw.fetches) {
    // The map's tiles and images are not reads of the page.
    if (/\.(png|jpe?g|webp|pbf|mvt|json)$/i.test(read.path) || read.path.includes('/tile')) continue;
    const key = read.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ':id');
    reads[key] = (reads[key] ?? 0) + 1;
  }
  // After each air-picture answer, the worst frame gap of the next second: the refresh as the eye sees it.
  const refreshes = raw.fetches.filter(read => read.path.endsWith('/occ/map/air-picture')).map(read => {
    const after = raw.frames.filter(at => at >= read.at && at <= read.at + 1_000);
    const afterGaps = after.slice(1).map((at, index) => at - after[index]);
    const tasks = raw.longTasks.filter(task => task.at >= read.at - 50 && task.at <= read.at + 1_000);
    return {
      atS: round((read.at - raw.startedAt) / 1_000, 2),
      maxGapMs: Math.round(Math.max(0, ...afterGaps)),
      longTasks: tasks.length,
      longTaskMs: Math.round(tasks.reduce((total, task) => total + task.ms, 0)),
    };
  });
  const commitMs = raw.commits.map(commit => commit.ms).filter(ms => ms >= 0);
  return {
    seconds: round(seconds, 2),
    frames: raw.frames.length,
    fps: round(raw.frames.length / seconds),
    p50Ms: round(quantile(gaps, 0.5)),
    p95Ms: round(quantile(gaps, 0.95)),
    overBudgetShare: gaps.length === 0 ? 0 : round(gaps.filter(gap => gap > 1_000 / 30).length / gaps.length, 3),
    maxFrameGapMs: Math.round(Math.max(0, ...gaps)),
    longTasks: {
      over50: longMs.length,
      over200: longMs.filter(ms => ms > 200).length,
      maxMs: Math.round(Math.max(0, ...longMs)),
      totalMs: Math.round(longMs.reduce((total, ms) => total + ms, 0)),
    },
    setData: Object.fromEntries(Object.entries(raw.writes)
      .sort(([, a], [, b]) => b.features - a.features)
      .map(([source, entry]) => [source, {
        writes: entry.writes, perS: round(entry.writes / seconds), maxFeatures: entry.maxFeatures,
        featuresPerS: Math.round(entry.features / seconds), diffs: entry.diffs, postMs: round(entry.postMs),
      }])),
    reads,
    refreshes,
    react: {
      commits: raw.commits.length,
      commitsPerS: round(raw.commits.length / seconds),
      renderMs: round(commitMs.reduce((total, ms) => total + ms, 0)),
      maxCommitMs: round(Math.max(0, ...commitMs)),
      components: Object.entries(raw.components).sort(([, a], [, b]) => b.selfMs - a.selfMs).slice(0, 12)
        .map(([name, entry]) => ({ name, renders: entry.renders, selfMs: round(entry.selfMs) })),
    },
  };
}

/**
 * The source of a profiled function: a file of the app (`src/...`, `packages/api-client/...`), a package
 * (`maplibre-gl`, `react-dom`, `three`), or the page's own URL; '' for the engine's own (native) frames.
 */
export function sourceOf(url) {
  if (!url) return '';
  const text = decodeURIComponent(url);
  // React and its scheduler come compiled inside Next.
  const compiled = /next\/dist\/compiled\/([^/]+)/.exec(text);
  if (compiled) return compiled[1];
  const modules = text.lastIndexOf('node_modules/');
  if (modules >= 0) {
    const parts = text.slice(modules + 'node_modules/'.length).split('/');
    return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
  }
  const api = text.indexOf('packages/api-client/');
  if (api >= 0) return text.slice(api).replace(/\?.*$/, '');
  const src = text.indexOf('/src/');
  if (src >= 0) return text.slice(src + 1).replace(/\?.*$/, '');
  try {
    return new URL(text).pathname;
  } catch {
    return text;
  }
}

const NATIVE = new Set(['(root)', '(program)', '(idle)', '(garbage collector)']);

/**
 * A summary of a CPU profile (Profiler.stop): the busy time, the top functions by own time and by total time (with
 * their source and line), the own time by source, and the longest stretches of work between idle samples (a long task
 * as the profile sees it) with what ran in them.
 */
export function summarizeProfile(profile, { top = 15, stretches = 6, stretchMs = 50 } = {}) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const keyOf = node => {
    const frame = node.callFrame;
    const source = sourceOf(frame.url);
    const name = frame.functionName || '(anónima)';
    // A file of the app with its line; a package by its name (its bundles are minified to a few long lines).
    if (!source) return name;
    return source.includes('/') ? `${name} · ${source}:${frame.lineNumber + 1}` : `${name} · ${source}`;
  };
  const keys = new Map(profile.nodes.map(node => [node.id, keyOf(node)]));
  const sources = new Map(profile.nodes.map(node => [node.id, sourceOf(node.callFrame.url) || '(nativo)']));
  // The chain of keys of each node, once per key (a recursive function counts once in its total).
  const chains = new Map();
  const chainOf = id => {
    if (chains.has(id)) return chains.get(id);
    const own = keys.get(id);
    const up = parent.has(id) ? chainOf(parent.get(id)) : [];
    const chain = up.includes(own) ? up : [...up, own];
    chains.set(id, chain);
    return chain;
  };
  const self = new Map();
  const total = new Map();
  const bySource = new Map();
  let busyMs = 0;
  let idleMs = 0;
  let gcMs = 0;
  let programMs = 0;
  const runs = [];
  let run = null;
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  for (let index = 0; index < samples.length; index += 1) {
    const id = samples[index];
    // A sample stands for the time until the next one.
    const ms = (deltas[index + 1] ?? 0) / 1_000;
    const node = nodes.get(id);
    const name = node?.callFrame.functionName;
    if (name === '(idle)') {
      idleMs += ms;
      if (run !== null) runs.push(run);
      run = null;
      continue;
    }
    busyMs += ms;
    if (name === '(garbage collector)') gcMs += ms;
    if (name === '(program)') programMs += ms;
    const key = keys.get(id);
    self.set(key, (self.get(key) ?? 0) + ms);
    const source = sources.get(id);
    bySource.set(source, (bySource.get(source) ?? 0) + ms);
    const chain = chainOf(id);
    for (const entry of chain) total.set(entry, (total.get(entry) ?? 0) + ms);
    if (run === null) run = { ms: 0, self: new Map(), total: new Map() };
    run.ms += ms;
    run.self.set(key, (run.self.get(key) ?? 0) + ms);
    for (const entry of chain) run.total.set(entry, (run.total.get(entry) ?? 0) + ms);
  }
  if (run !== null) runs.push(run);
  const ranked = (map, count, skipNative = true) => [...map.entries()]
    .filter(([key]) => !(skipNative && NATIVE.has(key)))
    .sort(([, a], [, b]) => b - a).slice(0, count).map(([key, ms]) => ({ fn: key, ms: round(ms) }));
  const totalMs = ((profile.endTime ?? 0) - (profile.startTime ?? 0)) / 1_000;
  return {
    profiledMs: Math.round(totalMs),
    busyMs: Math.round(busyMs),
    busyShare: totalMs > 0 ? round(busyMs / totalMs, 3) : 0,
    gcMs: Math.round(gcMs),
    programMs: Math.round(programMs),
    idleMs: Math.round(idleMs),
    selfTop: ranked(self, top),
    totalTop: ranked(total, top),
    bySource: ranked(bySource, top, false).map(({ fn, ms }) => ({ source: fn, ms })),
    stretches: {
      over50: runs.filter(entry => entry.ms > stretchMs).length,
      over200: runs.filter(entry => entry.ms > 200).length,
      longest: runs.filter(entry => entry.ms > stretchMs).sort((a, b) => b.ms - a.ms).slice(0, stretches).map(entry => ({
        ms: Math.round(entry.ms),
        self: ranked(entry.self, 4),
        total: ranked(entry.total, 6),
      })),
    },
  };
}

/** A CDP session of `page` with the sampling profiler on (every `intervalUs` microseconds). */
export async function openProfiler(page, intervalUs = 500) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: intervalUs });
  return cdp;
}

/**
 * Runs `action` inside a measurement window and a CPU profile, and returns `{ scenario, ...window, profile }` (see
 * closeWindow and summarizeProfile); the full profile is written next to the test's results as <name>.cpuprofile, for
 * Chrome DevTools.
 */
export async function measureScenario(page, cdp, testInfo, name, action) {
  await openWindow(page);
  // Without a CDP session (OCC_AUDIT_PROFILE=0) no profile is taken: the gates are read without its overhead.
  if (cdp) await cdp.send('Profiler.start');
  let note = null;
  let profile = null;
  try {
    note = (await action()) ?? null;
  } finally {
    if (cdp) ({ profile } = await cdp.send('Profiler.stop'));
  }
  const window = await closeWindow(page);
  if (profile) fs.writeFileSync(testInfo.outputPath(`${name}.cpuprofile`), JSON.stringify(profile));
  return { scenario: name, ...(note === null ? {} : { note }), ...window,
    profile: profile ? summarizeProfile(profile) : NO_PROFILE };
}

const NO_PROFILE = Object.freeze({ selfTop: Object.freeze([]), totalTop: Object.freeze([]), busyShare: 0 });

/**
 * The fluency gates of the plan (PERF-FLUIDEZ, step 2, 2026-11-29), for every scenario of the three OCC maps on the
 * real GPU: at least FLUENCY_GATES.minFps frames a second with a p95 frame time of at most FLUENCY_GATES.maxP95Ms, and,
 * while the person interacts (FLUENCY_GATES.interacting), no long task over FLUENCY_GATES.maxTaskMs. Answers the
 * broken gates as sentences, `[]` when the scenario passes.
 */
export const FLUENCY_GATES = Object.freeze({
  minFps: 30,
  maxP95Ms: 33,
  maxTaskMs: 200,
  interacting: Object.freeze(['drag', 'views', 'pick', 'panels', 'resize']),
});

export function fluencyGateFailures(screen, result, gates = FLUENCY_GATES) {
  const scenario = String(result.scenario).replace(`${screen}-`, '');
  const failures = [];
  if (!(Number.isFinite(result.fps) && result.fps >= gates.minFps)) failures.push(`${screen} ${scenario}: ${result.fps} fps < ${gates.minFps}`);
  if (!(Number.isFinite(result.p95Ms) && result.p95Ms <= gates.maxP95Ms)) failures.push(`${screen} ${scenario}: p95 ${result.p95Ms} ms > ${gates.maxP95Ms}`);
  if (gates.interacting.includes(scenario) && result.longTasks?.maxMs > gates.maxTaskMs) {
    failures.push(`${screen} ${scenario}: a long task of ${result.longTasks.maxMs} ms > ${gates.maxTaskMs}`);
  }
  return failures;
}

/** One line of a scenario for the log: the numbers of the audit's table. */
export function scenarioLine(screen, result) {
  const writes = Object.entries(result.setData).slice(0, 3)
    .map(([source, entry]) => `${source} ${entry.perS}/s×${entry.maxFeatures}`).join(', ');
  const self = result.profile.selfTop.slice(0, 4).map(entry => `${entry.fn} ${entry.ms}`).join(' | ');
  return `[fluency] ${screen} ${result.scenario}: ${result.fps} fps p50 ${result.p50Ms} p95 ${result.p95Ms} max ${result.maxFrameGapMs}`
    + ` · long ${result.longTasks.over50}/${result.longTasks.over200} max ${result.longTasks.maxMs}`
    + ` · busy ${Math.round(result.profile.busyShare * 100)} % · react ${result.react.commitsPerS}/s ${result.react.renderMs} ms`
    + ` · setData ${writes || '-'} · ${self}`;
}
