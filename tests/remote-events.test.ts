import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRemoteStreamMessage } from '../src/utils/remote-events.ts';

test('remote stream parser accepts supported connection and communication events', () => {
  const messages = [
    { type: 'ping' },
    { type: 'status', connected: true },
    { type: 'connected', value: true },
    { type: 'connected', value: false },
    { type: 'morse', value: '· —' },
    { type: 'char', value: 'A' },
    { type: 'word', value: 'HELP' },
    { type: 'phrase', value: 'I NEED WATER' },
    { type: 'clear' },
    { type: 'backspace' },
    { type: 'beep', value: { freq: 800, duration: 0.1 } },
    { type: 'speak', value: 'Hello' },
    { type: 'sos' },
  ];

  for (const message of messages) {
    const expected = message.type === 'connected'
      ? { type: 'connected', connected: message.value }
      : message;
    assert.deepEqual(parseRemoteStreamMessage(JSON.stringify(message)), expected);
  }
});

test('remote stream parser rejects malformed, oversized, and unknown messages', () => {
  for (const message of [
    'not json',
    JSON.stringify(null),
    JSON.stringify({}),
    JSON.stringify({ type: 'mystery', value: 'data' }),
    JSON.stringify({ type: 'status', connected: 'yes' }),
    JSON.stringify({ type: 'connected', value: 'yes' }),
    JSON.stringify({ type: 'char', value: 1 }),
    JSON.stringify({ type: 'word', value: 'x'.repeat(501) }),
    JSON.stringify({ type: 'beep', value: { freq: Number.NaN } }),
    JSON.stringify({ type: 'beep', value: { freq: 20001 } }),
    JSON.stringify({ type: 'beep', value: { freq: 500, duration: -1 } }),
  ]) {
    assert.throws(() => parseRemoteStreamMessage(message));
  }
});
