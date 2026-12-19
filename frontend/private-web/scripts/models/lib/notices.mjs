// The notices of every aircraft model folder (public/models/aircraft/<ICAO>/): NOTICE.md says where the model comes
// from, under which licence and what was changed, with the date of every change (GPL-2.0 § 2 a, GPL-3.0 § 5 a);
// SOURCE.md pins every source file (repository, commit, URL, bytes and SHA-256) and says how to build the model again;
// the LICENSE is the official text of the model's licence (lib/licence.mjs readLicenceText).
//
// Two generations live here: the v1 notices of build-aircraft-models.mjs (one source model per type, its LICENSE files
// copied from the repository), moved here unchanged, and the v2 ones (plan «Modelos 3D v2»: several sources per model,
// the licence they all allow, the curation and the levels). The texts are Spanish, as the rest of the folder; numbers
// go through lib/words.mjs. Pure: no clock, no randomness, no locale; dates come in as YYYY-MM-DD.

import { effectiveLicence, normaliseLicence } from './licence.mjs';
import { decimal, integer, tally } from './words.mjs';

// ── v1 (build-aircraft-models.mjs) ────────────────────────────────────────────────────────────────────────────────

const SEPARATOR = `\n\n${'-'.repeat(70)}\n\n`;

/** The v1 LICENSE: the licence files of the base model's repository (`sources.read`), one after another. */
export function licenceTextV1(sources, base) {
  const texts = base.licenceFiles.map(file => sources.read(file).buffer
    .toString(/atr72/.test(file) ? 'latin1' : 'utf8').replace(/\r\n/g, '\n').trimEnd());
  return `${texts.join(SEPARATOR)}\n`;
}

// A source file's path inside its repository, and a link to a GitHub repository (or the text as it is).
const inRepo = entry => entry.path.split('/').slice(1).join('/');
const repoLink = name => (/^[\w.-]+\/[\w.-]+$/.test(name) ? `[${name}](https://github.com/${name})` : name);

/**
 * The v1 NOTICE.md of type `icao` (its `spec` from aircraft/types.js), built from `base` (lib/recipes.mjs BASES) by
 * `recipe` on `changeDate`, with the change `log` of the build.
 */
export function noticeTextV1({ icao, spec, sources, base, recipe, log, changeDate }) {
  const model = sources.entry(base.source);
  const name = recipe.name ?? base.describe;
  const licences = base.licenceFiles.map(file => `\`${inRepo(sources.entry(file))}\` de ${sources.entry(file).repo}`);
  const size = [spec.lengthM, spec.spanM, spec.heightM].map(value => decimal(value, 2)).join(' × ');
  const lines = [
    `# ${icao}: aviso de origen, licencia y cambios`,
    '',
    `Modelo 3D del ${icao} (${name}) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de un modelo `
      + `publicado con licencia ${base.licence} y se distribuye con la misma licencia: el texto completo está en `
      + '`LICENSE`.',
    recipe.base !== icao
      ? `Es un **hermano ajustado**: se construye a partir del modelo del ${base.describe} y no es un modelo propio `
        + `del ${icao}.`
      : `Se construye a partir del modelo del ${base.describe}.`,
    '',
    '## Origen',
    '',
    `- Archivo: \`${inRepo(model)}\` del repositorio ${repoLink(model.repo)} en el commit \`${model.commit}\`.`,
    `- URL fijada: ${model.url}`,
    `- SHA-256 del original: \`${model.sha256}\`.`,
    `- Autoría: ${base.credit}.`,
    `- Procedencia aguas arriba: ${repoLink(base.upstream)}.`,
    ...(base.upstreamNote ? [`- Nota: ${base.upstreamNote}.`] : []),
    `- Licencia: ${base.licence}, según ${licences.join(' y ')}.`,
    '',
    `## Cambios (${changeDate}, ELEVANT / AVIAM)`,
    '',
    'Hechos con `frontend/private-web/scripts/models/build-aircraft-models.mjs`; las medidas de destino son las de '
      + `\`src/features/maps/aircraft/types.js\` (${size} m).`,
    '',
    ...log.map(item => `- ${item}`),
    '',
    '## Marcas',
    '',
    'Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, '
      + 'logotipos ni marcas de ninguna aerolínea ni fabricante.',
    '',
  ];
  return lines.join('\n');
}

/**
 * What the map's «Créditos y licencias» shows for a v1 type (ui/MapCreditsDialog.jsx): the model it derives from, its
 * authors, the repository and commit it was taken from (with links), and where the model came from before that.
 */
export function creditOfV1(sources, base) {
  const model = sources.entry(base.source);
  const repoUrl = /^[\w.-]+\/[\w.-]+$/.test(model.repo) ? `https://github.com/${model.repo}` : null;
  return {
    baseName: base.describe,
    authors: base.credit,
    repository: model.repo,
    repositoryUrl: repoUrl,
    commit: model.commit,
    sourceUrl: repoUrl === null ? model.url : `${repoUrl}/blob/${model.commit}/${inRepo(model)}`,
    upstream: base.upstream,
    upstreamUrl: /^[\w.-]+\/[\w.-]+$/.test(base.upstream) ? `https://github.com/${base.upstream}` : null,
    ...(base.upstreamNote ? { note: base.upstreamNote } : {}),
  };
}

/** The v1 SOURCE.md of type `icao`: the pinned files of its base model and how to build it again. */
export function sourceTextV1(icao, sources, base) {
  const files = [base.source, ...base.licenceFiles, base.readme].filter(Boolean).map(file => sources.entry(file));
  return [
    `# ${icao}: cómo reconstruir este modelo`,
    '',
    'La forma preferida de modificar esta obra es el modelo original de su repositorio, más el script que la procesa. '
      + 'Los dos son públicos:',
    '',
    ...files.map(file => `- [\`${file.path}\`](${file.url}) (${file.bytes} bytes, SHA-256 \`${file.sha256}\`)`),
    '- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `aircraft-sources.json` (en el '
      + 'repositorio de ELEVANT).',
    '',
    '## Pasos',
    '',
    '1. Descarga cada archivo de la lista anterior desde su URL a `<fuentes>/<ruta>` (la ruta de la lista).',
    '2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.',
    `3. Ejecuta \`node scripts/models/build-aircraft-models.mjs <fuentes> --only ${icao}\`.`,
    '',
    'El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l2.gltf`, `l2.bin`, `l1.gltf`, '
      + `\`l1.bin\`, \`LICENSE\`, \`NOTICE.md\` y este archivo en \`public/models/aircraft/${icao}/\`. El resultado es `
      + 'determinista: con las mismas fuentes salen los mismos bytes.',
    '',
  ].join('\n');
}

// ── v2 ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The folder of the ELEVANT repository that holds the scripts that build the models. */
export const SCRIPTS_DIR = 'frontend/private-web/scripts/models';

/** The script that builds the v2 models, from frontend/private-web (SOURCE.md names it). */
export const BUILD_SCRIPT_V2 = 'scripts/models/build-aircraft-models.mjs';

const GITHUB_REPOSITORY = /^[A-Za-z0-9](?:[\w.-]*)\/[\w.-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const ROLE = /^[a-z][a-z0-9-]*$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// What each licence says in Spanish, after «con la licencia».
const LICENCE_WORDS = Object.freeze({
  'GPL-2.0-only': 'GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión)',
  'GPL-2.0-or-later': 'GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, '
    + 'cualquier versión posterior)',
  'GPL-3.0-only': 'GPL-3.0-only (la versión 3 de la Licencia Pública General de GNU, solo esa versión)',
  'GPL-3.0-or-later': 'GPL-3.0-or-later (la versión 3 de la Licencia Pública General de GNU o, a su elección, '
    + 'cualquier versión posterior)',
});

const TRADEMARKS = 'Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no '
  + 'lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.';

/** «A», «A y B», «A, B y C». */
function spanishList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

// A real day of the Gregorian calendar written YYYY-MM-DD (counted here: the notices read no clock).
function isDay(value) {
  if (typeof value !== 'string' || !DAY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days;
}

/** The GitHub URLs of a source file pinned at its commit: the page and the raw download. */
export function sourceFileUrls(repository, commit, filePath) {
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  return {
    page: `https://github.com/${repository}/blob/${commit}/${encoded}`,
    raw: `https://raw.githubusercontent.com/${repository}/${commit}/${encoded}`,
  };
}

/** Where a source file goes under the sources folder of the build: `<owner>__<repo>/<commit>/<path>`. */
export function sourceFileLayout(repository, commit, filePath) {
  return `${repository.replace('/', '__')}/${commit}/${filePath}`;
}

// What a source's licenceEvidence says, for its «Licencia» line: a text as written (without a final period), or
// `{ path | file, line?, quote?, licence? }` as `path`, línea N: «quote» (the quote on one line).
function evidenceText(evidence) {
  if (evidence === undefined || evidence === null) return '';
  if (typeof evidence === 'string') return evidence.trim().replace(/\.$/, '');
  const where = evidence.path ?? evidence.file;
  const quote = typeof evidence.quote === 'string' ? evidence.quote.replace(/\s+/g, ' ').trim() : '';
  const said = [
    where ? `\`${where}\`${Number.isInteger(evidence.line) ? `, línea ${evidence.line}` : ''}` : '',
    quote ? `«${quote}»` : '',
  ].filter(Boolean).join(': ');
  return said || (evidence.licence ?? evidence.spdx ?? '');
}

// A v2 source as the notices need it, or an Error naming what is missing.
function checkSource(source, index) {
  const where = `notices: source ${index + 1}`;
  if (!ROLE.test(source?.role ?? '')) throw new Error(`${where}: its role is a lowercase slug`);
  if (!GITHUB_REPOSITORY.test(source.repository ?? '')) throw new Error(`${where}: its repository is owner/name on GitHub`);
  if (!COMMIT.test(source.commit ?? '')) throw new Error(`${where}: its commit is 40 lowercase hex digits`);
  if (!Array.isArray(source.files) || source.files.length === 0) throw new Error(`${where}: it lists its files`);
  source.files.forEach(file => {
    if (typeof file?.path !== 'string' || file.path === '' || file.path.startsWith('/') || file.path.includes('..')) {
      throw new Error(`${where}: a file has a relative path inside the repository`);
    }
    if (!SHA256.test(file.sha256 ?? '') || !(Number.isSafeInteger(file.bytes) && file.bytes >= 0)) {
      throw new Error(`${where}: ${file.path} has its bytes and SHA-256`);
    }
  });
  if (!Array.isArray(source.authors) || source.authors.length === 0 || source.authors.some(a => !String(a).trim())) {
    throw new Error(`${where}: it names its authors`);
  }
  if (!(source.upstream === null || source.upstream === undefined || String(source.upstream).trim() !== '')) {
    throw new Error(`${where}: its upstream is text or null`);
  }
}

/**
 * The `sources` of a type's entry.json (modelContract.js validateEntry) from the v2 sources the notices take: each
 * `{ role, repository, commit, files: [paths], licence, authors, upstream }`, its licence as the source declares it
 * (or as its evidence names it).
 */
export function entrySources(sources) {
  return sources.map((source, index) => {
    checkSource(source, index);
    return {
      role: source.role,
      repository: source.repository,
      commit: source.commit,
      files: source.files.map(file => file.path),
      licence: effectiveLicence([source]),
      authors: [...source.authors],
      upstream: source.upstream ?? null,
    };
  });
}

/** The changes the levels made (lib/levels.mjs buildLevels stats), in Spanish, for a NOTICE.md. */
export function levelChanges(stats) {
  const { hero, l2, l1 } = stats;
  const changes = [];
  if (hero.simplified) {
    changes.push(`Simplificado con meshoptimizer de ${tally(hero.sourceTriangles, 'triángulo', 'triángulos')} a `
      + `${tally(hero.triangles, 'triángulo', 'triángulos')} para el nivel l2, parte por parte y sin mover el borde `
      + `entre partes, con un error de ${decimal(hero.errorReachedM * 100, 1)} cm como mucho.`);
  }
  changes.push('Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la '
    + 'geometría completa.');
  changes.push(`Oclusión ambiental horneada en cada vértice (${hero.rayLengthM === undefined ? 'rayos'
    : `rayos de ${decimal(hero.rayLengthM, 2)} m`}, sin suelo) y guardada en el atributo _DETAIL con la pieza, la `
    + 'superficie y la zona de cada vértice.');
  if (l1.simplified) {
    const dropped = l1.droppedPieces > 0
      ? `, sin ${tally(l1.droppedPieces, 'pieza pequeña', 'piezas pequeñas')} (${tally(l1.droppedTriangles, 'triángulo', 'triángulos')})`
      : '';
    changes.push(`Nivel l1 simplificado a ${tally(l1.triangles, 'triángulo', 'triángulos')} en una sola primitiva`
      + `${dropped}, con un error de ${decimal(l1.errorReachedM * 100, 1)} cm como mucho; su oclusión es la del `
      + 'vértice más cercano de la misma pieza en el nivel mayor.');
  }
  changes.push(`Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits${l2
    ? `; l2 en ${tally(l2.primitives, 'primitiva', 'primitivas')}` : ''}.`);
  return changes;
}

/**
 * The v2 NOTICE.md of a type's folder. `model`: `{ icao, name, proxy, proxyNote?, licence, changeDate, sources,
 * changes, counts?, generated?, files }`:
 * - `sources`: `[{ role, repository (owner/name on GitHub), commit, files: [{ path, bytes, sha256 }], licence,
 *   licenceEvidence?, licenceNote?, authors: [..], upstream }]`; `licence` must be the one they all allow
 *   (lib/licence.mjs effectiveLicence).
 * - `changes`: what was done to the sources, each a text (dated `changeDate`) or `{ date, text }`.
 * - `counts`: `{ sourcePieces, keptPieces, sourceTriangles }` of the curation.
 * - `generated`: what the app draws that does not come from the sources (texts).
 * - `files`: entry.json's `files` (`{ l1: { file, triangles, vertices, bytes }, l2? }`).
 * Throws when something the notice must say is missing or inconsistent.
 */
export function noticeMarkdown({ icao, name, proxy = false, proxyNote, licence, changeDate, sources, changes,
  counts, generated = [], files }) {
  if (!/^[A-Z0-9]{2,4}$/.test(icao ?? '')) throw new Error('notices: the type is an ICAO code');
  if (typeof name !== 'string' || name.trim() === '') throw new Error('notices: the model has a name');
  if (!isDay(changeDate)) throw new Error('notices: changeDate is a day YYYY-MM-DD');
  if (!Array.isArray(sources) || sources.length === 0) throw new Error('notices: a model has at least one source');
  sources.forEach(checkSource);
  const allowed = effectiveLicence(sources);
  if (normaliseLicence(licence) !== allowed) {
    throw new Error(`notices: the model is ${licence}, but its sources allow ${allowed}`);
  }
  if (proxy && !(typeof proxyNote === 'string' && proxyNote.trim() !== '')) {
    throw new Error('notices: a proxy model says what it stands in for (proxyNote)');
  }
  if (!Array.isArray(changes) || changes.length === 0) throw new Error('notices: a derived model lists its changes');
  const dated = changes.map(change => (typeof change === 'string' ? { date: changeDate, text: change } : change));
  for (const change of dated) {
    if (!isDay(change.date) || typeof change.text !== 'string' || change.text.trim() === '') {
      throw new Error('notices: every change has a day YYYY-MM-DD and a text');
    }
  }
  if (!files?.l1?.file) throw new Error('notices: the model has its l1 file');
  const sourceLines = sources.flatMap((source, i) => {
    const repository = `[${source.repository}](https://github.com/${source.repository})`;
    const own = effectiveLicence([source]);
    const evidence = evidenceText(source.licenceEvidence);
    const note = `${source.licenceNote ? `, ${source.licenceNote}` : ''}${evidence ? `; evidencia: ${evidence}` : ''}`;
    const upstream = source.upstream
      ? [`- Procedencia aguas arriba: ${GITHUB_REPOSITORY.test(source.upstream)
        ? `[${source.upstream}](https://github.com/${source.upstream})` : source.upstream}.`]
      : [];
    return [
      `### ${i + 1}. \`${source.role}\`: ${source.repository}`,
      '',
      `- Repositorio: ${repository}, en el commit \`${source.commit}\`.`,
      `- Archivos: ${spanishList(source.files.map(file => `\`${file.path}\``))} (sus URL fijadas y su SHA-256 están en `
        + '`SOURCE.md`).',
      `- Autoría: ${spanishList(source.authors.map(String))}.`,
      ...upstream,
      `- Licencia: ${own}${note}.`,
      '',
    ];
  });
  const levelLines = ['l2', 'l1'].filter(level => files[level]).map(level => {
    const file = files[level];
    return `- \`${file.file}\` (${level}): ${tally(file.triangles, 'triángulo', 'triángulos')}, `
      + `${tally(file.vertices, 'vértice', 'vértices')}, ${tally(file.bytes, 'byte', 'bytes')}.`;
  });
  const countLines = counts ? [
    `- Piezas: ${integer(counts.sourcePieces)} en las fuentes, ${integer(counts.keptPieces)} en el modelo.`,
    `- Triángulos de las piezas en las fuentes: ${integer(counts.sourceTriangles)}.`,
  ] : [];
  const lines = [
    `# ${icao}: aviso de origen, licencia y cambios`,
    '',
    `Modelo 3D del ${icao} (${name}) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de `
      + `${sources.length === 1 ? 'la fuente que se lista abajo' : `las ${sources.length} fuentes que se listan abajo`}, `
      + `modelos de FlightGear, y se distribuye con la licencia ${LICENCE_WORDS[allowed]}, la que `
      + `${sources.length === 1 ? 'su fuente permite' : 'todas sus fuentes permiten'}: el texto completo está en `
      + '`LICENSE`.',
    ...(proxy ? ['', `Es un **modelo sustituto**: ${proxyNote.trim()}`] : []),
    '',
    '## Fuentes',
    '',
    ...sourceLines,
    '## Cambios',
    '',
    'Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, '
      + 'como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).',
    '',
    ...dated.map(change => `- ${change.date}: ${change.text.trim()}`),
    '',
    '## Curado y niveles',
    '',
    ...countLines,
    ...levelLines,
    '',
    '## Lo que dibuja la app',
    '',
    ...(generated.length > 0
      ? generated.map(item => `- ${String(item).trim()}`)
      : ['Nada: todo lo que se ve del modelo viene de sus fuentes.']),
    '',
    '## Marcas',
    '',
    TRADEMARKS,
    '',
  ];
  return lines.join('\n');
}

/**
 * The v2 SOURCE.md of a type's folder: every source file pinned (repository, commit, page and raw URL, bytes and
 * SHA-256), the scripts, and the steps to build the model again. `model`: `{ icao, sources, files?, buildScript? }`
 * (`sources` as noticeMarkdown takes them, `files` entry.json's).
 */
export function sourceMarkdown({ icao, sources, files, buildScript = BUILD_SCRIPT_V2 }) {
  if (!/^[A-Z0-9]{2,4}$/.test(icao ?? '')) throw new Error('notices: the type is an ICAO code');
  if (!Array.isArray(sources) || sources.length === 0) throw new Error('notices: a model has at least one source');
  sources.forEach(checkSource);
  const outputs = [...['l1', 'l2'].filter(level => files?.[level]?.file).map(level => `\`${files[level].file}\``),
    '`entry.json`', '`LICENSE`', '`NOTICE.md`', 'este archivo'];
  const sourceLines = sources.flatMap((source, i) => [
    `### ${i + 1}. \`${source.role}\`: ${source.repository} en \`${source.commit}\``,
    '',
    ...source.files.flatMap(file => {
      const urls = sourceFileUrls(source.repository, source.commit, file.path);
      return [
        `- [\`${file.path}\`](${urls.page}): ${tally(file.bytes, 'byte', 'bytes')}, SHA-256 \`${file.sha256}\`.`,
        `  Descarga: ${urls.raw}`,
      ];
    }),
    '',
  ]);
  return [
    `# ${icao}: cómo reconstruir este modelo`,
    '',
    'La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los '
      + 'procesan. Todos son públicos.',
    '',
    '## Fuentes fijadas',
    '',
    ...sourceLines,
    '## Scripts',
    '',
    `- \`frontend/private-web/${buildScript}\`, con \`lib/\` y \`licences/\` (en \`${SCRIPTS_DIR}/\` del repositorio `
      + 'de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.',
    '',
    '## Pasos',
    '',
    '1. Descarga cada archivo de la lista anterior desde su URL de descarga a '
      + '`<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.',
    '2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.',
    `3. Ejecuta \`node ${buildScript} <fuentes> --only ${icao}\`.`,
    '',
    `El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe ${spanishList(outputs)} en `
      + `\`public/models/aircraft/${icao}/\`. El resultado es determinista: con las mismas fuentes y las mismas `
      + 'versiones de las dependencias (`package-lock.json`) salen los mismos bytes.',
    '',
  ].join('\n');
}
