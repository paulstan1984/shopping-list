import type { APIRoute } from 'astro';
import { createSession, database, hashPassword, json, type User, verifyPassword } from '../../../lib/server/auth';

export const prerender = false;

export const POST: APIRoute = async ({ request, clientAddress }) => {
  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  if (typeof body.username !== 'string' || body.username.length > 32
    || typeof body.password !== 'string' || body.password.length > 256) {
    return json({ error: 'invalid_credentials' }, 400);
  }

  const username = body.username.trim();
  const ip = request.headers.get('CF-Connecting-IP') ?? clientAddress ?? 'unknown';
  const keyBytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${ip}\u0000${username.toLowerCase()}`),
  );
  const attemptKey = Array.from(new Uint8Array(keyBytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const now = Math.floor(Date.now() / 1000);
  await database().prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(now - 900).run();
  const attempts = await database().prepare(
    'SELECT COUNT(*) AS count FROM login_attempts WHERE attempt_key = ? AND attempted_at >= ?',
  ).bind(attemptKey, now - 900).first<{ count: number }>();
  if ((attempts?.count ?? 0) >= 10) return json({ error: 'too_many_attempts' }, 429);

  const row = await database().prepare(
    `SELECT id, username, password_hash, role, parent_id, locale
     FROM users WHERE username = ? COLLATE NOCASE AND disabled_at IS NULL`,
  ).bind(username).first<User & { password_hash: string }>();
  const passwordMatches = row
    ? await verifyPassword(body.password, row.password_hash)
    : (await hashPassword(body.password), false);
  if (!row || !passwordMatches) {
    await database().prepare(
      'INSERT INTO login_attempts (attempt_key, attempted_at) VALUES (?, ?)',
    ).bind(attemptKey, now).run();
    return json({ error: 'invalid_credentials' }, 401);
  }

  if (row.password_hash.startsWith('pbkdf2-sha256$')) {
    await database().prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?')
      .bind(await hashPassword(body.password), row.id, row.password_hash).run();
  }

  await database().prepare('DELETE FROM login_attempts WHERE attempt_key = ?').bind(attemptKey).run();
  const { password_hash: _passwordHash, ...user } = row;
  return createSession(user);
};
