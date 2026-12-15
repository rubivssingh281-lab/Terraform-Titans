import assert from 'node:assert/strict';
import test from 'node:test';
import { isPatientData, isRecentPhrase, isValidPhraseInput } from '../src/App';

test('validates patient data types', () => {
  assert.equal(isPatientData({ name: 'Taylor', age: 42 }), true);
  assert.equal(isPatientData({ name: 42 }), false);
});

test('rejects empty phrase input', () => {
  assert.equal(isValidPhraseInput('  ', 'morse'), false);
  assert.equal(isValidPhraseInput('hello', 'morse'), true);
});

test('validates phrase API records', () => {
  assert.equal(isRecentPhrase({ id: '1', text: 'hello', mode: 'morse', timestamp: 'now' }), true);
  assert.equal(isRecentPhrase({ id: '1', text: 'hello', mode: 3, timestamp: 'now' }), false);
});
