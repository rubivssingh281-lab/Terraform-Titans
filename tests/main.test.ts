import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/src/main.tsx')) {
      if (specifier === './index.css') {
        return {url: 'data:text/javascript,', shortCircuit: true};
      }
      if (specifier === './App') {
        return {url: 'data:text/javascript,export%20default%20function%20App()%7B%7D', shortCircuit: true};
      }
    }
    return nextResolve(specifier, context);
  },
});

const {normalizeApiBase, rewriteApiUrl} = await import('../src/main');

test('normalizes a valid API base URL', () => {
  assert.equal(normalizeApiBase('https://api.example.test/'), 'https://api.example.test');
});

test('rejects invalid API base URLs', () => {
  assert.throws(() => normalizeApiBase('/api'), TypeError);
  assert.throws(() => normalizeApiBase('ftp://api.example.test'), TypeError);
});

test('rewrites only relative API URLs', () => {
  assert.equal(rewriteApiUrl('/api/status', 'https://api.example.test'), 'https://api.example.test/api/status');
  assert.equal(rewriteApiUrl('/assets/app.js', 'https://api.example.test'), '/assets/app.js');
});
