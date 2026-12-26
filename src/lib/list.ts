export interface Item {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  bought: boolean;
}

export interface ShoppingList {
  id: string;
  householdId: string;
  name: string;
  revision: number;
  items: Item[];
  deleted: boolean;
}

export function userHousehold(user: { id: string; role: string; parent_id: string | null }): string | null {
  if (user.role === 'primary') return user.id;
  if (user.role === 'subuser') return user.parent_id;
  return null;
}

function text(value: unknown, max: number, optional = false): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length <= max && (optional || trimmed.length > 0) ? trimmed : null;
}

export function listName(value: unknown): string | null {
  return text(value, 120);
}

export function applyChange(state: ShoppingList, input: unknown): ShoppingList | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const change = input as Record<string, unknown>;
  if (state.deleted) return null;
  const next = structuredClone(state);

  if (change.type === 'rename') {
    const name = listName(change.name);
    if (name === null) return null;
    next.name = name;
  } else if (change.type === 'deleteList') {
    next.deleted = true;
  } else if (change.type === 'add' || change.type === 'edit') {
    const name = text(change.name, 120);
    const unit = text(change.unit, 40, true);
    if (name === null || unit === null || typeof change.quantity !== 'number'
      || !Number.isFinite(change.quantity) || change.quantity <= 0 || change.quantity > 1_000_000) return null;
    if (change.type === 'add') {
      if (next.items.length >= 1000) return null;
      next.items.push({ id: crypto.randomUUID(), name, unit, quantity: change.quantity, bought: false });
    } else {
      const item = next.items.find((entry) => entry.id === change.id);
      if (!item) return null;
      Object.assign(item, { name, unit, quantity: change.quantity });
    }
  } else if (change.type === 'bought') {
    const item = next.items.find((entry) => entry.id === change.id);
    if (!item || typeof change.bought !== 'boolean') return null;
    item.bought = change.bought;
  } else if (change.type === 'remove') {
    const index = next.items.findIndex((entry) => entry.id === change.id);
    if (index < 0) return null;
    next.items.splice(index, 1);
  } else if (change.type === 'order') {
    if (!Array.isArray(change.ids) || change.ids.length !== next.items.length
      || new Set(change.ids).size !== next.items.length) return null;
    const byId = new Map(next.items.map((item) => [item.id, item]));
    if (!change.ids.every((id) => typeof id === 'string' && byId.has(id))) return null;
    next.items = change.ids.map((id) => byId.get(id)!);
  } else {
    return null;
  }
  next.revision += 1;
  return next;
}
