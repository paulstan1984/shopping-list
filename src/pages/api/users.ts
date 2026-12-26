import type { APIRoute } from 'astro';
import { authenticatedUser, database, hashPassword, json, validCredentials, type User } from '../../lib/server/auth';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request);
  if (!user) return json({ error: 'unauthorized' }, 401);
  if (user.role === 'subuser') return json({ error: 'forbidden' }, 403);

  const accounts = user.role === 'admin'
    ? await database().prepare(
      `SELECT id, username, role, parent_id, locale FROM users
       WHERE role = 'primary' ORDER BY username COLLATE NOCASE`,
    ).all<User>()
    : await database().prepare(
      `SELECT id, username, role, parent_id, locale FROM users
       WHERE role = 'subuser' AND parent_id = ? ORDER BY username COLLATE NOCASE`,
    ).bind(user.id).all<User>();
  return json({ users: accounts.results });
};

export const POST: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request, true);
  if (!user) return json({ error: 'unauthorized' }, 401);
  if (user.role === 'subuser') return json({ error: 'forbidden' }, 403);

  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  if (!validCredentials(body.username, body.password)) {
    return json({ error: 'invalid_credentials' }, 400);
  }

  const id = crypto.randomUUID();
  const parentId = user.role === 'primary' ? user.id : null;
  const role = user.role === 'admin' ? 'primary' : 'subuser';
  try {
    await database().prepare(
      `INSERT INTO users (id, username, password_hash, role, parent_id, locale, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      body.username,
      await hashPassword(body.password),
      role,
      parentId,
      user.locale,
      Math.floor(Date.now() / 1000),
    ).run();
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
      return json({ error: 'username_taken' }, 409);
    }
    throw error;
  }

  return json({
    user: {
      id,
      username: body.username,
      role,
      parent_id: parentId,
      locale: user.locale,
    },
  }, 201);
};
