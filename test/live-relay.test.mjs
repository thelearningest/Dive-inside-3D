import test from 'node:test';
import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { createServer } from '../server.mjs';
import { createGuardrails } from '../core/guardrails.mjs';

// Exercise the real ws handshake and close handlers without opening a port.
function upgrade(server, key = 'dGhlIHNhbXBsZSBub25jZQ==') {
  let response = '';
  const socket = new Duplex({
    read() {},
    write(data, encoding, done) { response += data; done(); },
  });
  server.emit('upgrade', {
    method: 'GET', url: '/api/live', socket,
    headers: {
      host: 'localhost', connection: 'Upgrade', upgrade: 'websocket',
      'sec-websocket-version': '13', 'sec-websocket-key': key,
    },
  }, socket, Buffer.alloc(0));
  return { socket, status: Number(response.split(' ')[1]), output: () => response };
}

test('failed handshakes release capacity and valid connections still hold it', async () => {
  const guardrails = createGuardrails({ maxConcurrentLive: 1 });
  let closed = 0;
  const server = createServer({
    guardrails, log() {}, connectLive: async () => ({ close() { closed++; } }),
  });
  for (let i = 0; i < 6; i++) {
    const rejected = upgrade(server, 'invalid');
    assert.equal(rejected.status, 400);
    await tick();
    assert.equal(rejected.socket.destroyed, true);
    assert.equal(guardrails.snapshot().activeLive, 0);
  }
  const valid = upgrade(server);
  assert.equal(valid.status, 101);
  await tick();
  assert.equal(upgrade(server).status, 503);
  valid.socket.destroy();
  await tick();
  assert.equal(closed, 1);
  assert.equal(guardrails.snapshot().activeLive, 0);
});

test('disconnect during setup closes the late upstream session exactly once', async () => {
  const guardrails = createGuardrails();
  let connected;
  let closed = 0;
  const server = createServer({
    guardrails, log() {},
    connectLive: () => new Promise(resolve => { connected = resolve; }),
  });
  const { socket } = upgrade(server);
  socket.destroy();
  await tick();
  assert.equal(guardrails.snapshot().activeLive, 0);
  connected({ close() { closed++; } });
  await tick();
  assert.equal(closed, 1);
});

test('a connected tutor streams a build and receives step titles and lines', async () => {
  let emit, result;
  const server = createServer({
    log() {},
    connectLive: async ({ onEvent }) => {
      emit = onEvent;
      return { close() {}, sendToolResult(id, name, response) { result = response; } };
    },
    buildProgram: async function* () {
      yield { type: 'text', text: "step(1); // Pump\nsay('First');\n" };
      yield { type: 'text', text: "step(2); // Return\nsay('Second');\n" };
    },
  });
  const client = upgrade(server);
  await tick();
  emit({ type: 'toolCall', id: '1', name: 'build_model', args: { topic: 'demo' } });
  await tick();
  assert.match(client.output(), /buildStart.*buildChunk.*buildChunk.*buildDone/s);
  assert.deepEqual(result.steps, [
    { step: 1, title: 'Pump', line: 'First' },
    { step: 2, title: 'Return', line: 'Second' },
  ]);
  client.socket.destroy();
  await tick();
});
