import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRemoteEventRequest } from '../src/utils/remote-request.ts';

test('remote request parser validates and normalizes supported event payloads', () => {
  assert.deepEqual(
    parseRemoteEventRequest({ code: '001234', type: 'char', value: 'A' }),
    { ok: true, event: { code: '001234', type: 'char', value: 'A' } },
  );
  assert.deepEqual(
    parseRemoteEventRequest({ code: '123456', type: 'beep', value: { freq: 500 } }),
    { ok: true, event: { code: '123456', type: 'beep', value: { freq: 500 } } },
  );
});

test('remote request parser rejects invalid codes, types, and text payloads', () => {
  for (const payload of [
    null,
    {},
    { code: '12345', type: 'char', value: 'A' },
    { code: '123456', type: 2, value: 'A' },
    { code: '123456', type: 'connected', value: 'true' },
    { code: '123456', type: 'phrase', value: 'x'.repeat(501) },
    { code: '123456', type: 'unsupported', value: '' },
  ]) {
    assert.equal(parseRemoteEventRequest(payload).ok, false);
  }
});

test('remote request parser bounds beep settings', () => {
  for (const value of [
    { freq: 0 },
    { freq: 20001 },
    { freq: Number.NaN },
    { freq: 800, duration: -0.1 },
    { freq: 800, duration: 5.1 },
    { freq: 800, duration: Number.POSITIVE_INFINITY },
  ]) {
    assert.equal(parseRemoteEventRequest({ code: '123456', type: 'beep', value }).ok, false);
  }
});

test('remote request parser accepts only affirmative heartbeat events', () => {
  assert.deepEqual(
    parseRemoteEventRequest({ code: '123456', type: 'heartbeat', value: true }),
    { ok: true, event: { code: '123456', type: 'heartbeat', value: true } },
  );
  assert.equal(parseRemoteEventRequest({ code: '123456', type: 'heartbeat', value: false }).ok, false);
});
