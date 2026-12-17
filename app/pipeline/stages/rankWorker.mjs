// Worker thread for the rank stage: opens the work store read-only, builds
// the same inputs as the main thread (pinned to its album order), then ranks
// the batches of catalog indices it is sent.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { Store } from '../lib/store.mjs';
import { prepareRankInputs, rankAlbum } from './rank.mjs';

const { workDir, plan, order } = workerData;
const store = new Store(new DatabaseSync(path.join(workDir, 'catalog.sqlite'), { readOnly: true }));
const inputs = await prepareRankInputs(store, plan, order);
store.close();

parentPort.on('message', (message) => {
  if (message.done) {
    parentPort.close();
    return;
  }
  const results = message.batch.map((index) => {
    const { compact, poolSize } = rankAlbum(inputs, index);
    return [index, compact, poolSize];
  });
  parentPort.postMessage({ results });
});
parentPort.postMessage({ ready: true });
