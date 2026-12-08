import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const scriptDirectory = path.dirname(scriptPath);
const distDirectory = path.resolve(scriptDirectory, '../dist');

export function resolveBackendUrl(environment = process.env) {
  return (environment.BACKEND_URL || environment.VITE_API_URL || '').trim();
}

function normalizeBackendUrl(backendUrl) {
  if (!backendUrl) return '';

  let parsedUrl;
  try {
    parsedUrl = new URL(backendUrl);
  } catch {
    throw new Error('Backend URL must be an absolute HTTP or HTTPS URL.');
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('Backend URL protocol must be HTTP or HTTPS.');
  }
  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('Backend URL must not contain credentials, a query, or a fragment.');
  }

  const basePath = parsedUrl.pathname.replace(/\/+$/, '');
  return `${parsedUrl.origin}${basePath}`;
}

export function createRedirectsContent(backendUrl, { requireBackend = false } = {}) {
  const normalizedBackendUrl = normalizeBackendUrl(backendUrl);
  if (requireBackend && !normalizedBackendUrl) {
    throw new Error(
      'Netlify builds require BACKEND_URL (or VITE_API_URL) to point to the deployed API service.',
    );
  }

  let redirects = '';
  if (normalizedBackendUrl) {
    redirects += `/api/*  ${normalizedBackendUrl}/api/:splat  200\n`;
  }
  redirects += '/*  /index.html  200\n';
  return redirects;
}

export function generateRedirects(environment = process.env) {
  const backendUrl = resolveBackendUrl(environment);
  const requireBackend = String(environment.NETLIFY).toLowerCase() === 'true';
  const redirects = createRedirectsContent(backendUrl, { requireBackend });

  fs.mkdirSync(distDirectory, { recursive: true });
  const redirectsPath = path.join(distDirectory, '_redirects');
  fs.writeFileSync(redirectsPath, redirects);
  console.log(`Generated _redirects file successfully at ${redirectsPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  generateRedirects();
}
