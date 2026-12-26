export interface BlinkEpisodeState {
  blinkStartedAt: number | null;
  winkStartedAt: number | null;
  winkTriggered: boolean;
}

export interface BlinkFrameInput {
  leftClosed: boolean;
  rightClosed: boolean;
  isTracking: boolean;
  now: number;
}

export interface BlinkFrameResult {
  state: BlinkEpisodeState;
  symbol?: '.' | '-';
  wink: boolean;
}

export function createBlinkEpisodeState(): BlinkEpisodeState {
  return {
    blinkStartedAt: null,
    winkStartedAt: null,
    winkTriggered: false,
  };
}

export function updateBlinkEpisode(
  previous: BlinkEpisodeState,
  frame: BlinkFrameInput,
): BlinkFrameResult {
  const { leftClosed, rightClosed, isTracking, now } = frame;
  if (!isTracking || !Number.isFinite(now)) {
    return { state: createBlinkEpisodeState(), wink: false };
  }
  const bothClosed = leftClosed && rightClosed;
  const oneClosed = leftClosed !== rightClosed;
  let state = previous;
  let symbol: BlinkFrameResult['symbol'];
  let wink = false;

  if (bothClosed) {
    state = {
      blinkStartedAt: previous.blinkStartedAt ?? now,
      winkStartedAt: null,
      winkTriggered: false,
    };
  } else {
    if (previous.blinkStartedAt !== null) {
      const duration = now - previous.blinkStartedAt;
      if (duration >= 120 && duration < 2000) {
        symbol = duration < 400 ? '.' : '-';
      }
    }

    if (oneClosed) {
      const winkStartedAt = previous.winkStartedAt ?? now;
      const winkTriggered = previous.winkTriggered || now - winkStartedAt > 300;
      state = {
        blinkStartedAt: null,
        winkStartedAt,
        winkTriggered,
      };
      wink = winkTriggered && !previous.winkTriggered;
    } else {
      state = createBlinkEpisodeState();
    }
  }

  return { state, symbol, wink };
}
