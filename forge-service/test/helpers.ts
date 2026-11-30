import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerOptions } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, vi } from 'vitest';
import type { RunOptions } from '../src/runner.js';
import { createMatchServer } from '../src/server.js';

export const FAKE = fileURLToPath(new URL('./fixtures/fake-forge.mjs', import.meta.url));
export const CWD = fileURLToPath(new URL('./fixtures', import.meta.url));
export const VALID = { decks: [{ dck: 'deck one' }, { dck: 'deck two' }], games: 1, gameClockSeconds: 30 };
export const VALID_TEXT = JSON.stringify(VALID);
export const ENV = { FORGE_HOME: CWD, FORGE_JAR: FAKE, FORGE_VERSION: '9.9.9' };

export const isAlive = (pid: number) => {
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
export function cleanup() {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sockets.forEach((s) => s.destroy());
  servers.forEach((s) => (s.closeAllConnections(), s.close()));
  scratch.forEach((d) => rmSync(d, { recursive: true, force: true }));
  servers = [];
  sockets = [];
  scratch = [];
}

export const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
};

export function create(steps: object[] = [], run: Partial<RunOptions> = {}, options: ServerOptions = {}) {
  vi.stubEnv('FAKE_FORGE', JSON.stringify(steps));
  const match = createMatchServer({ port: 0, host: '127.0.0.1', forgeVersion: '9.9.9', run: { command: process.execPath, argsPrefix: [FAKE], cwd: CWD, killGraceMs: 300, ...run } }, options);
  servers.push(match.server);
  return match;
}

export async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

export const start = async (...args: Parameters<typeof create>) => listen(create(...args).server);

export function open(port: number, body: string | Buffer | Buffer[] = VALID_TEXT, headers: OutgoingHttpHeaders = { 'Content-Type': 'application/json' }, target = 'POST /v1/matches') {
  const [method, path] = target.split(' ');
  return new Promise<IncomingMessage>((resolve, reject) => {
    const req = httpRequest({ port, host: '127.0.0.1', method, path, headers }, (res) => resolve(res.on('error', () => {}))).on('error', reject);
    if (Array.isArray(body)) {
      body.forEach((b) => req.write(b));
      req.end();
    } else {
      req.end(body);
    }
  });
}

export async function call(...args: Parameters<typeof open>) {
  const res = await open(...args);
  let text = '';
  for await (const chunk of res) text += chunk;
  return { status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) };
}

export const ndjson = (text: string) => text.trimEnd().split('\n').map((l) => JSON.parse(l));

export async function partialPost(server: Server, declaredLength: number, sent: string) {
  const received = new Promise((r) => server.once('request', r));
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  sockets.push(socket);
  socket.on('error', () => {});
  await new Promise((r) => socket.once('connect', r));
  socket.write(`POST /v1/matches HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${declaredLength}\r\n\r\n${sent}`);
  await received;
  return socket;
}

export async function waitBusy(port: number) {
  await vi.waitFor(async () => expect((await call(port)).status).toBe(503));
}
