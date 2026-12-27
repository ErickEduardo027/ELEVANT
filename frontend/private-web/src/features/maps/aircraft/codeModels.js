import { CODE_AIRCRAFT, isCodeType } from './codeSpecs';
import { codeAirframeSteps } from './codeAirframe';
import { MODEL_LEVELS, runSliced } from './gltfModels';
import { scheduleIdle, scheduleSoon } from './idleTask';
import { DETAIL_THREE_ATTRIBUTE, liveryFrameOf } from './modelContract';
import { partTextureData } from './partsTexture';

// The aircraft drawn by code (aircraft/codeAirframe.js) as the models a map asks for (Modelos 3D v2, PR 7): the same
// questions and the same answers as aircraft/gltfModels.js, built on the first request in idle slices instead of read
// from a file, and `withCodeModels`, which puts them before the files' so a map has one source of models. They need no
// manifest: with it unread, broken or of another version, these types still draw their own aircraft.

/**
 * The aircraft drawn by code, built on demand: `{ entry, get, status, dispose }` as createGltfModels answers them.
 * `status` is 'none' for any other type or level, else 'idle', 'loading', 'ready' or 'failed' (a build that throws is not
 * tried again: the same numbers would throw again). `schedule` and `clock` are the idle tasks' (gltfModels.js: runSliced).
 */
export function createCodeModels({ three, onLoad, schedule = scheduleIdle, soon = scheduleSoon, clock } = {}) {
  if (typeof three?.BufferAttribute !== 'function') throw new TypeError('The models need three\'s BufferAttribute');
  const models = new Map();
  const entries = new Map();
  let disposed = false;
  const serves = (code, level) => isCodeType(code) && MODEL_LEVELS.includes(level);

  function entry(code) {
    if (!isCodeType(code)) return null;
    if (!entries.has(code)) entries.set(code, Object.freeze({ name: CODE_AIRCRAFT[code].name, gear: 'model', drawn: 'code' }));
    return entries.get(code);
  }

  async function build(code, level, held) {
    const pace = task => (held.urgent ? soon(task) : schedule(task));
    const steps = codeAirframeSteps(code, level);
    let drawn = null;
    await runSliced(expired => {
      do {
        const step = steps.next();
        if (step.done) {
          drawn = step.value;
          return true;
        }
      } while (!disposed && !expired());
      return disposed;
    }, { schedule: pace, clock });
    if (drawn === null) return null;
    let model = null;
    await runSliced(() => {
      const geometry = new three.BufferGeometry();
      geometry.setAttribute('position', new three.BufferAttribute(drawn.positions, 3));
      geometry.setAttribute('normal', new three.BufferAttribute(drawn.normals, 3));
      geometry.setAttribute(DETAIL_THREE_ATTRIBUTE, new three.BufferAttribute(drawn.detail, 4, false));
      geometry.setIndex(new three.BufferAttribute(drawn.index, 1));
      const { extras, triangles, vertices } = drawn;
      model = Object.freeze({
        code, level, geometry, triangles, vertices, extras, frame: liveryFrameOf(extras.frame), entry: entry(code),
        partsData: partTextureData(extras.parts),
      });
      return true;
    }, { schedule: pace, clock });
    return model;
  }

  function start(code, level, urgent) {
    const held = { state: 'loading', model: null, urgent };
    models.set(`${code}:${level}`, held);
    build(code, level, held).then(model => {
      if (model === null) return;
      if (disposed) {
        model.geometry.dispose();
        return;
      }
      held.state = 'ready';
      held.model = model;
      onLoad?.({ code, level });
    }, error => {
      held.state = 'failed';
      if (!disposed) console.warn(`The ${code} ${level} could not be drawn by code; the map keeps its simple model.`, error);
    });
  }

  return {
    entry,
    status: (code, level) => (serves(code, level) ? models.get(`${code}:${level}`)?.state ?? 'idle' : 'none'),
    get(code, level, { urgent = false } = {}) {
      if (disposed || !serves(code, level)) return null;
      const held = models.get(`${code}:${level}`);
      if (held === undefined) start(code, level, urgent);
      else if (urgent) held.urgent = true;
      return held?.model ?? null;
    },
    dispose() {
      disposed = true;
      models.forEach(held => held.model?.geometry.dispose());
      models.clear();
    },
  };
}

/** The models of a map: the types drawn by code (`drawn`, createCodeModels) and every other from its file (`files`). */
export function withCodeModels(files, drawn) {
  const of = code => (isCodeType(code) ? drawn : files);
  return {
    ...files,
    entry: code => of(code).entry(code),
    get: (code, level, options) => of(code).get(code, level, options),
    status: (code, level) => of(code).status(code, level),
    dispose() {
      files.dispose();
      drawn.dispose();
    },
  };
}
