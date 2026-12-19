import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleExterior, dirOf } from './lib/fgxml.mjs';

// The FlightGear sources of the models v2 (plan «Modelos 3D v2»), fetched anonymously over HTTPS from the commits
// they are pinned to and kept as plain data in <root>/<owner>__<repo>/<commit>/<path>: every file is checked by size,
// git blob SHA-1 (the commit's tree says it) and SHA-256 when the pins give one; Git LFS pointers are refused; a
// broken download resumes from its .part file. Nothing fetched is ever run: XML and AC3D are read as data.
//
// Usage (from frontend/private-web):
//   node scripts/models/fetch-aircraft-sources.mjs [--root <dir>] [--pins <file>] [--check]
//     fetches every file of the pins (default <root>/pins-v2.json); with --check it only checks the copies on disk
//     (no network, nothing written) and fails when one is missing or does not match its pin;
//   node scripts/models/fetch-aircraft-sources.mjs --discover <owner>/<repo>@<commit> <set.xml> [--root <dir>]
//       [--property <path>=<value>]... [--out <file>]
//     walks the exterior of a -set.xml (lib/fgxml.mjs assembleExterior) and fetches, round after round, the XML it
//     reads and the .ac it places, plus the repository's licence files, then prints (or writes) their pins.
// <root> defaults to $ELEVANT_MODELS_SRC. Only github.com repositories; api.github.com allows 60 anonymous requests an
// hour, and a pinned tree costs one (more for a tree too large to come whole).

export const RAW_BASE = 'https://raw.githubusercontent.com';
export const API_BASE = 'https://api.github.com';
const ALLOWED_HOSTS = new Set(['raw.githubusercontent.com', 'api.github.com', 'objects.githubusercontent.com',
  'codeload.github.com']);
const USER_AGENT = 'pinned-sources-fetcher/1.0';
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
const LFS_POINTER = 'version https://git-lfs.github.com/spec/';
export const LICENCE_FILE = /^(?:licen[cs]e|copying|notice|authors|readme|thanks|credits)[^/]*$|copyright/i;

export const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

// A part of a path Windows would not keep as a plain file: a device name (CON, NUL, COM1…, with any extension), a
// trailing dot or space, or a character it reserves (":" would also open an alternate data stream).
const WINDOWS_UNSAFE_PART = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$|[. ]$|[<>:"|?*\u0000-\u001f]/i;

/**
 * A repository path checked: relative, forward slashes, no "." or ".." or empty part, no .git, nothing Windows would
 * read as a device, a stream or another file.
 */
export function safeRepoPath(file) {
  const text = String(file ?? '');
  const parts = text.split('/');
  if (text === '' || text.includes('\\')
    || parts.some(part => part === '' || part === '.' || part === '..' || part.toLowerCase() === '.git'
      || WINDOWS_UNSAFE_PART.test(part))) {
    throw new Error(`unsafe repository path «${text}»`);
  }
  return text;
}

function checkRepo(repo, commit) {
  if (!REPO_PATTERN.test(String(repo)) || repo.split('/').some(part => part === '.' || part === '..')) {
    throw new Error(`bad repository «${repo}»`);
  }
  if (!COMMIT_PATTERN.test(String(commit))) throw new Error(`bad commit «${commit}» (40 hex digits)`);
}

/** Where a pinned file lives under the root: <root>/<owner>__<repo>/<commit>/<path>. */
export function localPath(root, repo, commit, file) {
  checkRepo(repo, commit);
  const base = path.resolve(root);
  const target = path.resolve(base, repo.replace('/', '__'), commit, ...safeRepoPath(file).split('/'));
  if (!target.startsWith(base + path.sep)) throw new Error(`«${file}» leaves the root`);
  return target;
}

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
/** Git's id of a file's content: SHA-1 of "blob <size>\0" and the bytes. */
export const gitBlobSha1 = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
/** Whether the bytes are a Git LFS pointer instead of the file. */
export const isLfsPointer = bytes => bytes.length < 1024
  && Buffer.from(bytes.subarray(0, LFS_POINTER.length)).toString('latin1') === LFS_POINTER;

/**
 * The files of a pins document, once each: any object with `repo`, `commit` and `files` (paths, or objects with
 * `path` and maybe `bytes`, `sha256`, `gitBlobSha1`), and any object with its own `repo`, `commit` and `path`, at any
 * depth. Two pins of one file that disagree on a hash or a size are an error.
 * @returns {Array<{ repo: string, commit: string, path: string, bytes?: number, sha256?: string, gitBlobSha1?: string }>}
 */
export function collectPins(document) {
  const byKey = new Map();
  const add = (repo, commit, entry) => {
    const item = typeof entry === 'string' ? { path: entry } : entry;
    checkRepo(repo, commit);
    const pin = { repo, commit, path: safeRepoPath(item.path) };
    for (const key of ['bytes', 'sha256', 'gitBlobSha1']) if (item[key] !== undefined && item[key] !== null) pin[key] = item[key];
    if (pin.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(pin.sha256)) throw new Error(`${pin.path}: bad sha256`);
    if (pin.gitBlobSha1 !== undefined && !/^[0-9a-f]{40}$/.test(pin.gitBlobSha1)) throw new Error(`${pin.path}: bad gitBlobSha1`);
    if (pin.bytes !== undefined && !(Number.isInteger(pin.bytes) && pin.bytes >= 0)) throw new Error(`${pin.path}: bad bytes`);
    const key = `${repo}@${commit}:${pin.path}`;
    const known = byKey.get(key);
    if (!known) {
      byKey.set(key, pin);
      return;
    }
    for (const field of ['bytes', 'sha256', 'gitBlobSha1']) {
      if (pin[field] === undefined) continue;
      if (known[field] !== undefined && known[field] !== pin[field]) throw new Error(`${key}: two pins disagree on ${field}`);
      known[field] = pin[field];
    }
  };
  const walk = (value, inherited) => {
    if (Array.isArray(value)) {
      value.forEach(item => walk(item, inherited));
      return;
    }
    if (!value || typeof value !== 'object') return;
    const repo = typeof value.repo === 'string' ? value.repo : inherited?.repo;
    const commit = typeof value.commit === 'string' ? value.commit : inherited?.commit;
    if (typeof value.path === 'string' && typeof value.repo === 'string' && typeof value.commit === 'string') {
      add(value.repo, value.commit, value);
    }
    if (Array.isArray(value.files) && repo && commit) {
      for (const entry of value.files) {
        if (typeof entry === 'string' || (entry && typeof entry.path === 'string' && entry.repo === undefined)) {
          add(repo, commit, entry);
        }
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'files' && child && typeof child === 'object') walk(child, repo && commit ? { repo, commit } : inherited);
    }
  };
  walk(document, null);
  return [...byKey.values()];
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// A response left unread is let go, so its connection is free for the next request.
const discard = async response => {
  try {
    await response.body?.cancel?.();
  } catch {
    // already closed
  }
};

/**
 * One anonymous GET, politely: redirects followed only to GitHub's hosts (three at most), and 429, 5xx and network
 * failures retried with a growing wait (Retry-After when given), five tries in all. A 404 or another 4xx is returned.
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch, headers?: Record<string, string>, sleep?: (ms: number) => Promise<void>,
 *   tries?: number }} [options]
 */
export async function politeFetch(url, { fetchImpl = fetch, headers = {}, sleep = pause, tries = 5 } = {}) {
  let current = url;
  for (let attempt = 0, hops = 0; ; ) {
    const host = new URL(current).hostname;
    if (new URL(current).protocol !== 'https:' || !ALLOWED_HOSTS.has(host)) throw new Error(`refused to fetch ${current}`);
    let response;
    try {
      response = await fetchImpl(current, { headers: { 'User-Agent': USER_AGENT, ...headers }, redirect: 'manual' });
    } catch (error) {
      attempt += 1;
      if (attempt >= tries) throw new Error(`${current}: ${error.message}`);
      await sleep(1_000 * 2 ** attempt);
      continue;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      hops += 1;
      const location = response.headers.get('location');
      await discard(response);
      if (!location || hops > 3) throw new Error(`${current}: too many or empty redirects`);
      current = new URL(location, current).href;
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      attempt += 1;
      await discard(response);
      if (attempt >= tries) throw new Error(`${current} answered ${response.status}`);
      const after = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
      await sleep(Number.isFinite(after) ? after * 1_000 : 2_000 * 2 ** attempt);
      continue;
    }
    return response;
  }
}

const rawUrl = (repo, commit, file) => `${RAW_BASE}/${repo}/${commit}/${file.split('/').map(encodeURIComponent).join('/')}`;

async function readBody(response, limit) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new Error(`${response.url || 'response'}: ${declared} bytes, over ${limit}`);
  const chunks = [];
  let size = 0;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error(`response over ${limit} bytes`);
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > limit) throw new Error(`response over ${limit} bytes`);
  return bytes;
}

/**
 * The tree of a pinned commit, read as it is needed: `get(path)` gives { sha, size } of a file (null when the commit
 * has none), `entries()` every file the whole tree listed. One request for the recursive tree; when GitHub truncates
 * it, a folder's own tree is read on demand.
 */
export function pinnedTree(repo, commit, options = {}) {
  checkRepo(repo, commit);
  const folders = new Map(); // folder path → Map(name → { type, sha, size })
  let whole = null;
  let rootRequested = false;
  const api = async url => {
    const response = await politeFetch(url, { ...options, headers: { Accept: 'application/vnd.github+json' } });
    if (!response.ok) {
      await discard(response);
      const reset = Number(response.headers.get('x-ratelimit-reset'));
      if (response.headers.get('x-ratelimit-remaining') === '0' && Number.isFinite(reset)) {
        throw new Error(`GitHub's anonymous API allowance is spent until ${new Date(reset * 1_000).toISOString()}`);
      }
      throw new Error(`${url} answered ${response.status}`);
    }
    return JSON.parse((await readBody(response, MAX_FILE_BYTES)).toString('utf8'));
  };
  const load = async () => {
    if (rootRequested) return;
    rootRequested = true;
    const json = await api(`${API_BASE}/repos/${repo}/git/trees/${commit}?recursive=1`);
    const files = new Map();
    for (const item of json.tree ?? []) if (item.type === 'blob') files.set(item.path, { sha: item.sha, size: item.size });
    whole = { files, truncated: Boolean(json.truncated) };
    if (whole.truncated) {
      folders.set('', new Map((json.tree ?? []).filter(item => !item.path.includes('/'))
        .map(item => [item.path, { type: item.type, sha: item.sha, size: item.size }])));
    }
  };
  const folder = async dir => {
    if (folders.has(dir)) return folders.get(dir);
    const parent = await folder(dirOf(dir));
    const entry = parent?.get(dir.split('/').pop());
    if (!entry || entry.type !== 'tree') {
      folders.set(dir, null);
      return null;
    }
    const json = await api(`${API_BASE}/repos/${repo}/git/trees/${entry.sha}`);
    const listing = new Map((json.tree ?? []).map(item => [item.path, { type: item.type, sha: item.sha, size: item.size }]));
    folders.set(dir, listing);
    return listing;
  };
  return {
    repo, commit,
    async get(file) {
      await load();
      const known = whole.files.get(file);
      if (known || !whole.truncated) return known ?? null;
      const listing = await folder(dirOf(file));
      const entry = listing?.get(file.split('/').pop());
      return entry && entry.type === 'blob' ? { sha: entry.sha, size: entry.size } : null;
    },
    async entries() {
      await load();
      return [...whole.files.keys()];
    },
    get truncated() {
      return whole?.truncated ?? null;
    },
  };
}

function verify(bytes, expected, label) {
  if (isLfsPointer(bytes)) throw new Error(`${label}: a Git LFS pointer, not the file`);
  if (expected.bytes !== undefined && bytes.length !== expected.bytes) {
    throw new Error(`${label}: ${bytes.length} bytes, the pin says ${expected.bytes}`);
  }
  const blob = gitBlobSha1(bytes);
  if (expected.gitBlobSha1 !== undefined && blob !== expected.gitBlobSha1) {
    throw new Error(`${label}: git blob ${blob}, the pin says ${expected.gitBlobSha1}`);
  }
  const digest = sha256(bytes);
  if (expected.sha256 !== undefined && digest !== expected.sha256) {
    throw new Error(`${label}: sha256 ${digest}, the pin says ${expected.sha256}`);
  }
  return { bytes: bytes.length, sha256: digest, gitBlobSha1: blob };
}

/**
 * Check the copy of a pinned file on disk against its pin, touching nothing: "sound", "missing", "mismatch" (with the
 * reason) or "unpinned" (the pin has no hash to check it by).
 * @returns {Promise<{ path: string, file: string, status: 'sound' | 'missing' | 'mismatch' | 'unpinned', error?: string,
 *   bytes?: number, sha256?: string, gitBlobSha1?: string }>}
 */
export async function checkPinnedCopy(pin, { root }) {
  const target = localPath(root, pin.repo, pin.commit, pin.path);
  if (!fs.existsSync(target)) return { path: pin.path, file: target, status: 'missing' };
  if (pin.gitBlobSha1 === undefined && pin.sha256 === undefined) return { path: pin.path, file: target, status: 'unpinned' };
  try {
    const checked = verify(await readFile(target), pin, `${pin.repo}@${pin.commit.slice(0, 12)}:${pin.path}`);
    return { path: pin.path, file: target, status: 'sound', ...checked };
  } catch (error) {
    return { path: pin.path, file: target, status: 'mismatch', error: error.message };
  }
}

/**
 * Fetch one pinned file unless its copy is already sound: a .part left by a broken download resumes with a Range
 * request (206 appends; 200 starts again). The bytes must match the pin and, when given, the commit's tree entry
 * (`tree`: { sha, size }); the file appears under its name only once checked.
 * @returns {Promise<{ path: string, file: string, status: 'kept' | 'fetched' | 'resumed', bytes: number,
 *   sha256: string, gitBlobSha1: string }>}
 */
export async function fetchPinnedFile(pin, { root, tree = null, ...options }) {
  const target = localPath(root, pin.repo, pin.commit, pin.path);
  const expected = { bytes: pin.bytes ?? tree?.size, sha256: pin.sha256, gitBlobSha1: pin.gitBlobSha1 ?? tree?.sha };
  if (expected.gitBlobSha1 === undefined && expected.sha256 === undefined) {
    throw new Error(`${pin.repo}@${pin.commit}:${pin.path}: no hash to check it by (pin it, or let the tree give it)`);
  }
  const label = `${pin.repo}@${pin.commit.slice(0, 12)}:${pin.path}`;
  if (fs.existsSync(target)) {
    const bytes = await readFile(target);
    try {
      return { path: pin.path, file: target, status: 'kept', ...verify(bytes, expected, label) };
    } catch {
      await rm(target); // a stale or broken copy: fetch it again
    }
  }
  await mkdir(path.dirname(target), { recursive: true });
  const part = `${target}.part`;
  const partSize = fs.existsSync(part) ? (await stat(part)).size : 0;
  const url = rawUrl(pin.repo, pin.commit, pin.path);
  let status = 'fetched';
  const headers = { 'Accept-Encoding': 'identity', ...(partSize > 0 ? { Range: `bytes=${partSize}-` } : {}) };
  const response = await politeFetch(url, { ...options, headers });
  if (response.status === 206 && partSize > 0) {
    await appendFile(part, await readBody(response, MAX_FILE_BYTES - partSize));
    status = 'resumed';
  } else if (response.status === 416 && partSize > 0) {
    status = 'resumed'; // the .part already holds every byte
  } else if (response.ok) {
    await writeFile(part, await readBody(response, MAX_FILE_BYTES));
  } else {
    await discard(response);
    throw new Error(`${label}: ${url} answered ${response.status}`);
  }
  const bytes = await readFile(part);
  let checked;
  try {
    checked = verify(bytes, expected, label);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
  await rename(part, target);
  return { path: pin.path, file: target, status, ...checked };
}

/**
 * Fetch every pinned file, repository by repository; a pin without a hash takes its git blob SHA-1 from the commit's
 * tree. Returns the results and the failures (one bad file does not stop the others).
 */
export async function fetchPins(pins, { root, log = () => {}, ...options }) {
  const results = [];
  const failures = [];
  const trees = new Map();
  for (const pin of pins) {
    const key = `${pin.repo}@${pin.commit}`;
    try {
      let tree = null;
      if (pin.gitBlobSha1 === undefined) {
        if (!trees.has(key)) trees.set(key, pinnedTree(pin.repo, pin.commit, options));
        tree = await trees.get(key).get(pin.path);
        if (!tree) throw new Error(`${key}: the commit has no ${pin.path}`);
      }
      const result = await fetchPinnedFile(pin, { root, tree, ...options });
      results.push({ repo: pin.repo, commit: pin.commit, ...result });
      log(`${result.status.padEnd(7)} ${key.slice(0, key.indexOf('@') + 13)} ${pin.path}`);
    } catch (error) {
      failures.push({ repo: pin.repo, commit: pin.commit, path: pin.path, error: error.message });
      log(`FAILED  ${key} ${pin.path}: ${error.message}`);
    }
  }
  return { results, failures };
}

/**
 * The files the exterior of a -set.xml needs, fetched round by round: every walk (lib/fgxml.mjs assembleExterior)
 * reads the copies on disk, asks for the XML the commit has but the copy lacks, and those are fetched before the next
 * walk; then the .ac files it places and the licence files of the repository's root and the aircraft's folder.
 * Returns the pins ({ repo, commit, set, aircraftDir, files: [{ path, role, bytes, sha256, gitBlobSha1 }] }) with the
 * paths found only by ignoring case (caseFixed: [{ asked, path }]), what the exterior still misses, what lies outside the repository (FGDATA), what was discarded and the unknown
 * properties. Roles: "set" (the -set.xml and its includes), "model" (model XML), "ac", "licence".
 */
export async function discoverExterior(repo, commit, setPath, { root, properties = {}, log = () => {}, maxRounds = 24,
  ...options }) {
  checkRepo(repo, commit);
  const set = safeRepoPath(setPath);
  const tree = pinnedTree(repo, commit, options);
  // FlightGear finds a file whose case differs only on a case-insensitive disk; GitHub's tree is case-sensitive, so a
  // path the commit lacks is looked up again ignoring case (the fix is reported in caseFixed).
  const listed = new Set();
  const byLowerCase = new Map();
  const remember = file => {
    listed.add(file);
    if (!byLowerCase.has(file.toLowerCase())) byLowerCase.set(file.toLowerCase(), file);
  };
  for (const file of await tree.entries()) remember(file);
  const caseFixed = new Map();
  const actualOf = file => {
    if (listed.has(file)) return file;
    const actual = byLowerCase.get(file.toLowerCase()) ?? null;
    if (actual) caseFixed.set(file, actual);
    return actual;
  };
  const fetched = new Map();
  const fetchOne = async file => {
    if (fetched.has(file)) return fetched.get(file);
    const entry = await tree.get(file);
    if (!entry) throw new Error(`${repo}@${commit} has no ${file}`);
    const result = await fetchPinnedFile({ repo, commit, path: file }, { root, tree: entry, ...options });
    fetched.set(file, result);
    log(`${result.status.padEnd(7)} ${file}`);
    return result;
  };
  if (!(await tree.get(set))) throw new Error(`${repo}@${commit} has no ${set}`);
  await fetchOne(set);
  // Every round walks the copies on disk. An XML the commit has but the copy lacks reads as an empty PropertyList for
  // that round and is fetched before the next one; when GitHub truncated the tree, the paths it could not answer are
  // asked folder by folder between rounds.
  const checked = new Set();
  let exterior = null;
  for (let round = 0; ; round += 1) {
    if (round >= maxRounds) throw new Error(`${set}: the exterior did not settle in ${maxRounds} rounds`);
    const wanted = new Set();
    const unknown = new Set();
    const known = file => {
      const actual = actualOf(file);
      if (!actual && tree.truncated && !checked.has(file)) unknown.add(file);
      return actual;
    };
    const resolver = {
      read(file) {
        const actual = known(file);
        if (!actual) return null;
        if (fetched.has(actual)) return fs.readFileSync(fetched.get(actual).file);
        if (!/\.xml$/i.test(actual)) return null;
        wanted.add(actual);
        return '<PropertyList/>';
      },
      exists: file => known(file) !== null,
    };
    let failure = null;
    try {
      exterior = assembleExterior(set, resolver, { properties });
    } catch (error) {
      failure = error;
      exterior = null;
    }
    let found = false;
    for (const file of unknown) {
      checked.add(file);
      if (await tree.get(file)) {
        remember(file);
        found = true;
      }
    }
    if (wanted.size === 0 && !found) {
      if (failure) throw failure;
      break;
    }
    for (const file of wanted) await fetchOne(file);
  }
  const roles = new Map();
  const modelFiles = new Set(exterior.instances.map(instance => instance.file).filter(Boolean));
  for (const file of exterior.files) roles.set(actualOf(file) ?? file, modelFiles.has(file) ? 'model' : 'set');
  for (const ac of exterior.acs) {
    const actual = actualOf(ac.source);
    if (actual && !roles.has(actual)) roles.set(actual, 'ac');
  }
  const licenceDirs = new Set(['', dirOf(set)]);
  for (const file of listed) {
    if (licenceDirs.has(dirOf(file)) && LICENCE_FILE.test(file.split('/').pop()) && !roles.has(file)) roles.set(file, 'licence');
  }
  const files = [];
  for (const [file, role] of [...roles.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const result = await fetchOne(file);
    files.push({ path: file, role, bytes: result.bytes, sha256: result.sha256, gitBlobSha1: result.gitBlobSha1 });
  }
  const unique = list => [...new Map(list.map(item => [item.path, item])).values()];
  return {
    repo, commit, set, aircraftDir: exterior.aircraftDir, model: exterior.modelRef, files,
    caseFixed: [...caseFixed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([asked, actual]) => ({ asked, path: actual })),
    missing: unique(exterior.missing), external: unique(exterior.external),
    discarded: exterior.discarded.map(({ ref, reason }) => ({ ref, reason })),
    unknownProperties: exterior.unknownProperties,
  };
}

function parseArguments(argv) {
  const options = { properties: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${flag} needs a value`);
      i += 1;
      return argv[i];
    };
    if (flag === '--root') options.root = value();
    else if (flag === '--pins') options.pins = value();
    else if (flag === '--out') options.out = value();
    else if (flag === '--check') options.check = true;
    else if (flag === '--discover') {
      const target = value();
      const match = /^([^@]+)@([0-9a-f]{40})$/.exec(target);
      if (!match) throw new Error('--discover takes <owner>/<repo>@<commit>');
      options.discover = { repo: match[1], commit: match[2], set: value() };
    } else if (flag === '--property') {
      const [key, ...rest] = value().split('=');
      const text = rest.join('=');
      options.properties[key] = text === 'true' ? true : text === 'false' ? false
        : text !== '' && Number.isFinite(Number(text)) ? Number(text) : text;
    } else throw new Error(`unknown argument ${flag}`);
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const root = options.root ?? process.env.ELEVANT_MODELS_SRC;
  if (!root) throw new Error('give --root <dir> or ELEVANT_MODELS_SRC (where the pinned sources live)');
  const log = line => process.stderr.write(`${line}\n`);
  if (options.discover) {
    const { repo, commit, set } = options.discover;
    const pins = await discoverExterior(repo, commit, set, { root, properties: options.properties, log });
    const text = `${JSON.stringify(pins, null, 2)}\n`;
    if (options.out) await writeFile(options.out, text);
    else process.stdout.write(text);
    log(`${pins.files.length} files pinned; ${pins.missing.length} missing, ${pins.external.length} outside the repository`);
    return;
  }
  const pinsFile = options.pins ?? path.join(root, 'pins-v2.json');
  const pins = collectPins(JSON.parse(await readFile(pinsFile, 'utf8')));
  log(`${pins.length} pinned files in ${pinsFile}`);
  if (options.check) {
    const counts = {};
    for (const pin of pins) {
      const result = await checkPinnedCopy(pin, { root });
      counts[result.status] = (counts[result.status] ?? 0) + 1;
      if (result.status !== 'sound') log(`${result.status.padEnd(8)} ${pin.repo}@${pin.commit.slice(0, 12)} ${pin.path}${result.error ? `: ${result.error}` : ''}`);
    }
    log(Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(', '));
    if ((counts.sound ?? 0) !== pins.length) process.exitCode = 1;
    return;
  }
  const { results, failures } = await fetchPins(pins, { root, log });
  log(`${results.length} sound, ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
