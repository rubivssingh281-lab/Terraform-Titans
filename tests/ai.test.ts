import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAiCompletionResponse, requestAiCompletion } from '../src/utils/ai.ts';

test('AI completion parser normalizes valid expanded text and suggestions', () => {
  const parsed = parseAiCompletionResponse({
    expanded: '  I need some water please.  ',
    suggestions: [' WATER ', '', 123, 'HELP'],
    fallback: true,
  });

  assert.deepEqual(parsed, {
    expanded: 'I need some water please.',
    suggestions: ['WATER', 'HELP'],
    fallback: true,
  });
});

test('AI completion parser rejects non-object payloads', () => {
  for (const bad of [null, 'hello', []]) {
    assert.throws(() => parseAiCompletionResponse(bad), TypeError);
  }
});

test('AI completion client checks HTTP status and forwards AbortSignal', async () => {
  const controller = new AbortController();
  let capturedSignal: AbortSignal | undefined;

  const ok = await requestAiCompletion(
    { text: 'help', mode: 'blink', context: 'Blink test' },
    async (_url, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Response(
        JSON.stringify({ expanded: 'I need help.', suggestions: ['PLEASE'] }),
        { status: 200 },
      );
    },
    controller.signal,
  );

  assert.equal(capturedSignal, controller.signal);
  assert.deepEqual(ok, { expanded: 'I need help.', suggestions: ['PLEASE'] });

  await assert.rejects(
    requestAiCompletion(
      { text: 'help', mode: 'tts' },
      async () => new Response(JSON.stringify({ error: 'rate limited' }), { status: 429 }),
    ),
    /HTTP 429/,
  );
});
