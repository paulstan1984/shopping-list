import type { APIRoute } from 'astro';
import { authenticatedUser, database, hashPassword, json, verifyPassword } from '../../../lib/server/auth';

export const prerender = false;

export const PATCH: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request, true);
  if (!user) return json({ error: 'unauthorized' }, 401);

  let body: { currentPassword?: unknown; username?: unknown; password?: unknown; confirmPassword?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }

  if (typeof body.currentPassword !== 'string'
    || body.currentPassword.length > 256
    || typeof body.username !== 'string'
    || !/^[a-zA-Z0-9._-]{3,32}$/.test(body.username)
    || typeof body.password !== 'string'
    || body.password.length < 12
    || body.password.length > 256
    || body.password !== body.confirmPassword) {
    return json({ error: 'invalid_credentials' }, 400);
  }

  const existing = await database().prepare('SELECT password_hash FROM users WHERE id = ?')
    .bind(user.id).first<{ password_hash: string }>();
  if (!existing || !await verifyPassword(body.currentPassword, existing.password_hash)) {
    return json({ error: 'invalid_credentials' }, 400);
  }

  const username = body.username.trim().toLowerCase();
  const passwordHash = await hashPassword(body.password);
  try {
    await database().batch([
      database().prepare('UPDATE users SET username = ?, password_hash = ? WHERE id = ?')
        .bind(username, passwordHash, user.id),
      database().prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    ]);
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
      return json({ error: 'username_taken' }, 409);
    }
    throw error;
  }

  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Set-Cookie': '__Host-shopping-session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0',
  });
  headers.append('Set-Cookie', 'shopping-csrf=; Path=/; Secure; SameSite=Strict; Max-Age=0');
  return Response.json({ success: true }, { headers });
};
