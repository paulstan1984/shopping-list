import type { APIRoute } from 'astro';
import { authenticatedUser, database, json } from '../../../lib/server/auth';
import { householdId, listObject } from '../../../lib/server/lists';

export const prerender = false;

async function authorized(request: Request, id: string | undefined, mutate: boolean) {
  const user = await authenticatedUser(request, mutate);
  if (!user) return { error: json({ error: 'unauthorized' }, 401) };
  const household = await householdId(user);
  if (!household) return { error: json({ error: 'forbidden' }, 403) };
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return { error: json({ error: 'not_found' }, 404) };
  const row = await database().prepare('SELECT id FROM shopping_lists WHERE id = ? AND household_id = ?')
    .bind(id, household).first();
  if (!row) return { error: json({ error: 'not_found' }, 404) };
  return { id };
}

export const GET: APIRoute = async ({ request, params }) => {
  const access = await authorized(request, params.id, false);
  if (access.error) return access.error;
  const response = await listObject(access.id!).fetch('https://list/');
  if (!response.ok) return json({ error: 'not_found' }, 404);
  return json({ list: await response.json() });
};

export const POST: APIRoute = async ({ request, params }) => {
  const access = await authorized(request, params.id, true);
  if (access.error) return access.error;
  let body: { revision?: unknown; change?: { type?: unknown } };
  try {
    body = await request.json();
    if (!body || typeof body !== 'object') throw new Error();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  const response = await listObject(access.id!).fetch('https://list/', {
    method: 'POST', body: JSON.stringify(body),
  });
  const result = await response.json();
  if (response.ok && body.change?.type === 'deleteList') {
    await database().prepare('DELETE FROM shopping_lists WHERE id = ?').bind(access.id).run();
  }
  return json(response.ok ? { list: result } : result, response.status);
};
