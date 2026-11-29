import { existsSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runMatch, type MatchRequest, type RunOptions } from '../src/runner.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-forge.mjs', import.meta.url));
const CWD = fileURLToPath(new URL('./fixtures', import.meta.url));
const REQ: MatchRequest = { decks: ['[Main]\n1 Sol Ring\n', 'Æther ✓\r\nno newline', 'x'], games: 3, gameClockSeconds: 60 };
const UNSUPPORTED = 'An unsupported card was requested';
const LOAD_FAILED = 'Could not load deck';

type Step = Record<string, unknown>;

afterEach(() => vi.unstubAllEnvs());

async function run(steps: Step[], opts: Partial<RunOptions> = {}, req = REQ) {
  vi.stubEnv('FAKE_FORGE', JSON.stringify([{ print: 'args' }, ...steps]));
  const chunks: string[] = [];
  const end = await runMatch(req, {
    command: process.execPath,
    argsPrefix: [FAKE],
    cwd: CWD,
    killGraceMs: 300,
    abortCollectMs: 200,
    onStdout: (c) => chunks.push(c),
    ...opts,
  });
  const stdout = chunks.join('');
  const info = JSON.parse(stdout.slice(0, stdout.indexOf('\n'))) as { args: string[]; cwd: string; files: Record<string, string> };
  const tmp = info.args[info.args.indexOf('-D') + 1];
  return { end, chunks, stdout, info, tmp };
}

describe('runMatch process', () => {
  it('passes argv without -s or -q, the injected cwd, and the deck files in order', async () => {
    const { end, info, tmp } = await run([]);
    expect(info.args).toEqual(['-D', tmp, '-d', 'deck1.dck', 'deck2.dck', 'deck3.dck', '-f', 'Commander', '-n', '3', '-c', '60']);
    expect(info.cwd).toBe(CWD);
    expect(info.files).toEqual({ 'deck1.dck': REQ.decks[0], 'deck2.dck': REQ.decks[1], 'deck3.dck': REQ.decks[2] });
    expect(end).toMatchObject({ exitCode: 0, timedOut: false, aborted: null, stdoutTruncated: false, stderrTail: '' });
    expect(existsSync(tmp)).toBe(false);
  });

  it('appends -s when a seed is given', async () => {
    const { info } = await run([], {}, { ...REQ, seed: 0 });
    expect(info.args.slice(-2)).toEqual(['-s', '0']);
    expect(info.args).not.toContain('-q');
  });

  it('forwards stdout in order, keeping multi-byte characters split across chunks intact', async () => {
    const { chunks, stdout } = await run([{ stdout: 'Æ✓✓✓\n', split: true }, { stdout: 'tail' }]);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(stdout.split('\n').slice(1)).toEqual(['Æ✓✓✓', 'tail']);
    expect(stdout).not.toContain('�');
  });

  it('passes a non-zero exit code through and removes the temp dir', async () => {
    const { end, tmp } = await run([{ exit: 3 }]);
    expect(end.exitCode).toBe(3);
    expect(existsSync(tmp)).toBe(false);
  });

  it('rejects on spawn ENOENT without firing started or leaving a temp dir', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'runner-test-'));
    vi.stubEnv('TMPDIR', tmp);
    const onStarted = vi.fn();
    await expect(runMatch(REQ, { command: '/nonexistent/java', argsPrefix: [], cwd: CWD, onStarted })).rejects.toThrow(/ENOENT/);
    expect(onStarted).not.toHaveBeenCalled();
    expect(readdirSync(tmp)).toEqual([]);
    rmdirSync(tmp);
  });

  it('forwards exactly the stdout cap and lets the child exit normally', async () => {
    const { end, stdout } = await run([{ stdout: 50_000 }, { exit: 0 }], { stdoutCapBytes: 2000 });
    expect(Buffer.byteLength(stdout)).toBe(2000);
    expect(end).toMatchObject({ stdoutTruncated: true, exitCode: 0, timedOut: false });
  });

  it('keeps the last 64 KB of stderr', async () => {
    const { end } = await run([{ stderr: 70_000 }, { stderr: 'END' }]);
    expect(end.stderrTail.length).toBe(64 * 1024);
    expect(end.stderrTail.endsWith('xEND')).toBe(true);
  });
});

describe('runMatch fatal markers', () => {
  it('collects stderr markers through the window, then kills', async () => {
    const { end, tmp } = await run([{ stderr: `${UNSUPPORTED}: A\nnoise\n` }, { sleep: 50 }, { stderr: `${UNSUPPORTED}: B\n` }, { sleep: 10_000 }]);
    expect(end).toMatchObject({ exitCode: null, timedOut: false, aborted: { lines: [`${UNSUPPORTED}: A`, `${UNSUPPORTED}: B`] } });
    expect(end.stderrTail).toContain(`${UNSUPPORTED}: A`);
    expect(end.durationMs).toBeLessThan(3000);
    expect(existsSync(tmp)).toBe(false);
  });

  it('ends at once with the real exit code when the child exits inside the window', async () => {
    const { end, stdout } = await run([{ stdout: `${LOAD_FAILED} deck1.dck\n` }, { exit: 0 }], { abortCollectMs: 10_000 });
    expect(end).toMatchObject({ exitCode: 0, aborted: { lines: [`${LOAD_FAILED} deck1.dck`] } });
    expect(end.durationMs).toBeLessThan(5000);
    expect(stdout).toContain(LOAD_FAILED);
  });

  it('detects a marker split across writes and one on a final line without newline', async () => {
    const { end } = await run([{ stderr: `${LOAD_FAILED} split\n`, split: true }, { stdout: `${UNSUPPORTED}: last` }]);
    expect(end.aborted?.lines).toEqual([`${LOAD_FAILED} split`, `${UNSUPPORTED}: last`]);
  });

  it('returns at most 100 lines, each cut to 1000 characters', async () => {
    const lines = [`${UNSUPPORTED}: ${'y'.repeat(5000)}`, ...Array.from({ length: 149 }, (_, i) => `${UNSUPPORTED}: ${i}`)];
    const { end } = await run([{ stdout: lines.join('\n') + '\n' }]);
    expect(end.aborted?.lines).toHaveLength(100);
    expect(end.aborted?.lines[0]).toHaveLength(1000);
    expect(end.aborted?.lines[99]).toBe(`${UNSUPPORTED}: 98`);
  });

  it('does not set timedOut when the budget expires inside a marker window', async () => {
    const { end } = await run([{ stdout: `${UNSUPPORTED}: A\n` }, { sleep: 10_000 }], { budgetMs: 600, abortCollectMs: 1500 });
    expect(end).toMatchObject({ timedOut: false, exitCode: null, aborted: { lines: [`${UNSUPPORTED}: A`] } });
    expect(end.durationMs).toBeGreaterThanOrEqual(1500);
  });
});

describe('runMatch kill', () => {
  it('kills the whole group on budget expiry', async () => {
    const { end, stdout, tmp } = await run([{ grandchild: true }, { sleep: 10_000 }], { budgetMs: 500 });
    expect(end).toMatchObject({ timedOut: true, exitCode: null, aborted: null });
    const pid = Number(/grandchild (\d+)/.exec(stdout)![1]);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
    expect(existsSync(tmp)).toBe(false);
  });

  it('SIGKILLs a SIGTERM-ignoring child only after the grace period', async () => {
    const { end } = await run([{ ignoreTerm: true }, { sleep: 10_000 }], { budgetMs: 300, killGraceMs: 1000 });
    expect(end).toMatchObject({ timedOut: true, exitCode: null });
    expect(end.durationMs).toBeGreaterThanOrEqual(1300);
  });

  it('kills the group when the AbortSignal fires', async () => {
    const ac = new AbortController();
    const { end, tmp } = await run([{ sleep: 10_000 }], { signal: ac.signal, onStarted: () => setTimeout(() => ac.abort(), 200) });
    expect(end).toMatchObject({ exitCode: null, timedOut: false, aborted: null });
    expect(end.durationMs).toBeLessThan(3000);
    expect(existsSync(tmp)).toBe(false);
  });
});
