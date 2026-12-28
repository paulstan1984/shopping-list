import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

import config from '../cloudflare.config.ts';

const configUrl = new URL('../cloudflare.config.ts', import.meta.url).href;

function databaseBinding(id) {
  const env = { ...process.env };
  if (id === undefined) delete env.CLOUDFLARE_D1_DATABASE_ID;
  else env.CLOUDFLARE_D1_DATABASE_ID = id;
  const result = execFileSync(process.execPath, [
    '--experimental-strip-types',
    '--input-type=module',
    '-e',
    `import config from ${JSON.stringify(configUrl)}; console.log(JSON.stringify(config.worker.env.DB));`,
  ], { env, encoding: 'utf8' });
  return JSON.parse(result);
}

test('D1 binding uses the deployment database ID when provided', () => {
  assert.deepEqual(databaseBinding(), { type: 'd1', name: 'shopping-list' });
  assert.deepEqual(databaseBinding('test-database-id'), {
    type: 'd1',
    name: 'shopping-list',
    id: 'test-database-id',
  });
});

test('Worker does not set a CPU limit unsupported by the Free plan', () => {
  assert.equal(config.worker.limits?.cpuMs, undefined);
});
