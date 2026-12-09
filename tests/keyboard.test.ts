import assert from 'node:assert/strict';
import test from 'node:test';
import { isKeyboardTargetInteractive } from '../src/utils/keyboard.ts';

function targetThatMatches(selector: string | null) {
  return {
    closest: (candidate: string) => candidate.split(',').includes(selector ?? '') ? {} : null,
  } as unknown as EventTarget;
}

test('switch key is not captured from interactive controls', () => {
  for (const selector of [
    'input',
    'textarea',
    'select',
    'button',
    'a[href]',
    '[role="button"]',
    '[role="menuitem"]',
    '[contenteditable]:not([contenteditable="false"])',
  ]) {
    assert.equal(isKeyboardTargetInteractive(targetThatMatches(selector)), true, selector);
  }
});

test('switch key remains available from non-interactive page areas', () => {
  assert.equal(isKeyboardTargetInteractive(targetThatMatches(null)), false);
  assert.equal(isKeyboardTargetInteractive(null), false);
});
