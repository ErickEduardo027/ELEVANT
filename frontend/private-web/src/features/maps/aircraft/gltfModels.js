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
//   parts in one more (`partsData`), so no load freezes a frame.
//
// `three` is a parameter (THREE_PARTS of the chunk, with its GLTFLoader and BufferAttribute), as for the other models.
import {
  DETAIL_THREE_ATTRIBUTE, MODEL_FILE_PATTERN, MODEL_LEVELS as CONTRACT_LEVELS, liveryFrameOf, modelExtrasOf, readGlb,
  validateManifest, validateModelExtras,
} from './modelContract';
import { measureAppGear } from './modelAircraft';
import { partTextureData } from './partsTexture';

/** Where the models are served, under the application's own origin. */
export const MODELS_BASE_URL = '/models/aircraft/';

/** The levels of detail a type's folder holds. */
export const MODEL_LEVELS = CONTRACT_LEVELS;

/** After a failed or incompatible read of the manifest or a failed model, the next request waits this long. */
export const MODEL_RETRY_MS = 60_000;

/** The longest an idle task of a model's parse or merge may run, in milliseconds. */
export const IDLE_SLICE_MS = 8;

// How many vertices the merge copies between two looks at the clock.
const MERGE_BATCH = 1024;

const isLevel = level => MODEL_LEVELS.includes(level);

// A task for when the page is idle (requestIdleCallback, else a timer): answers its cancel.
function scheduleIdle(task) {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const handle = globalThis.requestIdleCallback(task, { timeout: 500 });
    return () => globalThis.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(task, 0);
  return () => clearTimeout(handle);
}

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

/**
 * The meshes of a loaded glTF scene merged into one indexed geometry in the frame of the models, sliced: answers
 * `{ step(expired), result() }` for runSliced. Each mesh's positions (quantized: read normalized) get its node's world
 * matrix (the quantization's offset and scale), its normals the inverse transpose, normalized; `_detail` is copied as
 * it is (VEC4 uint8, not normalized) and the indices are offset to the merged vertices (uint16 while they fit, else
 * uint32). `result()` is `{ geometry, triangles, vertices }` once the steps are done. Throws for a scene without a
 * mesh, or a mesh without normals or `_detail`.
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
  let geometry = null;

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

  return {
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
      if (meshAt < sources.length) throw new Error('The model is not merged yet.');
      if (geometry === null) {
        geometry = new three.BufferGeometry();
        geometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('normal', new three.Float32BufferAttribute(normals, 3));
        geometry.setAttribute(DETAIL_THREE_ATTRIBUTE, new three.BufferAttribute(detail, 4, false));
        geometry.setIndex(new three.BufferAttribute(indices, 1));
      }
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

/**
 * The models of the aircraft types, read on demand: `{ ready, manifest, manifestStatus, entry, get, status, dispose }`.
 * - `three`: the parts of three, with `GLTFLoader` and `BufferAttribute`; `baseUrl` the folder of the manifest (an
 *   absolute path of the application, MODELS_BASE_URL); `fetchResource(url, init)` answers a Response (fetch, same
 *   origin; the manifest with `{ cache: 'no-cache' }`); `onLoad({ code, level })` hears each model that becomes ready
 *   (the layer then draws again); `now()` for the retries; `schedule(task)` and `clock()` the idle tasks (runSliced).
 * - `get(code, level)` answers the model of a type `{ code, level, geometry, triangles, vertices, extras, frame,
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
  schedule = scheduleIdle, clock = defaultClock,
} = {}) {
  if (typeof three?.GLTFLoader !== 'function') throw new TypeError('The models need three\'s GLTFLoader');
  if (typeof three?.BufferAttribute !== 'function') throw new TypeError('The models need three\'s BufferAttribute');
  if (typeof baseUrl !== 'string' || !baseUrl.startsWith('/') || baseUrl.startsWith('//') || !baseUrl.endsWith('/')) {
    throw new TypeError('The models are read from a folder of the application.');
  }
  let manifest = null;
  let manifestState = 'unknown';
  let manifestPending = null;
  let manifestFailedAt = null;
  let disposed = false;
  let digestWarned = false;
  // `${code}:${level}` → { state: 'loading' | 'ready' | 'failed', model, failedAt }
  const models = new Map();

  async function readResponse(url, init) {
    const response = await fetchResource(url, init);
    if (!response?.ok) throw new Error(`${url} answered ${response?.status ?? 'nothing'}.`);
    return response;
  }

  function ready() {
    if (manifest !== null) return Promise.resolve(manifest);
    if (manifestPending === null) {
      if (manifestFailedAt !== null && now() - manifestFailedAt < MODEL_RETRY_MS) return Promise.resolve(null);
      manifestPending = readResponse(`${baseUrl}manifest.json`, { cache: 'no-cache' })
        .then(response => response.json())
        .then(json => {
          const checked = validateManifest(json);
          if (!checked.ok) {
            manifestState = checked.status;
            const error = new Error(`The models' manifest is ${checked.status}: ${checked.errors.slice(0, 3).join('; ')}`);
            error.status = checked.status;
            throw error;
          }
          manifest = checked.manifest;
          manifestState = 'ready';
          manifestFailedAt = null;
          return manifest;
        })
        .catch(error => {
          if (error?.status === undefined) manifestState = 'failed';
          manifestFailedAt = now();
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

  // One idle task that runs `work` and settles with what it answers.
  const inIdle = work => new Promise((resolve, reject) => {
    schedule(() => {
      try {
        resolve(work());
      } catch (error) {
        reject(error);
      }
    });
  });

  async function readModel(code, level) {
    const file = fileOf(code, level);
    if (file === null) throw new Error(`The manifest names no ${level} for ${code}.`);
    const url = `${baseUrl}${encodeURIComponent(code)}/${file.file}`;
    const bytes = await (await readResponse(url)).arrayBuffer();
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
      await runSliced(merger.step, { schedule, clock });
      // The texels of its moving parts (partsTexture.js), in their own idle task: the frame that first draws the model
      // only wraps them in a texture.
      const partsData = Array.isArray(extras.parts) && extras.parts.length > 0
        ? await inIdle(() => partTextureData(extras.parts)) : null;
      const model = Object.freeze({
        code, level, ...merger.result(), extras, frame: liveryFrameOf(extras.frame), entry: entry(code), partsData,
      });
      // Modelos 3D v2 (PR 4): where the app's gear hangs from it (modelAircraft.js: measureAppGear), in its own idle
      // task too; a failure here only leaves it to be measured when the gear is first drawn.
      if (model.entry?.gear === 'app') {
        await inIdle(() => {
          try {
            measureAppGear(three, model);
          } catch {
            // Measured later, when drawn.
          }
        });
      }
      return model;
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

  function start(code, level) {
    const key = `${code}:${level}`;
    const held = { state: 'loading', model: null, failedAt: null };
    models.set(key, held);
    readModel(code, level).then(model => {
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
      if (!disposed) console.warn(`The 3D model ${code} ${level} could not be loaded; the map keeps its own model.`, error);
    });
  }

  function status(code, level) {
    if (!isLevel(level)) return 'none';
    if (manifest === null) return 'unknown';
    if (fileOf(code, level) === null) return 'none';
    return models.get(`${code}:${level}`)?.state ?? 'idle';
  }

  function get(code, level) {
    if (disposed || typeof code !== 'string' || !isLevel(level)) return null;
    if (manifest === null) {
      ready().then(read => {
        if (read !== null && !disposed && fileOf(code, level) !== null) get(code, level);
      });
      return null;
    }
    if (fileOf(code, level) === null) return null;
    const held = models.get(`${code}:${level}`);
    if (held === undefined) {
      start(code, level);
      return null;
    }
    if (held.state === 'failed' && now() - held.failedAt >= MODEL_RETRY_MS) {
      start(code, level);
      return null;
    }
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
      for (const held of models.values()) held.model?.geometry.dispose();
      models.clear();
    },
  };
}
