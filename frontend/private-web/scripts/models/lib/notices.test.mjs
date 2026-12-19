// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { modelFileName, validateEntry } from '../../../src/features/maps/aircraft/modelContract.js';
import {
  creditOfV1, entrySources, levelChanges, licenceTextV1, noticeMarkdown, noticeTextV1, sourceFileLayout,
  sourceFileUrls, sourceMarkdown, sourceTextV1,
} from './notices.mjs';

const SHA = n => String(n).repeat(64).slice(0, 64);
const COMMIT_A = 'cfa61378d1210a33e0520d4459d0baf1cf1511f5';
const COMMIT_B = '0123456789abcdef0123456789abcdef01234567';

const sources = () => [
  {
    role: 'modelo', repository: 'franck-vmd/Boeing-777-Flightgear', commit: COMMIT_A,
    files: [
      { path: '777-VMD/Models/Liveries-300ER/777-300.ac', bytes: 21345678, sha256: SHA('a') },
      { path: '777-VMD/LICENSE', bytes: 18092, sha256: SHA('b') },
    ],
    licence: 'GPL-2.0-or-later', licenceNote: 'según el `LICENSE` y el `777-set.xml` del repositorio',
    authors: ['Franck', 'Syd Adams'], upstream: 'FGMEMBERS/777',
  },
  {
    role: 'tren', repository: 'FGMEMBERS/777', commit: COMMIT_B,
    files: [{ path: 'Models/Gear/main gear.ac', bytes: 51234, sha256: SHA('c') }],
    licence: 'NOASSERTION', licenceEvidence: 'El archivo dice: GPL-2.0-or-later.', authors: ['Syd Adams'], upstream: null,
  },
];
const FILES = {
  l1: { file: modelFileName('l1', SHA('d')), bytes: 399346, sha256: SHA('d'), triangles: 15643, vertices: 18069 },
  l2: {
    file: modelFileName('l2', SHA('e')), bytes: 2878048, sha256: SHA('e'), triangles: 119208, vertices: 131103,
    primitives: 3,
  },
};
const model = () => ({
  icao: 'B77W', name: 'Boeing 777-300ER', licence: 'GPL-2.0-or-later', changeDate: '2026-12-16', sources: sources(),
  changes: ['Convertido del AC3D de FlightGear al marco de los mapas.', { date: '2026-12-17', text: 'Otro cambio.' }],
  counts: { sourcePieces: 509, keptPieces: 476, sourceTriangles: 417337 },
  generated: ['El tren de aterrizaje: lo dibuja la app.'], files: FILES,
});

describe('the v2 notices of a model folder (Modelos 3D v2)', () => {
  it('writes NOTICE.md: sources, the licence they all allow, every change with its date, curation and files', () => {
    const text = noticeMarkdown(model());
    expect(text).toBe(noticeMarkdown(model()));
    expect(text.startsWith('# B77W: aviso de origen, licencia y cambios\n\nModelo 3D del B77W (Boeing 777-300ER) para '
      + 'los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de las 2 fuentes que se listan abajo, modelos de '
      + 'FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de '
      + 'GNU o, a su elección, cualquier versión posterior), la que todas sus fuentes permiten: el texto completo está '
      + 'en `LICENSE`.\n')).toBe(true);
    for (const line of [
      '### 1. `modelo`: franck-vmd/Boeing-777-Flightgear',
      `- Repositorio: [franck-vmd/Boeing-777-Flightgear](https://github.com/franck-vmd/Boeing-777-Flightgear), en el `
        + `commit \`${COMMIT_A}\`.`,
      '- Archivos: `777-VMD/Models/Liveries-300ER/777-300.ac` y `777-VMD/LICENSE` (sus URL fijadas y su SHA-256 están '
        + 'en `SOURCE.md`).',
      '- Autoría: Franck y Syd Adams.',
      '- Procedencia aguas arriba: [FGMEMBERS/777](https://github.com/FGMEMBERS/777).',
      '- Licencia: GPL-2.0-or-later, según el `LICENSE` y el `777-set.xml` del repositorio.',
      '### 2. `tren`: FGMEMBERS/777',
      '- Licencia: GPL-2.0-or-later; evidencia: El archivo dice: GPL-2.0-or-later.',
      '- 2026-12-16: Convertido del AC3D de FlightGear al marco de los mapas.',
      '- 2026-12-17: Otro cambio.',
      '- Piezas: 509 en las fuentes, 476 en el modelo.',
      '- Triángulos de las piezas en las fuentes: 417 337.',
      `- \`${FILES.l2.file}\` (l2): 119 208 triángulos, 131 103 vértices, 2 878 048 bytes.`,
      `- \`${FILES.l1.file}\` (l1): 15 643 triángulos, 18 069 vértices, 399 346 bytes.`,
      '- El tren de aterrizaje: lo dibuja la app.',
    ]) expect(text.split('\n')).toContain(line);
    // The second source has no upstream line.
    const second = text.slice(text.indexOf('### 2.'), text.indexOf('## Cambios'));
    expect(second).not.toContain('aguas arriba');
    expect(text.endsWith('ni marcas de ninguna aerolínea ni fabricante.\n')).toBe(true);
  });

  it('writes the evidence of a source\'s licence on its «Licencia» line, path, line and quote', () => {
    const evidenced = sources();
    evidenced[1] = { ...evidenced[1], licence: 'GPL-2.0-only', licenceEvidence: {
      path: 'README.copyright.md', line: 3,
      quote: 'under the terms of version 2 of the\nGNU General Public License',
    } };
    evidenced[0] = { ...evidenced[0], licence: 'GPL-2.0-only' };
    const text = noticeMarkdown({ ...model(), licence: 'GPL-2.0-only', sources: evidenced });
    expect(text.split('\n')).toContain('- Licencia: GPL-2.0-only; evidencia: `README.copyright.md`, línea 3: '
      + '«under the terms of version 2 of the GNU General Public License».');
  });

  it('names a proxy model and says when the app draws nothing of its own', () => {
    const text = noticeMarkdown({ ...model(), proxy: true, proxyNote: 'es el modelo del B772 alargado al B77W.',
      generated: [] });
    expect(text).toContain('\n\nEs un **modelo sustituto**: es el modelo del B772 alargado al B77W.\n');
    expect(text).toContain('## Lo que dibuja la app\n\nNada: todo lo que se ve del modelo viene de sus fuentes.\n');
    const single = noticeMarkdown({ ...model(), sources: [sources()[0]] });
    expect(single).toContain('derivada de la fuente que se lista abajo');
    expect(single).toContain('la que su fuente permite');
  });

  it('refuses a notice that would say something wrong or leave something out', () => {
    expect(() => noticeMarkdown({ ...model(), licence: 'GPL-3.0-or-later' })).toThrow(/sources allow GPL-2.0-or-later/);
    const v2only = sources();
    v2only[1] = { ...v2only[1], licence: 'GPL-2.0-only' };
    expect(() => noticeMarkdown({ ...model(), sources: [...v2only, { ...v2only[0], licence: 'GPL-3.0-only' }] }))
      .toThrow(/cannot join/);
    expect(() => noticeMarkdown({ ...model(), changeDate: '2026-02-29' })).toThrow(/changeDate/);
    expect(noticeMarkdown({ ...model(), changeDate: '2028-02-29' })).toContain('- 2028-02-29: Convertido');
    expect(() => noticeMarkdown({ ...model(), changes: [] })).toThrow(/lists its changes/);
    expect(() => noticeMarkdown({ ...model(), changes: [{ date: '2026-13-01', text: 'x' }] })).toThrow(/every change/);
    expect(() => noticeMarkdown({ ...model(), proxy: true })).toThrow(/proxyNote/);
    const short = sources();
    short[0] = { ...short[0], commit: 'cfa61378' };
    expect(() => noticeMarkdown({ ...model(), sources: short })).toThrow(/40 lowercase hex/);
    const unhashed = sources();
    unhashed[1] = { ...unhashed[1], files: [{ path: 'Models/x.ac', bytes: 10 }] };
    expect(() => noticeMarkdown({ ...model(), sources: unhashed })).toThrow(/bytes and SHA-256/);
    const outside = sources();
    outside[1] = { ...outside[1], files: [{ path: '../x.ac', bytes: 10, sha256: SHA('f') }] };
    expect(() => noticeMarkdown({ ...model(), sources: outside })).toThrow(/relative path/);
    const gitlab = sources();
    gitlab[0] = { ...gitlab[0], repository: 'https://gitlab.com/a/b' };
    expect(() => noticeMarkdown({ ...model(), sources: gitlab })).toThrow(/GitHub/);
    const creative = sources();
    creative[1] = { ...creative[1], licence: 'CC-BY-SA-4.0' };
    expect(() => noticeMarkdown({ ...model(), sources: creative })).toThrow(/Creative Commons/);
  });

  it('writes SOURCE.md: every file pinned to its commit, with its bytes and SHA-256, and the steps', () => {
    const text = sourceMarkdown({ icao: 'B77W', sources: sources(), files: FILES });
    const lines = text.split('\n');
    expect(lines).toContain(`### 1. \`modelo\`: franck-vmd/Boeing-777-Flightgear en \`${COMMIT_A}\``);
    expect(lines).toContain('- [`777-VMD/Models/Liveries-300ER/777-300.ac`](https://github.com/franck-vmd/'
      + `Boeing-777-Flightgear/blob/${COMMIT_A}/777-VMD/Models/Liveries-300ER/777-300.ac): 21 345 678 bytes, SHA-256 `
      + `\`${SHA('a')}\`.`);
    expect(lines).toContain(`  Descarga: https://raw.githubusercontent.com/FGMEMBERS/777/${COMMIT_B}/Models/Gear/`
      + 'main%20gear.ac');
    expect(lines).toContain('3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only B77W`.');
    expect(text).toContain(`escribe \`${FILES.l1.file}\`, \`${FILES.l2.file}\`, \`entry.json\`, \`LICENSE\`, `
      + '`NOTICE.md` y este archivo en `public/models/aircraft/B77W/`.');
    expect(sourceMarkdown({ icao: 'B77W', sources: sources(), files: FILES })).toBe(text);
    expect(sourceFileUrls('a/b', COMMIT_A, 'x y/z.ac').page).toBe(`https://github.com/a/b/blob/${COMMIT_A}/x%20y/z.ac`);
    expect(sourceFileLayout('a/b', COMMIT_A, 'x/z.ac')).toBe(`a__b/${COMMIT_A}/x/z.ac`);
  });

  it('gives entry.json its sources, which the contract accepts', () => {
    const list = entrySources(sources());
    expect(list).toEqual([
      { role: 'modelo', repository: 'franck-vmd/Boeing-777-Flightgear', commit: COMMIT_A,
        files: ['777-VMD/Models/Liveries-300ER/777-300.ac', '777-VMD/LICENSE'], licence: 'GPL-2.0-or-later',
        authors: ['Franck', 'Syd Adams'], upstream: 'FGMEMBERS/777' },
      { role: 'tren', repository: 'FGMEMBERS/777', commit: COMMIT_B, files: ['Models/Gear/main gear.ac'],
        licence: 'GPL-2.0-or-later', authors: ['Syd Adams'], upstream: null },
    ]);
    const entry = {
      name: 'Boeing 777-300ER', proxy: false, licence: 'GPL-2.0-or-later', changeDate: '2026-12-16',
      dims: { lengthM: 73.86, spanM: 64.8, heightM: 18.5 }, gear: 'app', parts: 0, spinParts: 0, lights: 0,
      files: FILES, sources: list,
    };
    expect(validateEntry(entry, 'B77W')).toEqual([]);
  });

  it('tells the changes of the levels in Spanish, numbers written the same everywhere', () => {
    const changes = levelChanges({
      hero: { simplified: true, sourceTriangles: 417337, triangles: 119208, errorReachedM: 0.013374, rayLengthM: 3 },
      l2: { triangles: 119208, vertices: 131103, primitives: 3 },
      l1: { simplified: true, triangles: 15643, droppedPieces: 33, droppedTriangles: 423, errorReachedM: 0.121 },
    });
    expect(changes).toEqual([
      'Simplificado con meshoptimizer de 417 337 triángulos a 119 208 triángulos para el nivel l2, parte por parte y '
        + 'sin mover el borde entre partes, con un error de 1,3 cm como mucho.',
      'Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría '
        + 'completa.',
      'Oclusión ambiental horneada en cada vértice (rayos de 3,00 m, sin suelo) y guardada en el atributo _DETAIL con '
        + 'la pieza, la superficie y la zona de cada vértice.',
      'Nivel l1 simplificado a 15 643 triángulos en una sola primitiva, sin 33 piezas pequeñas (423 triángulos), con '
        + 'un error de 12,1 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.',
      'Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 3 '
        + 'primitivas.',
    ]);
    const small = levelChanges({ hero: { simplified: false, rayLengthM: 1.88 }, l2: null,
      l1: { simplified: false } });
    expect(small).toHaveLength(3);
    expect(small[2]).toBe('Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de '
      + '8 bits.');
  });
});

describe('the v1 notices moved out of build-aircraft-models.mjs', () => {
  // A v1 source tree: a base model with its licence file, as aircraft-sources.json describes them.
  const tree = {
    'beluga/A320/Models/a320.ac': { path: 'beluga/A320/Models/a320.ac', repo: 'BelugaProject/A320',
      commit: COMMIT_B, url: 'https://example.org/a320.ac', sha256: SHA('1'), bytes: 1234 },
    'beluga/A320/LICENSE': { path: 'beluga/A320/LICENSE', repo: 'BelugaProject/A320', commit: COMMIT_B,
      url: 'https://example.org/LICENSE', sha256: SHA('2'), bytes: 20 },
  };
  const v1Sources = {
    entry: file => tree[file],
    read: file => ({ buffer: Buffer.from(file.endsWith('LICENSE') ? 'GPL text\r\nline 2\r\n\r\n' : '') }),
  };
  const base = {
    source: 'beluga/A320/Models/a320.ac', licenceFiles: ['beluga/A320/LICENSE'], describe: 'Airbus A320',
    licence: 'GPL-2.0-or-later', credit: 'Beluga Project', upstream: 'FGMEMBERS/A320-family',
  };

  it('writes the v1 LICENSE, NOTICE.md, SOURCE.md and credit as the build wrote them', () => {
    expect(licenceTextV1(v1Sources, base)).toBe('GPL text\nline 2\n');
    const notice = noticeTextV1({ icao: 'A319', spec: { lengthM: 33.84, spanM: 35.8, heightM: 11.76 },
      sources: v1Sources, base, recipe: { base: 'A320' }, log: ['Escalado.'], changeDate: '2026-11-27' });
    expect(notice).toContain('Es un **hermano ajustado**: se construye a partir del modelo del Airbus A320 y no es un '
      + 'modelo propio del A319.');
    expect(notice).toContain('## Cambios (2026-11-27, ELEVANT / AVIAM)');
    expect(notice).toContain('(33,84 × 35,80 × 11,76 m).');
    expect(notice).toContain('- Archivo: `A320/Models/a320.ac` del repositorio [BelugaProject/A320]'
      + `(https://github.com/BelugaProject/A320) en el commit \`${COMMIT_B}\`.`);
    expect(notice).toContain('\n- Escalado.\n');
    expect(sourceTextV1('A319', v1Sources, base)).toContain(`- [\`beluga/A320/Models/a320.ac\`](https://example.org/`
      + `a320.ac) (1234 bytes, SHA-256 \`${SHA('1')}\`)`);
    expect(creditOfV1(v1Sources, base)).toEqual({
      baseName: 'Airbus A320', authors: 'Beluga Project', repository: 'BelugaProject/A320',
      repositoryUrl: 'https://github.com/BelugaProject/A320', commit: COMMIT_B,
      sourceUrl: `https://github.com/BelugaProject/A320/blob/${COMMIT_B}/A320/Models/a320.ac`,
      upstream: 'FGMEMBERS/A320-family', upstreamUrl: 'https://github.com/FGMEMBERS/A320-family',
    });
  });
});
