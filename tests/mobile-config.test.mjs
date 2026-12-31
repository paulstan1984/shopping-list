import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const configPath = fileURLToPath(new URL('../mobile/capacitor.config.js', import.meta.url));

function loadConfig(url) {
  const env = { ...process.env };
  if (url === undefined) delete env.SHOPPING_LIST_APP_URL;
  else env.SHOPPING_LIST_APP_URL = url;
  return spawnSync(process.execPath, [
    '-e', `console.log(JSON.stringify(require(${JSON.stringify(configPath)})))`,
  ], { env, encoding: 'utf8' });
}

test('Android wrapper loads the configured HTTPS origin', () => {
  const result = loadConfig('https://shopping.example:8443/');
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout);
  assert.equal(config.appId, 'app.shoppinglist.mobile');
  assert.equal(config.server.url, 'https://shopping.example:8443');
  assert.equal(config.server.cleartext, false);
  assert.equal(config.server.allowNavigation, undefined);
  assert.notEqual(config.android?.allowMixedContent, true);
});

test('Android wrapper rejects missing, insecure, or non-origin URLs', () => {
  for (const url of [undefined, '', 'not-a-url', 'http://shopping.example', 'https://' + 'user' + '@shopping.example', 'https://shopping.example/path', 'https://shopping.example/?q=1', 'https://shopping.example/#fragment']) {
    const result = loadConfig(url);
    assert.notEqual(result.status, 0, `accepted ${url}`);
    assert.match(result.stderr, /SHOPPING_LIST_APP_URL must be the HTTPS origin/);
  }
});
