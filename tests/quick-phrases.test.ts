import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendQuickPhraseText,
  fetchQuickPhrases,
  parseQuickPhrasePayload,
} from '../src/utils/quick-phrases.ts';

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

test('quick phrase insertion appends a normalized phrase without extra whitespace', () => {
  assert.equal(appendQuickPhraseText('', ' Help '), 'HELP');
  assert.equal(appendQuickPhraseText('I NEED  ', 'water'), 'I NEED WATER');
  assert.equal(appendQuickPhraseText('KEEP TEXT', '  '), 'KEEP TEXT');
});

test('quick phrase client sends the endpoint and returns validated API data', async () => {
  let requestedUrl = '';
  const phrases = await fetchQuickPhrases(async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify([{ id: 'api-1', label: 'Help', morse: '···' }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  assert.equal(requestedUrl, '/api/quick-phrases');
  assert.deepEqual(phrases, [{ id: 'api-1', label: 'Help', morse: '···' }]);
});

test('quick phrase client forwards an abort signal to the fetch request', async () => {
  const controller = new AbortController();
  let receivedSignal: AbortSignal | null | undefined;

  await fetchQuickPhrases(async (_input, options) => {
    receivedSignal = options?.signal;
    return new Response('[]', { status: 200 });
  }, controller.signal);

  assert.equal(receivedSignal, controller.signal);
});

test('quick phrase client rejects failed HTTP responses and malformed JSON payload shapes', async () => {
  await assert.rejects(
    fetchQuickPhrases(async () => new Response('unavailable', { status: 503 })),
    /HTTP 503/,
  );
  await assert.rejects(
    fetchQuickPhrases(async () => new Response(JSON.stringify({ phrases: [] }), { status: 200 })),
    /must be an array/,
  );
});
