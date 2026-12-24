// @vitest-environment node
import { describe, expect, it } from 'vitest';
// Next's own route machinery, so the rules are read as Next reads them and not through a copy of its matching: the
// router server compiles each header rule (next/dist/server/lib/router-utils/filesystem.js: buildCustomRoute) and
// applies the matching ones (router-utils/resolve-routes.js); the build parses each source
// (next/dist/lib/load-custom-routes.js: checkCustomRoutes) and compiles proxy.js's matcher
// (next/dist/build/analysis/get-page-static-info.js: getMiddlewareMatchers).
import pageStaticInfo from 'next/dist/build/analysis/get-page-static-info.js';
import redirectStatus from 'next/dist/lib/redirect-status.js';
import parsePath from 'next/dist/lib/try-to-parse-path.js';
import middlewareRouteMatcher from 'next/dist/shared/lib/router/utils/middleware-route-matcher.js';
import pathMatch from 'next/dist/shared/lib/router/utils/path-match.js';
import prepareDestination from 'next/dist/shared/lib/router/utils/prepare-destination.js';
import manifest from '../../public/models/aircraft/manifest.json';
import {
  MODEL_FILE_PATTERN, MODEL_LEVELS, MODEL_TYPE_ORDER, modelFileName, modelFolderFiles,
} from '../features/maps/aircraft/modelContract.js';
import nextConfig from '../../next.config.mjs';
import { config as proxyConfig } from '../../proxy.js';

const { getMiddlewareMatchers } = pageStaticInfo;
const { modifyRouteRegex } = redirectStatus;
const { tryToParsePath } = parsePath;
const { getMiddlewareRouteMatcher } = middlewareRouteMatcher;
const { getPathMatch } = pathMatch;
const { compileNonPath } = prepareDestination;

const GLB_SOURCE = '/models/aircraft/:icao/:file(l[12]\\.[0-9a-f]{12}\\.glb)';
// What every file under /models is sent with (lower-case names, as a response carries them).
const MODELS = Object.freeze({
  'cache-control': 'no-cache',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
});
const IMMUTABLE = 'public, max-age=31536000, immutable';
const SHA256 = '0123456789abcdef'.repeat(4);

// A header rule as the router server compiles it: strict, not case-sensitive, no basePath.
const compiled = rule => ({
  ...rule,
  match: getPathMatch(rule.source, {
    strict: true, removeUnnamedParams: true, regexModifier: regex => modifyRouteRegex(regex),
  }),
});

// The headers the router server sends for a path: every rule whose source matches, in order, its values gathered by
// their exact name (a rule with parameters compiles its names and values with them), then set on the response, where
// a name's case does not count.
async function headersFor(pathname) {
  const gathered = {};
  for (const rule of (await nextConfig.headers()).map(compiled)) {
    const params = rule.match(pathname);
    if (!params) continue;
    const hasParams = Object.keys(params).length > 0;
    for (const { key, value } of rule.headers) {
      gathered[hasParams ? compileNonPath(key, params) : key] = hasParams ? compileNonPath(value, params) : value;
    }
  }
  const sent = {};
  for (const [key, value] of Object.entries(gathered)) sent[key.toLowerCase()] = value;
  return sent;
}

// Every file of the published models (the manifest v2's folders: entry.json, the GLB files and the notices).
const modelFiles = () => Object.entries(manifest.aircraft).flatMap(([icao, entry]) => modelFolderFiles(entry)
  .map(file => `/models/aircraft/${icao}/${file}`));

describe('next.config.mjs: the headers of /models', () => {
  it('keeps three rules in this order: all of /models, then LICENSE, then the GLBs named by their hash', async () => {
    const rules = await nextConfig.headers();
    expect(rules).toEqual([
      {
        source: '/models/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          { key: 'Content-Security-Policy', value: "default-src 'none'; frame-ancestors 'none'; sandbox" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      { source: '/models/aircraft/:icao/LICENSE', headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }] },
      {
        source: GLB_SOURCE,
        headers: [
          { key: 'Content-Type', value: 'model/gltf-binary' },
          { key: 'Cache-Control', value: IMMUTABLE },
        ],
      },
    ]);
  });

  it('writes sources the build accepts, one spelling per header and no value naming its rule\'s parameters', async () => {
    const spelling = new Map();
    for (const rule of await nextConfig.headers()) {
      const { error, tokens } = tryToParsePath(rule.source);
      expect(error, rule.source).toBeUndefined();
      const names = tokens.filter(token => typeof token === 'object').map(token => token.name);
      for (const { key, value } of rule.headers) {
        expect(spelling.get(key.toLowerCase()) ?? key, key).toBe(key);
        spelling.set(key.toLowerCase(), key);
        for (const name of names) expect(`${key}: ${value}`).not.toContain(`:${name}`);
      }
    }
  });

  it('serves a GLB named by its hash as model/gltf-binary, kept a year (immutable), for every type and level', async () => {
    for (const type of MODEL_TYPE_ORDER) {
      for (const level of MODEL_LEVELS) {
        const path = `/models/aircraft/${type}/${modelFileName(level, SHA256)}`;
        expect(await headersFor(path), path).toEqual({
          ...MODELS, 'cache-control': IMMUTABLE, 'content-type': 'model/gltf-binary',
        });
      }
    }
  });

  it('revalidates the manifest, entry.json, the notices, the v1 .gltf and .bin and the logos (no-cache)', async () => {
    const paths = [
      '/models/aircraft/A320/l1.gltf',
      '/models/aircraft/A320/l2.bin',
      '/models/aircraft/manifest.json',
      '/models/aircraft/A320/entry.json',
      '/models/aircraft/A320/NOTICE.md',
      '/models/aircraft/A320/SOURCE.md',
      '/models/liveries/logos/AA.svg',
      '/models/liveries/logos/logos.json',
      ...modelFiles().filter(path => !path.endsWith('/LICENSE') && !MODEL_FILE_PATTERN.test(path.split('/').pop())),
    ];
    for (const path of paths) expect(await headersFor(path), path).toEqual(MODELS);
  });

  it('keeps every published GLB a year (immutable)', async () => {
    const glbs = modelFiles().filter(path => MODEL_FILE_PATTERN.test(path.split('/').pop()));
    expect(glbs.length).toBeGreaterThanOrEqual(Object.keys(manifest.aircraft).length);
    for (const path of glbs) expect((await headersFor(path))['cache-control'], path).toBe(IMMUTABLE);
  });

  it('revalidates what only looks like a hashed GLB', async () => {
    for (const path of [
      '/models/aircraft/A320/l3.0123456789ab.glb',
      '/models/aircraft/A320/l1.0123456789a.glb',
      '/models/aircraft/A320/l1.0123456789abc.glb',
      '/models/aircraft/A320/l1.0123456789ag.glb',
      '/models/aircraft/A320/l1.0123456789ab.glb.map',
      '/models/aircraft/A320/l1.glb',
      '/models/aircraft/A320/old/l1.0123456789ab.glb',
      '/models/aircraft/l1.0123456789ab.glb',
      '/models/liveries/l1.0123456789ab.glb',
    ]) {
      expect(await headersFor(path), path).toEqual(MODELS);
    }
  });

  it('serves the LICENSE of each 3D model as plain text, so its link opens instead of downloading (TRA-10)', async () => {
    // The LICENSE of every published folder is one path of that rule.
    const licences = modelFiles().filter(path => path.endsWith('/LICENSE'));
    expect(licences).toHaveLength(Object.keys(manifest.aircraft).length);
    for (const href of licences) {
      expect(href).toMatch(/^\/models\/aircraft\/[A-Z0-9]{2,4}\/LICENSE$/);
      expect(await headersFor(href), href).toEqual({ ...MODELS, 'content-type': 'text/plain; charset=utf-8' });
    }
  });

  it('sends nosniff, its policy and same-origin with every file of /models, and none of this elsewhere', async () => {
    const paths = [
      ...modelFiles(),
      '/models/aircraft/manifest.json',
      `/models/aircraft/B738/${modelFileName('l1', SHA256)}`,
      '/models/liveries/logos/NK.svg',
    ];
    for (const path of paths) {
      expect(await headersFor(path), path).toMatchObject({
        'x-content-type-options': 'nosniff',
        'content-security-policy': MODELS['content-security-policy'],
        'cross-origin-resource-policy': 'same-origin',
      });
    }
    for (const path of ['/admin-occ/dashboard', '/login', '/brand/elevant-logo.png', '/assets/x.png', '/modelsx/a']) {
      expect(await headersFor(path), path).toEqual({});
    }
  });
});

describe('proxy.js: the paths it runs on', () => {
  // The matcher as the build compiles it, and as the server then tests each request.
  const runsOn = getMiddlewareRouteMatcher(getMiddlewareMatchers(proxyConfig.matcher, {}));
  const runs = pathname => runsOn(pathname, { headers: {} }, {});

  it('leaves /models to next.config.mjs, as it leaves the static files, the assets and the brand', () => {
    expect(proxyConfig.matcher).toEqual(['/((?!_next/static|_next/image|favicon.ico|assets/|brand/|models/).*)']);
    for (const path of [
      '/models/aircraft/manifest.json',
      `/models/aircraft/A320/${modelFileName('l2', SHA256)}`,
      '/models/aircraft/A320/l1.bin',
      '/models/aircraft/A320/LICENSE',
      '/models/liveries/logos/AA.svg',
      '/_next/static/chunks/app.js',
      '/assets/x.png',
      '/brand/elevant-logo.png',
      '/favicon.ico',
    ]) {
      expect(runs(path), path).toBe(false);
    }
  });

  it('keeps its nonce, policy and no-store on the application\'s pages', () => {
    for (const path of ['/', '/login', '/admin-occ/dashboard', '/gestion-humana/turnos', '/healthz', '/modelsx/a']) {
      expect(runs(path), path).toBe(true);
    }
  });
});
