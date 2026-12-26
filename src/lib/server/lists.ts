import { exports as workerExports } from 'cloudflare:workers';
import { userHousehold } from '../list';
import { database, type User } from './auth';

export async function householdId(user: User): Promise<string | null> {
  const id = userHousehold(user);
  if (!id) return null;
  const owner = await database().prepare(
    "SELECT id FROM users WHERE id = ? AND role = 'primary' AND disabled_at IS NULL",
  ).bind(id).first();
  return owner ? id : null;
}

export function listObject(id: string) {
  return workerExports.ListObject.getByName(id);
}
