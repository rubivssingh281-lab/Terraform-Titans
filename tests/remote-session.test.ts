import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createRemotePairingCode,
  fetchRemoteServerIp,
  parsePairingCode,
  parseRemoteServerIp,
} from '../src/utils/remote-session.ts';

test('pairing code parser accepts six-digit codes including leading zeroes', () => {
  assert.equal(parsePairingCode({ code: '012345' }), '012345');
});

test('pairing code parser rejects malformed session responses', () => {
  for (const payload of [null, {}, { code: 123456 }, { code: '12345' }, { code: '12x456' }]) {
    assert.throws(() => parsePairingCode(payload), /valid six-digit pairing code/);
  }
});

test('network parser selects a valid IPv4 address and handles an empty list', () => {
  assert.equal(parseRemoteServerIp({ ips: ['bad', '192.168.1.12'] }), '192.168.1.12');
  assert.equal(parseRemoteServerIp({ ips: [] }), null);
  assert.equal(parseRemoteServerIp({ ips: ['256.1.1.1'] }), null);
});

test('pairing client posts to the endpoint and propagates abort signal', async () => {
  const controller = new AbortController();
  let requestUrl = '';
  let method = '';
  let receivedSignal: AbortSignal | null | undefined;
  const code = await createRemotePairingCode(async (input, init) => {
    requestUrl = String(input);
    method = init?.method ?? '';
    receivedSignal = init?.signal;
    return new Response(JSON.stringify({ code: '123456' }), { status: 201 });
  }, controller.signal);

  assert.equal(code, '123456');
  assert.equal(requestUrl, '/api/remote/session/create');
  assert.equal(method, 'POST');
  assert.equal(receivedSignal, controller.signal);
});

test('network info client returns the first usable address', async () => {
  const ip = await fetchRemoteServerIp(async () => new Response(
    JSON.stringify({ ips: ['invalid', '10.0.0.8'] }),
    { status: 200 },
  ));
  assert.equal(ip, '10.0.0.8');
});

test('session clients report HTTP failures', async () => {
  await assert.rejects(
    createRemotePairingCode(async () => new Response('failure', { status: 503 })),
    /HTTP 503/,
  );
  await assert.rejects(
    fetchRemoteServerIp(async () => new Response('failure', { status: 500 })),
    /HTTP 500/,
  );
});
