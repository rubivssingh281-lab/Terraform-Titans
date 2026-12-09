import assert from 'node:assert/strict';
import test from 'node:test';
import { predictMorseTap } from '../src/utils/morse-tap.ts';

test('tap model classifies short and long presses and returns normalized probabilities', () => {
  const shortTap = predictMorseTap(100);
  const longTap = predictMorseTap(700);

  assert.equal(shortTap.class, 'DOT');
  assert.equal(longTap.class, 'DASH');
  for (const prediction of [shortTap, longTap]) {
    assert.equal(prediction.confidence, prediction.probabilities[prediction.class]);
    assert.ok(Math.abs(prediction.probabilities.DOT + prediction.probabilities.DASH - 1) < 1e-12);
  }
});

test('tap model clamps out-of-range durations to its trained interval', () => {
  assert.deepEqual(predictMorseTap(-100), predictMorseTap(0));
  assert.deepEqual(predictMorseTap(900), predictMorseTap(800));
});

test('tap model rejects non-finite durations', () => {
  assert.throws(() => predictMorseTap(Number.NaN), RangeError);
  assert.throws(() => predictMorseTap(Number.POSITIVE_INFINITY), RangeError);
});
