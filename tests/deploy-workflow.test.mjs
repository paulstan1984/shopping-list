import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const deployStep = workflow.split('      - name: Deploy Worker\n')[1];
const step = workflow.split('      - name: Verify database and apply migrations\n')[1]
  .split('      - name: Deploy Worker\n')[0]
  .split('        run: |\n')[1]
  .split('\n').map(line => line.replace(/^          /, '')).join('\n');

function runStep(response, status = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-test-'));
  try {
    const calls = join(dir, 'calls');
    writeFileSync(join(dir, 'npx'), `#!/bin/sh
echo "$*" >> "$CALLS"
if [ "$3" = get ]; then
  if [ "$STATUS" != 0 ]; then
    printf '%s' "$RESPONSE" >&2
    exit "$STATUS"
  fi
  printf '%s' "$RESPONSE"
  exit 0
fi
`, { mode: 0o755 });
    const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    const shell = process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash';
    const posixDir = process.platform === 'win32'
      ? dir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1').toLowerCase()
      : dir;
    const envPath = process.platform === 'win32'
      ? `${posixDir}:${process.env.PATH?.replace(/\\/g, '/').replace(/([A-Za-z]):/g, '/$1').toLowerCase() ?? ''}`
      : `${dir}:${process.env.PATH}`;
    const result = spawnSync(shell, ['-e', '-o', 'pipefail', '-c', step], {
      encoding: 'utf8',
      env: { ...process.env, PATH: envPath, CALLS: calls, RESPONSE: response, STATUS: String(status), CLOUDFLARE_D1_DATABASE_ID: 'test-id' },
    });
    const recordedCalls = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];
    return { ...result, calls: recordedCalls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('database verification applies migrations only for the intended database', () => {
  const result = runStep('{"name":"shopping-list"}');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [
    'cf d1 get test-id',
    'cf d1 migrations apply test-id --dir migrations',
  ]);
});

test('database verification stops on a Cloudflare error without parsing empty output', () => {
  const result = runStep('{"error":"Authentication error"}', 1);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /Check CLOUDFLARE_API_TOKEN/);
  assert.match(result.stderr, /Authentication error/);
  assert.doesNotMatch(result.stderr, /SyntaxError/);
  assert.deepEqual(result.calls, ['cf d1 get test-id']);
});

test('Worker deployment overrides conflicting remote configuration', () => {
  assert.match(deployStep, /npx cf deploy --prebuilt --secrets-file "\$secrets_file" --force/);
});

test('database verification rejects a different database', () => {
  const result = runStep('{"name":"other"}');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /D1 database must be named shopping-list/);
  assert.deepEqual(result.calls, ['cf d1 get test-id']);
});
