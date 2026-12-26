import type { APIRoute } from 'astro';
import { authenticatedUser, database, endSession, json } from '../../../lib/server/auth';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request);
  return user ? json({ user }) : json({ user: null }, 401);
};

export const DELETE: APIRoute = async ({ request }) => {
  if (!await authenticatedUser(request, true)) return json({ error: 'unauthorized' }, 401);
  const headers = await endSession(request);
  headers.append('Set-Cookie', 'shopping-csrf=; Path=/; Secure; SameSite=Strict; Max-Age=0');
  return new Response(null, { status: 204, headers });
};

export const PATCH: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request, true);
  if (!user) return json({ error: 'unauthorized' }, 401);

  let body: { locale?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  if (body.locale !== 'ro' && body.locale !== 'en') return json({ error: 'invalid_request' }, 400);
  await database().prepare('UPDATE users SET locale = ? WHERE id = ?').bind(body.locale, user.id).run();
  return json({ user: { ...user, locale: body.locale } });
};
