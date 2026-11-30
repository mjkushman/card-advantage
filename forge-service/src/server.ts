import { createServer, type IncomingMessage, type ServerOptions, type ServerResponse } from 'node:http';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig, type Config } from './config.js';
import { runMatch, type MatchRequest, type RunEnd } from './runner.js';

const MAX_BODY_BYTES = 300 * 1024;
const MAX_DCK_BYTES = 64 * 1024;
const ROUTES: Record<string, string> = { '/healthz': 'GET', '/v1/matches': 'POST' };
const MATCH_KEYS = ['decks', 'games', 'gameClockSeconds', 'seed'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const intIn = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

function sendJson(res: ServerResponse, status: number, body: object, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body));
}

function readBody(req: IncomingMessage, signal: AbortSignal): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      chunks.push(chunk);
      if (size <= MAX_BODY_BYTES) return;
      req.removeAllListeners('data');
      resolve(null);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    req.on('close', () => reject(new Error('client closed before sending the body')));
    signal.addEventListener('abort', () => reject(new Error('shutting down while reading the body')), { once: true });
  });
}

function parseMatch(body: unknown): MatchRequest | string {
  if (!isObject(body)) return 'body must be a JSON object';
  const extra = Object.keys(body).find((k) => !MATCH_KEYS.includes(k));
  if (extra) return `${extra} is not allowed`;
  const { decks, games, gameClockSeconds, seed } = body;
  if (!Array.isArray(decks) || decks.length < 2 || decks.length > 4) return 'decks must be an array of 2-4 decks';
  for (const [i, deck] of decks.entries()) {
    if (!isObject(deck)) return `decks[${i}] must be an object`;
    const extraDeckKey = Object.keys(deck).find((k) => k !== 'dck');
    if (extraDeckKey) return `decks[${i}].${extraDeckKey} is not allowed`;
    if (typeof deck.dck !== 'string' || !deck.dck) return `decks[${i}].dck must be a non-empty string`;
    if (Buffer.byteLength(deck.dck) > MAX_DCK_BYTES) return `decks[${i}].dck must be at most 64 KB`;
    if (deck.dck.includes('\0')) return `decks[${i}].dck must not contain NUL`;
  }
  if (!intIn(games, 1, 50)) return 'games must be an integer from 1 to 50';
  if (!intIn(gameClockSeconds, 30, 900)) return 'gameClockSeconds must be an integer from 30 to 900';
  if (seed !== undefined && !intIn(seed, 0, 2147483647)) return 'seed must be an integer from 0 to 2147483647';
  return { decks: decks.map((d: { dck: string }) => d.dck), games, gameClockSeconds, ...(seed !== undefined && { seed }) };
}

export function createMatchServer(config: Config, options: ServerOptions = {}) {
  let active: { controller: AbortController; done: Promise<void> } | null = null;

  async function handleMatch(req: IncomingMessage, res: ServerResponse, signal: AbortSignal) {
    const mediaType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (mediaType !== 'application/json') return sendJson(res, 415, { error: 'UNSUPPORTED_MEDIA_TYPE' });
    const raw = await readBody(req, signal);
    if (raw === null) {
      // Node destroys a Connection: close socket once its FIN is out; with unread input that RSTs away the 413, so linger briefly instead.
      res.once('finish', () => (req.socket.off('finish', req.socket.destroy), setTimeout(() => req.socket.destroy(), 1000).unref()));
      return sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE' }, { Connection: 'close' });
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'BAD_REQUEST', message: 'body must be valid JSON' });
    }
    const match = parseMatch(body);
    if (typeof match === 'string') return sendJson(res, 400, { error: 'BAD_REQUEST', message: match });

    const writeLine = (line: object) => {
      if (!res.destroyed) res.write(JSON.stringify(line) + '\n');
    };
    let end: RunEnd;
    try {
      end = await runMatch(match, {
        ...config.run,
        signal,
        onStarted: () => res.writeHead(200, { 'Content-Type': 'application/x-ndjson' }).flushHeaders(),
        onStdout: (data) => writeLine({ type: 'stdout', data }),
      });
    } catch (err) {
      if (res.headersSent) return void res.destroy();
      return sendJson(res, 500, { error: 'SPAWN_FAILED', message: err instanceof Error ? err.message : String(err) });
    }
    const { exitCode, timedOut, aborted, stdoutTruncated, durationMs } = end;
    console.log(JSON.stringify({ event: 'match', decks: match.decks.length, games: match.games, gameClockSeconds: match.gameClockSeconds, exitCode, timedOut, aborted: aborted !== null, abortedLines: aborted?.lines.length ?? 0, stdoutTruncated, durationMs }));
    if (res.destroyed) return;
    writeLine({ type: 'end', forgeVersion: config.forgeVersion, ...end });
    res.end();
  }

  const server = createServer({ requestTimeout: 30_000, ...options }, (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const method = ROUTES[path];
    if (!method) return sendJson(res, 404, { error: 'NOT_FOUND' });
    if (req.method !== method) return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: method });
    if (path === '/healthz') return sendJson(res, 200, { status: 'ok', forgeVersion: config.forgeVersion });
    if (active) return sendJson(res, 503, { error: 'BUSY' }, { 'Retry-After': '30' });

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    const done = handleMatch(req, res, controller.signal)
      .catch((err) => {
        console.error('forge-service: request failed:', err instanceof Error ? err.message : err);
        res.destroy();
      })
      .finally(() => {
        active = null;
      });
    active = { controller, done };
  });

  async function shutdown() {
    server.close();
    active?.controller.abort();
    await active?.done;
  }

  return { server, shutdown };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let config: Config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(`forge-service: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
  const { server, shutdown } = createMatchServer(config);
  server.listen(config.port, config.host, () => console.log(`forge-service: listening on ${config.host}:${config.port}`));
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => void shutdown().then(() => process.exit(0)));
}
