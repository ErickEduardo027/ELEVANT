// The licence of an aircraft model built from several sources (plan «Modelos 3D v2»): every source is a GPL model of
// FlightGear published on GitHub, and the model the app ships is a derivative work of all of them, so it carries the
// one licence they all allow. Pure, except readLicenceText, which reads the official FSF texts kept in
// scripts/models/licences (GPL-2.0.txt and GPL-3.0.txt, as gnu.org publishes them).
//
// The algebra (SPDX identifiers):
//   - every source GPL-2.0-or-later                                    → GPL-2.0-or-later;
//   - GPL-2.0-only with GPL-2.0-or-later (or alone)                     → GPL-2.0-only;
//   - GPL-3.0-* with GPL-2.0-or-later (or alone)                        → GPL-3.0-only, or GPL-3.0-or-later when every
//                                                                         source is «or later»;
//   - GPL-2.0-only with any GPL-3.0                                     → throws: no licence allows both;
//   - any Creative Commons licence                                      → throws;
//   - NOASSERTION or a licence it does not know, without licenceEvidence → throws. The evidence (what an evaluator read
//     in the repository: its LICENSE and the notices of its files) must name the licence: an object
//     `{ licence: 'GPL-2.0-or-later', … }` (or `spdx`), or a text that names exactly one of the four GPL identifiers.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const GPL_LICENCES = Object.freeze(['GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later']);

// Deprecated and short SPDX spellings of the same four. A bare «GPL-2.0» (GitHub's name for a GPLv2 LICENSE file, which
// says nothing about later versions) is «only», as SPDX defines it.
const ALIASES = Object.freeze({
  'GPL-2.0': 'GPL-2.0-only', 'GPL-2.0+': 'GPL-2.0-or-later', 'GPL-3.0': 'GPL-3.0-only', 'GPL-3.0+': 'GPL-3.0-or-later',
  'GPLV2': 'GPL-2.0-only', 'GPLV2+': 'GPL-2.0-or-later', 'GPLV3': 'GPL-3.0-only', 'GPLV3+': 'GPL-3.0-or-later',
});
const UNASSERTED = /^(NOASSERTION|NONE|UNKNOWN|OTHER)$/i;
const CREATIVE_COMMONS = /^CC(0|-)/i;

/**
 * The SPDX identifier of one of the four GPL licences (`GPL-2.0-only`, `GPL-2.0-or-later`, `GPL-3.0-only`,
 * `GPL-3.0-or-later`) for `id` in any common spelling, or null.
 */
export function normaliseLicence(id) {
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  const known = GPL_LICENCES.find(spdx => spdx.toUpperCase() === trimmed.toUpperCase());
  return known ?? ALIASES[trimmed.toUpperCase()] ?? null;
}

// An identifier in a sentence: «… GPL-3.0-or-later.» names it, «GPL-2.0.1» and «LGPL-2.0» do not.
const SPDX_IN_TEXT = /\bGPL-[23]\.0(-only|-or-later|\+)?(?![\w+-])(?!\.\d)/gi;

// The licence the evidence names, or null.
function evidenceLicence(evidence) {
  if (evidence && typeof evidence === 'object') return normaliseLicence(evidence.licence ?? evidence.spdx);
  if (typeof evidence !== 'string' || evidence.trim() === '') return null;
  const named = new Set([...evidence.matchAll(SPDX_IN_TEXT)].map(match => normaliseLicence(match[0])));
  return named.size === 1 ? [...named][0] : null;
}

const labelOf = (source, index) => source?.id ?? source?.repo ?? source?.name ?? source?.path ?? `#${index + 1}`;

/**
 * The GPL licence of one source `{ licence, licenceEvidence? }` (other keys only name it in errors: `id`, `repo`,
 * `name` or `path`). Throws for Creative Commons, and for NOASSERTION or an unknown licence without evidence that
 * names a GPL one.
 */
export function sourceLicence(source, index = 0) {
  const label = labelOf(source, index);
  const declared = typeof source?.licence === 'string' ? source.licence.trim() : '';
  if (CREATIVE_COMMONS.test(declared)) {
    throw new Error(`licence: ${label} is ${declared}; no Creative Commons licence may join a GPL model`);
  }
  const known = normaliseLicence(declared);
  if (known) return known;
  const evidence = source?.licenceEvidence;
  if (evidence === undefined || evidence === null || evidence === '') {
    const what = declared === '' ? 'no licence' : UNASSERTED.test(declared) ? declared : `an unknown licence «${declared}»`;
    throw new Error(`licence: ${label} has ${what} and no licenceEvidence`);
  }
  const fromEvidence = evidenceLicence(evidence);
  if (!fromEvidence) {
    const said = typeof evidence === 'object' ? JSON.stringify(evidence) : evidence;
    if (CREATIVE_COMMONS.test(String(evidence?.licence ?? evidence?.spdx ?? ''))) {
      throw new Error(`licence: ${label}: its evidence names a Creative Commons licence (${said})`);
    }
    throw new Error(`licence: ${label}: its licenceEvidence names no single GPL licence (${said})`);
  }
  return fromEvidence;
}

/**
 * The one licence of a model built from `sources` (see the algebra above). Throws when they cannot be joined, when
 * one is not a GPL licence or when there is no source.
 */
export function effectiveLicence(sources) {
  if (!Array.isArray(sources) || sources.length === 0) throw new Error('licence: a model needs at least one source');
  const resolved = sources.map((source, index) => ({ label: labelOf(source, index), licence: sourceLicence(source, index) }));
  const having = licence => resolved.filter(item => item.licence === licence).map(item => item.label);
  const onlyV2 = having('GPL-2.0-only');
  const v3 = [...having('GPL-3.0-only'), ...having('GPL-3.0-or-later')];
  if (onlyV2.length > 0 && v3.length > 0) {
    throw new Error(`licence: ${onlyV2.join(', ')} (GPL-2.0-only) cannot join ${v3.join(', ')} (GPL-3.0)`);
  }
  if (onlyV2.length > 0) return 'GPL-2.0-only';
  if (v3.length === 0) return 'GPL-2.0-or-later';
  return having('GPL-3.0-only').length > 0 ? 'GPL-3.0-only' : 'GPL-3.0-or-later';
}

/** The official texts: their file in scripts/models/licences and their SHA-256 (with LF line ends) from gnu.org. */
export const LICENCE_TEXTS = Object.freeze({
  'GPL-2.0': Object.freeze({
    file: 'GPL-2.0.txt',
    url: 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.txt',
    sha256: 'edaef632cbb643e4e7a221717a6c441a4c1a7c918e6e4d56debc3d8739b233f6',
  }),
  'GPL-3.0': Object.freeze({
    file: 'GPL-3.0.txt',
    url: 'https://www.gnu.org/licenses/gpl-3.0.txt',
    sha256: '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986',
  }),
});

/** `GPL-2.0` or `GPL-3.0`: the text a licence identifier ships with. */
export function licenceTextKey(licence) {
  const spdx = normaliseLicence(licence);
  if (!spdx) throw new Error(`licence: no text for «${licence}»`);
  return spdx.startsWith('GPL-2.0') ? 'GPL-2.0' : 'GPL-3.0';
}

/**
 * The full official text of a licence, as the LICENSE of a model folder: read from scripts/models/licences (or
 * `dir`), with LF line ends, checked against its SHA-256. Throws when the file is not the official text.
 */
export function readLicenceText(licence, dir = path.join(HERE, '..', 'licences')) {
  const text = LICENCE_TEXTS[licenceTextKey(licence)];
  const body = fs.readFileSync(path.join(dir, text.file), 'utf8').replace(/\r\n/g, '\n');
  const digest = createHash('sha256').update(body, 'utf8').digest('hex');
  if (digest !== text.sha256) throw new Error(`licence: ${text.file} is not the official text (${digest})`);
  return body;
}
