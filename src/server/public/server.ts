import http, { IncomingMessage, Server, ServerResponse } from 'http';
import { gzip } from 'zlib';
import { promisify } from 'util';
import { resolvePublicTarget, sanitizePublicJson } from './access';

const gzipAsync = promisify(gzip);

const UPSTREAM_TIMEOUT_MS = 20_000;
const CACHE_MS = 15_000;
const MAX_CACHE_ENTRIES = 40;
const MAX_CACHED_BYTES = 1_000_000;
const MAX_ACTIVE_LOOKUPS = 12;

const FORWARDED_REQUEST_HEADERS = [
  'accept', 'accept-encoding', 'if-none-match', 'rsc', 'next-router-state-tree', 'next-router-prefetch', 'next-url',
];
const FORWARDED_RESPONSE_HEADERS = [
  'content-type', 'content-encoding', 'content-length', 'etag', 'last-modified', 'vary',
];

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; " +
    "font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

interface Result { status: number; body: Buffer }

class BusyError extends Error {}

function sendJson(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...headers,
  });
  res.end(body);
}

/**
 * Read-only front door for the internet. It proxies an allowlist to the private server and never
 * passes on a method, path, query or header that is not listed, so it cannot reach an edit route.
 */
export function createPublicServer(privateOrigin: string): Server {
  const origin = new URL(privateOrigin);
  const cache = new Map<string, { expires: number; result: Promise<Result> }>();
  let activeLookups = 0;

  async function lookup(url: string): Promise<Result> {
    if (activeLookups >= MAX_ACTIVE_LOOKUPS) throw new BusyError();
    activeLookups++;
    try {
      const response = await fetch(new URL(url, origin), { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), redirect: 'error' });
      if (!response.ok) {
        // Never relay upstream error text: it can contain database details.
        await response.body?.cancel();
        const status = response.status === 404 ? 404 : 502;
        return { status, body: Buffer.from(JSON.stringify({ error: status === 404 ? 'Not found' : 'Data unavailable' })) };
      }
      return { status: 200, body: Buffer.from(JSON.stringify(sanitizePublicJson(await response.json()))) };
    } finally {
      activeLookups--;
    }
  }

  function cachedLookup(url: string): Promise<Result> {
    const now = Date.now();
    const hit = cache.get(url);
    if (hit && hit.expires > now) return hit.result;
    for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key);
    while (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);

    const result = lookup(url);
    const entry = { expires: now + UPSTREAM_TIMEOUT_MS, result };
    cache.set(url, entry);
    const forget = () => { if (cache.get(url) === entry) cache.delete(url); };
    result.then(({ status, body }) => {
      if (status === 200 && body.length <= MAX_CACHED_BYTES) entry.expires = Date.now() + CACHE_MS;
      else forget();
    }, forget);
    return result;
  }

  async function serveApi(req: IncomingMessage, res: ServerResponse, url: string): Promise<void> {
    const { status, body } = await cachedLookup(url);
    const zipped = body.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    const payload = zipped ? await gzipAsync(body) : body;
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Content-Length': payload.length,
      'Cache-Control': 'no-store',
      Vary: 'Accept-Encoding',
      ...(zipped && { 'Content-Encoding': 'gzip' }),
    });
    res.end(req.method === 'HEAD' ? undefined : payload);
  }

  function serveFile(req: IncomingMessage, res: ServerResponse, url: string, immutable: boolean): void {
    const headers: http.OutgoingHttpHeaders = {};
    for (const name of FORWARDED_REQUEST_HEADERS) if (req.headers[name] !== undefined) headers[name] = req.headers[name];

    const upstream = http.request(
      { hostname: origin.hostname, port: origin.port, path: url, method: req.method, headers, timeout: UPSTREAM_TIMEOUT_MS },
      (response) => {
        const status = response.statusCode ?? 502;
        if (status >= 300 && status !== 304) {
          response.resume();
          sendJson(res, status === 404 ? 404 : 502, { error: status === 404 ? 'Not found' : 'Page unavailable' });
          return;
        }
        for (const name of FORWARDED_RESPONSE_HEADERS) {
          const value = response.headers[name];
          if (value !== undefined) res.setHeader(name, value);
        }
        res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
        res.writeHead(status);
        response.on('error', () => res.destroy());
        response.pipe(res);
      },
    );
    upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else sendJson(res, 502, { error: 'Page unavailable' });
    });
    res.on('close', () => upstream.destroy());
    upstream.end();
  }

  const server = http.createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    req.resume();

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'This site is view only' }, { Allow: 'GET, HEAD', Connection: 'close' });
      return;
    }

    const target = resolvePublicTarget(req.url ?? '');
    if (target.kind === 'refused') sendJson(res, target.status, { error: target.status === 404 ? 'Not found' : 'Invalid request' });
    else if (target.kind === 'access') sendJson(res, 200, { readOnly: true });
    else if (target.kind === 'api') {
      serveApi(req, res, target.url).catch((error) => {
        if (res.headersSent) { res.destroy(); return; }
        if (error instanceof BusyError) sendJson(res, 503, { error: 'Busy, please try again' }, { 'Retry-After': '5' });
        else {
          console.error('[Public] Lookup failed:', error instanceof Error ? error.message : 'unknown error');
          sendJson(res, 502, { error: 'Data unavailable' });
        }
      });
    } else serveFile(req, res, target.url, target.url.startsWith('/_next/static/'));
  });

  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return server;
}
