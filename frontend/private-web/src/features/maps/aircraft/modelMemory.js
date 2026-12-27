// The 3D models the page has read, for all its maps (27 December 2026). Each map's layer makes geometries of its own (a
// geometry belongs to the renderer that uploads it, and goes with its layer), but the numbers in them are the same: a
// person who goes from Panorama to Monitoreo finds the aircraft ready instead of waiting for the same files to be
// parsed again. Pure: no three, no fetch.
//
// `keep(file, data)` and `take(file)` by the file's name, which carries the start of its SHA-256; the L1 models all
// stay (about 1 MB each) and only the `heroes` L2 ones used last (several MB each).

/** How many L2 models the page keeps. */
export const MEMORY_HEROES = 8;

export function createModelMemory({ heroes = MEMORY_HEROES } = {}) {
  const held = new Map();
  let manifest = null;
  const isHero = file => file.startsWith('l2.');
  return {
    /** The manifest last read and checked, or null; `forgetManifest()` when it named a file that is no longer served. */
    manifest: () => manifest,
    keepManifest(next) {
      manifest = next;
    },
    forgetManifest() {
      manifest = null;
    },
    take(file) {
      const data = held.get(file) ?? null;
      if (data !== null) {
        held.delete(file);
        held.set(file, data);
      }
      return data;
    },
    keep(file, data) {
      held.delete(file);
      held.set(file, data);
      if (!isHero(file)) return;
      const names = [...held.keys()].filter(isHero);
      for (const name of names.slice(0, Math.max(0, names.length - heroes))) held.delete(name);
    },
    clear() {
      held.clear();
      manifest = null;
    },
  };
}

/** The page's own memory, shared by every map. */
export const pageModelMemory = createModelMemory();
