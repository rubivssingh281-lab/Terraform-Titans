import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MORSE_CODE_MAP,
  REVERSE_MORSE_MAP,
  translateMorseSymbolToChar,
  translateTextToMorse,
} from '../src/utils/morse.ts';

test('blink and tap Morse share one complete, reversible alphabet', () => {
  assert.ok(Object.keys(MORSE_CODE_MAP).includes('!'));
  assert.ok(Object.keys(MORSE_CODE_MAP).includes(' '));
  assert.equal(Object.keys(REVERSE_MORSE_MAP).length, Object.keys(MORSE_CODE_MAP).length);

  for (const [character, code] of Object.entries(MORSE_CODE_MAP)) {
    assert.equal(REVERSE_MORSE_MAP[code], character);
  }
});

test('single-symbol decoder accepts dots, dashes, and their display glyphs', () => {
  assert.equal(translateMorseSymbolToChar('.-'), 'A');
  assert.equal(translateMorseSymbolToChar('·—'), 'A');
  assert.equal(translateMorseSymbolToChar('...'), 'S');
  assert.equal(translateMorseSymbolToChar('not Morse'), '?');
});

test('text encoder converts supported letters, numbers, and punctuation', () => {
  assert.equal(translateTextToMorse('SOS 2!'), '··· ——— ··· / ··——— —·—·——');
});
