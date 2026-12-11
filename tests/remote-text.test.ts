import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getRemoteText,
  initialRemoteTextState,
  remoteTextReducer,
} from '../src/utils/remote-text.ts';

test('remote reducer accumulates characters, committed words, and phrases', () => {
  let state = remoteTextReducer(initialRemoteTextState, { type: 'char', value: 'H' });
  state = remoteTextReducer(state, { type: 'char', value: 'I' });
  state = remoteTextReducer(state, { type: 'word', value: 'THERE' });
  state = remoteTextReducer(state, { type: 'phrase', value: 'HOW ARE YOU' });

  assert.equal(getRemoteText(state), 'HI THERE HOW ARE YOU');
});

test('space commits an in-progress word without introducing leading spaces', () => {
  let state = remoteTextReducer(initialRemoteTextState, { type: 'char', value: 'A' });
  state = remoteTextReducer(state, { type: 'char', value: ' ' });
  state = remoteTextReducer(state, { type: 'char', value: 'B' });
  assert.equal(state.accumulatedText, 'A');
  assert.equal(getRemoteText(state), 'A B');

  const empty = remoteTextReducer(initialRemoteTextState, { type: 'char', value: ' ' });
  assert.equal(getRemoteText(empty), '');
});

test('backspace removes Unicode code points and clear resets all buffers', () => {
  let state = remoteTextReducer(initialRemoteTextState, { type: 'char', value: 'A' });
  state = remoteTextReducer(state, { type: 'char', value: '🙂' });
  state = remoteTextReducer(state, { type: 'backspace' });
  assert.equal(state.spelledWord, 'A');

  state = remoteTextReducer(state, { type: 'morse', value: '· —' });
  assert.deepEqual(remoteTextReducer(state, { type: 'clear' }), initialRemoteTextState);
});

test('backspace falls through from the current word to accumulated text', () => {
  let state = remoteTextReducer(initialRemoteTextState, { type: 'word', value: 'OK' });
  state = remoteTextReducer(state, { type: 'backspace' });
  assert.equal(getRemoteText(state), 'O');
});
