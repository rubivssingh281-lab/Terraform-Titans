import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * @param {unknown} value
 * @returns {number}
 */
export function validateSmokePort(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) {
    throw new Error('SMOKE_PORT must be an integer from 1 to 65535.');
  }

  const port = Number(value.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMOKE_PORT must be an integer from 1 to 65535.');
  }
  return port;
}

/**
 * @param {string} baseUrl
 * @param {() => string} getServerOutput
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   now?: () => number,
 *   delay?: (milliseconds: number) => Promise<void>,
 *   deadlineMs?: number,
 *   pollMs?: number,
 * }} [options]
 */
export async function waitForServer(baseUrl, getServerOutput = () => '', options = {}) {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new Error('baseUrl must be a non-empty HTTP(S) URL.');
  }
  try {
    const parsedUrl = new URL(baseUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol) || !parsedUrl.hostname) {
      throw new Error();
    }
  } catch {
    throw new Error('baseUrl must be a non-empty HTTP(S) URL.');
  }
  if (typeof getServerOutput !== 'function') {
    throw new Error('getServerOutput must be a function.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('options must be an object.');
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const delay = options.delay ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const deadlineMs = options.deadlineMs ?? 30000;
  const pollMs = options.pollMs ?? 250;
  if (typeof fetchImpl !== 'function' || typeof now !== 'function' || typeof delay !== 'function') {
    throw new Error('fetchImpl, now, and delay must be functions.');
  }
  if (!Number.isFinite(deadlineMs) || deadlineMs <= 0
    || !Number.isFinite(pollMs) || pollMs <= 0) {
    throw new Error('deadlineMs and pollMs must be positive finite numbers.');
  }
  const deadline = now() + deadlineMs;

  while (now() < deadline) {
    try {
      const response = await fetchImpl(`${baseUrl}/`);
      if (response.ok) return;
    } catch {
      // The server may still be starting.
    }
    await delay(pollMs);
  }
  throw new Error(`Server did not start within ${deadlineMs / 1000} seconds.\n${getServerOutput()}`);
}

export async function main() {
  const port = validateSmokePort(process.env.SMOKE_PORT ?? '4173');
  const baseUrl = `http://127.0.0.1:${port}`;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'echolytix-smoke-'));
  const databasePath = path.join(tempDir, 'echolytix.db');
  const server = spawn(process.execPath, ['dist/server.cjs'], {
    env: {
      ...process.env,
      DATABASE_PATH: databasePath,
      NODE_ENV: 'production',
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverOutput = '';
  server.stdout.on('data', (chunk) => { serverOutput += chunk; });
  server.stderr.on('data', (chunk) => { serverOutput += chunk; });

  try {
    await waitForServer(baseUrl, () => serverOutput);
    const smoke = spawn(process.execPath, ['scripts/smoke-test.mjs'], {
      env: { ...process.env, BASE_URL: baseUrl, EXPECT_PRODUCTION: '1' },
      stdio: 'inherit',
    });
    const result = await new Promise((resolve, reject) => {
      smoke.on('error', reject);
      smoke.on('exit', (code, signal) => resolve({ code, signal }));
    });
    if (result.signal || result.code !== 0) {
      throw new Error(`Smoke test exited with ${result.signal || result.code}.`);
    }
  } finally {
    server.kill('SIGTERM');
    if (server.exitCode === null && server.signalCode === null) {
      await new Promise((resolve) => server.once('exit', resolve));
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
