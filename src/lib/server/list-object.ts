import { DurableObject } from 'cloudflare:workers';
import { applyChange, listName, type ShoppingList } from '../list';

export class ListObject extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.ctx.storage.get<ShoppingList>('state');
      if (request.method === 'GET') {
        return state && !state.deleted ? Response.json(state) : new Response(null, { status: 404 });
      }
      let body: Record<string, unknown>;
      try {
        body = await request.json();
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
      } catch {
        return Response.json({ error: 'invalid_request' }, { status: 400 });
      }
      if (request.method === 'PUT' && !state) {
        const name = listName(body.name);
        if (!name || typeof body.id !== 'string' || typeof body.householdId !== 'string') {
          return Response.json({ error: 'invalid_request' }, { status: 400 });
        }
        const initial: ShoppingList = {
          id: body.id, householdId: body.householdId, name, revision: 0, items: [], deleted: false,
        };
        await this.ctx.storage.put('state', initial);
        return Response.json(initial, { status: 201 });
      }
      if (request.method !== 'POST' || !state || state.deleted) {
        return Response.json({ error: 'not_found' }, { status: 404 });
      }
      if (body.revision !== state.revision) {
        return Response.json({ error: 'conflict', list: state }, { status: 409 });
      }
      const next = applyChange(state, body.change);
      if (!next) return Response.json({ error: 'invalid_request' }, { status: 400 });
      await this.ctx.storage.put('state', next);
      return Response.json(next);
    });
  }
}
