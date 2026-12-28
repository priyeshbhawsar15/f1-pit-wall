const test = require('node:test');
const assert = require('node:assert/strict');

const { parseTelemetryQuery } = require('../src/lib/telemetry-query.ts');
const { avatarContentType, detectImageExtension } = require('../src/lib/avatars.ts');

const parse = (values) => parseTelemetryQuery(new URLSearchParams(values));

test('telemetry query rejects anything that is not a plain value', () => {
  const good = { sessionUID: '-7388910168053688329' };
  for (const bad of [
    {},
    { sessionUID: '1 OR 1=1' },
    { sessionUID: '1; DROP TABLE sessions' },
    { sessionUID: '9999999999999999999' },
    { ...good, table: 'human_profiles' },
    { ...good, table: 'telemetry_samples; --' },
    { ...good, carIndex: '1 OR 1=1' },
    { ...good, carIndex: '' },
    { ...good, from: "' OR '1'='1" },
    { ...good, to: "2026-01-01'; SELECT pg_sleep(5); --" },
    { ...good, limit: '1; SELECT 1' },
    { ...good, limit: '0' },
    { ...good, limit: '999999' },
  ]) assert.equal(typeof parse(bad), 'string', JSON.stringify(bad));
});

test('telemetry query keeps valid values and defaults', () => {
  assert.deepEqual(parse({ sessionUID: '-7388910168053688329' }), {
    table: 'telemetry_samples', sessionUID: -7388910168053688329n, carIndex: null, from: null, to: null, limit: 500,
  });
  const full = parse({ sessionUID: '5', table: 'motion_samples', carIndex: '0', from: '2026-08-13T09:00:00Z', to: '2026-08-14', limit: '20' });
  assert.equal(full.carIndex, 0);
  assert.equal(full.from.toISOString(), '2026-08-13T09:00:00.000Z');
  assert.equal(full.limit, 20);
});

test('photo type comes from the file contents', () => {
  assert.equal(detectImageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(detectImageExtension(Buffer.from('89504e470d0a1a0a00', 'hex')), 'png');
  assert.equal(detectImageExtension(Buffer.from('GIF89a...')), 'gif');
  assert.equal(detectImageExtension(Buffer.from('RIFF1234WEBPVP8 ')), 'webp');
  for (const text of ['', '<svg onload=alert(1)>', '<html>', 'RIFF1234WAVE']) assert.equal(detectImageExtension(Buffer.from(text)), null);
});

test('only names created by the app can be read back', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.equal(avatarContentType(`${id}.png`), 'image/png');
  for (const name of [`${id}.svg`, `${id}.html`, `../${id}.png`, '../../etc/passwd', `${id}.png/x`, `${id}.png\n`, 'photo.png']) {
    assert.equal(avatarContentType(name), null, name);
  }
});
