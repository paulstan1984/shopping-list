import type { APIRoute } from 'astro';
import { authenticatedUser, endSession, json } from '../../../lib/server/auth';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request);
  return user ? json({ user }) : json({ user: null }, 401);
};

export const DELETE: APIRoute = async ({ request }) => {
  if (!await authenticatedUser(request, true)) return json({ error: 'unauthorized' }, 401);
  const headers = await endSession(request);
  return new Response(null, { status: 204, headers });
};
