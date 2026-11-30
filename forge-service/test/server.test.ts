import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { call, cleanup, CWD, ENV, FAKE, isAlive, ndjson, open, start, VALID, VALID_TEXT } from './helpers.js';

afterEach(cleanup);

describe('loadConfig', () => {
  it.each(['FORGE_HOME', 'FORGE_JAR', 'FORGE_VERSION'])('fails naming missing %s', (name) => {
    expect(() => loadConfig({ ...ENV, [name]: undefined })).toThrow(name);
  });

  it('fails when FORGE_JAR does not exist', () => {
    expect(() => loadConfig({ ...ENV, FORGE_JAR: '/nope/forge.jar' })).toThrow(/FORGE_JAR.*\/nope\/forge\.jar/);
  });

  it('fails when FORGE_JAR is a directory', () => {
    expect(() => loadConfig({ ...ENV, FORGE_JAR: CWD })).toThrow(/FORGE_JAR is not a file/);
  });

  it.each(['', 'abc', '0', '65536', '80.5', '-1'])('fails naming PORT for %j', (PORT) => {
    expect(() => loadConfig({ ...ENV, PORT })).toThrow(/PORT must be an integer from 1 to 65535/);
  });

  it('accepts PORT 1 and 65535', () => {
    expect(loadConfig({ ...ENV, PORT: '1' }).port).toBe(1);
    expect(loadConfig({ ...ENV, PORT: '65535' }).port).toBe(65535);
  });

  it('builds the java command from the environment', () => {
    expect(loadConfig(ENV)).toEqual({
      port: 8080,
      host: '0.0.0.0',
      forgeVersion: '9.9.9',
      run: { command: 'java', argsPrefix: ['-Xmx2g', '-XX:+DisableExplicitGC', '-jar', FAKE, 'sim'], cwd: CWD },
    });
  });
});

describe('routes and request checks', () => {
  it('serves healthz, 404 and 405', async () => {
    const port = await start();
    expect((await call(port, '', {}, 'GET /healthz')).json()).toEqual({ status: 'ok', forgeVersion: '9.9.9' });
    const missing = await call(port, '', {}, 'GET /nope');
    expect([missing.status, missing.json()]).toEqual([404, { error: 'NOT_FOUND' }]);
    const wrong = await call(port, VALID_TEXT, undefined, 'POST /healthz');
    expect([wrong.status, wrong.headers.allow, wrong.json()]).toEqual([405, 'GET', { error: 'METHOD_NOT_ALLOWED' }]);
  });

  const deck = (dck: unknown) => ({ ...VALID, decks: [{ dck }, { dck: 'b' }] });
  it.each([
    ['{not json', 'body'],
    [[1], 'body'],
    [{ ...VALID, decks: 'x' }, 'decks'],
    [{ ...VALID, games: 0 }, 'games'],
    [{ ...VALID, games: 51 }, 'games'],
    [{ ...VALID, games: 1.5 }, 'games'],
    [{ ...VALID, games: '1' }, 'games'],
    [{ ...VALID, gameClockSeconds: 29 }, 'gameClockSeconds'],
    [{ ...VALID, gameClockSeconds: 901 }, 'gameClockSeconds'],
    [{ ...VALID, decks: [{ dck: 'a' }] }, 'decks'],
    [{ ...VALID, decks: Array(5).fill({ dck: 'a' }) }, 'decks'],
    [deck(''), 'decks[0].dck'],
    [deck('x'.repeat(65 * 1024)), 'decks[0].dck'],
    [deck('a\0b'), 'decks[0].dck'],
    [{ ...VALID, decks: [{ dck: 'a', name: 'x' }, { dck: 'b' }] }, 'decks[0].name'],
    [{ ...VALID, seed: -1 }, 'seed'],
    [{ ...VALID, seed: 1.5 }, 'seed'],
    [{ ...VALID, seed: 2147483648 }, 'seed'],
    [{ ...VALID, extra: 1 }, 'extra'],
    ['', 'body'],
    ['null', 'body'],
    ['"text"', 'body'],
    ['\ufeff' + VALID_TEXT, 'body'],
    [{ ...VALID, decks: [] }, 'decks'],
    [{ ...VALID, decks: null }, 'decks'],
    [{ ...VALID, decks: ['a', 'b'] }, 'decks[0]'],
    [deck(5), 'decks[0].dck'],
    [{ ...VALID, decks: [{ dck: 'a' }, { dck: null }] }, 'decks[1].dck'],
    [{ ...VALID, decks: [{ dck: 'a' }, {}] }, 'decks[1].dck'],
    [{ ...VALID, decks: [{ dck: 'a' }, { dck: ['b'] }] }, 'decks[1].dck'],
    [deck('é'.repeat(32 * 1024 + 1)), 'decks[0].dck'],
    [{ decks: VALID.decks, gameClockSeconds: 30 }, 'games'],
    [{ decks: VALID.decks, games: 1 }, 'gameClockSeconds'],
    [{ ...VALID, games: true }, 'games'],
    [{ ...VALID, games: null }, 'games'],
    [{ ...VALID, gameClockSeconds: '30' }, 'gameClockSeconds'],
    [VALID_TEXT.replace('"games":1', '"games":1e400'), 'games'],
    [{ ...VALID, seed: null }, 'seed'],
    [{ ...VALID, seed: '5' }, 'seed'],
    [VALID_TEXT.replace('{', '{"__proto__":{"x":1},'), '__proto__'],
    [VALID_TEXT.replace('"dck":"deck one"', '"dck":"deck one","__proto__":{}'), 'decks[0].__proto__'],
  ])('400 for %j names %s', async (body, field) => {
    const res = await call(await start(), typeof body === 'string' ? body : JSON.stringify(body));
    expect(res.status).toBe(400);
    expect(res.json()).toMatchObject({ error: 'BAD_REQUEST', message: expect.stringContaining(field) });
  });

  it('accepts 4 decks of 64 KB', async () => {
    const max = await call(await start([{ exit: 0 }]), JSON.stringify({ ...VALID, decks: Array(4).fill({ dck: 'x'.repeat(64 * 1024) }) }));
    expect(max.status).toBe(200);
  });
});

describe('POST /v1/matches', () => {
  it('streams stdout lines then exactly one end line', async () => {
    const port = await start([{ stdout: 'Game Result: one\n', split: true }, { stdout: 'tail' }, { exit: 2 }]);
    const res = await call(port, JSON.stringify({ ...VALID, seed: 7 }));
    expect([res.status, res.headers['content-type']]).toEqual([200, 'application/x-ndjson']);
    const lines = ndjson(res.text);
    const end = lines.pop();
    expect(lines.every((l) => l.type === 'stdout')).toBe(true);
    expect(lines.map((l) => l.data).join('')).toBe('Game Result: one\ntail');
    expect(Object.keys(end).sort()).toEqual(['aborted', 'durationMs', 'exitCode', 'forgeVersion', 'stderrTail', 'stdoutTruncated', 'timedOut', 'type']);
    expect(end).toMatchObject({ type: 'end', forgeVersion: '9.9.9', exitCode: 2, timedOut: false, aborted: null, stdoutTruncated: false });
  });

  it('rejects a second request with 503 while the first streams intact', async () => {
    const port = await start([{ stdout: 'first\n' }, { sleep: 400 }, { stdout: 'second\n' }]);
    const first = open(port);
    let busy;
    await vi.waitFor(async () => {
      busy = await call(port);
      expect(busy.status).toBe(503);
    });
    expect([busy!.headers['retry-after'], busy!.json()]).toEqual(['30', { error: 'BUSY' }]);
    let text = '';
    for await (const chunk of await first) text += chunk;
    expect(ndjson(text).map((l) => l.data ?? l.type)).toEqual(['first\n', 'second\n', 'end']);
    expect((await call(port)).status).toBe(200);
  });

  it('returns 500 SPAWN_FAILED and frees the slot', async () => {
    const port = await start([], { command: '/nonexistent/java' });
    for (let i = 0; i < 2; i++) {
      const res = await call(port);
      expect([res.status, res.json().error]).toEqual([500, 'SPAWN_FAILED']);
    }
  });

  it('kills the run when the client disconnects, then accepts the next request', async () => {
    const port = await start([{ print: 'args' }, { grandchild: true }, { sleep: 10_000 }]);
    const res = await open(port);
    let text = '';
    for await (const chunk of res) {
      text += chunk;
      if (text.includes('grandchild')) break;
    }
    const out = ndjson(text.slice(0, text.lastIndexOf('\n'))).map((l) => l.data).join('');
    const info = JSON.parse(out.slice(0, out.indexOf('\n')));
    const tmp = info.args[info.args.indexOf('-D') + 1];
    const pid = Number(/grandchild (\d+)/.exec(text)![1]);
    vi.stubEnv('FAKE_FORGE', '[]');
    await vi.waitFor(async () => expect((await call(port)).status).toBe(200));
    expect(existsSync(tmp)).toBe(false);
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false));
  });

  it('is not cut short by a short server requestTimeout', async () => {
    const port = await start([{ sleep: 1500 }, { stdout: 'late\n' }], {}, { requestTimeout: 200, headersTimeout: 200, connectionsCheckingInterval: 50 });
    const lines = ndjson((await call(port)).text);
    expect(lines.map((l) => l.data ?? l.type)).toEqual(['late\n', 'end']);
  });

  it('logs one line per run without deck text or stdout', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const port = await start([{ stdout: 'SECRET_OUT\n' }, { stderr: 'An unsupported card was requested: X\n' }]);
    await call(port, JSON.stringify({ ...VALID, decks: [{ dck: 'SECRET_DECK' }, { dck: 'b' }] }));
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(line).not.toMatch(/SECRET|unsupported/);
    expect(JSON.parse(line)).toMatchObject({ decks: 2, games: 1, gameClockSeconds: 30, exitCode: 0, timedOut: false, aborted: true, abortedLines: 1, stdoutTruncated: false, durationMs: expect.any(Number) });
  });
});
