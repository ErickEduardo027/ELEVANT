// The pinned source files of the aircraft models (scripts/models/aircraft-sources.json, schema 2) and how the build
// reads them: every file is looked up under the sources folder at `<owner>__<repo>/<commit>/<path>` (the layout of
// fetch-aircraft-sources.mjs and of each SOURCE.md) and checked against its pinned bytes and SHA-256 before it is used.
// Nothing read here is executed: the files are data.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sourceFileLayout } from './notices.mjs';

export const PINS_SCHEMA = 2;

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');

/**
 * The pins of a sources document `{ schema: 2, repositories: [{ repo, commit, files: [{ path, role, bytes, sha256,
 * gitBlobSha1?, licence, authors }] }] }` by `repo:path`: each `{ repo, commit, path, role, bytes, sha256, licence,
 * authors }`. Throws when the document is not schema 2 or a file is pinned twice.
 */
export function readPins(document) {
  if (document?.schema !== PINS_SCHEMA || !Array.isArray(document.repositories)) {
    throw new Error(`sources: the pins are schema ${PINS_SCHEMA} with a list of repositories`);
  }
  const pins = new Map();
  for (const repository of document.repositories) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository.repo ?? '') || !/^[0-9a-f]{40}$/.test(repository.commit ?? '')) {
      throw new Error(`sources: ${repository.repo}: a repository is owner/name at a full commit`);
    }
    for (const file of repository.files ?? []) {
      const key = `${repository.repo}:${file.path}`;
      if (pins.has(key)) throw new Error(`sources: ${key} is pinned twice`);
      if (!/^[0-9a-f]{64}$/.test(file.sha256 ?? '') || !Number.isSafeInteger(file.bytes)) {
        throw new Error(`sources: ${key} has no bytes and SHA-256`);
      }
      pins.set(key, { ...file, repo: repository.repo, commit: repository.commit });
    }
  }
  return pins;
}

/** The pins of a sources file (aircraft-sources.json by default). */
export function loadPins(file) {
  return readPins(JSON.parse(fs.readFileSync(file, 'utf8')));
}

/**
 * A reader of the pinned files under `root`: `read(repo, filePath)` → the checked bytes (a Buffer), `pin(repo,
 * filePath)` → its pin, `dirOf(repo)` → the folder of the repository's commit (for FlightGear's walker, which reads a
 * whole aircraft folder). Every file read is remembered in `used` (by `repo:path`).
 */
export function openSources(root, pins) {
  const used = new Map();
  const pinOf = (repo, filePath) => {
    const pin = pins.get(`${repo}:${filePath}`);
    if (!pin) throw new Error(`sources: ${repo}:${filePath} is not pinned in aircraft-sources.json`);
    return pin;
  };
  const commitOf = repo => {
    for (const pin of pins.values()) if (pin.repo === repo) return pin.commit;
    throw new Error(`sources: no file of ${repo} is pinned`);
  };
  return {
    root,
    used,
    pin: pinOf,
    commitOf,
    dirOf: repo => path.join(root, ...sourceFileLayout(repo, commitOf(repo), '.').split('/')),
    read(repo, filePath) {
      const pin = pinOf(repo, filePath);
      const file = path.join(root, ...sourceFileLayout(repo, pin.commit, filePath).split('/'));
      const buffer = fs.readFileSync(file);
      const digest = sha256(buffer);
      if (buffer.length !== pin.bytes || digest !== pin.sha256) {
        throw new Error(`sources: ${repo}:${filePath} is not the pinned file (${buffer.length} bytes, SHA-256 ${digest})`);
      }
      used.set(`${repo}:${filePath}`, pin);
      return buffer;
    },
    /**
     * A resolver for lib/fgxml.mjs over one repository (paths relative to its root): only pinned files exist, and
     * each one is checked when it is read; any other file reads as missing.
     */
    resolverOf(repo) {
      const self = this;
      return {
        exists: filePath => pins.has(`${repo}:${filePath}`),
        read: filePath => (pins.has(`${repo}:${filePath}`) ? self.read(repo, filePath) : null),
      };
    },
  };
}
