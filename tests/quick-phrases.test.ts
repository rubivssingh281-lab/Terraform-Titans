import assert from 'node:assert/strict';
import test from 'node:test';
import { parseQuickPhrasePayload } from '../src/utils/quick-phrases.ts';

test('quick phrase parser accepts valid rows and trims display fields', () => {
  assert.deepEqual(
    parseQuickPhrasePayload([
      { id: ' q1 ', label: ' Help ', morse: ' ··· ', category: ' Urgent ' },
      { id: 'q2', label: 'Water', morse: '· —' },
    ]),
    [
      { id: 'q1', label: 'Help', morse: '···', category: 'Urgent' },
      { id: 'q2', label: 'Water', morse: '· —' },
    ],
  );
});

test('quick phrase parser excludes malformed records without discarding valid rows', () => {
  assert.deepEqual(
    parseQuickPhrasePayload([
      { id: 'valid', label: 'Yes', morse: '— ·' },
      { id: 'missing-label', morse: '···' },
      { id: 'empty', label: ' ', morse: '·' },
      { id: 'bad-category', label: 'No', morse: '— ·', category: 42 },
      null,
    ]),
    [{ id: 'valid', label: 'Yes', morse: '— ·' }],
  );
});

test('quick phrase parser rejects a response that is not an array', () => {
  assert.throws(() => parseQuickPhrasePayload({ phrases: [] }), /must be an array/);
});
