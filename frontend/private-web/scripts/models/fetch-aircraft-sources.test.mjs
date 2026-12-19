// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkPinnedCopy, collectPins, discoverExterior, fetchPinnedFile, fetchPins, gitBlobSha1, isLfsPointer, localPath, pinnedTree,
  politeFetch, safeRepoPath, sha256,
} from './fetch-aircraft-sources.mjs';

const REPO = 'someone/Plane';
const COMMIT = 'a'.repeat(40);
const noWait = async () => {};

// A response as fetch gives it, enough for the script: status, headers and the bytes.
const reply = (status, body = '', headers = {}) => {
  const bytes = Buffer.from(body);
  const map = new Map(Object.entries({ 'content-length': String(bytes.length), ...headers }));
  return { status, ok: status >= 200 && status < 300, headers: { get: key => map.get(key.toLowerCase()) ?? null },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
};

// GitHub as the script sees it: the recursive tree of one commit and its raw files (Range honoured).
function fakeGitHub(files, { truncated = false } = {}) {
  const blobs = new Map(Object.entries(files).map(([file, text]) => [file, Buffer.from(text)]));
  const entries = [...blobs].map(([file, bytes]) => ({ path: file, type: 'blob', sha: gitBlobSha1(bytes), size: bytes.length }));
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const { hostname, pathname } = new URL(url);
    if (hostname === 'api.github.com') {
      if (pathname === `/repos/${REPO}/git/trees/${COMMIT}`) {
        const listed = truncated ? entries.filter(entry => !entry.path.includes('/')) : entries;
        const folders = truncated ? [...new Set(entries.filter(e => e.path.includes('/')).map(e => e.path.split('/')[0]))]
          .map(name => ({ path: name, type: 'tree', sha: `tree-${name}` })) : [];
        return reply(200, JSON.stringify({ sha: COMMIT, tree: [...listed, ...folders], truncated }));
      }
      const folder = /\/git\/trees\/tree-(.+)$/.exec(pathname)?.[1];
      if (folder) {
        const tree = entries.filter(entry => entry.path.startsWith(`${folder}/`) && !entry.path.slice(folder.length + 1).includes('/'))
          .map(entry => ({ ...entry, path: entry.path.slice(folder.length + 1) }));
        return reply(200, JSON.stringify({ tree, truncated: false }));
      }
      return reply(404);
    }
    if (hostname === 'raw.githubusercontent.com') {
      const prefix = `/${REPO}/${COMMIT}/`;
      const bytes = blobs.get(decodeURIComponent(pathname.slice(prefix.length)));
      if (!pathname.startsWith(prefix) || !bytes) return reply(404, '404: Not Found');
      const range = /^bytes=(\d+)-$/.exec(init.headers.Range ?? '');
      if (range) {
        const from = Number(range[1]);
        return from >= bytes.length ? reply(416) : reply(206, bytes.subarray(from));
      }
      return reply(200, bytes);
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fetchImpl, calls, blobs };
}

const roots = [];
const tempRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'elevant-model-sources-'));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('hashes and paths', () => {
  it('computes git\'s blob id and SHA-256, and tells a Git LFS pointer', () => {
    expect(gitBlobSha1(Buffer.from('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    expect(sha256(Buffer.from('hello\n'))).toBe('5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03');
    expect(isLfsPointer(Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 12\n'))).toBe(true);
    expect(isLfsPointer(Buffer.from('AC3Db\n'))).toBe(false);
  });

  it('keeps every file inside <root>/<owner>__<repo>/<commit>/', () => {
    for (const good of ['Models/auxiliary.xml', 'Models/console.ac', 'Models/.hidden/a.xml', 'README', 'a b/c-d_e.f.xml']) {
      expect(safeRepoPath(good)).toBe(good);
    }
    const root = path.resolve('/sources');
    expect(localPath(root, REPO, COMMIT, 'Models/a b.xml'))
      .toBe(path.join(root, 'someone__Plane', COMMIT, 'Models', 'a b.xml'));
    for (const bad of ['../x', '/etc/passwd', 'C:/x', 'a\\b', 'a//b', 'a/./b', '.git/config', '', 'Models/aux.xml',
      'Models/CON', 'Models/com1.ac', 'a.xml:stream', 'Models./a.xml', 'a.xml ', 'a?.xml', 'a\u0001.xml']) {
      expect(() => safeRepoPath(bad), bad).toThrow(/unsafe/);
    }
    expect(() => localPath(root, '../evil', COMMIT, 'x')).toThrow(/bad repository/);
    expect(() => localPath(root, REPO, 'main', 'x')).toThrow(/bad commit/);
  });
});

describe('collectPins', () => {
  it('finds files at any depth, once each, filling what one pin lacks from another', () => {
    const pins = collectPins({
      aircraft: {
        A320: { sources: [{ repo: REPO, commit: COMMIT, licence: 'GPL-2.0-or-later',
          files: ['Models/a.xml', { path: 'Models/a.ac', bytes: 3, sha256: 'f'.repeat(64) }] }] },
        B738: [{ repo: REPO, commit: COMMIT, path: 'Models/a.ac', gitBlobSha1: 'e'.repeat(40) }],
      },
    });
    expect(pins).toEqual([
      { repo: REPO, commit: COMMIT, path: 'Models/a.xml' },
      { repo: REPO, commit: COMMIT, path: 'Models/a.ac', bytes: 3, sha256: 'f'.repeat(64), gitBlobSha1: 'e'.repeat(40) },
    ]);
  });

  it('refuses pins that disagree, bad hashes and unsafe paths', () => {
    expect(() => collectPins([{ repo: REPO, commit: COMMIT, files: [{ path: 'a', bytes: 1 }, { path: 'a', bytes: 2 }] }]))
      .toThrow(/disagree on bytes/);
    expect(() => collectPins({ repo: REPO, commit: COMMIT, files: [{ path: 'a', sha256: 'xyz' }] })).toThrow(/bad sha256/);
    expect(() => collectPins({ repo: REPO, commit: COMMIT, files: ['../a'] })).toThrow(/unsafe/);
  });
});

describe('politeFetch', () => {
  it('says when the anonymous API allowance is spent', async () => {
    const tree = pinnedTree(REPO, COMMIT, {
      fetchImpl: async () => reply(403, '{}', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' }),
      sleep: noWait,
    });
    await expect(tree.entries()).rejects.toThrow(/allowance is spent until 2023-11-14T22:13:20/);
  });

  it('waits and tries again on 503, follows redirects only to GitHub', async () => {
    const answers = [reply(503), reply(302, '', { location: 'https://objects.githubusercontent.com/x' }), reply(200, 'ok')];
    const seen = [];
    const response = await politeFetch('https://raw.githubusercontent.com/a/b/c', {
      fetchImpl: async url => {
        seen.push(url);
        return answers.shift();
      },
      sleep: noWait,
    });
    expect(response.status).toBe(200);
    expect(seen).toEqual(['https://raw.githubusercontent.com/a/b/c', 'https://raw.githubusercontent.com/a/b/c',
      'https://objects.githubusercontent.com/x']);
    await expect(politeFetch('https://raw.githubusercontent.com/a', {
      fetchImpl: async () => reply(302, '', { location: 'https://example.com/x' }), sleep: noWait,
    })).rejects.toThrow(/refused/);
    await expect(politeFetch('http://raw.githubusercontent.com/a', { fetchImpl: async () => reply(200), sleep: noWait }))
      .rejects.toThrow(/refused/);
  });
});

describe('fetchPinnedFile', () => {
  const text = 'AC3Db\nMATERIAL "x" rgb 1 1 1\n';
  const bytes = Buffer.from(text);

  it('fetches, checks and keeps a sound copy without asking again', async () => {
    const root = tempRoot();
    const github = fakeGitHub({ 'Models/a.ac': text });
    const pin = { repo: REPO, commit: COMMIT, path: 'Models/a.ac', bytes: bytes.length, sha256: sha256(bytes) };
    const first = await fetchPinnedFile(pin, { root, fetchImpl: github.fetchImpl, sleep: noWait });
    expect(first).toMatchObject({ status: 'fetched', bytes: bytes.length, gitBlobSha1: gitBlobSha1(bytes) });
    expect(fs.readFileSync(first.file, 'utf8')).toBe(text);
    expect(github.calls[0].headers['Accept-Encoding']).toBe('identity');
    const again = await fetchPinnedFile(pin, { root, fetchImpl: github.fetchImpl, sleep: noWait });
    expect(again.status).toBe('kept');
    expect(github.calls).toHaveLength(1);
  });

  it('resumes a broken download from its .part with a Range request', async () => {
    const root = tempRoot();
    const github = fakeGitHub({ 'Models/a.ac': text });
    const target = localPath(root, REPO, COMMIT, 'Models/a.ac');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(`${target}.part`, bytes.subarray(0, 10));
    const result = await fetchPinnedFile({ repo: REPO, commit: COMMIT, path: 'Models/a.ac', gitBlobSha1: gitBlobSha1(bytes) },
      { root, fetchImpl: github.fetchImpl, sleep: noWait });
    expect(result.status).toBe('resumed');
    expect(github.calls[0].headers.Range).toBe('bytes=10-');
    expect(fs.readFileSync(target, 'utf8')).toBe(text);
    expect(fs.existsSync(`${target}.part`)).toBe(false);
  });

  it('refuses bytes that do not match the pin, and Git LFS pointers, leaving nothing behind', async () => {
    const root = tempRoot();
    const lfs = 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 9\n';
    const github = fakeGitHub({ 'Models/a.ac': text, 'Models/big.ac': lfs });
    await expect(fetchPinnedFile({ repo: REPO, commit: COMMIT, path: 'Models/a.ac', sha256: '0'.repeat(64) },
      { root, fetchImpl: github.fetchImpl, sleep: noWait })).rejects.toThrow(/sha256/);
    await expect(fetchPinnedFile({ repo: REPO, commit: COMMIT, path: 'Models/big.ac', gitBlobSha1: gitBlobSha1(Buffer.from(lfs)) },
      { root, fetchImpl: github.fetchImpl, sleep: noWait })).rejects.toThrow(/LFS/);
    expect(fs.readdirSync(path.join(root, 'someone__Plane', COMMIT, 'Models'))).toEqual([]);
    await expect(fetchPinnedFile({ repo: REPO, commit: COMMIT, path: 'Models/a.ac' }, { root, fetchImpl: github.fetchImpl }))
      .rejects.toThrow(/no hash/);
  });

  it('takes the hash of a pin without one from the commit\'s tree, file by file', async () => {
    const root = tempRoot();
    const github = fakeGitHub({ 'Models/a.ac': text, 'README.md': '# Plane\n' });
    const { results, failures } = await fetchPins([
      { repo: REPO, commit: COMMIT, path: 'Models/a.ac' }, { repo: REPO, commit: COMMIT, path: 'README.md' },
      { repo: REPO, commit: COMMIT, path: 'Models/gone.ac' },
    ], { root, fetchImpl: github.fetchImpl, sleep: noWait });
    expect(results.map(result => [result.path, result.status])).toEqual([['Models/a.ac', 'fetched'], ['README.md', 'fetched']]);
    expect(failures).toEqual([expect.objectContaining({ path: 'Models/gone.ac', error: expect.stringMatching(/has no/) })]);
    expect(github.calls.filter(call => call.url.includes('api.github.com'))).toHaveLength(1);
  });
});

describe('checkPinnedCopy', () => {
  it('tells sound, missing, mismatched and unpinned copies apart without touching them', async () => {
    const root = tempRoot();
    const bytes = Buffer.from('AC3Db\n');
    const target = localPath(root, REPO, COMMIT, 'Models/a.ac');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    const pin = { repo: REPO, commit: COMMIT, path: 'Models/a.ac' };
    expect(await checkPinnedCopy({ ...pin, gitBlobSha1: gitBlobSha1(bytes), sha256: sha256(bytes), bytes: 6 }, { root }))
      .toMatchObject({ status: 'sound', bytes: 6 });
    expect(await checkPinnedCopy({ ...pin, sha256: '0'.repeat(64) }, { root }))
      .toMatchObject({ status: 'mismatch', error: expect.stringMatching(/sha256/) });
    expect(await checkPinnedCopy(pin, { root })).toMatchObject({ status: 'unpinned' });
    expect(await checkPinnedCopy({ ...pin, path: 'Models/b.ac', sha256: sha256(bytes) }, { root }))
      .toMatchObject({ status: 'missing' });
    expect(fs.readFileSync(target)).toEqual(bytes);
  });
});

describe('pinnedTree', () => {
  it('asks a truncated tree folder by folder', async () => {
    const github = fakeGitHub({ 'a.xml': '<PropertyList/>', 'Models/b.xml': '<PropertyList/>' }, { truncated: true });
    const tree = pinnedTree(REPO, COMMIT, { fetchImpl: github.fetchImpl, sleep: noWait });
    expect(await tree.get('a.xml')).toMatchObject({ size: 15 });
    expect(await tree.get('Models/b.xml')).toMatchObject({ sha: gitBlobSha1(Buffer.from('<PropertyList/>')) });
    expect(await tree.get('Models/c.xml')).toBeNull();
    expect(await tree.get('Nope/c.xml')).toBeNull();
    expect(tree.truncated).toBe(true);
  });
});

describe('discoverExterior', () => {
  const files = {
    'Plane-set.xml': `<PropertyList include="Plane-main.xml">
      <sim><model><path>Aircraft/Plane/Models/Plane.xml</path></model></sim></PropertyList>`,
    'Plane-main.xml': `<PropertyList><sim>
      <systems include="Aircraft/Plane/Systems/systems.xml"/>
      <walker include="Aircraft/Generic/Human/Include/walker-include.xml"/>
    </sim></PropertyList>`,
    'Systems/systems.xml': '<PropertyList><electrical>1</electrical></PropertyList>',
    'Models/Plane.xml': `<PropertyList><path>Plane.ac</path>
      <model><name>Gear</name><path>Aircraft/Plane/Models/Gear/gear.xml</path></model>
      <model><name>Cockpit</name><path>Aircraft/Plane/Models/Cockpit/cockpit.xml</path></model>
      <model><name>Beacon</name><path>Aircraft/Plane/Models/Lights/beacon.xml</path></model>
      <model><name>Strobe</name><path>Aircraft/Plane/Models/lights/strobe.xml</path></model>
    </PropertyList>`,
    'Models/Lights/strobe.xml': '<PropertyList><path>strobe.ac</path></PropertyList>',
    'Models/Lights/strobe.ac': 'AC3Db\nstrobe\n',
    'Models/Plane.ac': 'AC3Db\n',
    'Models/Gear/gear.xml': '<PropertyList><path>gear.ac</path></PropertyList>',
    'Models/Gear/gear.ac': 'AC3Db\ngear\n',
    'Models/Cockpit/cockpit.xml': '<PropertyList><path>cockpit.ac</path></PropertyList>',
    'Models/Cockpit/cockpit.ac': 'AC3Db\ncockpit\n',
    'Models/Unused.ac': 'AC3Db\nunused\n',
    LICENSE: 'GNU GENERAL PUBLIC LICENSE\n',
    'README.md': '# Plane\n',
    'Docs/THANKS.md': 'thanks\n',
  };

  it('fetches round by round what the exterior reads and places, and pins it', async () => {
    const root = tempRoot();
    const github = fakeGitHub(files);
    const pins = await discoverExterior(REPO, COMMIT, 'Plane-set.xml', { root, fetchImpl: github.fetchImpl, sleep: noWait });
    expect(pins.files.map(file => [file.path, file.role])).toEqual([
      ['LICENSE', 'licence'], ['Models/Gear/gear.ac', 'ac'], ['Models/Gear/gear.xml', 'model'],
      ['Models/Lights/strobe.ac', 'ac'], ['Models/Lights/strobe.xml', 'model'], ['Models/Plane.ac', 'ac'],
      ['Models/Plane.xml', 'model'], ['Plane-main.xml', 'set'], ['Plane-set.xml', 'set'],
      ['README.md', 'licence'], ['Systems/systems.xml', 'set'],
    ]);
    for (const file of pins.files) {
      const bytes = Buffer.from(files[file.path]);
      expect(file).toMatchObject({ bytes: bytes.length, sha256: sha256(bytes), gitBlobSha1: gitBlobSha1(bytes) });
    }
    expect(pins).toMatchObject({ aircraftDir: 'Plane', model: 'Aircraft/Plane/Models/Plane.xml' });
    expect(pins.caseFixed).toEqual([{ asked: 'Models/lights/strobe.ac', path: 'Models/Lights/strobe.ac' },
      { asked: 'Models/lights/strobe.xml', path: 'Models/Lights/strobe.xml' }]);
    expect(pins.missing.map(item => item.path)).toEqual(['Models/Lights/beacon.xml']);
    expect(pins.external.map(item => item.path)).toEqual(['Aircraft/Generic/Human/Include/walker-include.xml']);
    expect(pins.discarded).toEqual([{ ref: 'Aircraft/Plane/Models/Cockpit/cockpit.xml', reason: 'path:Cockpit' }]);
    expect(fs.existsSync(localPath(root, REPO, COMMIT, 'Models/Cockpit/cockpit.ac'))).toBe(false);

    const before = github.calls.length;
    const again = await discoverExterior(REPO, COMMIT, 'Plane-set.xml', { root, fetchImpl: github.fetchImpl, sleep: noWait });
    expect(again.files).toEqual(pins.files);
    expect(github.calls.slice(before).map(call => new URL(call.url).hostname)).toEqual(['api.github.com']);
  });
});
