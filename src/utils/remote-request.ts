import type { RemoteEventType, RemoteEventValues } from './remote';

export type ParsedRemoteEvent = {
  [T in RemoteEventType]: { code: string; type: T; value: RemoteEventValues[T] };
}[RemoteEventType];

export type RemoteEventParseResult =
  | { ok: true; event: ParsedRemoteEvent }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTextEvent(type: string): type is 'char' | 'word' | 'phrase' | 'speak' | 'morse' | 'sos' | 'clear' | 'backspace' {
  return [
    'char',
    'word',
    'phrase',
    'speak',
    'morse',
    'sos',
    'clear',
    'backspace',
  ].includes(type);
}

export function parseRemoteEventRequest(payload: unknown): RemoteEventParseResult {
  if (!isRecord(payload) || typeof payload.code !== 'string' || !/^\d{6}$/.test(payload.code)) {
    return { ok: false, error: 'A valid six-digit session code is required.' };
  }
  if (typeof payload.type !== 'string') {
    return { ok: false, error: 'A remote event type is required.' };
  }
  if (payload.type === 'connected') {
    if (typeof payload.value !== 'boolean') {
      return { ok: false, error: 'Connection events require a boolean value.' };
    }
    return {
      ok: true,
      event: { code: payload.code, type: 'connected', value: payload.value },
    };
  }
  if (payload.type === 'heartbeat') {
    if (payload.value !== true) {
      return { ok: false, error: 'Heartbeat events require a true value.' };
    }
    return {
      ok: true,
      event: { code: payload.code, type: 'heartbeat', value: true },
    };
  }
  if (isTextEvent(payload.type)) {
    if (typeof payload.value !== 'string' || payload.value.length > 500) {
      return { ok: false, error: `${payload.type} events require a string of at most 500 characters.` };
    }
    return {
      ok: true,
      event: { code: payload.code, type: payload.type, value: payload.value },
    };
  }
  if (payload.type === 'beep') {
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
      return { ok: false, error: 'Beep events require a frequency from 20–20000 Hz and duration from 0–5 seconds.' };
    }
    return {
      ok: true,
      event: {
        code: payload.code,
        type: 'beep',
        value: {
          freq: payload.value.freq,
          ...(typeof payload.value.duration === 'number' ? { duration: payload.value.duration } : {}),
        },
      },
    };
  }

  return { ok: false, error: 'Unsupported remote event type.' };
}
