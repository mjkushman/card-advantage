import { existsSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runMatch, type MatchRequest, type RunOptions } from '../src/runner.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-forge.mjs', import.meta.url));
const CWD = fileURLToPath(new URL('./fixtures', import.meta.url));
const REQ: MatchRequest = { decks: ['a', 'b'], games: 1, gameClockSeconds: 30 };
const UNSUPPORTED = 'An unsupported card was requested';
const LOAD_FAILED = 'Could not load deck';

type Step = Record<string, unknown>;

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
  const info = JSON.parse(stdout.slice(0, stdout.indexOf('\n'))) as { args: string[]; files: Record<string, string> };
  const tmp = info.args[info.args.indexOf('-D') + 1];
  return { end, stdout, info, tmp };
}

afterEach(() => vi.unstubAllEnvs());

const privateTmpdir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'runner-test-'));
  vi.stubEnv('TMPDIR', dir);
  return dir;
};
const expectEmptyAndRemove = (dir: string) => {
  expect(readdirSync(dir)).toEqual([]);
  rmdirSync(dir);
};
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('runMatch unterminated output', () => {
  it('applies the stdout cap to a long line with no newline', async () => {
    const { end, stdout } = await run([{ stdout: 1_000_000 }], { stdoutCapBytes: 4096 });
    expect(Buffer.byteLength(stdout)).toBe(4096);
    expect(end).toMatchObject({ stdoutTruncated: true, exitCode: 0 });
  });

  it('keeps only the stderr tail of a long line with no newline', async () => {
    const { end } = await run([{ stderr: 1_000_000 }, { stderr: 'END' }]);
    expect(end.stderrTail).toHaveLength(64 * 1024);
    expect(end.stderrTail.endsWith('xEND')).toBe(true);
  });

  it('still detects a marker at the end of a long unterminated stdout line', async () => {
    const { end } = await run([{ stdout: 500_000 }, { stdout: ` ${UNSUPPORTED}: Z` }]);
    expect(end.aborted?.lines).toHaveLength(1);
    expect(end.aborted?.lines[0]).toHaveLength(1000);
  });

  it('detects a marker in the middle of a long unterminated stdout line', async () => {
    const { end } = await run([{ stdout: 500_000 }, { stdout: UNSUPPORTED, split: true }, { stdout: 500_000 }, { stdout: '\n' }]);
    expect(end.aborted?.lines).toHaveLength(1);
    expect(end.aborted?.lines[0]).toHaveLength(1000);
  });

  it('scans 16 MB of stdout without a newline in linear time', async () => {
    const { end } = await run([{ stdout: 16_000_000 }], { stdoutCapBytes: 1024 });
    expect(end.exitCode).toBe(0);
    expect(end.durationMs).toBeLessThan(3000);
  }, 90_000);
});

describe('runMatch decoding at limits', () => {
  it('forwards whole characters up to a cap that falls mid-character', async () => {
    vi.stubEnv('FAKE_FORGE', JSON.stringify([{ stdout: 'ÆÆÆ' }]));
    const chunks: string[] = [];
    const end = await runMatch(REQ, { command: process.execPath, argsPrefix: [FAKE], cwd: CWD, stdoutCapBytes: 5, onStdout: (c) => chunks.push(c) });
    expect(chunks.join('')).toBe('ÆÆ');
    expect(chunks.join('')).not.toContain('\uFFFD');
    expect(end.stdoutTruncated).toBe(true);
  });

  it('does not start stderrTail with a partial character when the tail cuts one', async () => {
    const { end } = await run([{ stderr: 'ÆÆÆ' }], { stderrTailBytes: 5 });
    expect(end.stderrTail).toBe('ÆÆ');
  });
});

describe('runMatch marker edges', () => {
  it('reassembles a CRLF line split between the CR and the LF', async () => {
    const { end } = await run([{ stderr: `${LOAD_FAILED} a\r` }, { sleep: 30 }, { stderr: '\nnext\r\n' }]);
    expect(end.aborted?.lines).toEqual([`${LOAD_FAILED} a`]);
  });

  it('collects markers arriving on stdout and stderr together', async () => {
    const { end } = await run([{ stdout: `${UNSUPPORTED}: out\n`, stderr: `${LOAD_FAILED} err\n` }, { sleep: 10_000 }]);
    expect(end.aborted?.lines).toHaveLength(2);
    expect(end.aborted?.lines).toEqual(expect.arrayContaining([`${LOAD_FAILED} err`, `${UNSUPPORTED}: out`]));
    expect(end.exitCode).toBeNull();
  });

  it('is case-sensitive', async () => {
    const { end } = await run([{ stdout: `${UNSUPPORTED.toLowerCase()}\n` }]);
    expect(end.aborted).toBeNull();
  });

  it('returns the lines collected so far when the AbortSignal fires inside a marker window', async () => {
    const ac = new AbortController();
    const { end, tmp } = await run([{ stderr: `${UNSUPPORTED}: A\n` }, { sleep: 10_000 }], {
      signal: ac.signal,
      abortCollectMs: 5000,
      onStarted: () => setTimeout(() => ac.abort(), 300),
    });
    expect(end).toMatchObject({ exitCode: null, timedOut: false, aborted: { lines: [`${UNSUPPORTED}: A`] } });
    expect(end.durationMs).toBeLessThan(3000);
    expect(existsSync(tmp)).toBe(false);
  });

  it('ignores a marker printed after an AbortSignal kill', async () => {
    const ac = new AbortController();
    const { end } = await run([{ ignoreTerm: true }, { sleep: 400 }, { stderr: `${UNSUPPORTED}: late\n` }, { sleep: 10_000 }], {
      signal: ac.signal,
      killGraceMs: 1200,
      onStarted: () => setTimeout(() => ac.abort(), 100),
    });
    expect(end).toMatchObject({ exitCode: null, aborted: null, timedOut: false });
  });
});

describe('runMatch abort and kill edges', () => {
  it('kills the grandchild when the AbortSignal fires', async () => {
    vi.stubEnv('FAKE_FORGE', JSON.stringify([{ grandchild: true }, { sleep: 10_000 }]));
    const ac = new AbortController();
    let stdout = '';
    const end = await runMatch(REQ, {
      command: process.execPath,
      argsPrefix: [FAKE],
      cwd: CWD,
      killGraceMs: 300,
      signal: ac.signal,
      onStdout: (c) => {
        stdout += c;
        if (stdout.includes('\n')) ac.abort();
      },
    });
    expect(end).toMatchObject({ exitCode: null, timedOut: false, aborted: null });
    const pid = Number(/grandchild (\d+)/.exec(stdout)![1]);
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false));
  });

  it('does not set timedOut when the budget expires after an abort', async () => {
    const ac = new AbortController();
    const { end } = await run([{ ignoreTerm: true }, { sleep: 10_000 }], {
      signal: ac.signal,
      budgetMs: 400,
      killGraceMs: 1000,
      onStarted: () => setTimeout(() => ac.abort(), 100),
    });
    expect(end).toMatchObject({ timedOut: false, aborted: null, exitCode: null });
    expect(end.durationMs).toBeGreaterThanOrEqual(1000);
  });

  it('kills at once and cleans up when the signal is already aborted', async () => {
    const tmp = privateTmpdir();
    vi.stubEnv('FAKE_FORGE', JSON.stringify([{ sleep: 10_000 }]));
    const end = await runMatch(REQ, { command: process.execPath, argsPrefix: [FAKE], cwd: CWD, signal: AbortSignal.abort() });
    expect(end).toMatchObject({ exitCode: null, timedOut: false, aborted: null });
    expect(end.durationMs).toBeLessThan(3000);
    expectEmptyAndRemove(tmp);
  });

  it('leaves no timers or abort listeners behind after the run ends', async () => {
    const ac = new AbortController();
    const timeouts = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const before = timeouts();
    vi.stubEnv('FAKE_FORGE', '[]');
    await runMatch(REQ, { command: process.execPath, argsPrefix: [FAKE], cwd: CWD, signal: ac.signal });
    expect(timeouts()).toBe(before);
    expect(getEventListeners(ac.signal, 'abort')).toHaveLength(0);
  });

  it('kills the child and removes the temp dir before rejecting when onStarted throws', async () => {
    const tmp = privateTmpdir();
    vi.stubEnv('FAKE_FORGE', JSON.stringify([{ sleep: 10_000 }]));
    const started = Date.now();
    await expect(
      runMatch(REQ, {
        command: process.execPath,
        argsPrefix: [FAKE],
        cwd: CWD,
        budgetMs: 5000,
        killGraceMs: 100,
        onStarted: () => {
          throw new Error('started callback failed');
        },
      }),
    ).rejects.toThrow('started callback failed');
    expect(Date.now() - started).toBeLessThan(3000);
    expectEmptyAndRemove(tmp);
  });

  it('kills the child, removes the temp dir, and rejects when onStdout throws', async () => {
    const tmp = privateTmpdir();
    vi.stubEnv('FAKE_FORGE', JSON.stringify([{ grandchild: true }, { sleep: 10_000 }]));
    let pid = 0;
    const started = Date.now();
    await expect(
      runMatch(REQ, {
        command: process.execPath,
        argsPrefix: [FAKE],
        cwd: CWD,
        killGraceMs: 100,
        onStdout: (c) => {
          pid = Number(/grandchild (\d+)/.exec(c)?.[1] ?? 0);
          throw new Error('stdout callback failed');
        },
      }),
    ).rejects.toThrow('stdout callback failed');
    expect(Date.now() - started).toBeLessThan(3000);
    expectEmptyAndRemove(tmp);
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false));
  });
});

describe('runMatch inputs and isolation', () => {
  it('names deck files by position, never by deck content', async () => {
    const decks = ['../../etc/passwd\n', '/abs/path.dck', 'Name=../x\0y'];
    const { info } = await run([], {}, { ...REQ, decks });
    expect(Object.keys(info.files)).toEqual(['deck1.dck', 'deck2.dck', 'deck3.dck']);
    expect(Object.values(info.files)).toEqual(decks);
  });

  it('writes four 64 KB decks byte-identical', async () => {
    const decks = [1, 2, 3, 4].map((n) => `${n}✓`.repeat(16 * 1024).slice(0, 64 * 1024 - 2));
    const { info } = await run([], {}, { ...REQ, decks });
    expect(Object.values(info.files)).toEqual(decks);
  });

  it('passes -d with no file names for an empty deck list', async () => {
    const { info, tmp } = await run([], {}, { ...REQ, decks: [] });
    expect(info.args).toEqual(['-D', tmp, '-d', '-f', 'Commander', '-n', '1', '-c', '30']);
    expect(info.files).toEqual({});
  });

  it('gives concurrent runs separate temp dirs and removes both', async () => {
    const [a, b] = await Promise.all([run([{ sleep: 200 }], {}, { ...REQ, decks: ['A1', 'A2'] }), run([{ sleep: 200 }], {}, { ...REQ, decks: ['B1', 'B2'] })]);
    expect(a.tmp).not.toBe(b.tmp);
    expect(Object.values(a.info.files)).toEqual(['A1', 'A2']);
    expect(Object.values(b.info.files)).toEqual(['B1', 'B2']);
    expect(existsSync(a.tmp) || existsSync(b.tmp)).toBe(false);
  });

  it('rejects when cwd does not exist, without firing started or leaving a temp dir', async () => {
    const tmp = privateTmpdir();
    const onStarted = vi.fn();
    await expect(runMatch(REQ, { command: process.execPath, argsPrefix: [FAKE], cwd: '/nonexistent/forge-home', onStarted })).rejects.toThrow(/ENOENT/);
    expect(onStarted).not.toHaveBeenCalled();
    expectEmptyAndRemove(tmp);
  });

  it('rejects when the command is not executable', async () => {
    const onStarted = vi.fn();
    await expect(runMatch(REQ, { command: FAKE, argsPrefix: [], cwd: CWD, onStarted })).rejects.toThrow(/EACCES/);
    expect(onStarted).not.toHaveBeenCalled();
  });
});
