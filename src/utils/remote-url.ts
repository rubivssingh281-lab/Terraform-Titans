import { isValidIpv4 } from './remote-session.ts';

export interface RemotePairingLocation {
  hostname: string;
  host: string;
  protocol: string;
  port: string;
  serverIp: string;
  code: string;
}

function isLoopback(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === 'localhost' || normalized === '::1' || normalized === '127.0.0.1';
}

function isPrivateIpv4(hostname: string): boolean {
  if (!isValidIpv4(hostname)) {
    return false;
  }
  const parts = hostname.split('.').map(Number);

  return parts[0] === 10
    || parts[0] === 127
    || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    || (parts[0] === 192 && parts[1] === 168);
}

const TUNNEL_HOST_SUFFIXES = [
  '.ngrok.io',
  '.ngrok-free.app',
  '.ngrok-free.dev',
  '.ngrok.app',
  '.trycloudflare.com',
  '.loca.lt',
];

function isTunnelHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return TUNNEL_HOST_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export function buildRemotePairingUrl(location: RemotePairingLocation): string {
  if (!/^\d{6}$/.test(location.code)) {
    throw new TypeError('Pairing links require a valid six-digit session code.');
  }

  const hostname = location.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopbackHost = isLoopback(hostname);
  const validServerIp = location.serverIp && isValidIpv4(location.serverIp) ? location.serverIp : '';
  const resolvedHost = isLoopbackHost && validServerIp
    ? `${validServerIp}:${location.port || '3000'}`
    : location.host;
  if (!resolvedHost || /[\s/?#@]/.test(resolvedHost)) {
    throw new TypeError('Pairing links require a valid host authority.');
  }
  const url = new URL(`${location.protocol}//${resolvedHost}/`);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('Pairing links require a host without credentials or URL components.');
  }
  const localAddress = isLoopbackHost || isPrivateIpv4(hostname);
  if (!localAddress || isTunnelHost(url.hostname)) {
    url.protocol = 'https:';
  }
  url.searchParams.set('remote-sender', 'true');
  url.searchParams.set('code', location.code);
  return url.toString();
}
