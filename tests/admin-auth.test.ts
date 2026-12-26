import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hashPassword,
  isValidUsername,
  normalizeUsername,
  verifyPassword,
} from '../src/lib/admin-auth.ts';

const pepper = 'test-only-pepper-that-is-long-enough';

test('password hashes use a random salt and verify with the same pepper', async () => {
  const first = await hashPassword('a strong password', pepper);
  const second = await hashPassword('a strong password', pepper);

  assert.match(first, /^pbkdf2-sha256\$600000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword('a strong password', first, pepper), true);
  assert.equal(await verifyPassword('wrong password', first, pepper), false);
  assert.equal(await verifyPassword('a strong password', first, `${pepper}-wrong`), false);
});

test('password verification rejects malformed and unsupported hashes', async () => {
  assert.equal(await verifyPassword('password', 'md5$deadbeef', pepper), false);
  assert.equal(
    await verifyPassword('password', 'pbkdf2-sha256$1$00000000000000000000000000000000$00', pepper),
    false,
  );
});

test('usernames are restricted to supported characters and normalized consistently', () => {
  assert.equal(isValidUsername('family.user-2'), true);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('name with space'), false);
  assert.equal(isValidUsername('éloi'), false);
  assert.equal(normalizeUsername('  Admin.User  '), 'admin.user');
});
