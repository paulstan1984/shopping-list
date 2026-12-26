import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, validCredentials, verifyPassword } from '../src/lib/password.ts';

const pepper = 'test-only-pepper-that-is-long-enough';

test('password hashes are salted, non-reversible, and verified', async () => {
  const first = await hashPassword('a-long-enough-password', pepper);
  const second = await hashPassword('a-long-enough-password', pepper);

  assert.notEqual(first, second);
  assert.match(first, /^pbkdf2-sha256-peppered\$600000\$/);
  assert.equal(await verifyPassword('a-long-enough-password', first, pepper), true);
  assert.equal(await verifyPassword('incorrect-password', first, pepper), false);
  assert.equal(await verifyPassword('a-long-enough-password', first, `${pepper}-wrong`), false);
});

test('password verification rejects malformed and unsupported hashes', async () => {
  assert.equal(await verifyPassword('password', 'not-a-password-hash', pepper), false);
  assert.equal(await verifyPassword('password', 'pbkdf2-sha256$1$bad$bad', pepper), false);
  assert.equal(await verifyPassword('password', 'md5$deadbeef', pepper), false);
});

test('legacy salted PBKDF2 hashes remain verifiable for account migration', async () => {
  const salt = Uint8Array.from({ length: 16 }, (_, index) => index);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode('legacy-password'),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
    key,
    256,
  ));
  const base64url = (bytes) => Buffer.from(bytes).toString('base64url');
  const legacyHash = `pbkdf2-sha256$600000$${base64url(salt)}$${base64url(bits)}`;

  assert.equal(await verifyPassword('legacy-password', legacyHash, pepper), true);
  assert.equal(await verifyPassword('legacy-password', legacyHash, `${pepper}-wrong`), true);
});

test('credential validation accepts bounded usernames and strong passwords', () => {
  assert.equal(validCredentials('valid.user-1', 'a-long-enough-password'), true);
  assert.equal(validCredentials('ab', 'a-long-enough-password'), false);
  assert.equal(validCredentials('valid user', 'a-long-enough-password'), false);
  assert.equal(validCredentials('valid-user', 'short'), false);
  assert.equal(validCredentials('valid-user', 'x'.repeat(257)), false);
});
