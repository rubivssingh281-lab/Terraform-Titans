import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRemotePairingUrl } from '../src/utils/remote-url.ts';

const baseLocation = {
  hostname: 'localhost',
  host: 'localhost:3000',
  protocol: 'http:',
  port: '3000',
  serverIp: '192.168.1.25',
  code: '012345',
};

test('local pairing links use the detected LAN address and preserve six-digit codes', () => {
  const url = new URL(buildRemotePairingUrl(baseLocation));
  assert.equal(url.origin, 'http://192.168.1.25:3000');
  assert.equal(url.searchParams.get('remote-sender'), 'true');
  assert.equal(url.searchParams.get('code'), '012345');
});

test('public and tunnel hosts use HTTPS while private network hosts keep their protocol', () => {
  assert.match(buildRemotePairingUrl({
    ...baseLocation,
    hostname: 'app.example.com',
    host: 'app.example.com',
    serverIp: '',
  }), /^https:\/\/app\.example\.com\//);

  assert.match(buildRemotePairingUrl({
    ...baseLocation,
    hostname: '192.168.1.5',
    host: '192.168.1.5:3000',
    serverIp: '',
  }), /^http:\/\/192\.168\.1\.5:3000\//);

  assert.match(buildRemotePairingUrl({
    ...baseLocation,
    hostname: 'localhost',
    host: 'demo.ngrok-free.app',
    serverIp: '',
  }), /^https:\/\/demo\.ngrok-free\.app\//);

  assert.match(buildRemotePairingUrl({
    ...baseLocation,
    hostname: 'localhost',
    host: 'demo.trycloudflare.com',
    serverIp: '',
  }), /^https:\/\/demo\.trycloudflare\.com\//);

  assert.match(buildRemotePairingUrl({
    ...baseLocation,
    hostname: '192.168.1.5',
    host: 'myngrok.local:3000',
    serverIp: '',
  }), /^http:\/\/myngrok\.local:3000\//);
});

test('pairing URL builder preserves bracketed IPv6 authorities', () => {
  assert.match(buildRemotePairingUrl({
    ...baseLocation,
    hostname: '::1',
    host: '[::1]:5173',
    serverIp: '',
    port: '5173',
  }), /^http:\/\/\[::1\]:5173\//);
});

test('pairing URL builder ignores malformed detected server IPs', () => {
  const url = new URL(buildRemotePairingUrl({
    ...baseLocation,
    serverIp: 'not-an-ip',
  }));
  assert.equal(url.origin, 'http://localhost:3000');
});

test('pairing URL builder rejects invalid codes and URL hosts', () => {
  assert.throws(() => buildRemotePairingUrl({ ...baseLocation, code: '12x456' }), /six-digit/);
  assert.throws(
    () => buildRemotePairingUrl({ ...baseLocation, host: ' bad host ', serverIp: '' }),
    TypeError,
  );
});
