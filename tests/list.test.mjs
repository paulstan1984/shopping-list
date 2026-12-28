import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChange, listName, userHousehold } from '../src/lib/list.ts';

const initial = () => ({ id: 'list', householdId: 'home', name: 'Food', revision: 0, items: [], deleted: false });

test('only primary users and their sub-users have a household', () => {
  assert.equal(userHousehold({ id: 'owner', role: 'primary', parent_id: null }), 'owner');
  assert.equal(userHousehold({ id: 'member', role: 'subuser', parent_id: 'owner' }), 'owner');
  assert.equal(userHousehold({ id: 'admin', role: 'admin', parent_id: null }), null);
  assert.equal(userHousehold({ id: 'member', role: 'subuser', parent_id: null }), null);
});

test('list and item changes validate inputs and preserve independent duplicates', () => {
  assert.equal(listName('  '), null);
  assert.equal(listName(' Food '), 'Food');
  assert.equal(applyChange(initial(), { type: 'add', name: 'Milk', quantity: 0, unit: '' }), null);
  assert.equal(applyChange(initial(), { type: 'add', name: 'Milk', quantity: Infinity, unit: '' }), null);
  const first = applyChange(initial(), { type: 'add', name: ' Milk ', quantity: 1.5, unit: ' l ' });
  const second = applyChange(first, { type: 'add', name: 'Milk', quantity: 1, unit: '' });
  assert.equal(second.revision, 2);
  assert.notEqual(second.items[0].id, second.items[1].id);
  assert.equal(second.items[0].name, 'Milk');
  assert.equal(second.items[0].unit, 'l');
  assert.equal(initial().items.length, 0);
});

test('editing, checking, ordering, removing and deleting lists', () => {
  let state = applyChange(initial(), { type: 'add', name: 'A', quantity: 1, unit: '' });
  state = applyChange(state, { type: 'add', name: 'B', quantity: 2, unit: '' });
  const [a, b] = state.items.map((item) => item.id);
  assert.equal(applyChange(state, { type: 'order', ids: [a, a] }), null);
  assert.equal(applyChange(state, { type: 'order', ids: [a, 'other'] }), null);
  assert.equal(applyChange(state, { type: 'bought', id: a, bought: 'true' }), null);
  assert.equal(applyChange(state, { type: 'remove', id: 'other' }), null);
  state = applyChange(state, { type: 'order', ids: [b, a] });
  assert.deepEqual(state.items.map((item) => item.id), [b, a]);
  state = applyChange(state, { type: 'edit', id: a, name: 'New', quantity: 3, unit: 'kg' });
  state = applyChange(state, { type: 'bought', id: a, bought: true });
  assert.equal(state.items[1].bought, true);
  state = applyChange(state, { type: 'remove', id: b });
  state = applyChange(state, { type: 'rename', name: 'Home' });
  assert.equal(state.name, 'Home');
  assert.equal(state.items[0].name, 'New');
  state = applyChange(state, { type: 'deleteList' });
  assert.equal(applyChange(state, { type: 'rename', name: 'Other' }), null);
});

test('ordering retains bought items hidden by the local filter', () => {
  let state = initial();
  for (const name of ['A', 'B', 'C']) {
    state = applyChange(state, { type: 'add', name, quantity: 1, unit: '' });
  }
  const [a, b, c] = state.items.map((item) => item.id);
  state = applyChange(state, { type: 'bought', id: b, bought: true });
  const reordered = applyChange(state, { type: 'order', ids: [c, a, b] });
  assert.deepEqual(reordered.items.map((item) => item.id), [c, a, b]);
  assert.equal(reordered.items[2].bought, true);
  assert.equal(reordered.revision, state.revision + 1);
});
