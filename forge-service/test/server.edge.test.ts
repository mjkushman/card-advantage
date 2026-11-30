import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerOptions } from 'node:http';
import { connect, createServer as createNetServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunOptions } from '../src/runner.js';
import { createMatchServer } from '../src/server.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-forge.mjs', import.meta.url));
const CWD = fileURLToPath(new URL('./fixtures', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VALID = { decks: [{ dck: 'deck one' }, { dck: 'deck two' }], games: 1, gameClockSeconds: 30 };
const VALID_TEXT = JSON.stringify(VALID);
const ENV = { FORGE_HOME: CWD, FORGE_JAR: FAKE, FORGE_VERSION: '9.9.9' };
// Records each spawn (pid and -D dir) to SPAWN_LOG, then hangs while HANG is set.
const RECORDER = [
  '-e',
  "const a = process.argv; require('fs').appendFileSync(process.env.SPAWN_LOG, JSON.stringify({ pid: process.pid, dir: a[a.indexOf('-D') + 1] }) + '\\n'); if (process.env.HANG) setTimeout(() => {}, 60000);",
  '--',
];

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let servers: Server[] = [];
let sockets: Socket[] = [];
let scratch: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sockets.forEach((s) => s.destroy());
  servers.forEach((s) => (s.closeAllConnections(), s.close()));
  scratch.forEach((d) => rmSync(d, { recursive: true, force: true }));
  servers = [];
  sockets = [];
  scratch = [];
});

const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
};

function create(steps: object[] = [], run: Partial<RunOptions> = {}, options: ServerOptions = {}) {
  vi.stubEnv('FAKE_FORGE', JSON.stringify(steps));
  const match = createMatchServer({ port: 0, host: '127.0.0.1', forgeVersion: '9.9.9', run: { command: process.execPath, argsPrefix: [FAKE], cwd: CWD, killGraceMs: 300, ...run } }, options);
  servers.push(match.server);
  return match;
}

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

const start = async (...args: Parameters<typeof create>) => listen(create(...args).server);

function recorder(hang: boolean) {
  const log = join(tempDir('forge-spawn-log-'), 'spawns');
  writeFileSync(log, '');
  vi.stubEnv('SPAWN_LOG', log);
  if (hang) vi.stubEnv('HANG', '1');
  const spawns = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { pid: number; dir: string });
  return { run: { argsPrefix: RECORDER }, spawns };
}

function open(port: number, body: string | Buffer | Buffer[] = VALID_TEXT, headers: OutgoingHttpHeaders = { 'Content-Type': 'application/json' }) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const req = httpRequest({ port, host: '127.0.0.1', method: 'POST', path: '/v1/matches', headers }, (res) => resolve(res.on('error', () => {}))).on('error', reject);
    if (Array.isArray(body)) {
      body.forEach((b) => req.write(b));
      req.end();
    } else {
      req.end(body);
    }
  });
}

async function call(port: number, body?: string | Buffer | Buffer[], headers?: OutgoingHttpHeaders) {
  const res = await open(port, body, headers);
  let text = '';
  for await (const chunk of res) text += chunk;
  return { status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) };
}

const ndjson = (text: string) => text.trimEnd().split('\n').map((l) => JSON.parse(l));

async function partialPost(port: number, declaredLength: number, sent: string) {
  const socket = connect(port, '127.0.0.1');
  sockets.push(socket);
  await new Promise((r) => socket.once('connect', r));
  socket.on('error', () => {});
  socket.write(`POST /v1/matches HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${declaredLength}\r\n\r\n${sent}`);
  // Let the server take the slot for this request before the test sends another one.
  await new Promise((r) => setTimeout(r, 100));
  return socket;
}

async function waitBusy(port: number) {
  await vi.waitFor(async () => expect((await call(port)).status).toBe(503));
}

describe('client disconnect while the body is being read', () => {
  it('frees the slot and never spawns the child', async () => {
    const { run, spawns } = recorder(false);
    const port = await start([], run);
    const socket = await partialPost(port, VALID_TEXT.length, VALID_TEXT.slice(0, 10));
    await waitBusy(port);
    socket.destroy();
    await vi.waitFor(async () => expect((await call(port)).status).toBe(200));
    expect(spawns()).toHaveLength(1);
  });

  it('kills any child and removes its temp dir when the client leaves right after sending the body', async () => {
    const tmp = tempDir('forge-server-tmp-');
    vi.stubEnv('TMPDIR', tmp);
    const { run, spawns } = recorder(true);
    const port = await start([], run);
    for (let i = 0; i < 10; i++) {
      const socket = await partialPost(port, VALID_TEXT.length, VALID_TEXT);
      socket.destroy();
      await vi.waitFor(async () => expect((await call(port, '{')).status).toBe(400));
    }
    for (const { pid } of spawns()) await vi.waitFor(() => expect(isAlive(pid)).toBe(false));
    await vi.waitFor(() => expect(readdirSync(tmp).filter((f) => f.startsWith('forge-match-'))).toEqual([]));
  });
});

describe('single flight races', () => {
  it('gives exactly one of two simultaneous requests the slot', async () => {
    const port = await start([{ sleep: 300 }]);
    const results = await Promise.all([call(port), call(port)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 503]);
  });

  it('gives exactly one of five simultaneous requests the slot', async () => {
    const port = await start([{ sleep: 300 }]);
    const results = await Promise.all(Array.from({ length: 5 }, () => call(port)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 503, 503, 503, 503]);
  });

  it('answers 503 while another request is still sending its body, then runs that request', async () => {
    const port = await start([{ stdout: 'ran\n' }]);
    const socket = await partialPost(port, VALID_TEXT.length, VALID_TEXT.slice(0, 5));
    await waitBusy(port);
    let raw = '';
    socket.on('data', (d) => (raw += d));
    socket.write(VALID_TEXT.slice(5));
    await vi.waitFor(() => expect(raw).toContain('"type":"end"'));
    expect(raw).toMatch(/^HTTP\/1\.1 200/);
    expect(raw).toContain('"data":"ran\\n"');
    expect((await call(port)).status).toBe(200);
  });

  it('frees the slot after 415, 413 and 400 so the next request runs', async () => {
    const port = await start();
    expect((await call(port, VALID_TEXT, { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await call(port, 'x'.repeat(301 * 1024))).status).toBe(413);
    expect((await call(port, '{')).status).toBe(400);
    expect((await call(port)).status).toBe(200);
  });
});

describe('stalled request body', () => {
  it('holds the slot while the client stalls mid-body', async () => {
    const port = await start();
    await partialPost(port, VALID_TEXT.length, VALID_TEXT.slice(0, 5));
    await waitBusy(port);
    await new Promise((r) => setTimeout(r, 500));
    expect((await call(port)).status).toBe(503);
  });

  it("is bounded by the server's requestTimeout, which defaults to 30 s", () => {
    const { server } = create();
    expect(server.requestTimeout).toBe(30_000);
  });

  it('frees the slot when requestTimeout cuts off a stalled body', async () => {
    const port = await start([], {}, { requestTimeout: 300, headersTimeout: 300, connectionsCheckingInterval: 50 });
    await partialPost(port, VALID_TEXT.length, VALID_TEXT.slice(0, 5));
    await waitBusy(port);
    await vi.waitFor(async () => expect((await call(port)).status).toBe(200), { timeout: 3000 });
  });

  it('frees the slot when requestTimeout cuts off a trickling body', async () => {
    const port = await start([], {}, { requestTimeout: 300, headersTimeout: 300, connectionsCheckingInterval: 50 });
    const socket = await partialPost(port, 100_000, '{');
    const trickle = setInterval(() => socket.writable && socket.write(' '), 20);
    try {
      await waitBusy(port);
      await vi.waitFor(async () => expect((await call(port)).status).toBe(200), { timeout: 3000 });
    } finally {
      clearInterval(trickle);
    }
  });
});

describe('content type and body framing', () => {
  it.each(['Application/JSON', 'application/json;charset=UTF-8', 'application/json ; charset=utf-8', ' application/json'])('accepts content type %j', async (type) => {
    expect((await call(await start(), VALID_TEXT, { 'Content-Type': type })).status).toBe(200);
  });

  it.each(['application/json-seq', 'text/json', 'application/jsonx', 'application/x-ndjson', ''])('415 for content type %j', async (type) => {
    const res = await call(await start(), VALID_TEXT, { 'Content-Type': type });
    expect([res.status, res.json()]).toEqual([415, { error: 'UNSUPPORTED_MEDIA_TYPE' }]);
  });

  it('415 when the content type header is missing', async () => {
    const res = await call(await start(), VALID_TEXT, {});
    expect(res.status).toBe(415);
  });

  it('accepts a chunked body', async () => {
    const res = await call(await start(), [Buffer.from(VALID_TEXT.slice(0, 7)), Buffer.from(VALID_TEXT.slice(7))], { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' });
    expect(res.status).toBe(200);
  });

  it('413 for a chunked body over 300 KiB', async () => {
    const chunks = Array.from({ length: 6 }, () => Buffer.alloc(60 * 1024, ' '));
    const res = await call(await start(), chunks, { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' });
    expect([res.status, res.json()]).toEqual([413, { error: 'PAYLOAD_TOO_LARGE' }]);
  });

  it('accepts a body of exactly 300 KiB and rejects one byte more', async () => {
    const port = await start();
    const exact = VALID_TEXT.padEnd(300 * 1024, ' ');
    expect((await call(port, exact)).status).toBe(200);
    expect((await call(port, exact + ' ')).status).toBe(413);
  });

  it('stops reading the body once it is over the limit', async () => {
    const declared = 100 * 1024 * 1024;
    const port = await start();
    const socket = connect(port, '127.0.0.1');
    sockets.push(socket);
    socket.on('error', () => {});
    let raw = '';
    socket.on('data', (d) => (raw += d));
    await new Promise((r) => socket.once('connect', r));
    socket.write(`POST /v1/matches HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${declared}\r\n\r\n`);
    const chunk = Buffer.alloc(64 * 1024, ' ');
    for (let sent = 0; sent < declared && !socket.destroyed; sent += chunk.length) {
      if (!socket.write(chunk)) await new Promise((r) => (socket.once('drain', r), socket.once('close', r)));
    }
    expect(raw).toMatch(/^HTTP\/1\.1 413/);
    expect(socket.bytesWritten).toBeLessThan(declared / 2);
  });

  it('decodes a multi-byte character split across body chunks', async () => {
    const port = await start([{ print: 'args' }]);
    const body = Buffer.from(JSON.stringify({ ...VALID, decks: [{ dck: '1 Æther Vial €' }, { dck: 'b' }] }));
    const cut = body.indexOf(Buffer.from('€')) + 1;
    const res = await call(port, [body.subarray(0, cut), body.subarray(cut)], { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' });
    const out = ndjson(res.text).filter((l) => l.type === 'stdout').map((l) => l.data).join('');
    expect(JSON.parse(out).files['deck1.dck']).toBe('1 Æther Vial €');
  });
});

describe('validation edges', () => {
  it.each([
    ['', 'body'],
    ['null', 'body'],
    ['"text"', 'body'],
    ['﻿' + VALID_TEXT, 'body'],
    [JSON.stringify({ ...VALID, decks: [] }), 'decks'],
    [JSON.stringify({ ...VALID, decks: null }), 'decks'],
    [JSON.stringify({ ...VALID, decks: ['a', 'b'] }), 'decks[0]'],
    [JSON.stringify({ ...VALID, decks: [{ dck: 5 }, { dck: 'b' }] }), 'decks[0].dck'],
    [JSON.stringify({ ...VALID, decks: [{ dck: 'a' }, { dck: null }] }), 'decks[1].dck'],
    [JSON.stringify({ ...VALID, decks: [{ dck: 'a' }, {}] }), 'decks[1].dck'],
    [JSON.stringify({ ...VALID, decks: [{ dck: 'a' }, { dck: ['b'] }] }), 'decks[1].dck'],
    [JSON.stringify({ ...VALID, decks: [{ dck: 'é'.repeat(32 * 1024 + 1) }, { dck: 'b' }] }), 'decks[0].dck'],
    [JSON.stringify({ decks: VALID.decks, gameClockSeconds: 30 }), 'games'],
    [JSON.stringify({ decks: VALID.decks, games: 1 }), 'gameClockSeconds'],
    [JSON.stringify({ ...VALID, games: true }), 'games'],
    [JSON.stringify({ ...VALID, games: null }), 'games'],
    [JSON.stringify({ ...VALID, gameClockSeconds: '30' }), 'gameClockSeconds'],
    [VALID_TEXT.replace('"games":1', '"games":1e400'), 'games'],
    [JSON.stringify({ ...VALID, seed: null }), 'seed'],
    [JSON.stringify({ ...VALID, seed: '5' }), 'seed'],
    [VALID_TEXT.replace('{', '{"__proto__":{"x":1},'), '__proto__'],
    [VALID_TEXT.replace('"dck":"deck one"', '"dck":"deck one","__proto__":{}'), 'decks[0].__proto__'],
  ])('400 for %j names %s', async (body, field) => {
    const res = await call(await start(), body);
    expect(res.status).toBe(400);
    expect(res.json()).toMatchObject({ error: 'BAD_REQUEST', message: expect.stringContaining(field) });
  });

  it('accepts the upper bounds and passes them to the child', async () => {
    const port = await start([{ print: 'args' }]);
    const body = { decks: Array.from({ length: 4 }, (_, i) => ({ dck: `d${i}` })), games: 50, gameClockSeconds: 900, seed: 2147483647 };
    const res = await call(port, JSON.stringify(body));
    const out = ndjson(res.text).filter((l) => l.type === 'stdout').map((l) => l.data).join('');
    const { args } = JSON.parse(out);
    expect(args.slice(args.indexOf('-d'))).toEqual(['-d', 'deck1.dck', 'deck2.dck', 'deck3.dck', 'deck4.dck', '-f', 'Commander', '-n', '50', '-c', '900', '-s', '2147483647']);
  });

  it('accepts seed 0 and an integer written as 1.0', async () => {
    const port = await start([{ print: 'args' }]);
    const res = await call(port, '{"decks":[{"dck":"a"},{"dck":"b"}],"games":1.0,"gameClockSeconds":30,"seed":0}');
    const out = ndjson(res.text).filter((l) => l.type === 'stdout').map((l) => l.data).join('');
    const { args } = JSON.parse(out);
    expect(args.slice(args.indexOf('-n'))).toEqual(['-n', '1', '-c', '30', '-s', '0']);
  });
});

describe('NDJSON stream', () => {
  it('escapes newlines, quotes and unicode so every line parses and the data round-trips', async () => {
    const tricky = 'a\nb\r\n"quoted" \\back\\ \ttab \u0001     Æ 🂡 end';
    const port = await start([{ stdout: tricky, split: true }]);
    const res = await call(port);
    expect(res.text.endsWith('}\n')).toBe(true);
    const lines = ndjson(res.text);
    expect(lines.at(-1).type).toBe('end');
    expect(lines.filter((l) => l.type === 'end')).toHaveLength(1);
    expect(lines.slice(0, -1).map((l) => l.data).join('')).toBe(tricky);
  });

  it('reports a budget timeout as a 200 stream ending in timedOut', async () => {
    const port = await start([{ stdout: 'started\n' }, { sleep: 5000 }], { budgetMs: 200 });
    const lines = ndjson((await call(port)).text);
    expect(lines.at(-1)).toMatchObject({ type: 'end', timedOut: true, exitCode: null, aborted: null });
  });

  it('reports truncated stdout with exactly the cap forwarded', async () => {
    const port = await start([{ stdout: 100 }], { stdoutCapBytes: 10 });
    const lines = ndjson((await call(port)).text);
    expect(lines.slice(0, -1).map((l) => l.data).join('')).toBe('x'.repeat(10));
    expect(lines.at(-1)).toMatchObject({ type: 'end', stdoutTruncated: true, exitCode: 0 });
  });

  it('reports a fatal marker as a 200 stream with aborted lines', async () => {
    const port = await start([{ stderr: 'An unsupported card was requested: Zzyzx\n' }, { sleep: 5000 }], { abortCollectMs: 100 });
    const lines = ndjson((await call(port)).text);
    expect(lines.at(-1)).toMatchObject({ type: 'end', timedOut: false, aborted: { lines: ['An unsupported card was requested: Zzyzx'] } });
  });
});

describe('logging never contains deck text', () => {
  it('on 400, 413, 415, spawn failure and a mid-body disconnect', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const secret = (extra = {}) => JSON.stringify({ ...VALID, decks: [{ dck: 'SECRET_DECK' }, { dck: 'b' }], ...extra });
    const port = await start([], { command: '/nonexistent/java' });
    await call(port, secret({ games: 0 }));
    await call(port, secret().padEnd(301 * 1024, ' '));
    await call(port, secret(), { 'Content-Type': 'text/plain' });
    expect((await call(port, secret())).status).toBe(500);
    const socket = await partialPost(port, 1000, secret().slice(0, 40));
    await waitBusy(port);
    socket.destroy();
    await vi.waitFor(async () => expect((await call(port, '{')).status).toBe(400));
    const logged = [...log.mock.calls, ...error.mock.calls].map((c) => c.map(String).join(' ')).join('\n');
    expect(logged).not.toContain('SECRET');
  });
});

describe('shutdown', () => {
  it('resolves at once and stops listening with no active run', async () => {
    const { server, shutdown } = create();
    await listen(server);
    const started = Date.now();
    await shutdown();
    expect(Date.now() - started).toBeLessThan(500);
    expect(server.listening).toBe(false);
  });

  it('kills the active run when called twice concurrently', async () => {
    const { run, spawns } = recorder(true);
    const { server, shutdown } = create([], run);
    const port = await listen(server);
    const res = open(port);
    res.catch(() => {});
    await vi.waitFor(() => expect(spawns()).toHaveLength(1));
    await Promise.all([shutdown(), shutdown()]);
    expect(isAlive(spawns()[0].pid)).toBe(false);
    expect(existsSync(spawns()[0].dir)).toBe(false);
  });

  it('resolves promptly while a client is stalled mid-body', async () => {
    const { server, shutdown } = create();
    const port = await listen(server);
    await partialPost(port, VALID_TEXT.length, VALID_TEXT.slice(0, 5));
    await waitBusy(port);
    const outcome = await Promise.race([shutdown().then(() => 'resolved'), new Promise((r) => setTimeout(() => r('still waiting after 2 s'), 2000))]);
    expect(outcome).toBe('resolved');
  });

  it('does not spawn a child for a body that finishes arriving after shutdown', async () => {
    const { run, spawns } = recorder(false);
    const { server, shutdown } = create([], run);
    const port = await listen(server);
    const socket = await partialPost(port, VALID_TEXT.length, VALID_TEXT.slice(0, 5));
    await waitBusy(port);
    let raw = '';
    socket.on('data', (d) => (raw += d));
    const done = shutdown();
    socket.write(VALID_TEXT.slice(5));
    await done;
    await new Promise((r) => setTimeout(r, 200));
    expect(raw).not.toMatch(/^HTTP\/1\.1 200/);
    expect(spawns()).toEqual([]);
  });
});

describe('server process', () => {
  let dir: string;
  let java: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'forge-server-edge-'));
    execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', join(ROOT, 'tsconfig.json'), '--outDir', join(dir, 'dist')]);
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    java = join(dir, 'java');
    writeFileSync(java, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  }, 30_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function freePort() {
    const free = createNetServer().listen(0);
    await new Promise((r) => free.once('listening', r));
    const port = (free.address() as AddressInfo).port;
    await new Promise((r) => free.close(r));
    return port;
  }

  function launch(env: Record<string, string | undefined>) {
    const proc = spawn(process.execPath, [join(dir, 'dist/server.js')], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => (stderr += d));
    const exited = new Promise<{ code: number | null; signal: string | null; stderr: string }>((r) => proc.on('exit', (code, signal) => r({ code, signal, stderr })));
    const listening = new Promise((r) => proc.stdout.on('data', (d) => String(d).includes('listening') && r(null)));
    return { proc, exited, listening };
  }

  it('exits non-zero naming PORT when it is not a number', async () => {
    const { exited } = launch({ ...ENV, PORT: 'abc', HOST: '127.0.0.1' });
    const { code, stderr } = await exited;
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/port/i);
  });

  it('exits 1 naming a missing FORGE_HOME', async () => {
    const { exited } = launch({ ...ENV, FORGE_HOME: undefined });
    const { code, stderr } = await exited;
    expect([code, stderr.trim()]).toEqual([1, 'forge-service: FORGE_HOME is required']);
  });

  it.each(['SIGTERM', 'SIGINT'] as const)('exits 0 at once on %s with no active run', async (sig) => {
    const port = await freePort();
    const { proc, exited, listening } = launch({ ...ENV, PORT: String(port), HOST: '127.0.0.1', JAVA_BIN: java });
    await listening;
    const started = Date.now();
    proc.kill(sig);
    expect((await exited).code).toBe(0);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('a second SIGTERM during shutdown exits 0 and leaves no child behind', async () => {
    const port = await freePort();
    const steps = [{ print: 'args' }, { ignoreTerm: true }, { stdout: 'ready\n' }, { sleep: 60_000 }];
    const { proc, exited, listening } = launch({ ...ENV, PORT: String(port), HOST: '127.0.0.1', JAVA_BIN: java, FAKE_FORGE: JSON.stringify(steps) });
    await listening;
    const res = await open(port);
    res.on('error', () => {});
    let text = '';
    for await (const chunk of res) {
      text += chunk;
      if (text.includes('ready')) break;
    }
    const out = ndjson(text.slice(0, text.lastIndexOf('\n'))).map((l) => l.data).join('');
    const info = JSON.parse(out.slice(0, out.indexOf('\n')));
    const tmp = info.args[info.args.indexOf('-D') + 1];
    const childPid = Number(execFileSync('pgrep', ['-f', `${FAKE}.*${tmp}`]).toString().trim().split('\n')[0]);
    try {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 100));
      proc.kill('SIGTERM');
      expect.soft(await exited).toMatchObject({ code: 0, signal: null });
      await vi.waitFor(() => expect(isAlive(childPid)).toBe(false), { timeout: 8000 });
    } finally {
      if (isAlive(childPid)) process.kill(childPid, 'SIGKILL');
    }
  }, 20_000);
});
