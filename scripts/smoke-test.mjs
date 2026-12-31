// End-to-end API smoke test for EcholytiX.
// Usage: start the server, then run
//   BASE_URL=http://localhost:3000 node scripts/smoke-test.mjs
// Set EXPECT_PRODUCTION=1 when testing a production server (asserts the reset
// OTP is not leaked in API responses). Exits non-zero if any check fails.
import { pathToFileURL } from 'node:url';

/**
 * @param {unknown} value
 * @returns {string}
 */
export function validateSmokeBaseUrl(value) {
  const message = 'BASE_URL must be an absolute HTTP(S) URL without credentials, query, or fragment.';
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(message);
  }

  const baseUrl = value.trim();
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error(message);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)
    || !parsed.hostname
    || parsed.username
    || parsed.password
    || parsed.search
    || parsed.hash) {
    throw new Error(message);
  }
  return baseUrl.replace(/\/+$/, '');
}

const BASE = validateSmokeBaseUrl(process.env.BASE_URL ?? 'http://localhost:3000');
const EXPECT_PRODUCTION = process.env.EXPECT_PRODUCTION === '1';
const results = [];
const pendingReads = new WeakMap();

/**
 * @param {unknown} condition
 * @param {string} message
 */
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * @param {string} name
 * @param {() => Promise<void>} fn
 */
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.log(`FAIL  ${name}  ->  ${err.message}`);
  }
}

/**
 * @param {string} method
 * @param {string} route
 * @param {unknown} [body]
 * @param {string} [token]
 */
async function api(method, route, body, token) {
  const res = await fetch(BASE + route, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const unique = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const PASSWORD = 'Passw0rd123';

async function registerAndLogin(label) {
  const email = `smoke_${label}_${unique()}@test.com`;
  const reg = await api('POST', '/api/auth/register', { email, password: PASSWORD, name: `Smoke ${label}` });
  assert(reg.status === 201, `register ${label}: HTTP ${reg.status}`);
  const login = await api('POST', '/api/auth/login', { email, password: PASSWORD });
  assert(login.status === 200 && login.data.sessionToken, `login ${label}: HTTP ${login.status}`);
  return { email, id: reg.data.id, token: login.data.sessionToken };
}

/**
 * @param {{ read: () => Promise<{ done: boolean, value?: Uint8Array }> }} reader
 * @param {(buffer: string) => boolean} predicate
 * @param {number} timeoutMs
 * @returns {Promise<string>}
 */
export async function readUntil(reader, predicate, timeoutMs) {
  if (!reader || typeof reader.read !== 'function') {
    throw new TypeError('reader must provide a read() method.');
  }
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('timeoutMs must be a positive finite number.');
  }
  const decoder = new TextDecoder();
  let buffer = '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let pendingRead = pendingReads.get(reader);
    if (!pendingRead) {
      pendingRead = reader.read();
      pendingReads.set(reader, pendingRead);
    }
    let timeoutId;
    const timeout = new Promise((resolve) => {
      timeoutId = setTimeout(() => resolve({ timeout: true }), deadline - Date.now());
    });
    let chunk;
    try {
      chunk = await Promise.race([pendingRead, timeout]);
    } finally {
      clearTimeout(timeoutId);
    }
    if (chunk.timeout) break;
    pendingReads.delete(reader);
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    if (predicate(buffer)) return buffer;
  }
  return buffer;
}

async function main() {
  console.log(`EcholytiX smoke test against ${BASE}${EXPECT_PRODUCTION ? ' (production)' : ''}\n`);

  await check('GET /api/health reports service readiness', async () => {
    const r = await api('GET', '/api/health');
    assert(r.status === 200, `HTTP ${r.status}`);
    assert(r.data.status === 'ok', 'health status should be ok');
    assert(r.data.database === 'connected', 'database should report connected');
  });

  // ---------- Frontend & static assets ----------
  await check('frontend: GET / serves the app shell', async () => {
    const res = await fetch(BASE + '/');
    const html = await res.text();
    assert(res.status === 200, `HTTP ${res.status}`);
    assert(html.includes('id="root"'), 'index.html root element missing');
  });

  await check('frontend: SPA deep link falls back to index.html', async () => {
    const res = await fetch(BASE + '/some/deep/link');
    const html = await res.text();
    assert(res.status === 200 && html.includes('id="root"'), `HTTP ${res.status}`);
  });

  for (const asset of ['/models/face_landmarker.task', '/models/hand_landmarker.task', '/wasm/vision_bundle.mjs']) {
    await check(`static: ${asset} is served`, async () => {
      const res = await fetch(BASE + asset);
      await res.arrayBuffer();
      assert(res.status === 200, `HTTP ${res.status}`);
    });
  }

  const contentUser = await registerAndLogin('content');

  // ---------- Public content APIs ----------
  await check('GET /api/quick-phrases', async () => {
    const r = await api('GET', '/api/quick-phrases');
    assert(r.status === 200 && Array.isArray(r.data), `HTTP ${r.status}`);
  });

  await check('POST + DELETE /api/quick-phrases', async () => {
    const bad = await api('POST', '/api/quick-phrases', { label: '<b></b>', morse: '·' }, contentUser.token);
    assert(bad.status === 400, `html-only label should 400, got ${bad.status}`);
    const created = await api('POST', '/api/quick-phrases', { label: `Smoke ${unique()}`, morse: '... --- ...', category: 'Test' }, contentUser.token);
    assert(created.status === 201 && created.data.id, `create HTTP ${created.status}`);
    const del = await api('DELETE', `/api/quick-phrases/${created.data.id}`, null, contentUser.token);
    assert(del.status === 200, `delete HTTP ${del.status}`);
    const missingDel = await api('DELETE', `/api/quick-phrases/${created.data.id}`, null, contentUser.token);
    assert(missingDel.status === 404, `second delete should 404, got ${missingDel.status}`);
  });

  await check('GET /api/categories', async () => {
    const r = await api('GET', '/api/categories');
    assert(r.status === 200 && Array.isArray(r.data), `HTTP ${r.status}`);
  });

  await check('POST /api/categories + add phrase to category', async () => {
    const catName = `Smoke ${unique()}`;
    const cat = await api('POST', '/api/categories', { name: catName }, contentUser.token);
    assert(cat.status === 201 && cat.data.id, `category HTTP ${cat.status}`);
    const dup = await api('POST', '/api/categories', { name: catName }, contentUser.token);
    assert(dup.status === 409, `duplicate category should 409, got ${dup.status}`);
    const phrase = await api('POST', `/api/categories/${cat.data.id}/phrases`, { text: 'Smoke phrase' }, contentUser.token);
    assert(phrase.status === 201, `phrase HTTP ${phrase.status}`);
    const missing = await api('POST', '/api/categories/999999/phrases', { text: 'Orphan' }, contentUser.token);
    assert(missing.status === 404, `missing category should 404, got ${missing.status}`);
    const badId = await api('POST', `/api/categories/${cat.data.id}abc/phrases`, { text: 'Bad ID' }, contentUser.token);
    assert(badId.status === 400, `malformed category ID should 400, got ${badId.status}`);
  });

  await check('GET /api/settings', async () => {
    const r = await api('GET', '/api/settings');
    assert(r.status === 200, `HTTP ${r.status}`);
  });

  await check('POST /api/support (valid)', async () => {
    const r = await api('POST', '/api/support', { name: 'Smoke', email: 'smoke@test.com', message: 'hello' });
    assert(r.status === 201, `HTTP ${r.status}`);
  });

  await check('POST /api/support rejects invalid email', async () => {
    const r = await api('POST', '/api/support', { name: 'Smoke', email: 'not-an-email', message: 'hello' });
    assert(r.status === 400, `expected 400, got ${r.status}`);
  });

  await check('POST /api/ai/complete (local model fallback)', async () => {
    const r = await api('POST', '/api/ai/complete', { text: 'i need', mode: 'blink' });
    assert(r.status === 200, `HTTP ${r.status}`);
    assert(typeof r.data.expanded === 'string' && Array.isArray(r.data.suggestions), 'bad response shape');
    const empty = await api('POST', '/api/ai/complete', { text: '   ', mode: 'blink' });
    assert(empty.status === 400, `whitespace input should 400, got ${empty.status}`);
  });

  // ---------- Emergency SOS ----------
  await check('GET /api/emergency/sos requires a token', async () => {
    const r = await api('GET', '/api/emergency/sos?limit=20');
    assert(r.status === 401, `expected 401, got ${r.status}`);
  });

  await check('POST /api/emergency/sos stores the alert', async () => {
    const message = `Smoke SOS ${unique()}`;
    const r = await api('POST', '/api/emergency/sos', { message, latitude: 0, longitude: 0 }, contentUser.token);
    assert(r.status === 201 && r.data.success === true && r.data.id, `HTTP ${r.status}`);
    const list = await api('GET', '/api/emergency/sos?limit=20', null, contentUser.token);
    assert(list.status === 200 && list.data.some((a) => a.message === message), 'alert not found in list');

    const ack = await api('PATCH', `/api/emergency/sos/${r.data.id}/acknowledge`, null, contentUser.token);
    assert(ack.status === 200 && ack.data.status === 'ACKNOWLEDGED', `ack HTTP ${ack.status}`);
    const ackedList = await api('GET', '/api/emergency/sos?status=ACKNOWLEDGED&limit=20', null, contentUser.token);
    assert(ackedList.status === 200 && ackedList.data.some((a) => a.id === r.data.id), 'acknowledged alert not returned by status filter');
    const missingAck = await api('PATCH', '/api/emergency/sos/999999/acknowledge', null, contentUser.token);
    assert(missingAck.status === 404, `missing ack should 404, got ${missingAck.status}`);

    const htmlOnly = await api('POST', '/api/emergency/sos', { message: '<b></b>', latitude: 0, longitude: 0 }, contentUser.token);
    assert(htmlOnly.status === 201 && htmlOnly.data.id, `html-only SOS HTTP ${htmlOnly.status}`);
    const afterHtml = await api('GET', '/api/emergency/sos?limit=20', null, contentUser.token);
    const fallbackAlert = afterHtml.data.find((a) => a.id === htmlOnly.data.id);
    assert(fallbackAlert?.message === 'SOS Assistance Required', `expected fallback SOS message, got ${fallbackAlert?.message}`);
  });

  await check('POST /api/emergency/sos deduplicates via Idempotency-Key', async () => {
    const idemKey = `idem_${unique()}`;
    const res1 = await fetch(BASE + '/api/emergency/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
      body: JSON.stringify({ message: 'Idempotent SOS', latitude: 0, longitude: 0 }),
    });
    const data1 = await res1.json();
    const res2 = await fetch(BASE + '/api/emergency/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
      body: JSON.stringify({ message: 'Idempotent SOS', latitude: 0, longitude: 0 }),
    });
    const data2 = await res2.json();
    assert(res1.status === 201 && res2.status === 200 && data1.id === data2.id, 'idempotent SOS replay should return same alert ID');
  });

  await check('POST /api/emergency/sos rejects out-of-bounds coordinates', async () => {
    const r = await api('POST', '/api/emergency/sos', { message: 'Bad coords', latitude: 999, longitude: 0 });
    assert(r.status === 400, `expected 400, got ${r.status}`);
  });

  // ---------- Remote session (pairing + SSE) ----------
  await check('GET /api/remote/session/info', async () => {
    const r = await api('GET', '/api/remote/session/info');
    assert(r.status === 200 && Array.isArray(r.data.ips), `HTTP ${r.status}`);
  });

  await check('remote session: create -> validate -> SSE receives event', async () => {
    const created = await api('POST', '/api/remote/session/create', {});
    assert(created.status === 200 && /^\d{6}$/.test(created.data.code), `create HTTP ${created.status}`);
    const code = created.data.code;

    const valid = await api('GET', `/api/remote/session/validate?code=${code}`);
    assert(valid.status === 200 && valid.data.success === true, `validate HTTP ${valid.status}`);

    const invalid = await api('GET', '/api/remote/session/validate?code=000000');
    assert(invalid.status === 404, `invalid code should 404, got ${invalid.status}`);

    const malformed = await api('GET', '/api/remote/session/validate?code=bad');
    assert(malformed.status === 400, `malformed code should 400, got ${malformed.status}`);

    const controller = new AbortController();
    const stream = await fetch(`${BASE}/api/remote/session/stream?code=${code}`, { signal: controller.signal });
    assert(stream.status === 200, `stream HTTP ${stream.status}`);
    const reader = stream.body.getReader();
    await readUntil(reader, (b) => b.includes('"type":"status"'), 5000);

    const connected = await api('POST', '/api/remote/session/send', { code, type: 'connected', value: true });
    assert(connected.status === 200, `connect event HTTP ${connected.status}`);
    const connectEvent = await readUntil(reader, (b) => b.includes('"type":"connected","value":true'), 5000);
    assert(connectEvent.includes('"type":"connected","value":true'), 'connected event was not received on the stream');

    const badEvent = await api('POST', '/api/remote/session/send', { code, type: 'invalid_event_type', value: 'x' });
    assert(badEvent.status === 400, `unsupported event type should 400, got ${badEvent.status}`);
    const malformedEvent = await api('POST', '/api/remote/session/send', { code, type: 'beep', value: { freq: 999999 } });
    assert(malformedEvent.status === 400, `invalid beep payload should 400, got ${malformedEvent.status}`);

    const sent = await api('POST', '/api/remote/session/send', { code, type: 'char', value: 'Z' });
    assert(sent.status === 200, `send HTTP ${sent.status}`);
    const got = await readUntil(reader, (b) => b.includes('"value":"Z"'), 5000);
    const heartbeat = await api('POST', '/api/remote/session/send', { code, type: 'heartbeat', value: true });
    assert(heartbeat.status === 200, `heartbeat HTTP ${heartbeat.status}`);
    const activeStatus = await api('GET', `/api/remote/session/validate?code=${code}`);
    assert(activeStatus.data.deviceConnected === true, 'heartbeat should preserve active connection status');
    const disconnected = await api('POST', '/api/remote/session/send', { code, type: 'connected', value: false });
    assert(disconnected.status === 200, `disconnect event HTTP ${disconnected.status}`);
    const status = await api('GET', `/api/remote/session/validate?code=${code}`);
    controller.abort();
    assert(got.includes('"value":"Z"'), 'sent event was not received on the stream');
    assert(status.data.deviceConnected === false, 'disconnect event should clear connected status');
  });

  // ---------- Authentication ----------
  let userA;
  let userB;

  await check('auth: register + login (user A)', async () => {
    userA = await registerAndLogin('a');
  });

  await check('auth: register + login (user B)', async () => {
    userB = await registerAndLogin('b');
  });

  await check('auth: register never returns the password hash', async () => {
    const email = `smoke_pw_${unique()}@test.com`;
    const r = await api('POST', '/api/auth/register', { email, password: PASSWORD, name: 'Smoke PW' });
    assert(r.status === 201, `HTTP ${r.status}`);
    assert(r.data.password === undefined, 'password field leaked in response');
  });

  await check('auth: duplicate email -> 409', async () => {
    const r = await api('POST', '/api/auth/register', { email: userA.email, password: PASSWORD, name: 'Dup' });
    assert(r.status === 409, `expected 409, got ${r.status}`);
    const rUpper = await api('POST', '/api/auth/register', { email: userA.email.toUpperCase(), password: PASSWORD, name: 'DupUpper' });
    assert(rUpper.status === 409, `case-insensitive duplicate should 409, got ${rUpper.status}`);
  });

  await check('auth: login is case-insensitive on email', async () => {
    const r = await api('POST', '/api/auth/login', { email: userA.email.toUpperCase(), password: PASSWORD });
    assert(r.status === 200 && r.data.sessionToken, `expected 200, got ${r.status}`);
  });

  await check('auth: weak password -> 400', async () => {
    const r = await api('POST', '/api/auth/register', { email: `weak_${unique()}@test.com`, password: 'short', name: 'Weak' });
    assert(r.status === 400, `expected 400, got ${r.status}`);
  });

  await check('auth: wrong password -> 401', async () => {
    const r = await api('POST', '/api/auth/login', { email: userA.email, password: 'wrongpass123' });
    assert(r.status === 401, `expected 401, got ${r.status}`);
  });

  await check('auth: GET /api/auth/me with token', async () => {
    const r = await api('GET', '/api/auth/me', null, userA.token);
    assert(r.status === 200 && r.data.email === userA.email, `HTTP ${r.status}`);
  });

  await check('auth: GET /api/auth/me without token -> 401', async () => {
    const r = await api('GET', '/api/auth/me');
    assert(r.status === 401, `expected 401, got ${r.status}`);
  });

  await check('auth: GET /api/auth/me with bogus token -> 401', async () => {
    const r = await api('GET', '/api/auth/me', null, 'not-a-real-token');
    assert(r.status === 401, `expected 401, got ${r.status}`);
  });

  await check('auth: profile update saves own profile', async () => {
    const r = await api('POST', '/api/auth/profile', { id: userA.id, name: 'Smoke A Updated', age: 30, tts_speed: 99 }, userA.token);
    assert(r.status === 200 && r.data.name === 'Smoke A Updated', `HTTP ${r.status}`);
    assert(r.data.tts_speed === 2.0, `tts_speed should clamp to 2.0, got ${r.data.tts_speed}`);
    assert(r.data.password === undefined, 'password field leaked in response');
  });

  await check('auth: profile update cannot modify another patient (IDOR)', async () => {
    await api('POST', '/api/auth/profile', { id: userB.id, name: 'HIJACKED' }, userA.token);
    const me = await api('GET', '/api/auth/me', null, userB.token);
    assert(me.status === 200, `HTTP ${me.status}`);
    assert(me.data.name !== 'HIJACKED', "user A was able to overwrite user B's profile");
  });

  await check('auth: PUT /api/settings requires a token', async () => {
    const r = await api('PUT', '/api/settings', { key: 'smoke_key', value: '1' });
    assert(r.status === 401, `expected 401, got ${r.status}`);
  });

  await check('auth: PUT /api/settings with token', async () => {
    const r = await api('PUT', '/api/settings', { key: 'smoke_key', value: '1' }, userA.token);
    assert(r.status === 200, `HTTP ${r.status}`);
  });

  // ---------- Phrase history (must be private per patient) ----------
  await check('phrases: POST requires a token', async () => {
    const r = await api('POST', '/api/phrases', { text: 'x', mode: 'TTS' });
    assert(r.status === 401, `expected 401, got ${r.status}`);
  });

  await check('phrases: save + list own history', async () => {
    const text = `"Smoke A phrase ${unique()}"`;
    const saved = await api('POST', '/api/phrases', { text, mode: 'TTS' }, userA.token);
    assert(saved.status === 201, `save HTTP ${saved.status}`);
    const list = await api('GET', '/api/phrases', null, userA.token);
    assert(list.status === 200 && list.data.some((p) => p.text === text), 'saved phrase not in own history');
    const filtered = await api('GET', `/api/phrases?mode=TTS&q=${encodeURIComponent('Smoke A phrase')}`, null, userA.token);
    assert(filtered.status === 200 && filtered.data.some((p) => p.text === text), 'filtered phrase query missed saved phrase');
    const batch = await api('POST', '/api/phrases/batch', { phrases: [{ text: '=SUM(1,2)', mode: 'TTS' }, { text: 'Batch ok', mode: 'Blink' }] }, userA.token);
    assert(batch.status === 201 && batch.data.count === 2, `batch HTTP ${batch.status}`);
    const csvRes = await fetch(BASE + '/api/phrases/export?format=csv', { headers: { Authorization: `Bearer ${userA.token}` } });
    const csvBody = await csvRes.text();
    assert(csvRes.status === 200 && csvBody.includes("'=SUM(1,2)"), 'CSV export should neutralize formula injection');
  });

  await check('phrases: rapid saves do not collide', async () => {
    const saves = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => api('POST', '/api/phrases', { text: `"burst ${n}"`, mode: 'TTS' }, userA.token))
    );
    assert(saves.every((s) => s.status === 201), `statuses: ${saves.map((s) => s.status).join(',')}`);
  });

  await check("phrases: one patient cannot see another's history", async () => {
    const secret = `"Private A ${unique()}"`;
    await api('POST', '/api/phrases', { text: secret, mode: 'TTS' }, userA.token);
    const listB = await api('GET', '/api/phrases', null, userB.token);
    const leaked = Array.isArray(listB.data) && listB.data.some((p) => p.text === secret);
    assert(!leaked, "user B can read user A's phrase history");
  });

  await check("phrases: one patient cannot clear another's history", async () => {
    const keep = `"Keep A ${unique()}"`;
    const saved = await api('POST', '/api/phrases', { text: keep, mode: 'TTS' }, userA.token);
    const delByB = await api('DELETE', `/api/phrases/${saved.data.id}`, null, userB.token);
    assert(delByB.status === 404, `cross-tenant phrase delete should 404, got ${delByB.status}`);
    await api('DELETE', '/api/phrases', null, userB.token);
    const listA = await api('GET', '/api/phrases', null, userA.token);
    assert(Array.isArray(listA.data) && listA.data.some((p) => p.text === keep), "user B wiped user A's history");
  });

  await check('sos: isolates alerts per patient and ignores unauthenticated patientId spoofing', async () => {
    const privateMsg = `Private SOS A ${unique()}`;
    const created = await api('POST', '/api/emergency/sos', { message: privateMsg, latitude: 0, longitude: 0 }, userA.token);
    assert(created.status === 201 && created.data.id, `create SOS HTTP ${created.status}`);

    const listB = await api('GET', '/api/emergency/sos?limit=50', null, userB.token);
    assert(listB.status === 200 && !listB.data.some((a) => a.id === created.data.id), 'user B can see user A SOS alert');

    const ackB = await api('PATCH', `/api/emergency/sos/${created.data.id}/acknowledge`, null, userB.token);
    assert(ackB.status === 404, `user B should not acknowledge user A SOS alert, got ${ackB.status}`);

    const spoofMsg = `Spoofed SOS ${unique()}`;
    const spoofed = await api('POST', '/api/emergency/sos', { patientId: userA.id, message: spoofMsg, latitude: 0, longitude: 0 });
    assert(spoofed.status === 201, `anon SOS HTTP ${spoofed.status}`);
    const listA = await api('GET', '/api/emergency/sos?limit=50', null, userA.token);
    assert(listA.status === 200 && !listA.data.some((a) => a.message === spoofMsg), 'unauthenticated SOS spoofed user A patientId');
  });

  // ---------- Password reset ----------
  await check('reset: forgot-password responds for a known email', async () => {
    const r = await api('POST', '/api/auth/forgot-password', { email: userB.email });
    assert(r.status === 200 && r.data.success === true, `HTTP ${r.status}`);
    if (EXPECT_PRODUCTION) {
      assert(r.data.devOtp === undefined, 'reset OTP is leaked in the API response in production');
    }
  });

  await check('reset: wrong OTP is rejected', async () => {
    const r = await api('POST', '/api/auth/reset-password', { email: userB.email, otp: '000000', newPassword: 'NewPassw0rd1' });
    assert(r.status === 400, `expected 400, got ${r.status}`);
  });

  if (!EXPECT_PRODUCTION) {
    await check('reset: full OTP flow (dev) -> login with new password', async () => {
      const f = await api('POST', '/api/auth/forgot-password', { email: userB.email });
      assert(f.data.devOtp, 'devOtp missing in development');
      const r = await api('POST', '/api/auth/reset-password', { email: userB.email, otp: f.data.devOtp, newPassword: 'NewPassw0rd1' });
      assert(r.status === 200, `reset HTTP ${r.status}`);
      const login = await api('POST', '/api/auth/login', { email: userB.email, password: 'NewPassw0rd1' });
      assert(login.status === 200, `login with new password HTTP ${login.status}`);
    });
  }

  // ---------- Account summary, password change & logout ----------
  await check('auth: GET /api/auth/summary returns activity counts', async () => {
    const r = await api('GET', '/api/auth/summary', null, userA.token);
    assert(r.status === 200 && typeof r.data.totalPhrases === 'number' && r.data.byMode, `HTTP ${r.status}`);
  });

  await check('auth: change-password rejects wrong current password and updates on valid', async () => {
    const bad = await api('POST', '/api/auth/change-password', { currentPassword: 'WrongPassword1', newPassword: 'ChangedPass1' }, userA.token);
    assert(bad.status === 401, `expected 401, got ${bad.status}`);
    const ok = await api('POST', '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'ChangedPass1' }, userA.token);
    assert(ok.status === 200 && ok.data.sessionToken, `change-password HTTP ${ok.status}`);
    const oldMe = await api('GET', '/api/auth/me', null, userA.token);
    assert(oldMe.status === 401, `old token should be revoked after password change, got ${oldMe.status}`);
    userA.token = ok.data.sessionToken;
  });

  await check('auth: logout-all invalidates the session', async () => {
    const out = await api('POST', '/api/auth/logout-all', null, userA.token);
    assert(out.status === 200, `logout-all HTTP ${out.status}`);
    const me = await api('GET', '/api/auth/me', null, userA.token);
    assert(me.status === 401, `token still valid after logout-all (HTTP ${me.status})`);
  });

  await check('auth: DELETE /api/auth/account deletes user and cascades sessions', async () => {
    const delUser = await registerAndLogin('delete_me');
    const bad = await api('DELETE', '/api/auth/account', { password: 'WrongPassword1' }, delUser.token);
    assert(bad.status === 401, `expected 401 for wrong password, got ${bad.status}`);
    const ok = await api('DELETE', '/api/auth/account', { password: PASSWORD }, delUser.token);
    assert(ok.status === 200 && ok.data.success === true, `delete account HTTP ${ok.status}`);
    const me = await api('GET', '/api/auth/me', null, delUser.token);
    assert(me.status === 401, `deleted account token should 401, got ${me.status}`);
  });

  // ---------- Summary ----------
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) {
    console.log('\nFailures:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.error}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Smoke test crashed:', err);
    process.exit(1);
  });
}
