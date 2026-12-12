import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isRemoteDeviceConnected,
  REMOTE_DEVICE_TIMEOUT_MS,
} from '../src/utils/remote-presence.ts';

test('remote presence expires after the activity timeout', () => {
  const lastDeviceActivityAt = 10_000;
  assert.equal(isRemoteDeviceConnected({ deviceConnected: true, lastDeviceActivityAt }, lastDeviceActivityAt), true);
  assert.equal(
    isRemoteDeviceConnected(
      { deviceConnected: true, lastDeviceActivityAt },
      lastDeviceActivityAt + REMOTE_DEVICE_TIMEOUT_MS - 1,
    ),
    true,
  );
  assert.equal(
    isRemoteDeviceConnected(
      { deviceConnected: true, lastDeviceActivityAt },
      lastDeviceActivityAt + REMOTE_DEVICE_TIMEOUT_MS,
    ),
    false,
  );
});

test('remote presence requires both a connected state and a heartbeat', () => {
  assert.equal(isRemoteDeviceConnected({ deviceConnected: false, lastDeviceActivityAt: 100 }, 100), false);
  assert.equal(isRemoteDeviceConnected({ deviceConnected: true }, 100), false);
});
