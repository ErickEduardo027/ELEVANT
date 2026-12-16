#!/usr/bin/env node
// Writes the fixture GLB of the 3D model contract v2 (scripts/models/lib/fixture.mjs) to
// tests/fixtures/models/occ-v2-fixture.glb, after checking it against the contract
// (src/features/maps/aircraft/modelContract.js). From frontend/private-web:
//
//   node scripts/models/build-fixture.mjs
//
// scripts/models/fixture.test.mjs builds it again in memory and fails when the kept bytes differ.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inspectModelGlb } from '../../src/features/maps/aircraft/modelContract.js';
import { FIXTURE_LEVEL, FIXTURE_PATH, FIXTURE_TYPE, buildFixtureGlb } from './lib/fixture.mjs';

const bytes = await buildFixtureGlb();
const { errors, stats } = inspectModelGlb(bytes, { type: FIXTURE_TYPE, level: FIXTURE_LEVEL });
if (errors.length > 0) {
  console.error(`The fixture breaks the contract:\n${errors.join('\n')}`);
  process.exit(1);
}
fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
fs.writeFileSync(FIXTURE_PATH, bytes);
const sha256 = createHash('sha256').update(bytes).digest('hex');
console.log(`${path.relative(process.cwd(), FIXTURE_PATH)}: ${stats.bytes} bytes, ${stats.triangles} triangles, `
  + `${stats.vertices} vertices, sha256 ${sha256}`);
