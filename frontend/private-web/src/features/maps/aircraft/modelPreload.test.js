import { describe, expect, it, vi } from 'vitest';
import { MODELS_BASE_URL } from './gltfModels';
import { modelFileName } from './modelContract';
import { LIGHT_FILE_PATTERN, createModelPreloader, mayPreload } from './modelPreload';

const FILE = code => `l1.${code.toLowerCase().replace(/[^0-9a-f]/g, '0').padEnd(12, '0')}.glb`;
const MANIFEST = { aircraft: Object.fromEntries(['A320', 'A321', 'B738', 'B77W']
  .map(code => [code, { files: { l1: { file: FILE(code) }, l2: { file: 'l2.000000000000.glb' } } }])) };
const urlOf = code => `${MODELS_BASE_URL}${code}/${FILE(code)}`;

function server({ fail = [] } = {}) {
  const asked = [];
  const fetchResource = vi.fn(async url => {
    asked.push(url);
    if (fail.includes(url)) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, json: async () => MANIFEST, arrayBuffer: async () => new ArrayBuffer(1) };
  });
  return { asked, fetchResource };
}

describe('createModelPreloader', () => {
  it('names the light files as the contract does', () => {
    expect(modelFileName('l1', 'a'.repeat(64))).toMatch(LIGHT_FILE_PATTERN);
    expect(modelFileName('l2', 'a'.repeat(64))).not.toMatch(LIGHT_FILE_PATTERN);
  });

  it('reads the manifest and every light model once, the types on the map first', async () => {
    const { asked, fetchResource } = server();
    const preloader = createModelPreloader({ fetchResource, allowed: () => true, atOnce: 1 });
    preloader.prefer(['B77W', 'ZZZZ', 'B738']);
    await Promise.all([preloader.start(), preloader.start()]);
    await preloader.start();
    expect(asked).toEqual([`${MODELS_BASE_URL}manifest.json`, ...['B77W', 'B738', 'A320', 'A321'].map(urlOf)]);
  });

  it('goes on past a file that fails, and starts again after a manifest that failed', async () => {
    const one = server({ fail: [urlOf('A320')] });
    await createModelPreloader({ fetchResource: one.fetchResource, allowed: () => true }).start();
    expect(one.asked).toHaveLength(5);
    const two = server({ fail: [`${MODELS_BASE_URL}manifest.json`] });
    const preloader = createModelPreloader({ fetchResource: two.fetchResource, allowed: () => true });
    await preloader.start();
    await preloader.start();
    expect(two.asked).toHaveLength(2);
  });

  it('downloads nothing with the data saver on or over 2G', async () => {
    expect(mayPreload(undefined)).toBe(true);
    expect(mayPreload({ effectiveType: '4g', saveData: false })).toBe(true);
    expect(mayPreload({ effectiveType: '4g', saveData: true })).toBe(false);
    expect(mayPreload({ effectiveType: 'slow-2g' })).toBe(false);
    const { asked, fetchResource } = server();
    await createModelPreloader({ fetchResource, allowed: () => false }).start();
    expect(asked).toEqual([]);
  });
});
