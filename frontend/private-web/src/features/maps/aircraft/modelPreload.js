// The light models (L1) of the aircraft, downloaded while the person is still on their way to a map (27 December 2026):
// the OCC's shell starts it (admin-occ), before any map asks for its 3D and without three. It only fills the browser's
// cache: the files are named by their content and kept a year (next.config.mjs), so aircraft/gltfModels.js, which
// checks and parses them, then finds them here. The types on the map go first (`prefer`), then the rest; nothing is
// downloaded with the data saver on or over a 2G connection, and a file that fails is left for the map to ask.

// Where the models are served and how an L1 file is named: gltfModels.js MODELS_BASE_URL and modelContract.js
// MODEL_FILE_PATTERN, repeated here (its test compares them) so the shell's first load does not carry the contract.
const BASE_URL = '/models/aircraft/';
export const LIGHT_FILE_PATTERN = /^l1\.[0-9a-f]{12}\.glb$/;

/** How many files are read at once: the page's own requests keep most of the connection. */
export const PRELOAD_AT_ONCE = 3;

/** How long after the shell shows it starts, in milliseconds. */
export const PRELOAD_DELAY_MS = 1_500;

/** Whether this connection may be used for a download nobody asked for. */
export function mayPreload(connection = globalThis.navigator?.connection) {
  if (connection == null) return true;
  return connection.saveData !== true && !/2g$/.test(connection.effectiveType ?? '');
}

const lowPriority = (url, init) => fetch(url, { credentials: 'same-origin', priority: 'low', ...init });

/** The preloader: `{ start, prefer }`. `start()` works once per page; `prefer(codes)` moves types to the front. */
export function createModelPreloader({ fetchResource = lowPriority, allowed = mayPreload, atOnce = PRELOAD_AT_ONCE } = {}) {
  let started = null;
  let preferred = [];
  let waiting = new Map();

  async function read(url, init) {
    const response = await fetchResource(url, init);
    if (!response?.ok) throw new Error(`${url} answered ${response?.status ?? 'nothing'}.`);
    return response;
  }

  function next() {
    const code = preferred.find(item => waiting.has(item)) ?? waiting.keys().next().value;
    if (code === undefined) return null;
    const url = waiting.get(code);
    waiting.delete(code);
    return url;
  }

  async function worker() {
    for (let url = next(); url !== null; url = next()) {
      try {
        // Read to its end: only a whole answer is kept in the cache.
        await (await read(url)).arrayBuffer();
      } catch {
        // The map asks for it again, with its own retries.
      }
    }
  }

  async function run() {
    const manifest = await (await read(`${BASE_URL}manifest.json`, { cache: 'no-cache' })).json();
    waiting = new Map(Object.entries(manifest?.aircraft ?? {}).flatMap(([code, entry]) => {
      const file = entry?.files?.l1?.file;
      return typeof file === 'string' && LIGHT_FILE_PATTERN.test(file)
        ? [[code, `${BASE_URL}${encodeURIComponent(code)}/${file}`]] : [];
    }));
    await Promise.all(Array.from({ length: atOnce }, worker));
  }

  return {
    start() {
      if (started === null && allowed()) {
        started = run().catch(() => {
          started = null;
        });
      }
      return started ?? Promise.resolve();
    },
    prefer(codes) {
      preferred = [...codes];
    },
  };
}

/** The page's preloader. */
export const modelPreloader = createModelPreloader();
