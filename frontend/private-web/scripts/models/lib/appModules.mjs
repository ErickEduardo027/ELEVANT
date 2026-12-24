// Lets the build scripts (plain Node) import the app's own modules under src/, whose relative imports omit the `.js`
// extension as the bundler allows (`import { nacelles } from './silhouette'`). A synchronous resolve hook
// (module.registerHooks, Node ≥ 22.15 / 23.5) retries such a specifier with `.js` and `/index.js`, and reads a `.json`
// import as JSON without its import attribute, as the bundler does; nothing else changes. Import this module before importing anything from src/.
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const RELATIVE = /^\.{1,2}\//;
// Only the app's own modules: node_modules (and their require calls) resolve as Node always does.
const APP_SRC = new URL('../../../src/', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (RELATIVE.test(specifier) && !/\.[cm]?js$|\.json$/.test(specifier) && context.parentURL?.startsWith(APP_SRC)) {
      for (const suffix of ['.js', '/index.js']) {
        const url = new URL(`${specifier}${suffix}`, context.parentURL);
        if (fs.existsSync(fileURLToPath(url))) return nextResolve(url.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(APP_SRC) && url.endsWith('.json') && context.importAttributes?.type === undefined) {
      return { format: 'json', source: fs.readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
