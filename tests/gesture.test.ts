import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyGesture, GESTURE_CLASSES, type Landmark } from '../src/utils/gesture.ts';

function makeBaseHand(): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  lm[0] = { x: 0, y: 0, z: 0 };       // wrist
  lm[2] = { x: -0.2, y: -0.2, z: 0 }; // thumb mcp
  lm[3] = { x: -0.25, y: -0.3, z: 0 };// thumb ip
  lm[4] = { x: -0.1, y: -0.2, z: 0 }; // thumb tip tucked
  lm[5] = { x: -0.2, y: -0.5, z: 0 }; // index mcp
  lm[6] = { x: -0.2, y: -0.7, z: 0 }; // index pip
  lm[8] = { x: -0.2, y: -0.4, z: 0 }; // index tip curled
  lm[9] = { x: 0, y: -0.5, z: 0 };    // middle mcp
  lm[10] = { x: 0, y: -0.7, z: 0 };   // middle pip
  lm[12] = { x: 0, y: -0.4, z: 0 };   // middle tip curled
  lm[13] = { x: 0.2, y: -0.5, z: 0 }; // ring mcp
  lm[14] = { x: 0.2, y: -0.7, z: 0 }; // ring pip
  lm[16] = { x: 0.2, y: -0.4, z: 0 }; // ring tip curled
  lm[17] = { x: 0.4, y: -0.5, z: 0 }; // pinky mcp
  lm[18] = { x: 0.4, y: -0.7, z: 0 }; // pinky pip
  lm[20] = { x: 0.4, y: -0.4, z: 0 }; // pinky tip curled
  return lm;
}

test('gesture classifier rejects missing, short, or non-finite landmarks', () => {
  for (const input of [null, undefined, [], makeBaseHand().slice(0, 20)]) {
    const result = classifyGesture(input);
    assert.equal(result.gesture, 'None');
    assert.equal(result.confidence, 0);
    assert.equal(result.extendedCount, 0);
  }

  const badCoord = makeBaseHand();
  badCoord[8] = { x: Number.NaN, y: -1, z: 0 };
  assert.equal(classifyGesture(badCoord).gesture, 'None');
});

test('gesture classifier recognizes open hand HELLO and closed fist YES', () => {
  const hello = makeBaseHand();
  hello[4] = { x: -0.8, y: -0.6, z: 0 };
  hello[8] = { x: -0.2, y: -1.1, z: 0 };
  hello[12] = { x: 0, y: -1.15, z: 0 };
  hello[16] = { x: 0.2, y: -1.1, z: 0 };
  hello[20] = { x: 0.45, y: -1.05, z: 0 };
  const helloPred = classifyGesture(hello);
  assert.equal(helloPred.gesture, 'HELLO');
  assert.equal(helloPred.extendedCount, 5);

  const fist = makeBaseHand();
  const fistPred = classifyGesture(fist);
  assert.equal(fistPred.gesture, 'YES');
  assert.equal(fistPred.extendedCount, 0);
});

test('gesture classifier distinguishes GOOD (thumb up) and BAD (thumb down)', () => {
  const good = makeBaseHand();
  good[4] = { x: -0.6, y: -0.8, z: 0 };
  assert.equal(classifyGesture(good).gesture, 'GOOD');

  const bad = makeBaseHand();
  bad[4] = { x: -0.6, y: 0.6, z: 0 };
  assert.equal(classifyGesture(bad).gesture, 'BAD');
  assert.equal(GESTURE_CLASSES.length, 16);
});
