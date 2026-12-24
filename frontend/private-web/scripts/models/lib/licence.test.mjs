// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODEL_LICENCES, modelFileName, validateEntry } from '../../../src/features/maps/aircraft/modelContract.js';
import {
  GPL_LICENCES, LICENCE_TEXTS, effectiveLicence, licenceTextKey, normaliseLicence, readLicenceText, sourceLicence,
} from './licence.mjs';

const src = (licence, extra = {}) => ({ repo: `owner/${licence ?? 'none'}`, licence, ...extra });

describe('the licence of a model built from several GPL sources (Modelos 3D v2)', () => {
  it('reads the SPDX identifiers in their common spellings', () => {
    for (const spdx of GPL_LICENCES) expect(normaliseLicence(spdx)).toBe(spdx);
    expect(normaliseLicence('gpl-2.0-or-later')).toBe('GPL-2.0-or-later');
    expect(normaliseLicence('GPL-2.0')).toBe('GPL-2.0-only');
    expect(normaliseLicence('GPL-2.0+')).toBe('GPL-2.0-or-later');
    expect(normaliseLicence('GPL-3.0')).toBe('GPL-3.0-only');
    expect(normaliseLicence('GPL-3.0+')).toBe('GPL-3.0-or-later');
    expect(normaliseLicence('MIT')).toBeNull();
    expect(normaliseLicence(undefined)).toBeNull();
  });

  it('joins the GPL licences: or-later keeps the narrower one, 2-only and 3 never meet', () => {
    const join = (...ids) => effectiveLicence(ids.map(id => src(id)));
    expect(join('GPL-2.0-or-later')).toBe('GPL-2.0-or-later');
    expect(join('GPL-2.0-or-later', 'GPL-2.0-or-later')).toBe('GPL-2.0-or-later');
    expect(join('GPL-2.0-only')).toBe('GPL-2.0-only');
    expect(join('GPL-2.0-only', 'GPL-2.0-or-later')).toBe('GPL-2.0-only');
    expect(join('GPL-2.0-or-later', 'GPL-2.0-only', 'GPL-2.0-only')).toBe('GPL-2.0-only');
    expect(join('GPL-3.0-only')).toBe('GPL-3.0-only');
    expect(join('GPL-3.0-or-later')).toBe('GPL-3.0-or-later');
    expect(join('GPL-3.0-only', 'GPL-2.0-or-later')).toBe('GPL-3.0-only');
    expect(join('GPL-2.0-or-later', 'GPL-3.0-or-later')).toBe('GPL-3.0-or-later');
    expect(join('GPL-3.0-or-later', 'GPL-3.0-only')).toBe('GPL-3.0-only');
    expect(join('GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later')).toBe('GPL-3.0-only');
    expect(join('GPL-2.0', 'GPL-2.0+')).toBe('GPL-2.0-only');
    expect(join('GPL-2.0+', 'GPL-3.0+')).toBe('GPL-3.0-or-later');
  });

  it('throws when GPL-2.0-only meets any GPL-3.0, naming the sources', () => {
    expect(() => effectiveLicence([src('GPL-2.0-only'), src('GPL-3.0-only')]))
      .toThrow('owner/GPL-2.0-only (GPL-2.0-only) cannot join owner/GPL-3.0-only (GPL-3.0)');
    expect(() => effectiveLicence([src('GPL-2.0-only'), src('GPL-2.0-or-later'), src('GPL-3.0-or-later')]))
      .toThrow(/cannot join/);
    expect(() => effectiveLicence([src('GPL-2.0'), src('GPL-3.0')])).toThrow(/cannot join/);
  });

  it('throws for any Creative Commons licence, even with evidence', () => {
    for (const id of ['CC-BY-4.0', 'CC-BY-SA-4.0', 'CC0-1.0', 'CC-BY-NC-SA-3.0']) {
      expect(() => effectiveLicence([src('GPL-2.0-or-later'), src(id)]), id).toThrow(/Creative Commons/);
      expect(() => effectiveLicence([src(id, { licenceEvidence: { licence: 'GPL-2.0-or-later' } })]), id)
        .toThrow(/Creative Commons/);
    }
    expect(() => sourceLicence(src('NOASSERTION', { licenceEvidence: { licence: 'CC-BY-SA-4.0' } })))
      .toThrow(/Creative Commons/);
  });

  it('throws for NOASSERTION or an unknown licence unless the evidence names a GPL one', () => {
    expect(() => effectiveLicence([src('NOASSERTION')])).toThrow('owner/NOASSERTION has NOASSERTION and no licenceEvidence');
    expect(() => effectiveLicence([src('MIT')])).toThrow('an unknown licence «MIT»');
    expect(() => effectiveLicence([src(undefined)])).toThrow('has no licence and no licenceEvidence');
    expect(() => effectiveLicence([src('NOASSERTION', { licenceEvidence: '' })])).toThrow(/no licenceEvidence/);
    expect(() => effectiveLicence([src('NOASSERTION', { licenceEvidence: 'README: released under the GNU GPL' })]))
      .toThrow(/names no single GPL licence/);
    expect(() => effectiveLicence([src('NOASSERTION', { licenceEvidence: 'GPL-2.0-only or GPL-3.0-only' })]))
      .toThrow(/names no single GPL licence/);
    expect(() => effectiveLicence([src('NOASSERTION', { licenceEvidence: 'LGPL-2.0 and AGPL-3.0, or GPL-2.0.1' })]))
      .toThrow(/names no single GPL licence/);
    expect(effectiveLicence([src('NOASSERTION', {
      licenceEvidence: { licence: 'GPL-2.0-or-later', file: 'LICENSE', quote: 'version 2 of the License, or later' },
    })])).toBe('GPL-2.0-or-later');
    expect(effectiveLicence([
      src('NOASSERTION', { licenceEvidence: 'LICENSE is the GPLv3 text; README says GPL-3.0-or-later.' }),
      src('GPL-2.0-or-later'),
    ])).toBe('GPL-3.0-or-later');
    expect(effectiveLicence([src('Other', { licenceEvidence: { spdx: 'GPL-2.0' } }), src('GPL-2.0+')]))
      .toBe('GPL-2.0-only');
  });

  it('needs at least one source', () => {
    expect(() => effectiveLicence([])).toThrow(/at least one source/);
    expect(() => effectiveLicence(undefined)).toThrow(/at least one source/);
  });

  it('ships the full official FSF texts and refuses any other', () => {
    expect(licenceTextKey('GPL-2.0-or-later')).toBe('GPL-2.0');
    expect(licenceTextKey('GPL-2.0-only')).toBe('GPL-2.0');
    expect(licenceTextKey('GPL-3.0-only')).toBe('GPL-3.0');
    expect(licenceTextKey('GPL-3.0-or-later')).toBe('GPL-3.0');
    expect(() => licenceTextKey('CC-BY-4.0')).toThrow(/no text/);
    const v2 = readLicenceText('GPL-2.0-only');
    const v3 = readLicenceText('GPL-3.0-or-later');
    expect(v2).toMatch(/^ {20}GNU GENERAL PUBLIC LICENSE\n {23}Version 2, June 1991\n/);
    expect(v2).toContain('END OF TERMS AND CONDITIONS');
    expect(v2.endsWith('Public License instead of this License.\n')).toBe(true);
    expect(v3).toMatch(/^ {20}GNU GENERAL PUBLIC LICENSE\n {23}Version 3, 29 June 2007\n/);
    expect(v3).toContain('END OF TERMS AND CONDITIONS');
    expect(v3.endsWith('<https://www.gnu.org/licenses/why-not-lgpl.html>.\n')).toBe(true);
    for (const [key, text] of [['GPL-2.0', v2], ['GPL-3.0', v3]]) {
      expect(createHash('sha256').update(text, 'utf8').digest('hex'), key).toBe(LICENCE_TEXTS[key].sha256);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'licences-'));
    try {
      fs.writeFileSync(path.join(dir, 'GPL-2.0.txt'), v2.replace('Version 2, June 1991', 'Version 2'));
      expect(() => readLicenceText('GPL-2.0-only', dir)).toThrow(/not the official text/);
      fs.writeFileSync(path.join(dir, 'GPL-3.0.txt'), v3.replace(/\n/g, '\r\n'));
      expect(readLicenceText('GPL-3.0-only', dir)).toBe(v3);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the licence algebra against the model contract', () => {
  // A sound entry.json but for its licences: the contract says which model licence each source allows.
  const sha = 'a'.repeat(64);
  const entry = (licence, licences) => ({
    name: 'Test', proxy: false, licence, changeDate: '2026-12-16', dims: { lengthM: 40, spanM: 35, heightM: 12 },
    gear: 'model', parts: 0, spinParts: 0, lights: 0,
    files: { l1: { file: modelFileName('l1', sha), bytes: 1000, sha256: sha, triangles: 9000, vertices: 9000 } },
    sources: licences.map((source, i) => ({ role: 'modelo', repository: `owner/repo-${i}`, commit: 'b'.repeat(40),
      files: ['model.ac'], licence: source, authors: ['Alguien'], upstream: null })),
  });
  const accepted = licences => MODEL_LICENCES.filter(licence => validateEntry(entry(licence, licences), 'A320')
    .length === 0);
  // Every list of one to three sources, each under one of the four licences.
  const lists = [];
  for (const a of GPL_LICENCES) {
    lists.push([a]);
    for (const b of GPL_LICENCES) {
      lists.push([a, b]);
      for (const c of GPL_LICENCES) lists.push([a, b, c]);
    }
  }

  it('gives the licence the contract accepts that keeps the most freedom, and throws exactly when it accepts none', () => {
    // The order of freedom among the licences the contract accepts: «or later» keeps the later versions open.
    const freedom = ['GPL-2.0-or-later', 'GPL-3.0-or-later', 'GPL-2.0-only', 'GPL-3.0-only'];
    expect(lists).toHaveLength(84);
    for (const licences of lists) {
      const allowed = accepted(licences);
      if (allowed.length === 0) {
        expect(() => effectiveLicence(licences.map(licence => src(licence))), licences.join(' + ')).toThrow(/cannot join/);
      } else {
        const best = freedom.find(licence => allowed.includes(licence));
        expect(effectiveLicence(licences.map(licence => src(licence))), licences.join(' + ')).toBe(best);
      }
    }
  });
});
