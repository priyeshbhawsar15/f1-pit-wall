const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { resolvePublicTarget, sanitizePublicJson, sanitizePublicEvent } = require('../src/server/public/access.ts');
const { createPublicServer } = require('../src/server/public/server.ts');

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const GAMERTAG = 'xX_Stranger_Xx';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

function request(port, path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, ...options }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

async function withServers(handler, run) {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    handler(req, res);
  });
  const upstreamPort = await listen(upstream);
  const server = createPublicServer(`http://127.0.0.1:${upstreamPort}`);
  const port = await listen(server);
  try { await run(port, seen); } finally {
    server.closeAllConnections(); upstream.closeAllConnections(); server.close(); upstream.close();
  }
}

const json = (value) => (_, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };

test('every write method is refused and never reaches the private server', async () => {
  await withServers(json({ ok: true }), async (port, seen) => {
    const paths = ['/', '/api/players', `/api/players/${ID}`, '/api/players/avatar', '/api/seasons', `/api/seasons/${ID}`,
      `/api/seasons/${ID}/races`, `/api/sessions/${ID}`, `/api/sessions/${ID}/assign`];
    for (const path of paths) for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'PROPFIND']) {
      const res = await request(port, path, { method, headers: { 'X-HTTP-Method-Override': 'GET' } });
      assert.equal(res.status, 405, `${method} ${path}`);
    }
    assert.equal(seen.length, 0);
  });
});

test('unlisted and disguised paths are refused', () => {
  for (const path of ['/api/telemetry', '/api/telemetry?sessionUID=1', '/api/unknown', `/api/sessions/${ID}`, '/api/players/avatar',
    '/_next/image?url=/x.png&w=64&q=75', '/_next/data/x.json', '//evil.test/', 'http://evil.test/', '/api/players/../telemetry',
    '/api/%2e%2e/api/telemetry', '/api%2ftelemetry', '/_next/static/../../server.js', '/_next/static/%2e%2e/x.js',
    '/avatars/page.html', '/avatars/x.svg', '/.env', '/players/not-an-id', '/api/players/', '/API/players']) {
    assert.equal(resolvePublicTarget(path).kind, 'refused', path);
  }
});

test('query values are validated before they are forwarded', () => {
  for (const url of [`/api/replay?sessionUID=1`, `/api/replay?sessionUID=1;drop&limitFrames=400`, '/api/replay?sessionUID=1&limitFrames=1000',
    '/api/replay?sessionUID=1&sessionUID=2&limitFrames=4', '/api/standings?from=yesterday', '/api/standings?seasonId=1',
    `/api/players/h2h?a=${ID}`, '/api/players?constructor=1', '/api/sessions?x=1']) {
    assert.deepEqual(resolvePublicTarget(url), { kind: 'refused', status: 400 }, url);
  }
  assert.deepEqual(resolvePublicTarget('/api/replay?sessionUID=-12&limitFrames=400&cursor=2026-08-13T09%3A31%3A00.123Z'),
    { kind: 'api', url: '/api/replay?cursor=2026-08-13T09%3A31%3A00.123Z&limitFrames=400&sessionUID=-12' });
  assert.equal(resolvePublicTarget(`/sessions/${ID}?uid=-12&_rsc=abc`).kind, 'page');
  assert.equal(resolvePublicTarget('/_next/static/chunks/app/players/%5Bid%5D/page-abc.js').kind, 'asset');
});

test('names of people without a profile are hidden, wherever the row appears', () => {
  const row = { id: 'p', carIndex: 4, name: GAMERTAG, teamId: 1, driverId: 255, platform: 3, nationality: 9, aiControlled: false, humanProfileId: null, humanProfile: null };
  const hidden = [
    row,
    { ...row, aiControlled: true },
    { ...row, aiControlled: true, driverId: undefined },
    { ...row, aiControlled: true, driverId: 65535 },
    { ...row, aiControlled: undefined, driverId: 7 },
    { ...row, humanProfileId: ID, humanProfile: undefined },
  ];
  for (const item of hidden) {
    const text = JSON.stringify(sanitizePublicJson({ races: [{ session: { participants: [item] } }] }));
    assert.ok(!text.includes(GAMERTAG), text);
    assert.ok(text.includes('Car 5'));
    assert.ok(!text.includes('platform') && !text.includes('nationality'));
  }
  const saved = sanitizePublicJson({ ...row, humanProfileId: ID, humanProfile: { id: ID, name: 'Asha' } });
  assert.equal(saved.name, 'Asha');
  assert.equal(sanitizePublicJson({ ...row, aiControlled: true, driverId: 9, name: 'VERSTAPPEN' }).name, 'VERSTAPPEN');
});

test('live participants hide every human name', () => {
  const clean = sanitizePublicEvent('participants', { sessionUID: '1', numActive: 4, drivers: [
    { i: 0, name: GAMERTAG, ai: 0, did: 255, team: 1, num: 5 },
    { i: 1, name: GAMERTAG, ai: 1, did: 255, team: 1, num: 5 },
    { i: 2, name: GAMERTAG, ai: 1, team: 1, num: 5 },
    { i: 3, name: 'NORRIS', ai: 1, did: 54, team: 8, num: 4 },
  ] });
  assert.deepEqual(clean.drivers.map((driver) => driver.name), ['Car 1', 'Car 2', 'Car 3', 'NORRIS']);
});

test('API reads are cleaned, cached and stripped of visitor headers', async () => {
  await withServers(json([{ carIndex: 0, name: GAMERTAG, aiControlled: false }]), async (port, seen) => {
    const headers = { Cookie: 'a=b', Authorization: 'x', 'x-middleware-subrequest': 'middleware', Host: 'evil.test' };
    const [first, second] = await Promise.all([request(port, '/api/sessions', { headers }), request(port, '/api/sessions')]);
    for (const res of [first, second]) { assert.equal(res.status, 200); assert.ok(!res.body.includes(GAMERTAG)); }
    assert.equal(seen.length, 1);
    for (const name of ['cookie', 'authorization', 'x-middleware-subrequest']) assert.equal(seen[0].headers[name], undefined);
    assert.equal(first.headers['x-frame-options'], 'DENY');
  });
});

test('pages pass through without visitor cookies, and upstream errors stay private', async () => {
  await withServers((req, res) => {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.setHeader('X-Powered-By', 'Next.js'); res.end('<html>ok'); return; }
    res.statusCode = 500; res.end(JSON.stringify({ error: 'postgres password secret-detail' }));
  }, async (port, seen) => {
    const page = await request(port, '/', { headers: { Cookie: 'a=b', 'x-middleware-subrequest': 'x' } });
    assert.equal(page.status, 200); assert.equal(page.body, '<html>ok'); assert.equal(page.headers['x-powered-by'], undefined);
    assert.equal(seen[0].headers.cookie, undefined); assert.equal(seen[0].headers['x-middleware-subrequest'], undefined);
    for (const path of ['/api/seasons', '/standings']) {
      const res = await request(port, path);
      assert.equal(res.status, 502); assert.ok(!res.body.includes('secret-detail'));
    }
  });
});

test('the access flag is answered by the public listener itself', async () => {
  await withServers(json({ readOnly: false }), async (port, seen) => {
    assert.deepEqual(JSON.parse((await request(port, '/api/access')).body), { readOnly: true });
    assert.equal(seen.length, 0);
  });
});
