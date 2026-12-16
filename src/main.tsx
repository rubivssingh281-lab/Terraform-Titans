import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
// @ts-ignore: Allow side-effect CSS import without type declarations
import './index.css'
import App from './App';

export function normalizeApiBase(value: unknown): string | undefined {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new TypeError('VITE_API_URL must be a URL string.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(value);
  } catch {
    throw new TypeError('VITE_API_URL must be an absolute HTTP(S) URL.');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new TypeError('VITE_API_URL must use HTTP or HTTPS.');
  }

  return value.endsWith('/') ? value.slice(0, -1) : value;
}

export function rewriteApiUrl(input: string | URL, apiBase: string): string | URL {
  if (typeof input === 'string' && input.startsWith('/api/')) {
    return `${apiBase}${input}`;
  }
  return input;
}

// Patch fetch and EventSource to support custom API URL if VITE_API_URL is set
const apiBase = normalizeApiBase(import.meta.env?.VITE_API_URL);
if (apiBase && typeof window !== 'undefined') {
  const originalFetch = window.fetch;
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
    const rewrittenInput = typeof input === 'string' ? rewriteApiUrl(input, apiBase) : input;
    return originalFetch(rewrittenInput, init);
  };

  const originalEventSource = window.EventSource;
  window.EventSource = new Proxy(originalEventSource, {
    construct(target, args: [string | URL, EventSourceInit?]) {
      const [url, eventSourceInitDict] = args;
      return Reflect.construct(target, [rewriteApiUrl(url, apiBase), eventSourceInitDict]);
    },
  });
}

if (typeof document !== 'undefined') {
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error('Unable to mount the application: #root was not found.');
  }
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
