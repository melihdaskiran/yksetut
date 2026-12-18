import { writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';

const [auth, rest, urlFile, realtime] = process.argv.slice(2);
const loopback = /^http:\/\/127\.0\.0\.1:[0-9]+$/;
if (![auth, rest].every(url => loopback.test(url)) || (realtime && !loopback.test(realtime))) {
  throw new Error('Expected local test service URLs.');
}

const routes = new Map([['/auth/v1', auth], ['/rest/v1', rest]]);
const server = createServer((incoming, outgoing) => {
  const url = URL.parse(incoming.url ?? '/', 'http://127.0.0.1');
  if (!url) return outgoing.writeHead(400).end();
  const origin = incoming.headers.origin;
  if (origin) {
    if (!loopback.test(origin)) return outgoing.writeHead(403).end();
    outgoing.setHeader('Access-Control-Allow-Origin', origin);
    outgoing.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    outgoing.setHeader('Access-Control-Allow-Headers', incoming.headers['access-control-request-headers'] ?? '*');
    // The Auth SDK uses this version header when decoding provider errors.
    outgoing.setHeader('Access-Control-Expose-Headers', 'X-Supabase-Api-Version');
    outgoing.setHeader('Vary', 'Origin');
  }
  if (incoming.method === 'OPTIONS') return outgoing.writeHead(204).end();

  for (const [mount, upstream] of routes) {
    if (!url.pathname.startsWith(mount + '/')) continue;
    const headers = { ...incoming.headers };
    delete headers.host;
    delete headers.origin;
    const target = new URL(upstream);
    target.pathname = url.pathname.slice(mount.length);
    target.search = url.search;
    const upstreamRequest = request(target, { method: incoming.method, headers }, response => {
      for (const [key, value] of Object.entries(response.headers)) {
        if (value && key !== 'vary' && !key.startsWith('access-control-')) outgoing.setHeader(key, value);
      }
      outgoing.writeHead(response.statusCode ?? 502);
      response.pipe(outgoing);
    });
    upstreamRequest.on('error', () => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(502).end();
    });
    outgoing.on('close', () => upstreamRequest.destroy());
    incoming.pipe(upstreamRequest);
    return;
  }
  outgoing.writeHead(404).end();
});

if (realtime) {
  server.on('upgrade', (incoming, browser, pending) => {
    const url = URL.parse(incoming.url ?? '/', 'http://127.0.0.1');
    const origin = incoming.headers.origin;
    if (url?.pathname !== '/realtime/v1/websocket' || (origin && !loopback.test(origin))) {
      browser.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }

    const target = new URL('/socket/websocket' + url.search, realtime);
    // Supabase Realtime resolves the tenant from the first label of the upstream host.
    const headers = { ...incoming.headers, host: 'realtime-dev.supabase-realtime' };
    const upstream = request(target, { headers });
    upstream.on('upgrade', (response, socket, unread) => {
      const lines = [`HTTP/1.1 ${response.statusCode} ${response.statusMessage}`];
      for (let index = 0; index < response.rawHeaders.length; index += 2) {
        lines.push(`${response.rawHeaders[index]}: ${response.rawHeaders[index + 1]}`);
      }
      browser.write(lines.join('\r\n') + '\r\n\r\n');
      if (unread.length) browser.write(unread);
      if (pending.length) socket.write(pending);
      browser.pipe(socket).pipe(browser);
      socket.on('error', () => browser.destroy());
      socket.on('close', () => browser.destroy());
      browser.on('close', () => socket.destroy());
    });
    upstream.on('response', response => {
      response.resume();
      browser.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
    });
    upstream.on('error', () => browser.destroy());
    browser.on('error', () => upstream.destroy());
    browser.on('close', () => upstream.destroy());
    upstream.end();
  });
}

server.listen(0, '127.0.0.1', () => {
  writeFileSync(urlFile, 'http://127.0.0.1:' + server.address().port, { mode: 0o600 });
});
