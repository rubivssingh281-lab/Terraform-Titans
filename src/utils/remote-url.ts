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
  const parts = hostname.split('.').map(Number);
  if (
    parts.length !== 4
    || parts.some((part, index) => !/^\d{1,3}$/.test(hostname.split('.')[index]) || part > 255)
  ) {
    return false;
  }

  return parts[0] === 10
    || parts[0] === 127
    || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    || (parts[0] === 192 && parts[1] === 168);
}

export function buildRemotePairingUrl(location: RemotePairingLocation): string {
  if (!/^\d{6}$/.test(location.code)) {
    throw new TypeError('Pairing links require a valid six-digit session code.');
  }

  const hostname = location.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopbackHost = isLoopback(hostname);
  const resolvedHost = isLoopbackHost && location.serverIp
    ? `${location.serverIp}:${location.port || '3000'}`
    : location.host;
  if (!resolvedHost || /[\s/?#@]/.test(resolvedHost)) {
    throw new TypeError('Pairing links require a valid host authority.');
  }
  const localAddress = isLoopbackHost || isPrivateIpv4(hostname);
  const secureTunnel = resolvedHost.includes('ngrok');
  const protocol = !localAddress || secureTunnel ? 'https:' : location.protocol;
  const url = new URL(`${protocol}//${resolvedHost}/`);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('Pairing links require a host without credentials or URL components.');
  }
  url.searchParams.set('remote-sender', 'true');
  url.searchParams.set('code', location.code);
  return url.toString();
}
