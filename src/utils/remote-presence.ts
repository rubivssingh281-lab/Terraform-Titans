export interface RemotePresence {
  deviceConnected: boolean;
  lastDeviceActivityAt?: number;
}

export const REMOTE_DEVICE_TIMEOUT_MS = 60_000;

export function isRemoteDeviceConnected(
  presence: RemotePresence,
  now = Date.now(),
): boolean {
  return presence.deviceConnected
    && presence.lastDeviceActivityAt !== undefined
    && Number.isFinite(presence.lastDeviceActivityAt)
    && Number.isFinite(now)
    && now - presence.lastDeviceActivityAt < REMOTE_DEVICE_TIMEOUT_MS;
}
