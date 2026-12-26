import type { APIRoute } from 'astro';
import { createSession, database, hashPassword, json, setupIsAvailable, validCredentials, verifySetupToken } from '../../../lib/server/auth';

export const prerender = false;

export const GET: APIRoute = async () => json({ available: await setupIsAvailable() });

export const POST: APIRoute = async ({ request }) => {
  let body: { username?: unknown; password?: unknown; setupToken?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }

  if (!await verifySetupToken(body.setupToken)) return json({ error: 'setup_unavailable' }, 403);
  if (!validCredentials(body.username, body.password)) {
    return json({ error: 'invalid_credentials' }, 400);
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const result = await database().prepare(
    `INSERT INTO users (id, username, password_hash, role, parent_id, locale, created_at)
     SELECT ?, ?, ?, 'admin', NULL, 'ro', ?
     WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')`,
  ).bind(id, body.username, await hashPassword(body.password), now).run();
  if (!result.meta.changes) return json({ error: 'setup_unavailable' }, 409);

  return createSession({
    id,
    username: body.username,
    role: 'admin',
    parent_id: null,
    locale: 'ro',
  });
};
