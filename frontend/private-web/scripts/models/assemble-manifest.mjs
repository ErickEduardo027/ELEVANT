#!/usr/bin/env node
// Assembles public/models/aircraft/manifest.json (schema 2) from the entry.json of every type's folder, with the
// contract's assembleManifest (src/features/maps/aircraft/modelContract.js): it checks every entry and the total weight
// of the GLB files, sorts the keys and writes nothing when a rule is broken. build-aircraft-models.mjs runs it after
// every build; run it by hand after editing a folder:
//
//   node scripts/models/assemble-manifest.mjs [<models-dir>]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ENTRY_FILE, MANIFEST_GENERATOR, assembleManifest, modelFolderFiles,
} from '../../src/features/maps/aircraft/modelContract.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MODELS_DIR = path.resolve(HERE, '../../public/models/aircraft');
export const MANIFEST_FILE = 'manifest.json';

/** The entry.json of every folder of `dir` that has one, by ICAO type (folders sorted). */
export function readEntries(dir) {
  const entries = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name, ENTRY_FILE);
    if (fs.statSync(path.join(dir, name)).isDirectory() && fs.existsSync(file)) {
      entries[name] = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  }
  return entries;
}

/**
 * The manifest of `dir` from its folders' entry.json, written to `dir`/manifest.json and returned. Throws, writing
 * nothing, when an entry breaks the contract or a folder does not hold exactly the files its entry names.
 */
export function assembleFolder(dir = MODELS_DIR, { generator = MANIFEST_GENERATOR } = {}) {
  const entries = readEntries(dir);
  const errors = [];
  for (const [icao, entry] of Object.entries(entries)) {
    const present = fs.readdirSync(path.join(dir, icao)).sort();
    const expected = modelFolderFiles(entry);
    if (JSON.stringify(present) !== JSON.stringify(expected)) {
      errors.push(`${icao}: holds ${present.join(', ')}; its entry names ${expected.join(', ')}`);
    }
  }
  if (errors.length > 0) throw new Error(`manifest: ${errors.join('\n')}`);
  const manifest = assembleManifest(entries, { generator });
  fs.writeFileSync(path.join(dir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const dir = process.argv[2] ? path.resolve(process.argv[2]) : MODELS_DIR;
    const manifest = assembleFolder(dir);
    console.log(`${Object.keys(manifest.aircraft).length} tipos, ${manifest.totalBytes} B`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
