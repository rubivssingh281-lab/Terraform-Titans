import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateEyeAspectRatios,
  isEyeClosed,
  pushMovingAverage,
  updateAdaptiveBaseline,
  type EyeLandmark,
} from '../src/utils/blink.ts';
import { predictBlink } from '../src/utils/blink-model.ts';
import { getCameraConstraints, requestCameraStream } from '../src/utils/camera.ts';
import {
  createBlinkEpisodeState,
  updateBlinkEpisode,
} from '../src/utils/blink-episodes.ts';

function makeLandmarks(): EyeLandmark[] {
  const landmarks: EyeLandmark[] = Array.from({ length: 387 }, () => ({ x: 0, y: 0 }));
  landmarks[362] = { x: 0, y: 0 };
  landmarks[263] = { x: 2, y: 0 };
  landmarks[386] = { x: 0, y: 1 };
  landmarks[374] = { x: 0, y: 0 };
  landmarks[385] = { x: 2, y: 1 };
  landmarks[380] = { x: 2, y: 0 };
  landmarks[33] = { x: 10, y: 0 };
  landmarks[133] = { x: 12, y: 0 };
  landmarks[159] = { x: 10, y: 1 };
  landmarks[145] = { x: 10, y: 0 };
  landmarks[160] = { x: 12, y: 1 };
  landmarks[144] = { x: 12, y: 0 };
  return landmarks;
}

test('eye aspect ratios use both vertical distances normalized by eye width', () => {
  assert.deepEqual(calculateEyeAspectRatios(makeLandmarks()), { left: 0.5, right: 0.5 });
});

test('eye aspect ratios reject missing, non-finite, and degenerate landmarks', () => {
  assert.equal(calculateEyeAspectRatios(undefined), null);
  assert.equal(calculateEyeAspectRatios([]), null);

  const invalid = makeLandmarks();
  invalid[386] = { x: Number.NaN, y: 1 };
  assert.equal(calculateEyeAspectRatios(invalid), null);

  const zeroWidth = makeLandmarks();
  zeroWidth[263] = { ...zeroWidth[362] };
  assert.equal(calculateEyeAspectRatios(zeroWidth), null);
});

test('moving average keeps only its configured recent sample window', () => {
  const samples: number[] = [];
  assert.equal(pushMovingAverage(samples, 0.3), 0.3);
  assert.equal(pushMovingAverage(samples, 0.2), 0.25);
  assert.ok(Math.abs(pushMovingAverage(samples, 0.1) - 0.2) < 1e-12);
  assert.ok(Math.abs(pushMovingAverage(samples, 0) - 0.1) < 1e-12);
  assert.deepEqual(samples, [0.2, 0.1, 0]);
});

test('adaptive baseline tracks open eyes without drifting while eyes are closed', () => {
  assert.equal(updateAdaptiveBaseline(0, 0.3, true), 0.3);
  assert.ok(Math.abs(updateAdaptiveBaseline(0.3, 0.4, true) - 0.31) < 1e-12);
  assert.ok(Math.abs(updateAdaptiveBaseline(0.3, 0.1, true) - 0.2994) < 1e-12);
  assert.equal(updateAdaptiveBaseline(0.3, 0.1, false), 0.3);
});

test('eye closure uses hysteresis around the adaptive baseline', () => {
  assert.equal(isEyeClosed(0.2, 0.3, true), true);
  assert.equal(isEyeClosed(0.22, 0.3, true), false);
  assert.equal(isEyeClosed(0.22, 0.3, false), true);
  assert.equal(isEyeClosed(0.25, 0.3, false), false);
});

test('blink model reports calibrated predictions and matching probabilities', () => {
  const examples = [
    { eyes: [0.3, 0.31], expected: 'OPEN' },
    { eyes: [0.08, 0.09], expected: 'BLINK' },
    { eyes: [0.08, 0.3], expected: 'WINK' },
  ] as const;

  for (const { eyes, expected } of examples) {
    const prediction = predictBlink(eyes[0], eyes[1], null);
    assert.equal(prediction.state, expected);
    assert.equal(prediction.confidence, prediction.probabilities[prediction.state]);
    assert.ok(Math.abs(Object.values(prediction.probabilities).reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
  }
});

test('blink model falls back safely for malformed stored calibration', () => {
  const defaultPrediction = predictBlink(0.3, 0.31, null);
  for (const invalidThreshold of ['', 'not-a-number', '-0.2']) {
    assert.deepEqual(predictBlink(0.3, 0.31, invalidThreshold), defaultPrediction);
  }
  assert.throws(() => predictBlink(Number.NaN, 0.3, null), RangeError);
});

test('camera request retries progressively and returns the first successful stream', async () => {
  const attempts: MediaStreamConstraints[] = [];
  const retries: number[] = [];
  const stream = { id: 'camera-stream' };
  const result = await requestCameraStream(
    async (constraints) => {
      attempts.push(constraints);
      if (attempts.length < 3) throw new Error('unsupported constraints');
      return stream;
    },
    (_error, nextAttempt) => retries.push(nextAttempt),
  );

  assert.equal(result, stream);
  assert.equal(attempts.length, 3);
  assert.deepEqual(retries, [2, 3]);
});

test('camera constraints honor the requested facing mode before broad fallback', () => {
  assert.deepEqual(getCameraConstraints('environment'), [
    { video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } } },
    { video: { facingMode: 'environment' } },
    { video: true },
  ]);
});

test('camera request surfaces the final permission or device error', async () => {
  const failure = new Error('permission denied');
  let attempts = 0;
  await assert.rejects(
    requestCameraStream(async () => {
      attempts += 1;
      throw failure;
    }),
    failure,
  );
  assert.equal(attempts, 3);
});

test('camera request does not retry permission, secure-context, or abort failures', async () => {
  for (const name of ['NotAllowedError', 'SecurityError', 'AbortError']) {
    let attempts = 0;
    await assert.rejects(
      requestCameraStream(async () => {
        attempts += 1;
        throw Object.assign(new Error(name), { name });
      }),
      { name },
    );
    assert.equal(attempts, 1, `${name} should stop constraint fallback`);
  }
});

test('blink episode duration distinguishes dots, dashes, and ignored long closures', () => {
  const cases = [
    { duration: 119, expected: undefined },
    { duration: 120, expected: '.' },
    { duration: 399, expected: '.' },
    { duration: 400, expected: '-' },
    { duration: 1999, expected: '-' },
    { duration: 2000, expected: undefined },
  ] as const;

  for (const { duration, expected } of cases) {
    const closed = updateBlinkEpisode(createBlinkEpisodeState(), {
      leftClosed: true,
      rightClosed: true,
      isTracking: true,
      now: 1000,
    });
    const reopened = updateBlinkEpisode(closed.state, {
      leftClosed: false,
      rightClosed: false,
      isTracking: true,
      now: 1000 + duration,
    });
    assert.equal(reopened.symbol, expected);
    assert.equal(reopened.wink, false);
  }
});

test('sustained winks emit once per closed-eye episode', () => {
  const firstFrame = updateBlinkEpisode(createBlinkEpisodeState(), {
    leftClosed: true,
    rightClosed: false,
    isTracking: true,
    now: 1000,
  });
  const thresholdFrame = updateBlinkEpisode(firstFrame.state, {
    leftClosed: true,
    rightClosed: false,
    isTracking: true,
    now: 1300,
  });
  assert.equal(thresholdFrame.wink, false);

  const sustainedFrame = updateBlinkEpisode(thresholdFrame.state, {
    leftClosed: true,
    rightClosed: false,
    isTracking: true,
    now: 1301,
  });
  assert.equal(sustainedFrame.wink, true);

  const heldFrame = updateBlinkEpisode(sustainedFrame.state, {
    leftClosed: true,
    rightClosed: false,
    isTracking: true,
    now: 1600,
  });
  assert.equal(heldFrame.wink, false);

  const reopened = updateBlinkEpisode(heldFrame.state, {
    leftClosed: false,
    rightClosed: false,
    isTracking: true,
    now: 1601,
  });
  const nextWink = updateBlinkEpisode(reopened.state, {
    leftClosed: false,
    rightClosed: true,
    isTracking: true,
    now: 2000,
  });
  const nextSustained = updateBlinkEpisode(nextWink.state, {
    leftClosed: false,
    rightClosed: true,
    isTracking: true,
    now: 2301,
  });
  assert.equal(nextSustained.wink, true);
});

test('blink episode resets on paused tracking or non-finite timestamps', () => {
  const closed = updateBlinkEpisode(createBlinkEpisodeState(), {
    leftClosed: true,
    rightClosed: true,
    isTracking: true,
    now: 1000,
  });
  const paused = updateBlinkEpisode(closed.state, {
    leftClosed: false,
    rightClosed: false,
    isTracking: false,
    now: 1200,
  });
  assert.equal(paused.symbol, undefined);
  assert.equal(paused.wink, false);
  assert.deepEqual(paused.state, createBlinkEpisodeState());

  const invalid = updateBlinkEpisode(closed.state, {
    leftClosed: true,
    rightClosed: true,
    isTracking: true,
    now: Number.NaN,
  });
  assert.equal(invalid.symbol, undefined);
  assert.equal(invalid.wink, false);
  assert.deepEqual(invalid.state, createBlinkEpisodeState());
});
