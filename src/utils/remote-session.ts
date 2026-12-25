function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parsePairingCode(payload: unknown): string {
  if (!isRecord(payload) || typeof payload.code !== 'string' || !/^\d{6}$/.test(payload.code)) {
    throw new TypeError('Remote session response did not contain a valid six-digit pairing code.');
  }
  return payload.code;
}

export function isValidIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4
    && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

export function parseRemoteServerIp(payload: unknown): string | null {
  if (!isRecord(payload) || !Array.isArray(payload.ips)) {
    throw new TypeError('Remote network response did not contain an IP address list.');
  }

  const address = payload.ips.find((candidate): candidate is string => (
    typeof candidate === 'string' && isValidIpv4(candidate)
  ));

  return address ?? null;
}

export async function createRemotePairingCode(
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetcher('/api/remote/session/create', {
    method: 'POST',
    signal,
  });
  if (!response.ok) {
    throw new Error(`Pairing session request failed with HTTP ${response.status}.`);
  }
  return parsePairingCode(await response.json());
}

export async function fetchRemoteServerIp(
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string | null> {
  const response = await fetcher('/api/remote/session/info', { signal });
  if (!response.ok) {
    throw new Error(`Remote network lookup failed with HTTP ${response.status}.`);
  }
  return parseRemoteServerIp(await response.json());
}
