import assert from 'node:assert/strict';
import test from 'node:test';
import { parseVoiceItems } from '../public/voice.js';

test('parses products, quantities and units in both supported languages', () => {
  assert.deepEqual(parseVoiceItems('two kg apples and one liter milk, bread', 'en'), [
    { name: 'apples', quantity: 2, unit: 'kg', source: 'two kg apples' },
    { name: 'milk', quantity: 1, unit: 'liter', source: 'one liter milk' },
    { name: 'bread', quantity: 1, unit: '', source: 'bread' },
  ]);
  assert.deepEqual(parseVoiceItems('două bucăți de pâine și 1,5 litri de lapte\nmere', 'ro'), [
    { name: 'pâine', quantity: 2, unit: 'bucăți', source: 'două bucăți de pâine' },
    { name: 'lapte', quantity: 1.5, unit: 'litri', source: '1,5 litri de lapte' },
    { name: 'mere', quantity: 1, unit: '', source: 'mere' },
  ]);
  assert.equal(parseVoiceItems('două mere', 'en')[0].quantity, 2);
});

test('rejects invalid batches rather than silently dropping products', () => {
  for (const input of ['', '  , \n', '0 milk', '2 kg', '1000001 apples', `1 ${'x'.repeat(121)}`]) {
    assert.equal(parseVoiceItems(input, 'en'), null, input);
  }
  assert.equal(parseVoiceItems('bread and 0 milk', 'en'), null);
  assert.deepEqual(parseVoiceItems('constructor sugar', 'en'), [
    { name: 'constructor sugar', quantity: 1, unit: '', source: 'constructor sugar' },
  ]);
});
