import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuardrails } from '../core/guardrails.mjs';
import { connectLiveTutor } from '../core/gemini-live.mjs';

test('only direct local development sessions get the longer default', t => {
  const env = process.env;
  process.env = { ...env, NODE_ENV: 'development', K_SERVICE: '', LIVE_SESSION_MAX_MS: '' };
  t.after(() => { process.env = env; });

  function limit(remoteAddress, headers = {}) {
    const lease = createGuardrails().acquireLive(remoteAddress, { socket: { remoteAddress }, headers });
    lease.release();
    return lease.maxSessionMs;
  }

  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal(limit(address), 900_000);
  }
  assert.equal(limit('192.0.2.1'), 600_000);
  assert.equal(limit('::1', { 'x-forwarded-for': '127.0.0.1' }), 600_000);
  process.env.K_SERVICE = 'dive-inside';
  assert.equal(limit('::1'), 600_000);
  delete process.env.K_SERVICE;
  process.env.NODE_ENV = 'production';
  assert.equal(limit('::1'), 600_000);
  process.env.LIVE_SESSION_MAX_MS = '60000';
  assert.equal(limit('::1'), 60_000);
  process.env.NODE_ENV = 'development';
  assert.equal(limit('::1'), 60_000);
});

test('timeout closes the session and reports the configured duration', async t => {
  const timer = t.mock.method(globalThis, 'setTimeout', () => undefined);
  for (const [maxSessionMs, duration] of [[600_000, '10-minute'], [900_000, '15-minute'], [90_000, '90-second']]) {
    const close = t.mock.fn();
    const events = [];
    await connectLiveTutor({
      ai: { live: { connect: async () => ({ close }) } },
      instructions: 'Test', maxSessionMs, onEvent: event => events.push(event),
    });
    const [expire, delay] = timer.mock.calls.at(-1).arguments;
    assert.equal(delay, maxSessionMs);
    expire();
    assert.equal(events.at(-1).code, 'session_limit');
    assert.ok(events.at(-1).message.includes(`the ${duration} limit`));
    assert.equal(close.mock.callCount(), 1);
  }
});
