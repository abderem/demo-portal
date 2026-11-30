const test = require('node:test');
const assert = require('node:assert');
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'lab-'));
const { sign, verify, safe, afterLogin, SAMPLES } = require('./server');

test('token and session signing', () => {
  const t = sign('t', 60);
  assert.ok(verify('t', t));
  assert.ok(!verify('s', t), 'a hand-off token is not a session');
  assert.ok(!verify('t', t, Date.now() + 61000), 'expired');
  assert.ok(!verify('t', t.replace('.test.', '.root.')), 'tampered');
  assert.ok(!verify('t', ''));
  assert.ok(!verify('t', 'é'.repeat(43)));
});

test('upload names cannot leave the upload folder', () => {
  assert.strictEqual(safe('../../etc/passwd'), 'passwd');
  assert.strictEqual(safe('..'), '_');
  assert.strictEqual(safe('a<b>.txt'), 'a_b_.txt');
});

test('login only bounces to lab apps', () => {
  assert.strictEqual(afterLogin('https://evil.example/x'), '/');
  assert.strictEqual(afterLogin('https://docs.abder.lab.evil.example/x'), '/');
  assert.match(afterLogin('https://docs.abder.lab/doc/3'), /^https:\/\/docs\.abder\.lab\/doc\/3\?token=/);
});

test('samples', () => {
  assert.strictEqual(SAMPLES['eicar.txt'].length, 68);
  assert.strictEqual(SAMPLES['eicar.zip'].readUInt32LE(0), 0x04034b50);
});
