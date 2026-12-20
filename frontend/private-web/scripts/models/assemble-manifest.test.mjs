// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MANIFEST_FILE, MODELS_DIR, assembleFolder, readEntries } from './assemble-manifest.mjs';

// assemble-manifest.mjs on a copy of the published models: it rebuilds manifest.json byte for byte from the folders'
// entry.json, and writes nothing when a folder does not hold exactly what its entry names.

let root = null;
afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = null;
});

function copyPublished() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'elevant-manifest-'));
  fs.cpSync(MODELS_DIR, root, { recursive: true });
  return root;
}

describe('assemble-manifest.mjs', () => {
  it('rebuilds the published manifest.json, byte for byte, from the entry.json of every folder', () => {
    const dir = copyPublished();
    fs.rmSync(path.join(dir, MANIFEST_FILE));
    const manifest = assembleFolder(dir);
    expect(fs.readFileSync(path.join(dir, MANIFEST_FILE))).toEqual(fs.readFileSync(path.join(MODELS_DIR, MANIFEST_FILE)));
    expect(Object.keys(manifest.aircraft)).toEqual(Object.keys(readEntries(MODELS_DIR)));
  });

  it('writes nothing when a folder holds a file its entry does not name, or lacks one it names', () => {
    const dir = copyPublished();
    const before = fs.readFileSync(path.join(dir, MANIFEST_FILE));
    const [first] = Object.keys(readEntries(dir));
    fs.writeFileSync(path.join(dir, first, 'stray.glb'), 'x');
    expect(() => assembleFolder(dir)).toThrow(new RegExp(`${first}: holds .*stray\\.glb`));
    fs.rmSync(path.join(dir, first, 'stray.glb'));
    fs.rmSync(path.join(dir, first, 'NOTICE.md'));
    expect(() => assembleFolder(dir)).toThrow(new RegExp(`${first}: holds .*its entry names .*NOTICE\\.md`));
    expect(fs.readFileSync(path.join(dir, MANIFEST_FILE))).toEqual(before);
  });
});
