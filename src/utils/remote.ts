export interface RemoteEventValues {
  connected: boolean;
  heartbeat: boolean;
  char: string;
  word: string;
  phrase: string;
  speak: string;
  morse: string;
  beep: { freq: number; duration?: number };
  sos: string;
  clear: string;
  backspace: string;
}

export type RemoteEventType = keyof RemoteEventValues;

export async function sendRemoteEvent<T extends RemoteEventType>(
  code: string | undefined,
  type: T,
  value: RemoteEventValues[T],
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!code) return;

  try {
    const response = await fetcher('/api/remote/session/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, type, value }),
      ...(type === 'connected' && value === false ? { keepalive: true } : {}),
    });
    if (!response.ok) {
      console.warn(`Remote event sending failed: HTTP ${response.status}`);
    }
  } catch (error) {
    console.warn('Failed to send remote event:', error);
  }
}
