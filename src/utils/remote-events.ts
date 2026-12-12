export type RemoteStreamMessage =
  | { type: 'ping' }
  | { type: 'status'; connected: boolean }
  | { type: 'connected'; connected: boolean }
  | { type: 'morse'; value: string }
  | { type: 'char'; value: string }
  | { type: 'word'; value: string }
  | { type: 'phrase'; value: string }
  | { type: 'clear' }
  | { type: 'backspace' }
  | { type: 'beep'; value: { freq: number; duration?: number } }
  | { type: 'speak'; value: string }
  | { type: 'sos' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readText(value: unknown, type: string): string {
  if (typeof value !== 'string' || value.length > 500) {
    throw new TypeError(`Remote ${type} event must contain a string of at most 500 characters.`);
  }
  return value;
}

export function parseRemoteStreamMessage(data: string): RemoteStreamMessage {
  const payload: unknown = JSON.parse(data);
  if (!isRecord(payload) || typeof payload.type !== 'string') {
    throw new TypeError('Remote stream message must contain an event type.');
  }

  switch (payload.type) {
    case 'ping':
      return { type: 'ping' };
    case 'status':
      if (typeof payload.connected !== 'boolean') {
        throw new TypeError('Remote status event must contain a connection state.');
      }
      return { type: 'status', connected: payload.connected };
    case 'connected':
      if (typeof payload.value !== 'boolean') {
        throw new TypeError('Remote connection event must contain a connection state.');
      }
      return { type: 'connected', connected: payload.value };
    case 'morse':
    case 'char':
    case 'word':
    case 'phrase':
    case 'speak':
      return { type: payload.type, value: readText(payload.value, payload.type) };
    case 'clear':
    case 'backspace':
    case 'sos':
      return { type: payload.type };
    case 'beep': {
      if (!isRecord(payload.value)
        || typeof payload.value.freq !== 'number'
        || !Number.isFinite(payload.value.freq)
        || payload.value.freq < 20
        || payload.value.freq > 20000
        || (payload.value.duration !== undefined
          && (typeof payload.value.duration !== 'number'
            || !Number.isFinite(payload.value.duration)
            || payload.value.duration < 0
            || payload.value.duration > 5))) {
        throw new TypeError('Remote beep event contains invalid audio settings.');
      }
      return {
        type: 'beep',
        value: {
          freq: payload.value.freq,
          ...(typeof payload.value.duration === 'number' ? { duration: payload.value.duration } : {}),
        },
      };
    }
    default:
      throw new TypeError(`Unknown remote stream event type: ${payload.type}`);
  }
}
