import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSmokePort, waitForServer } from '../scripts/run-smoke-test.mjs';
import { readUntil, validateSmokeBaseUrl } from '../scripts/smoke-test.mjs';

test('SMOKE_PORT accepts only a valid TCP port', () => {
  assert.equal(validateSmokePort('4173'), 4173);
  for (const invalid of [undefined, '0', '65536', 'abc', '-1', '4.5']) {
    assert.throws(
      () => validateSmokePort(invalid),
      /SMOKE_PORT must be an integer from 1 to 65535/,
    );
  }
});

test('waitForServer succeeds when mocked fetch returns OK', async () => {
  let requestedUrl = '';
  await waitForServer('http://127.0.0.1:4173', () => '', {
    fetchImpl: async (url) => {
      requestedUrl = String(url);
      return { ok: true };
    },
  });
  assert.equal(requestedUrl, 'http://127.0.0.1:4173/');
});

test('waitForServer reports startup output when mocked fetch keeps failing', async () => {
  await assert.rejects(
    waitForServer('http://127.0.0.1:4173', () => 'server logs', {
      fetchImpl: async () => { throw new Error('not ready'); },
      now: (() => {
        let time = 0;
        return () => time++;
      })(),
      delay: async () => {},
      deadlineMs: 3,
      pollMs: 1,
    }),
    /Server did not start within 0\.003 seconds\.\nserver logs/,
  );
});

test('smoke test base URL accepts HTTP(S) URLs and removes trailing slashes', () => {
  assert.equal(validateSmokeBaseUrl(' https://example.test/api/ '), 'https://example.test/api');
  for (const invalid of ['', null, 'not a URL', 'ftp://example.test', 'https://user:pass@example.test', 'https://example.test/?x=1']) {
    assert.throws(() => validateSmokeBaseUrl(invalid), /BASE_URL must be an absolute HTTP\(S\) URL/);
  }
});

test('readUntil reuses a pending read after its timeout', async () => {
  let resolveRead;
  let readCalls = 0;
  const reader = {
    read() {
      readCalls += 1;
      return new Promise((resolve) => { resolveRead = resolve; });
    },
  };

  assert.equal(await readUntil(reader, (buffer) => buffer.includes('event'), 5), '');

  const nextRead = readUntil(reader, (buffer) => buffer.includes('event'), 100);
  resolveRead({ value: new TextEncoder().encode('event'), done: false });

  assert.equal(await nextRead, 'event');
  assert.equal(readCalls, 1);
});

test('readUntil consumes an event that arrives between timed-out reads', async () => {
  let resolveRead;
  let readCalls = 0;
  const reader = {
    read() {
      readCalls += 1;
      return new Promise((resolve) => { resolveRead = resolve; });
    },
  };

  assert.equal(await readUntil(reader, (buffer) => buffer.includes('event'), 5), '');
  resolveRead({ value: new TextEncoder().encode('event'), done: false });

  assert.equal(await readUntil(reader, (buffer) => buffer.includes('event'), 100), 'event');
  assert.equal(readCalls, 1);
});

test('readUntil rejects invalid timeout values before reading', async () => {
  let readCalls = 0;
  const reader = { read() { readCalls += 1; } };
  for (const timeoutMs of [0, -1, NaN, Infinity, '10']) {
    await assert.rejects(
      readUntil(reader, () => false, timeoutMs),
      /timeoutMs must be a positive finite number/,
    );
  }
  assert.equal(readCalls, 0);
});

test('readUntil rejects readers without a read method', async () => {
  for (const reader of [null, {}, { read: true }]) {
    await assert.rejects(
      readUntil(reader, () => false, 10),
      /reader must provide a read\(\) method/,
    );
  }
});

test('waitForServer rejects invalid timing options before fetching', async () => {
  let fetchCalled = false;
  await assert.rejects(
    waitForServer('http://127.0.0.1:4173', () => '', {
      fetchImpl: async () => {
        fetchCalled = true;
        return { ok: true };
      },
      deadlineMs: 0,
    }),
    /deadlineMs and pollMs must be positive finite numbers/,
  );
  assert.equal(fetchCalled, false);
});

test('waitForServer retries mocked non-OK responses until ready', async () => {
  let requests = 0;
  await waitForServer('http://127.0.0.1:4173', () => '', {
    fetchImpl: async () => ({ ok: ++requests > 1 }),
    now: (() => {
      let time = 0;
      return () => time++;
    })(),
    delay: async () => {},
    deadlineMs: 10,
    pollMs: 1,
  });
  assert.equal(requests, 2);
});
