import assert from 'node:assert/strict';
import test from 'node:test';
import { copyTextToClipboard } from '../src/utils/clipboard.ts';

test('clipboard helper writes the exact translated text', async () => {
  let copiedText = '';
  await copyTextToClipboard('HELP ME', {
    async writeText(text) {
      copiedText = text;
    },
  });
  assert.equal(copiedText, 'HELP ME');
});

test('clipboard helper surfaces unsupported clipboard access', async () => {
  await assert.rejects(
    copyTextToClipboard('HELP ME', undefined),
    /Clipboard access is unavailable/,
  );
});

test('clipboard write failures are propagated to the caller', async () => {
  const failure = new Error('permission denied');
  await assert.rejects(
    copyTextToClipboard('HELP ME', {
      async writeText() {
        throw failure;
      },
    }),
    failure,
  );
});
