import type { APIRoute } from 'astro';
import { listName } from '../../../lib/list';
import { authenticatedUser, database, json } from '../../../lib/server/auth';
import { householdId, listObject } from '../../../lib/server/lists';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request);
  if (!user) return json({ error: 'unauthorized' }, 401);
  const household = await householdId(user);
  if (!household) return json({ error: 'forbidden' }, 403);
  const rows = await database().prepare(
    'SELECT id FROM shopping_lists WHERE household_id = ? ORDER BY created_at, id',
  ).bind(household).all<{ id: string }>();
  const lists = await Promise.all(rows.results.map(async ({ id }) => {
    const response = await listObject(id).fetch('https://list/');
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Unable to load list');
    return response.json();
  }));
  return json({ lists: lists.filter(Boolean) });
};

export const POST: APIRoute = async ({ request }) => {
  const user = await authenticatedUser(request, true);
  if (!user) return json({ error: 'unauthorized' }, 401);
  const household = await householdId(user);
  if (!household) return json({ error: 'forbidden' }, 403);
  let name: string | null;
  try {
    const body = await request.json();
    name = listName(body?.name);
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  if (!name) return json({ error: 'invalid_request' }, 400);
  const id = crypto.randomUUID();
  const response = await listObject(id).fetch('https://list/', {
    method: 'PUT',
    body: JSON.stringify({ id, householdId: household, name }),
  });
  if (!response.ok) return json({ error: 'generic' }, 500);
  await database().prepare('INSERT INTO shopping_lists (id, household_id, created_at) VALUES (?, ?, ?)')
    .bind(id, household, Date.now()).run();
  return json({ list: await response.json() }, 201);
};
