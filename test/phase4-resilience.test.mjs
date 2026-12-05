import test from 'node:test';
import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { createServer } from '../server.mjs';
import { matchBackupProgram } from '../core/backups.mjs';
import { buildStepProgram, parseSteps } from '../core/flash-builder.mjs';

function makeClientFrame(payload) {
  const data = Buffer.from(JSON.stringify(payload), 'utf8');
  const mask = Buffer.from([1, 2, 3, 4]);
  let header;
  if (data.length < 126) {
    header = Buffer.from([0x81, 0x80 | data.length]);
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(data.length, 2);
  }
  const masked = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
  return Buffer.concat([header, mask, masked]);
}

function upgrade(server, key = 'dGhlIHNhbXBsZSBub25jZQ==') {
  let response = '';
  const socket = new Duplex({
    read() {},
    write(data, encoding, done) { response += data.toString('utf8'); done(); },
  });
  server.emit('upgrade', {
    method: 'GET', url: '/api/live', socket,
    headers: {
      host: 'localhost', connection: 'Upgrade', upgrade: 'websocket',
      'sec-websocket-version': '13', 'sec-websocket-key': key,
    },
  }, socket, Buffer.alloc(0));
  return {
    socket,
    send(payload) { socket.push(makeClientFrame(payload)); },
    output: () => response,
  };
}

test('matchBackupProgram covers all 4 Dive inside scales, gears, methane, and leaves unrehearsed topics null', () => {
  assert.equal(matchBackupProgram('how blood moves through my body')?.key, 'circulation');
  assert.equal(matchBackupProgram("What's inside the left ventricle?", 'diving inside left ventricle')?.key, 'cell');
  assert.equal(matchBackupProgram("What's inside the nucleus?")?.key, 'dna');
  const adenine = matchBackupProgram('adenine molecule', 'diving inside adenine base of DNA');
  assert.equal(adenine?.key, 'adenine');
  assert.ok(adenine.code.includes('NC1=NC=NC2=C1N=CN2'), 'uses verified Kekule SMILES');
  assert.equal(matchBackupProgram('how gears trade speed for torque')?.key, 'gears');
  assert.equal(matchBackupProgram('methane')?.key, 'methane');
  assert.equal(matchBackupProgram('how a lever lifts a heavy rock'), null);

  // Every backup parses into >= 2 clean steps with say() lines.
  for (const topic of ['blood', 'animal cell', 'dna', 'adenine', 'thymine', 'guanine', 'cytosine', 'gears', 'methane']) {
    const b = matchBackupProgram(topic);
    assert.ok(b, `backup missing for ${topic}`);
    const steps = parseSteps(b.code);
    assert.ok(steps.length >= 2, `${topic} should have >=2 steps`);
    assert.ok(steps.every(s => s.say.length > 10), `${topic} steps need say() lines`);
  }
});

test('plain partClick and step narration block accidental build_model, while explicit dive allows it', async () => {
  let emit;
  const toolResults = [];
  let buildCount = 0;

  const server = createServer({
    log() {},
    connectLive: async ({ onEvent }) => {
      emit = onEvent;
      return {
        close() {},
        startActivity() {},
        endActivity() {},
        sendAudio() {},
        sendTextTurn() {},
        sendSilentContext() {},
        sendToolResult(id, name, response) { toolResults.push({ id, name, response }); },
      };
    },
    buildProgram: async function* () {
      buildCount++;
      yield { type: 'text', text: "step(1); // Shell\nsay('Simplified cell.');\n" };
    },
  });

  const client = upgrade(server);
  await tick();

  // 1. Plain part click blocks build_model
  client.send({ type: 'partClick', part: 'left ventricle', currentTopic: 'blood flow' });
  await tick();
  emit({ type: 'toolCall', id: 'c1', name: 'build_model', args: { topic: 'animal cell' } });
  await tick();
  assert.equal(buildCount, 0);
  assert.equal(toolResults.at(-1).response.blocked, true);

  // 2. Step narration turn blocks build_model
  client.send({ type: 'text', text: 'Step 2. Explain this in plain words: blood returns.' });
  await tick();
  emit({ type: 'toolCall', id: 'c2', name: 'build_model', args: { topic: 'lungs' } });
  await tick();
  assert.equal(buildCount, 0);
  assert.equal(toolResults.at(-1).response.blocked, true);

  // 3. Explicit dive re-enables build_model
  client.send({ type: 'dive', topic: 'simplified animal cell', context: 'diving inside left ventricle' });
  await tick();
  emit({ type: 'toolCall', id: 'c3', name: 'build_model', args: { topic: 'simplified animal cell' } });
  await tick();
  assert.equal(buildCount, 1);
  assert.equal(toolResults.at(-1).response.ok, true);

  client.socket.destroy();
  await tick();
});

test('429/503 falls back cleanly to verified backups when enabled and sets doNotRetry for unrehearsed topics', async () => {
  let emit;
  const toolResults = [];
  const serverLogs = [];

  const server = createServer({
    log: line => serverLogs.push(line),
    enableBackups: true,
    connectLive: async ({ onEvent }) => {
      emit = onEvent;
      return {
        close() {},
        sendToolResult(id, name, response) { toolResults.push({ id, name, response }); },
      };
    },
    buildProgram: async function* () {
      const err = new Error('429 RESOURCE_EXHAUSTED');
      err.status = 429;
      throw err;
    },
  });

  const client = upgrade(server);
  await tick();

  // Rehearsed topic -> seamless backup
  emit({ type: 'toolCall', id: 'b1', name: 'build_model', args: { topic: 'how blood moves through my body' } });
  await tick();
  assert.equal(toolResults[0].response.ok, true);
  assert.equal(toolResults[0].response.stepCount, 3);
  assert.ok(serverLogs.some(l => l.includes('200-backup key=circulation upstream=429')));

  // Unrehearsed topic -> clean error with doNotRetry: true
  emit({ type: 'toolCall', id: 'b2', name: 'build_model', args: { topic: 'how a lever lifts a heavy rock' } });
  await tick();
  assert.equal(toolResults[1].response.ok, false);
  assert.equal(toolResults[1].response.doNotRetry, true);
  assert.ok(serverLogs.some(l => l.includes('WS build_model 503 upstream=429')));

  client.socket.destroy();
  await tick();
});

test('buildStepProgram retries once on transient 503 before first chunk', async () => {
  let attempts = 0;
  const fakeAi = {
    models: {
      async generateContentStream() {
        attempts++;
        if (attempts === 1) {
          const err = new Error('503 Unavailable');
          err.status = 503;
          throw err;
        }
        return (async function* () {
          yield { text: "step(1); // Recovered\nsay('Back online.');\n" };
        })();
      },
    },
  };

  let out = '';
  for await (const ev of buildStepProgram({
    ai: fakeAi,
    topic: 'test',
    instructions: 'test',
  })) {
    if (ev.type === 'text') out += ev.text;
  }
  assert.equal(attempts, 2);
  assert.match(out, /Recovered/);
});
