import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createRedirectsContent,
  resolveBackendUrl,
} from '../scripts/generate-redirects.js';

test('Netlify redirects proxy API requests to the configured backend before SPA fallback', () => {
  assert.equal(
    createRedirectsContent('https://api.example.com/'),
    '/api/*  https://api.example.com/api/:splat  200\n/*  /index.html  200\n',
  );
});

test('backend base paths and trailing slashes are preserved and normalized', () => {
  assert.equal(
    createRedirectsContent('https://api.example.com/service/v1///'),
    '/api/*  https://api.example.com/service/v1/api/:splat  200\n/*  /index.html  200\n',
  );
});

test('SPA-only redirects are allowed outside Netlify when no backend is configured', () => {
  assert.equal(
    createRedirectsContent(''),
    '/*  /index.html  200\n',
  );
});

test('Netlify builds fail clearly when the API backend is not configured', () => {
  assert.throws(
    () => createRedirectsContent('', { requireBackend: true }),
    /Netlify builds require BACKEND_URL/,
  );
});

test('backend URL configuration prefers BACKEND_URL and supports the existing Vite alias', () => {
  assert.equal(
    resolveBackendUrl({ BACKEND_URL: ' https://api.example.com ', VITE_API_URL: 'https://legacy.example.com' }),
    'https://api.example.com',
  );
  assert.equal(
    resolveBackendUrl({ BACKEND_URL: '', VITE_API_URL: 'https://legacy.example.com' }),
    'https://legacy.example.com',
  );
});

test('backend URLs reject unsupported protocols and embedded URL data', () => {
  for (const invalidUrl of [
    'not-a-url',
    'ftp://api.example.com',
    'https://user:password@api.example.com',
    'https://api.example.com?token=secret',
    'https://api.example.com#fragment',
  ]) {
    assert.throws(() => createRedirectsContent(invalidUrl), /Backend URL/);
  }
});
