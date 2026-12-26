import assert from 'node:assert/strict';
import test from 'node:test';
import { DUMMY_PASSWORD_HASH, hashPassword, validCredentials, verifyPassword } from '../src/lib/password.ts';

test('password hashes are salted, non-reversible, and verified', async () => {
  const first = await hashPassword('a-long-enough-password');
  const second = await hashPassword('a-long-enough-password');

  assert.notEqual(first, second);
  assert.match(first, /^pbkdf2-sha256\$600000\$/);
  assert.equal(await verifyPassword('a-long-enough-password', first), true);
  assert.equal(await verifyPassword('incorrect-password', first), false);
});

test('password verification rejects malformed and unsupported hashes', async () => {
  assert.equal(await verifyPassword('password', 'not-a-password-hash'), false);
  assert.equal(await verifyPassword('password', 'pbkdf2-sha256$1$bad$bad'), false);
  assert.equal(await verifyPassword('password', DUMMY_PASSWORD_HASH), false);
});

test('credential validation accepts bounded usernames and strong passwords', () => {
  assert.equal(validCredentials('valid.user-1', 'a-long-enough-password'), true);
  assert.equal(validCredentials('ab', 'a-long-enough-password'), false);
  assert.equal(validCredentials('valid user', 'a-long-enough-password'), false);
  assert.equal(validCredentials('valid-user', 'short'), false);
  assert.equal(validCredentials('valid-user', 'x'.repeat(257)), false);
});
