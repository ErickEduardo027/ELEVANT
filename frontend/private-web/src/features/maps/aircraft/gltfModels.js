// The 3D models of the aircraft types, contract v2 (plan «Modelos 3D v2», PR 4; aircraft/modelContract.js): the GLB
// files of public/models/aircraft/<ICAO>/ (built and licensed by scripts/models; each folder carries its LICENSE,
// NOTICE.md, SOURCE.md and entry.json), read from the application's own origin when a map first needs a type and kept
// per type and level.
//
// - Levels: `l1` (one primitive, up to 20 000 triangles) for the instanced aircraft near the camera and on their
//   stands, and for the followed aircraft while its hero loads; `l2` (up to 150 000) for the followed aircraft. Far
//   aircraft keep their procedural model (aircraft/aircraftGeometry.js), and so does a type without a model.
// - Manifest-driven: public/models/aircraft/manifest.json (schema 2, revalidated on every read: `no-cache`) names each
//   type's files with their size and SHA-256 (validateManifest). A file it does not name is never fetched; a file
//   whose size or digest differs is refused before it is parsed. A v1 manifest (`types`) or a broken v2 is no
//   manifest: every type keeps its procedural model and the manifest is read again after MODEL_RETRY_MS.
// - Only three's GLTFLoader parses them (it travels in the 3D chunk with three: aircraft/aircraft3dChunk.js), with
//   KHR_mesh_quantization and nothing else: no Draco, meshopt or KTX2, no workers, no blob: URL; the page's CSP stays as
//   it is. Each file's asset.extras.occ (frame, parts, lights, cabin) is checked against the contract
//   (validateModelExtras) before the loader sees it.
// - «Siempre fluido»: the parse and the merge of the primitives into one indexed geometry (positions and normals as
//   floats, `_detail` kept as its four bytes) run in idle tasks of at most IDLE_SLICE_MS, and the texels of its moving
//   parts in one more (`partsData`), so no load freezes a frame. A type the person is looking at does not wait for an
//   idle moment between its tasks (`urgent`), and what is read stays for the page's other maps (modelMemory.js).
// - A read that fails on the way (no answer, an error, a download that stops) is tried again by itself after
//   MODEL_RETRY_STEPS_MS, and as soon as the connection is back.
//
// `three` is a parameter (THREE_PARTS of the chunk, with its GLTFLoader and BufferAttribute), as for the other models.
import { scheduleIdle, scheduleSoon } from './idleTask';
import {
  DETAIL_THREE_ATTRIBUTE, MODEL_FILE_PATTERN, MODEL_LEVELS as CONTRACT_LEVELS, liveryFrameOf, modelExtrasOf, readGlb,
  validateManifest, validateModelExtras,
} from './modelContract';
import { createModelMemory } from './modelMemory';
import { partTextureData } from './partsTexture';

/** Where the models are served, under the application's own origin. */
export const MODELS_BASE_URL = '/models/aircraft/';

/** The levels of detail a type's folder holds. */
export const MODEL_LEVELS = CONTRACT_LEVELS;

/** After a failed or incompatible read of the manifest or a failed model, the next request waits this long. */
export const MODEL_RETRY_MS = 60_000;

/** After a read that failed on the way (the network, not what the file holds), the waits before each new try. */
export const MODEL_RETRY_STEPS_MS = Object.freeze([1_000, 3_000, 10_000]);

/** A read that gets nothing for this long has stopped: it fails, and is tried again. */
export const MODEL_STALL_MS = 12_000;

/** The longest an idle task of a model's parse or merge may run, in milliseconds. */
export const IDLE_SLICE_MS = 8;

// How many vertices the merge copies between two looks at the clock.
const MERGE_BATCH = 1024;

const isLevel = level => MODEL_LEVELS.includes(level);

const defaultClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Runs `step(expired)` once per idle task until it answers true, and resolves then (rejects with what it throws).
 * `expired()` says whether the task has used its `sliceMs`: a step checks it and returns false to go on in the next
 * task. `schedule(task)` answers a cancel (requestIdleCallback by default), `clock()` milliseconds.
 */
export function runSliced(step, { schedule = scheduleIdle, clock = defaultClock, sliceMs = IDLE_SLICE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const run = () => {
      const deadline = clock() + sliceMs;
      let done;
      try {
        done = step(() => clock() >= deadline);
      } catch (error) {
        reject(error);
        return;
      }
      if (done) resolve();
      else schedule(run);
    };
    schedule(run);
  });
}

// The cofactors of the 3 × 3 part of a column-major 4 × 4 matrix (its inverse transpose up to its determinant), as a
// column-major 3 × 3: what turns a normal, which is normalized after.
function normalTransform(m) {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  return [
    e * i - f * h, f * g - d * i, d * h - e * g,
    c * h - b * i, a * i - c * g, b * g - a * h,
    b * f - c * e, c * d - a * f, a * e - b * d,
  ];
}

// A geometry of the arrays of a merged model: the arrays are shared, not copied, and never written again.
function geometryOf(three, { positions, normals, detail, indices }) {
  const geometry = new three.BufferGeometry();
  geometry.setAttribute('position', new three.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new three.BufferAttribute(normals, 3));
  geometry.setAttribute(DETAIL_THREE_ATTRIBUTE, new three.BufferAttribute(detail, 4, false));
  geometry.setIndex(new three.BufferAttribute(indices, 1));
  return geometry;
}

/**
 * The meshes of a loaded glTF scene merged into one indexed geometry in the frame of the models, sliced: answers
 * `{ step(expired), result() }` for runSliced. Each mesh's positions (quantized: read normalized) get its node's world
 * matrix (the quantization's offset and scale), its normals the inverse transpose, normalized; `_detail` is copied as
 * it is (VEC4 uint8, not normalized) and the indices are offset to the merged vertices (uint16 while they fit, else
 * uint32). `result()` is `{ geometry, triangles, vertices }` once the steps are done. Throws for a scene without a
 * mesh, or a mesh without normals or `_detail`. `arrays()` are its numbers alone (geometryOf makes a geometry of them).
 */
export function sceneMerger(three, scene) {
  scene.updateMatrixWorld(true);
  const sources = [];
  scene.traverse(node => {
    if (node.isMesh && node.geometry?.getAttribute('position')) sources.push(node);
  });
  if (sources.length === 0) throw new TypeError('The model has no mesh.');
  let vertexTotal = 0;
  let indexTotal = 0;
  for (const mesh of sources) {
    const geometry = mesh.geometry;
    if (!geometry.getAttribute(DETAIL_THREE_ATTRIBUTE)) throw new TypeError('A model\'s mesh has no _DETAIL.');
    if (!geometry.getAttribute('normal')) throw new TypeError('A model\'s mesh has no normals.');
    vertexTotal += geometry.getAttribute('position').count;
    indexTotal += geometry.getIndex()?.count ?? geometry.getAttribute('position').count;
  }
  const positions = new Float32Array(3 * vertexTotal);
  const normals = new Float32Array(3 * vertexTotal);
  const detail = new Uint8Array(4 * vertexTotal);
  const indices = vertexTotal > 65_535 ? new Uint32Array(indexTotal) : new Uint16Array(indexTotal);
  // Where the merge is: the mesh, the vertex within it, and where its vertices and indices start in the merged arrays.
  let meshAt = 0;
  let vertexAt = 0;
  let vertexBase = 0;
  let indexBase = 0;

  function copyVertices(mesh, from, to) {
    const source = mesh.geometry;
    const position = source.getAttribute('position');
    const normal = source.getAttribute('normal');
    const bytes = source.getAttribute(DETAIL_THREE_ATTRIBUTE);
    const m = mesh.matrixWorld.elements;
    const n = normalTransform(m);
    for (let v = from; v < to; v += 1) {
      const x = position.getX(v);
      const y = position.getY(v);
      const z = position.getZ(v);
      const out = 3 * (vertexBase + v);
      positions[out] = m[0] * x + m[4] * y + m[8] * z + m[12];
      positions[out + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      positions[out + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      const nx = normal.getX(v);
      const ny = normal.getY(v);
      const nz = normal.getZ(v);
      const tx = n[0] * nx + n[3] * ny + n[6] * nz;
      const ty = n[1] * nx + n[4] * ny + n[7] * nz;
      const tz = n[2] * nx + n[5] * ny + n[8] * nz;
      const length = Math.hypot(tx, ty, tz) || 1;
      normals[out] = tx / length;
      normals[out + 1] = ty / length;
      normals[out + 2] = tz / length;
      // _DETAIL's bytes as the file has them (getX and its kin read them unchanged: the attribute is not normalized).
      const at = 4 * (vertexBase + v);
      detail[at] = bytes.getX(v);
      detail[at + 1] = bytes.getY(v);
      detail[at + 2] = bytes.getZ(v);
      detail[at + 3] = bytes.getW(v);
    }
  }

  function copyIndices(mesh) {
    const source = mesh.geometry;
    const index = source.getIndex();
    const count = index?.count ?? source.getAttribute('position').count;
    for (let i = 0; i < count; i += 1) indices[indexBase + i] = vertexBase + (index === null ? i : index.getX(i));
    return count;
  }

  const arrays = () => {
    if (meshAt < sources.length) throw new Error('The model is not merged yet.');
    return { positions, normals, detail, indices };
  };
  let geometry = null;

  return {
    arrays,
    step(expired) {
      while (meshAt < sources.length) {
        const mesh = sources[meshAt];
        const count = mesh.geometry.getAttribute('position').count;
        while (vertexAt < count) {
          const to = Math.min(count, vertexAt + MERGE_BATCH);
          copyVertices(mesh, vertexAt, to);
          vertexAt = to;
          if (vertexAt < count && expired()) return false;
        }
        indexBase += copyIndices(mesh);
        vertexBase += count;
        meshAt += 1;
        vertexAt = 0;
        if (meshAt < sources.length && expired()) return false;
      }
      return true;
    },
    result() {
      geometry ??= geometryOf(three, arrays());
      return { geometry, triangles: indexTotal / 3, vertices: vertexTotal };
    },
  };
}

const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');

// The SHA-256 of some bytes as hex, or null where the browser offers no digest (an insecure origin).
async function sha256(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (typeof subtle?.digest !== 'function') return null;
  return hex(await subtle.digest('SHA-256', bytes));
}

const defaultFetch = (url, init = {}) => fetch(url, { credentials: 'same-origin', ...init });

const defaultDelay = (task, ms) => {
  const handle = setTimeout(task, ms);
  return () => clearTimeout(handle);
};

// An error of the way a file came, not of what it holds: worth another try soon.
const onTheWay = (message, status = null) => Object.assign(new Error(message), { retry: true, httpStatus: status });

/**
 * The models of the aircraft types, read on demand: `{ ready, manifest, manifestStatus, entry, get, status, dispose }`.
 * - `three`: the parts of three, with `GLTFLoader` and `BufferAttribute`; `baseUrl` the folder of the manifest (an
 *   absolute path of the application, MODELS_BASE_URL); `fetchResource(url, init)` answers a Response (fetch, same
 *   origin; the manifest with `{ cache: 'no-cache' }`); `onLoad({ code, level })` hears each model that becomes ready
 *   (the layer then draws again), and `{ code, level, failed: true }` for each that failed, `{ manifest: true }` for a
 *   manifest read at a later try; `now()` for the retries, `delay(task, ms)` their timers (it answers a cancel) and
 *   `events` where `online` is heard; `schedule(task)` and `clock()` the idle tasks (runSliced), `soon(task)` those of
 *   an urgent model; `memory` what the page has read already (modelMemory.js).
 * - `get(code, level, { urgent })` (`urgent` for the aircraft the person looks at: its tasks wait for no idle moment) answers the model of a type `{ code, level, geometry, triangles, vertices, extras, frame,
 *   entry, partsData }` once it is loaded, else null, and starts reading it the first time (the manifest first): a type the
 *   manifest lacks answers null for good. `geometry` is indexed, with `position`, `normal` and `_detail`; `extras` its
 *   asset.extras.occ (validated); `frame` the livery's frame (modelContract.js: liveryFrameOf); `partsData` the texels of its moving parts
 *   (partsTexture.js: partTextureData; null without parts). `status(code, level)` →
 *   'none' (no model), 'unknown' (manifest not read yet), 'idle' (not asked yet), 'loading', 'ready' or 'failed'.
 *   `entry(code)` is the type's manifest entry (name, licence, dims, gear, parts, lights, files, sources…).
 * - `ready()` → Promise of the manifest (or null when it cannot be read, is v1 or breaks the contract);
 *   `manifestStatus()` → 'unknown', 'ready', 'incompatible', 'invalid' or 'failed'.
 */
export function createGltfModels({
  three, baseUrl = MODELS_BASE_URL, fetchResource = defaultFetch, onLoad, now = () => Date.now(), verify = true,
  schedule = scheduleIdle, soon = scheduleSoon, clock = defaultClock, delay = defaultDelay,
  events = globalThis.window ?? null, memory = createModelMemory(),
} = {}) {
  if (typeof three?.GLTFLoader !== 'function') throw new TypeError('The models need three\'s GLTFLoader');
  if (typeof three?.BufferAttribute !== 'function') throw new TypeError('The models need three\'s BufferAttribute');
  if (typeof baseUrl !== 'string' || !baseUrl.startsWith('/') || baseUrl.startsWith('//') || !baseUrl.endsWith('/')) {
    throw new TypeError('The models are read from a folder of the application.');
  }
  let manifest = memory.manifest();
  let manifestState = manifest === null ? 'unknown' : 'ready';
  let manifestPending = null;
  let manifestFailedAt = null;
  let manifestTries = 0;
  let manifestWaitMs = MODEL_RETRY_MS;
  let disposed = false;
  let digestWarned = false;
  // `${code}:${level}` → { state: 'loading' | 'ready' | 'failed', model, failedAt, tries, waitMs, urgent }
  const models = new Map();
  // The timers of the tries to come (their cancels).
  const timers = new Set();

  function later(task, ms) {
    const cancel = delay(() => {
      timers.delete(cancel);
      if (!disposed) task();
    }, ms);
    timers.add(cancel);
  }

  // `work` (a promise), or a failure once nothing has come for MODEL_STALL_MS.
  function unlessStalled(work, url, controller) {
    let cancel = null;
    const stalled = new Promise((_, reject) => {
      cancel = delay(() => {
        controller?.abort();
        reject(onTheWay(`${url} stopped answering.`));
      }, MODEL_STALL_MS);
      timers.add(cancel);
    });
    return Promise.race([work, stalled]).finally(() => {
      cancel();
      timers.delete(cancel);
    });
  }

  // What `read(response, wait)` makes of the answer to `url`; `wait(promise)` fails once nothing has come for a while.
  async function readFrom(url, init, read) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    try {
      const wait = work => unlessStalled(work, url, controller);
      const response = await wait(fetchResource(url, controller === null ? init : { ...init, signal: controller.signal }));
      if (!response?.ok) throw onTheWay(`${url} answered ${response?.status ?? 'nothing'}.`, response?.status ?? null);
      return await read(response, wait);
    } catch (error) {
      if (error?.retry === true) throw error;
      throw onTheWay(`${url} could not be read: ${error?.message ?? error}`);
    }
  }

  // The whole body, as bytes. Each piece that comes starts the wait again: a slow download goes on.
  async function bytesOf(response, wait) {
    const reader = response.body?.getReader?.() ?? null;
    if (reader === null) return wait(response.arrayBuffer());
    const pieces = [];
    let length = 0;
    for (;;) {
      const { done, value } = await wait(reader.read());
      if (done) break;
      pieces.push(value);
      length += value.byteLength;
    }
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const piece of pieces) {
      bytes.set(piece, at);
      at += piece.byteLength;
    }
    return bytes.buffer;
  }

  const waitAfter = (error, tries) => (error?.retry === true ? MODEL_RETRY_STEPS_MS[tries] ?? MODEL_RETRY_MS : MODEL_RETRY_MS);

  // The manifest once more, from now: whoever waits for a model hears of it (onLoad).
  function retryManifest() {
    if (manifest !== null || manifestPending !== null) return;
    manifestFailedAt = null;
    ready().then(read => {
      if (read !== null && !disposed) onLoad?.({ manifest: true });
    });
  }

  function ready() {
    if (manifest !== null) return Promise.resolve(manifest);
    if (manifestPending === null) {
      if (manifestFailedAt !== null && now() - manifestFailedAt < manifestWaitMs) return Promise.resolve(null);
      manifestPending = readFrom(`${baseUrl}manifest.json`, { cache: 'no-cache' },
        (response, wait) => wait(response.json()))
        .then(json => {
          const checked = validateManifest(json);
          if (!checked.ok) {
            manifestState = checked.status;
            const error = new Error(`The models' manifest is ${checked.status}: ${checked.errors.slice(0, 3).join('; ')}`);
            error.status = checked.status;
            throw error;
          }
          manifest = checked.manifest;
          memory.keepManifest(manifest);
          manifestState = 'ready';
          manifestFailedAt = null;
          manifestTries = 0;
          return manifest;
        })
        .catch(error => {
          if (error?.status === undefined) manifestState = 'failed';
          manifestFailedAt = now();
          manifestWaitMs = waitAfter(error, manifestTries);
          if (error?.retry === true && manifestTries < MODEL_RETRY_STEPS_MS.length) {
            later(retryManifest, manifestWaitMs);
            manifestTries += 1;
          }
          if (!disposed) console.warn('The 3D models\' manifest cannot be used; the map draws its own models.', error);
          return null;
        })
        .finally(() => {
          manifestPending = null;
        });
    }
    return manifestPending;
  }

  function entry(code) {
    if (manifest === null || typeof code !== 'string' || !Object.hasOwn(manifest.aircraft, code)) return null;
    return manifest.aircraft[code];
  }

  // A level's file as the manifest lists it, `{ file, bytes, sha256, … }`, or null.
  function fileOf(code, level) {
    const file = entry(code)?.files?.[level];
    if (file == null || typeof file.file !== 'string' || !MODEL_FILE_PATTERN.test(file.file)) return null;
    return file.file.startsWith(`${level}.`) ? file : null;
  }

  async function checked(bytes, file) {
    if (bytes.byteLength !== file.bytes) {
      throw new Error(`${file.file} holds ${bytes.byteLength} bytes, not the manifest's ${file.bytes}.`);
    }
    if (!verify) return;
    const actual = await sha256(bytes);
    if (actual === null) {
      if (!digestWarned) {
        digestWarned = true;
        console.warn('This origin offers no SHA-256 (crypto.subtle): the 3D models are checked by size only.');
      }
      return;
    }
    if (actual !== file.sha256) throw new Error(`${file.file} does not match the manifest's SHA-256.`);
  }

  // One task of its own that runs `work` and settles with what it answers.
  const inTask = (pace, work) => new Promise((resolve, reject) => {
    pace(() => {
      try {
        resolve(work());
      } catch (error) {
        reject(error);
      }
    });
  });

  // A model of what a file holds: its numbers, shared by every map of the page, in a geometry of this one's own.
  const modelOf = (code, level, { arrays, ...rest }) => Object.freeze({
    code, level, geometry: geometryOf(three, arrays), ...rest, frame: liveryFrameOf(rest.extras.frame), entry: entry(code),
  });

  async function readModel(code, level, held) {
    const file = fileOf(code, level);
    if (file === null) throw new Error(`The manifest names no ${level} for ${code}.`);
    const url = `${baseUrl}${encodeURIComponent(code)}/${file.file}`;
    // Each task asks again how much it hurries: a type being read ahead may become the one the person looks at.
    const pace = task => (held.urgent ? soon(task) : schedule(task));
    const inIdle = work => inTask(pace, work);
    const bytes = await readFrom(url, {}, bytesOf);
    await checked(bytes, file);
    // The file's own metadata, read from its JSON chunk and checked before the loader parses anything.
    const extras = await inIdle(() => {
      const found = modelExtrasOf(readGlb(bytes).json);
      const errors = validateModelExtras(found, { type: code, level });
      if (errors.length > 0) {
        throw new Error(`${file.file}: asset.extras.occ breaks the contract: ${errors.slice(0, 3).join('; ')}`);
      }
      return found;
    });
    if (disposed) throw new Error('The models were disposed.');
    const gltf = await inIdle(() => new Promise((resolve, reject) => {
      new three.GLTFLoader().parse(bytes, '', resolve, reject);
    }));
    try {
      const merger = sceneMerger(three, gltf.scene);
      await runSliced(merger.step, { schedule: pace, clock });
      // The texels of its moving parts (partsTexture.js), in their own idle task: the frame that first draws the model
      // only wraps them in a texture.
      const partsData = Array.isArray(extras.parts) && extras.parts.length > 0
        ? await inIdle(() => partTextureData(extras.parts)) : null;
      const arrays = merger.arrays();
      const data = Object.freeze({ arrays, triangles: arrays.indices.length / 3, vertices: arrays.positions.length / 3,
        extras, partsData });
      memory.keep(file.file, data);
      return modelOf(code, level, data);
    } finally {
      // What the loader built is copied: its own geometries are freed.
      gltf.scene.traverse(node => {
        if (node.isMesh) {
          node.geometry?.dispose();
          node.material?.dispose?.();
        }
      });
    }
  }

  function start(code, level, { urgent = false } = {}) {
    const key = `${code}:${level}`;
    const tries = models.get(key)?.tries ?? 0;
    const held = { state: 'loading', model: null, failedAt: null, tries, waitMs: MODEL_RETRY_MS, urgent };
    models.set(key, held);
    // Read already for another map of the page: ready at once.
    const known = memory.take(fileOf(code, level).file);
    if (known !== null) {
      held.state = 'ready';
      held.model = modelOf(code, level, known);
      return held.model;
    }
    readModel(code, level, held).then(model => {
      if (disposed) {
        model.geometry.dispose();
        return;
      }
      held.state = 'ready';
      held.model = model;
      onLoad?.({ code, level });
    }, error => {
      held.state = 'failed';
      held.failedAt = now();
      held.waitMs = waitAfter(error, tries);
      if (disposed) return;
      console.warn(`The 3D model ${code} ${level} could not be loaded; the map keeps its own model.`, error);
      // A file that is no longer served: another version of the application is, with another manifest.
      if (error?.httpStatus === 404) {
        memory.forgetManifest();
        manifest = null;
        manifestState = 'unknown';
      }
      if (error?.retry === true && tries < MODEL_RETRY_STEPS_MS.length) {
        held.tries = tries + 1;
        later(() => tryAgain(code, level), held.waitMs);
      }
      onLoad?.({ code, level, failed: true });
    });
    return null;
  }

  // A failed model once more, now.
  function tryAgain(code, level) {
    const held = models.get(`${code}:${level}`);
    if (disposed || held?.state !== 'failed') return;
    ready().then(read => {
      if (read === null || disposed || models.get(`${code}:${level}`) !== held) return;
      if (fileOf(code, level) !== null) start(code, level, held);
    });
  }

  // The connection is back: what failed on the way is asked for at once.
  function onOnline() {
    retryManifest();
    for (const [key, held] of models) {
      if (held.state !== 'failed') continue;
      held.tries = 0;
      tryAgain(...key.split(':'));
    }
  }
  events?.addEventListener?.('online', onOnline);

  function status(code, level) {
    if (!isLevel(level)) return 'none';
    if (manifest === null) return 'unknown';
    if (fileOf(code, level) === null) return 'none';
    return models.get(`${code}:${level}`)?.state ?? 'idle';
  }

  function get(code, level, { urgent = false } = {}) {
    if (disposed || typeof code !== 'string' || !isLevel(level)) return null;
    if (manifest === null) {
      ready().then(read => {
        if (read !== null && !disposed && fileOf(code, level) !== null) get(code, level, { urgent });
      });
      return null;
    }
    if (fileOf(code, level) === null) return null;
    const held = models.get(`${code}:${level}`);
    if (held === undefined) return start(code, level, { urgent });
    if (urgent) held.urgent = true;
    if (held.state === 'failed' && now() - held.failedAt >= held.waitMs) return start(code, level, held);
    return held.model;
  }

  return {
    ready,
    manifest: () => manifest,
    manifestStatus: () => manifestState,
    entry,
    get,
    status,
    dispose() {
      disposed = true;
      events?.removeEventListener?.('online', onOnline);
      for (const cancel of timers) cancel();
      timers.clear();
      for (const held of models.values()) held.model?.geometry.dispose();
      models.clear();
    },
  };
}
