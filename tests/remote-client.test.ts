import assert from 'node:assert/strict';
import test from 'node:test';
import { sendRemoteEvent } from '../src/utils/remote.ts';

test('remote client posts typed events with the expected request contract', async () => {
  let requestUrl = '';
  let requestInit: RequestInit | undefined;

  await sendRemoteEvent('012345', 'beep', { freq: 800, duration: 0.1 }, async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(null, { status: 200 });
  });

  assert.equal(requestUrl, '/api/remote/session/send');
  assert.equal(requestInit?.method, 'POST');
  assert.equal(requestInit?.headers && (requestInit.headers as Record<string, string>)['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    code: '012345',
    type: 'beep',
    value: { freq: 800, duration: 0.1 },
  });
});

test('remote client skips requests without an active pairing code', async () => {
  let requested = false;
  await sendRemoteEvent(undefined, 'sos', 'SOS', async () => {
    requested = true;
    return new Response(null, { status: 200 });
  });
  assert.equal(requested, false);
});

test('remote client reports HTTP and network failures without throwing', async () => {
  const originalWarn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => warnings.push(args);
  try {
    await sendRemoteEvent('123456', 'clear', '', async () => new Response(null, { status: 503 }));
    await sendRemoteEvent('123456', 'clear', '', async () => {
      throw new Error('offline');
    });
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(warnings.length, 2);
});
