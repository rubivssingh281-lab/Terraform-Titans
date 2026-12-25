export interface RemoteBeepValue {
  freq: number;
  duration?: number;
}

export function parseRemoteBeepValue(value: unknown): RemoteBeepValue | null {
  if (!isRecord(value)
    || typeof value.freq !== 'number'
    || !Number.isFinite(value.freq)
    || value.freq < 20
    || value.freq > 20000
    || (value.duration !== undefined
      && (typeof value.duration !== 'number'
        || !Number.isFinite(value.duration)
        || value.duration < 0
        || value.duration > 5))) {
    return null;
  }
  return {
    freq: value.freq,
    ...(typeof value.duration === 'number' ? { duration: value.duration } : {}),
  };
}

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
  | { type: 'beep'; value: RemoteBeepValue }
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
      const beep = parseRemoteBeepValue(payload.value);
      if (!beep) {
        throw new TypeError('Remote beep event contains invalid audio settings.');
      }
      return {
        type: 'beep',
        value: beep,
      };
    }
    default:
      throw new TypeError(`Unknown remote stream event type: ${payload.type}`);
  }
}
