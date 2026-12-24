// One worker thread of lib/ao.mjs bakeAo: it receives the tree, the positions and the normals once (shared memory),
// then bakes one chunk of vertices per message and answers with its bytes.

import { parentPort, workerData } from 'node:worker_threads';
import { bakeAoRange } from './ao.mjs';

const { bvh, positions, normals, options } = workerData;

parentPort.on('message', ({ start, end }) => {
  parentPort.postMessage({ start, ao: bakeAoRange(bvh, positions, normals, start, end, options) });
});
