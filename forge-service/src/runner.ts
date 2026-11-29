import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export const FATAL_MARKERS = ['An unsupported card was requested', 'Could not load deck'];
const MAX_ABORT_LINES = 100;
const MAX_ABORT_LINE_CHARS = 1000;
const MARKER_OVERLAP = Math.max(...FATAL_MARKERS.map((m) => m.length)) - 1;
const hasMarker = (text: string) => FATAL_MARKERS.some((m) => text.includes(m));

export interface MatchRequest {
  decks: string[];
  games: number;
  gameClockSeconds: number;
  seed?: number;
}

export interface RunOptions {
  command: string;
  argsPrefix: string[];
  cwd: string;
  signal?: AbortSignal;
  /** If onStarted or onStdout throws, the process group is killed and runMatch rejects with that error once the child has exited and the temp dir is removed. */
  onStarted?: () => void;
  onStdout?: (chunk: string) => void;
  budgetMs?: number;
  killGraceMs?: number;
  abortCollectMs?: number;
  stdoutCapBytes?: number;
  stderrTailBytes?: number;
}

export interface RunEnd {
  exitCode: number | null;
  timedOut: boolean;
  aborted: { lines: string[] } | null;
  durationMs: number;
  stdoutTruncated: boolean;
  stderrTail: string;
}

export async function runMatch(req: MatchRequest, opts: RunOptions): Promise<RunEnd> {
  const dir = await mkdtemp(join(tmpdir(), 'forge-match-'));
  try {
    const names = req.decks.map((_, i) => `deck${i + 1}.dck`);
    await Promise.all(names.map((name, i) => writeFile(join(dir, name), req.decks[i], 'utf8')));
    const args = [...opts.argsPrefix, '-D', dir, '-d', ...names, '-f', 'Commander', '-n', String(req.games), '-c', String(req.gameClockSeconds)];
    if (req.seed !== undefined) args.push('-s', String(req.seed));
    return await runProcess(args, req, opts);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch((err) => console.error('forge-service: temp dir removal failed', dir, err));
  }
}

function runProcess(args: string[], req: MatchRequest, opts: RunOptions): Promise<RunEnd> {
  const {
    budgetMs = (120 + req.games * req.gameClockSeconds + 60) * 1000,
    killGraceMs = 5000,
    abortCollectMs = 1000,
    stdoutCapBytes = 32 * 1024 * 1024,
    stderrTailBytes = 64 * 1024,
  } = opts;

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(opts.command, args, { cwd: opts.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.on('error', reject);
    if (child.pid === undefined) return;
    const pid = child.pid;

    let trigger: 'budget' | 'marker' | null = null;
    let killed = false;
    let callbackError: { error: unknown } | null = null;
    const markerLines: string[] = [];
    const timers: NodeJS.Timeout[] = [];

    const signalGroup = (sig: NodeJS.Signals) => {
      try {
        process.kill(-pid, sig);
      } catch {}
    };
    const kill = () => {
      if (killed) return;
      killed = true;
      signalGroup('SIGTERM');
      timers.push(setTimeout(() => signalGroup('SIGKILL'), killGraceMs));
    };
    const callSafely = (callback: () => void) => {
      try {
        callback();
      } catch (error) {
        callbackError ??= { error };
        kill();
      }
    };

    const onLine = (line: string, marked: boolean) => {
      if (!marked && !hasMarker(line)) return;
      if (trigger === null && !killed) {
        trigger = 'marker';
        timers.push(setTimeout(kill, abortCollectMs));
      }
      if (trigger === 'marker' && !killed && markerLines.length < MAX_ABORT_LINES) markerLines.push(line.slice(0, MAX_ABORT_LINE_CHARS));
    };
    const lineScanner = () => {
      const decoder = new StringDecoder('utf8');
      let rest = '';
      let restMarked = false;
      return (chunk?: Buffer) => {
        const lines = (rest + (chunk ? decoder.write(chunk) : decoder.end())).split(/\r?\n/);
        rest = chunk ? lines.pop()! : '';
        lines.forEach((line, i) => onLine(line, i === 0 && restMarked));
        if (lines.length) restMarked = false;
        if (rest.length > 2 * MAX_ABORT_LINE_CHARS) {
          restMarked ||= hasMarker(rest);
          // Keep the reportable head plus a tail long enough to catch a marker or CR split across chunks; \0 blocks a match across the gap.
          rest = rest.slice(0, MAX_ABORT_LINE_CHARS) + '\0' + rest.slice(-MARKER_OVERLAP);
        }
      };
    };
    const scanOut = lineScanner();
    const scanErr = lineScanner();

    const outDecoder = new StringDecoder('utf8');
    let forwarded = 0;
    let stdoutTruncated = false;
    child.stdout.on('data', (chunk: Buffer) => {
      const room = stdoutCapBytes - forwarded;
      if (chunk.length > room) stdoutTruncated = true;
      if (room > 0) {
        const part = chunk.subarray(0, room);
        forwarded += part.length;
        const text = outDecoder.write(part);
        if (text) callSafely(() => opts.onStdout?.(text));
      }
      scanOut(chunk);
    });

    let stderrTail = Buffer.alloc(0);
    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = Buffer.concat([stderrTail, chunk]);
      if (stderrTail.length > stderrTailBytes) stderrTail = stderrTail.subarray(stderrTail.length - stderrTailBytes);
      scanErr(chunk);
    });

    timers.push(
      setTimeout(() => {
        if (trigger !== null || killed) return;
        trigger = 'budget';
        kill();
      }, budgetMs),
    );
    opts.signal?.addEventListener('abort', kill, { once: true });
    if (opts.signal?.aborted) kill();

    child.on('close', (code) => {
      scanOut();
      scanErr();
      timers.forEach(clearTimeout);
      opts.signal?.removeEventListener('abort', kill);
      let tailStart = 0;
      while (tailStart < stderrTail.length && (stderrTail[tailStart] & 0xc0) === 0x80) tailStart++;
      if (callbackError) return reject(callbackError.error);
      resolve({
        exitCode: code,
        timedOut: trigger === 'budget',
        aborted: trigger === 'marker' ? { lines: markerLines } : null,
        durationMs: Date.now() - started,
        stdoutTruncated,
        stderrTail: stderrTail.subarray(tailStart).toString('utf8'),
      });
    });

    if (opts.onStarted) callSafely(opts.onStarted);
  });
}
