# 002 — Forge spike and forge-service runner (slices 2a.1 and 2a.2)

## Goal
Find out, with measurements, whether the pinned Forge 2.0.16 headless `sim` CLI can run Commander games in a container on the user's arm64 Mac fast and reliably enough to power the "Simulate games" feature. Then, only on GO, ship `forge-service`, the thin TypeScript runner described in 000 (contract v1).

**Status:** 2a.1 (sections A–C) shipped in PR #2 with verdict **GO-POD** (`002-forge-spike-results.md`). Section D (2a.2) is the remaining work. Where this spec and 000 differ, 000 is authoritative.

## Out of scope
- 2a.1: anything outside `forge-service/` and `docs/specs/002-forge-spike-results.md`.
- 2a.2: anything outside `forge-service/` and `.github/workflows/ci.yml` (one added job). Compose wiring, `app/src/forge/` (`toDck`, `parseSimLog`, the NDJSON client), golden decks, and contract tests all belong to 2b.
- **Log parsing in the runner.** The runner never counts `Game Result` lines, detects Turn 0 games or timeout markers, maps cards to decks, or decides success. Its only stdout/stderr inspection is the fatal-marker substring match (item 13). Everything else is the app's TS parser in 2b.
- amd64 verification, which happens in slice 10's CI job.
- Image size optimization, base image digest pinning, and Forge version bumps.
- Any Java source code. Any runtime npm dependency.

## Behavior

### A. Image (`forge-service/Dockerfile`)
1. Multi-stage build. All base images are multi-arch and run natively on arm64.
   - **fetch stage** (any Debian slim with `curl`, `bzip2`, `ca-certificates`):
     - `ARG FORGE_VERSION=2.0.16` and `ARG FORGE_SHA256=feb1338c2f4a8c62e9289b6270caa7fcc38f2441d5ec4d7cff237c2c1a3b15d0`. These are the only two places the version lives.
     - Download `https://github.com/Card-Forge/forge/releases/download/forge-${FORGE_VERSION}/forge-installer-${FORGE_VERSION}.tar.bz2`.
     - Verify with `sha256sum -c`. A mismatch fails the build.
     - Extract to `/opt/forge`. Keep only what `sim` needs: the `forge-gui-desktop-*-jar-with-dependencies.jar` and `res/`. If the spike shows more is needed, keep that too and note it in the results.
   - **runtime stage** `node:22-bookworm-slim`:
     - `COPY --from=eclipse-temurin:21-jre /opt/java/openjdk /opt/java/openjdk`, plus `JAVA_HOME` and `PATH`.
     - Copy `/opt/forge`, owned by root and read-only to the runtime user.
     - Add only the apt packages Forge proves to need (for example `fontconfig`). Every package added must be justified in the results doc.
     - `ENV FORGE_VERSION`, `FORGE_HOME=/opt/forge`, and `FORGE_JAR=<absolute jar path>`.
     - Run as `USER node`, with `HOME=/home/node`.
2. In 2a.1 the image has no runner, and the spike invokes `java` directly. 2a.2b adds the runner (item 19).
3. `forge-service/.dockerignore` excludes `node_modules`, `dist`, `spike/logs`, and `test`.

### B. Spike (`forge-service/spike/`)
4. `spike/decks/`: committed `.dck` files.
   - `d1.dck`–`d4.dck`: four 100-card Commander decks, each in a different color identity, transcribed from older official WotC Commander precon lists (long-printed cards only). Format:
     ```
     [metadata]
     Name=<short name, no slashes>
     [Commander]
     1 <commander>
     [Main]
     1 <card>
     ```
     Each deck must total exactly 100 cards.
   - `unknown-card.dck`: a copy of `d1` with one main-deck card replaced by `1 Zzyzx Nonexistent Card`.
   - `malformed.dck`: syntactically broken, for example with no `[Main]` and garbage lines.
5. `spike/run-spike.sh` (or `.mjs`, coder's choice) runs the whole matrix in item 6 with one command from the host, given a built image tag.
   - Every run uses `docker run --rm --network none --memory 3g`, as the image's default non-root user, with the decks mounted read-only.
   - The command is `java -Xmx2g -XX:+DisableExplicitGC -jar $FORGE_JAR sim …`, with cwd set to `FORGE_HOME`.
   - It writes each run's stdout and stderr to `spike/logs/<run-id>.stdout.log` and `.stderr.log`, and records exit code, wall time (host-side), and peak memory. Read peak memory from the container's cgroup `memory.peak` at exit if available, otherwise sample `docker stats`.
   - It appends a summary line per run to `spike/logs/summary.tsv`.
   - It is idempotent: re-running overwrites `logs/`.
6. **Run matrix.** All runs use `-f Commander`. The clock is 300 s unless stated.

   | ID | Decks | `-n` | Purpose |
   |---|---|---|---|
   | R1 | d1 d2 | 1 | Headless smoke test: completes with no X server or xvfb |
   | R2 | d1 d2 | 6 | 1v1 per-game time, decisive rate, starting player per game |
   | R3 | d1 d2 d3 d4 | 6 | Pod per-game time, decisive rate, starting player per game |
   | R4 | d1 d2 d3 d4 | 2, `-c 30` | Timeout behavior: markers, fake "has won", exit code, whether `-c` is per game |
   | R5 | d1 + missing path | 1 | Failed deck load: stdout markers and exit code (expected 0) |
   | R6 | malformed d2 | 1 | Broken deck file behavior |
   | R7 | unknown-card d2 | 1 | Whether Forge drops the card, fails the deck, or prints a warning |
   | R8 | d1 d2 | 1, `-s 42`, run twice | Whether `-s` is accepted and whether results repeat |
   | R9 | d1 d2 | 1, with `-q` | What `-q` suppresses, and whether `Turn:` lines survive |

   - **Card DB load time:** for every run, the time from process start until the first game-log line, read from timestamps the script adds per stdout line or from a marker line Forge prints. Report the median over all runs and the method used.
   - **Argument form:** find the working form for `-d` and `-D` (bare file names with `-D` vs absolute paths) and record it.
   - **Time budget:** if R3 is still running after 45 min, stop it, record what completed, and treat the result as failing G4.
7. **Results doc** `docs/specs/002-forge-spike-results.md`, filled in by the coder, at most about 2 pages:
   - **Environment:** Mac chip, Docker Desktop version and memory setting, image tag, image size, `java -version`.
   - **Verdict:** GO-POD, GO-1V1, or NO-GO, with each criterion G1–G6 marked pass or fail with its number.
   - **Measurements table per run:** exit code, wall time, card DB load time, and per game (from `Game Result` ms and wall time): outcome (win, draw, or timeout), winner slot, turn count, and starting slot. Plus peak memory per run.
   - **Log traps:** for each trap, the exact stdout strings observed, with short excerpts:
     - deck load failure and its exit code
     - `Stopping slow match as draw` and any fabricated "has won" after it
     - the `Game Outcome:` twin lines
     - whether `Game Result` lines are ever duplicated
   - **Facts for 2b:** the working `sim` argv, the player label format, whether `-s` is deterministic, whether the starting seat is fixed, unknown and malformed deck behavior, and what `-q` prints.
   - **Recommendations:** per-game clock, games per job, and kill budget constant (currently `120 + games × clock + 60`). Note any Sentry or network errors seen under `--network none` and whether they slowed anything.
   - **Dockerfile notes:** extra apt packages and extracted files, with reasons.
8. Commit the captured logs from `spike/logs/`, gzipped (`*.log.gz`) if the total exceeds 2 MB. They become parser fixtures in 2b.

### C. Go/no-go criteria
- **G1 Build.** The image builds on the arm64 Mac. With a one-character change to `FORGE_SHA256`, the build fails at the checksum step.
- **G2 Headless.** R1 completes as non-root with `--network none`, no X server or xvfb, and exactly one `Game Result` line.
- **G3 Detectable traps.** From stdout alone, a script can tell:
  - R5 and R6 are load failures (a marker line and zero `Game Result` lines)
  - R4's timed-out games apart from wins
  - the number of real games in R2 and R3, with `Game Result` count equal to `-n`
- **G4 Runtime.** For the shape under test, at least 50% of games end decisively (a `has won` that is not in a timeout segment). Also, `median load + 6 × mean per-game wall time` ≤ 30 min, so a default job fits in half an hour.
- **G5 Memory.** Peak container memory is at most 2.5 GB in R3.
- **G6 Load time.** The median card DB load is at most 120 s. If it's over, this isn't a no-go: the results recommend a new kill-budget constant.

**Verdict:**
- **GO-POD:** G1–G5 pass with R3 as the shape under G4. Proceed to step 2.
- **GO-1V1:** G1–G3 and G5 pass and the pod fails G4, but R2 passes G4. Stop after the results doc. The orchestrator asks the user whether to switch the default shape. Step 2 proceeds after that, since the runner is shape-agnostic.
- **NO-GO:** G1, G2, G3, or G5 fails and can't be fixed with Dockerfile packages or JVM flags within the spike, or both shapes fail G4. Stop after the results doc. Simulation slices (2b, 8, 9, 10) are paused pending a user decision.

### D. Runner (2a.2, GO-POD confirmed)

**Package**
9. `forge-service/` is a Node 22 TypeScript package (ESM, `"type": "module"`, `strict`, `NodeNext`, same compiler settings as `app/tsconfig.json`) with **zero runtime dependencies**.
   - Dev dependencies: `typescript`, `@types/node`, and `vitest`, at the versions `app/package.json` uses.
   - Scripts: `build` (`tsc` to `dist/`), `start` (`node dist/server.js`), `test` (`vitest run`), `typecheck` (covers `src` and `test`).
   - The existing `forge-service/.gitignore` and `.dockerignore` stay as they are.
10. CI: `.github/workflows/ci.yml` gains a `forge-service` job mirroring the `app` job (`npm ci`, `npm run typecheck`, `npm test` with `working-directory: forge-service`). It needs no Docker or Java.

**Runner module (`src/runner.ts`, 2a.2a)**

11. One exported function runs one match. Its inputs are the validated request (`decks: string[]` of `.dck` texts, `games`, `gameClockSeconds`, `seed?`), an `AbortSignal` for cancellation, and callbacks for "process started" and "stdout chunk". It resolves with the `end` fields: `{exitCode, timedOut, aborted, durationMs, stdoutTruncated, stderrTail}`. A failure before the process starts (temp dir, file write, or spawn `error` such as ENOENT) rejects with an error the server maps to 500, and the "started" callback never fires.
    - Injectable options (production defaults in parentheses): `command` (`JAVA_BIN`), `argsPrefix` (`-Xmx2g -XX:+DisableExplicitGC -jar <FORGE_JAR> sim`), `cwd` (`FORGE_HOME`), `budgetMs` (`(120 + games × gameClockSeconds + 60) × 1000`), `killGraceMs` (5000), `abortCollectMs` (1000), `stdoutCapBytes` (32 MiB), `stderrTailBytes` (64 KiB). Tests pass `process.execPath` and the fake script as `command`/`argsPrefix`.
12. **Run sequence.**
    1. `mkdtemp` under `os.tmpdir()` and write `deck1.dck…deckN.dck` in request order, UTF-8, exactly as received.
    2. Spawn with an argv array and no shell: `<argsPrefix> -D <tmp> -d deck1.dck … deckN.dck -f Commander -n <games> -c <gameClockSeconds>`, plus `-s <seed>` only when a seed is given. **Never `-q`.** Bare deck file names with `-D` is the form the spike proved (results, "Facts for 2b"). The child is `detached` so it leads its own process group, with cwd `cwd` and the server's environment (the image sets a writable `HOME=/home/node`).
    3. stdout is decoded as UTF-8 without splitting multi-byte characters and forwarded chunk by chunk to the callback until `stdoutCapBytes` (counted in bytes) have been forwarded. After that, chunks are read and discarded and `stdoutTruncated` becomes `true`. The child's stdout is never paused, so it can't block on a full pipe.
    4. stderr is not forwarded. The last `stderrTailBytes` are kept as `stderrTail` (UTF-8, a leading partial character may be dropped).
    5. The run ends when the child has exited **and** both pipes have closed. `exitCode` is the exit code, or `null` if a signal ended it. `durationMs` runs from spawn to end.
    6. The temp dir is removed (`rm -r --force`) in every case: normal exit, kill, abort, start failure, and server shutdown. A removal failure is logged and never changes the result.
13. **Fatal-marker fail-fast.** Both streams are scanned line by line (a line split across chunks is reassembled, and a final unterminated line is scanned at exit). The markers are a single exported constant: `An unsupported card was requested` and `Could not load deck` (substring match, case-sensitive).
    - On the first matching line, start an `abortCollectMs` window. Every matching line seen before the window closes (including the first) is collected in arrival order, at most 100 lines, each cut to 1,000 characters.
    - When the window closes, kill the process group (item 14) and end with `aborted: {lines}`. If the child exits on its own during the window (as R5 does), end right away with the lines collected so far.
    - Without a marker, `aborted` is `null`. Marker lines still appear in the forwarded stdout and in `stderrTail` as usual.
14. **Kill.** Killing means `SIGTERM` to the whole process group (`process.kill(-pid, …)`), then `SIGKILL` to the group if the child hasn't exited after `killGraceMs`. Kill triggers:
    - the budget timer, started at spawn: sets `timedOut: true`
    - the marker window closing: sets `aborted`
    - the `AbortSignal` (client disconnect or shutdown)

    Only the first trigger counts: a budget expiry during a marker window or after an abort neither re-kills nor sets `timedOut`. All timers are cleared when the run ends, so a finished run never kills a later one (or a reused PID).

**HTTP server (`src/config.ts`, `src/server.ts`, 2a.2b)**

15. Config comes from the environment, read once at startup: `PORT` (default 8080), `HOST` (default `0.0.0.0`), `JAVA_BIN` (default `java`), and the required `FORGE_HOME`, `FORGE_JAR`, `FORGE_VERSION`. Startup exits non-zero with a message naming the problem if a required variable is missing or `FORGE_JAR` doesn't exist.
16. `GET /healthz` returns `200 {"status":"ok","forgeVersion":"<FORGE_VERSION>"}`. An unknown path returns 404 `{error:"NOT_FOUND"}`. A known path with the wrong method returns 405 `{error:"METHOD_NOT_ALLOWED"}` with an `Allow` header.
17. `POST /v1/matches` implements contract v1 in 000. Checks run in this order, and every error is JSON with no streaming:
    1. **Single flight:** if a run is active, 503 `{error:"BUSY"}` with `Retry-After: 30`. The active run is unaffected.
    2. `Content-Type` must be `application/json` (parameters such as `; charset=utf-8` allowed), otherwise 415 `{error:"UNSUPPORTED_MEDIA_TYPE"}`.
    3. Body at most 300 KB, otherwise 413 `{error:"PAYLOAD_TOO_LARGE"}`. Stop reading once over the limit.
    4. Hand-written validation, unknown properties rejected at both levels. Any violation is 400 `{error:"BAD_REQUEST", message}` naming the field:
       - body: a JSON object
       - `decks`: array of 2–4 `{dck}` objects; `dck` a non-empty string, at most 64 KB in UTF-8 bytes, with no NUL character
       - `games`: integer 1–50
       - `gameClockSeconds`: integer 30–900
       - `seed`: optional integer 0–2147483647
    5. Run (item 11). A start failure is 500 `{error:"SPAWN_FAILED", message}` and frees the slot.
    6. On "started", send 200 `Content-Type: application/x-ndjson` and write one `{"type":"stdout","data":"<chunk>"}` line per forwarded chunk. When the run resolves, write exactly one final line `{"type":"end","forgeVersion","exitCode","timedOut","aborted","durationMs","stdoutTruncated","stderrTail"}` and end the response. A Forge-level failure (non-zero exit, load failure, abort, timeout) is still this 200 stream.
    - The slot is taken before the body is read and freed when the run ends or the request fails, in every path.
    - If the client disconnects before `end` is written, abort the run (item 14). No `end` line is written. The slot frees once the child is gone and the temp dir is removed.
    - No server timeout cuts a long response short. Only the kill budget ends a run (the maximum budget is about 12.6 h).
18. **Logging and shutdown.**
    - One JSON line per finished run on stdout: deck count, games, clock, exit code, `timedOut`, `aborted` (true/false and line count), `stdoutTruncated`, and duration. Never deck text, stdout, or marker lines.
    - On `SIGTERM` or `SIGINT`: stop accepting connections, abort any active run, wait for its kill and temp-dir removal, then exit 0. With no active run, exit 0 at once.
19. **Image (Dockerfile).** Add a build stage `FROM node:22-bookworm-slim` that runs `npm ci`, copies `tsconfig.json` and `src/`, and runs `npm run build`. The runtime stage copies `dist/` and `package.json` (needed for ESM resolution, no `node_modules`) to `/srv/forge-service/`, adds `EXPOSE 8080`, and sets `CMD ["node", "/srv/forge-service/dist/server.js"]`.
    - Use `CMD`, not `ENTRYPOINT`, so `spike/run-spike.sh`'s `docker run <image> sh -c 'java …'` still overrides it. `WORKDIR /opt/forge`, `USER node`, the env vars, and the pin ARGs stay unchanged. The spike script itself is not edited.

## Edge cases and errors
- Checksum mismatch or a failed download fails the build. There is no fallback mirror.
- R5 and R6 exit 0 with no games, or with a bogus Turn 0 game: the runner reports them as-is (R5 as `aborted` via `Could not load deck`). R6 has no marker, so it isn't aborted. The 2b parser rejects it.
- Request while busy: 503 with `Retry-After: 30`, and the active run's stream is unaffected.
- Client disconnects mid-run: the process group (including a grandchild) is killed, the temp dir is removed, no further writes happen, and the next request is accepted.
- Child ignores `SIGTERM`: `SIGKILL` after the grace period.
- Child writes more than the stdout cap: exactly the cap is forwarded, `stdoutTruncated: true`, and the child still runs to a normal exit.
- Child writes more than 64 KB to stderr: `stderrTail` is the last 64 KB.
- A marker split across two chunks is still detected. A marker on the last line with no newline is still detected.
- A marker followed by a clean exit within the window: ends at once with `aborted` set and the real exit code.
- More than 100 marker lines in the window: only the first 100 are returned.
- Budget expires during a marker window: `aborted` set, `timedOut: false`.
- Temp dir removal fails: logged, the response is unchanged, and the slot is freed.
- Invalid JSON, a non-object body, a wrong type, `games: 0`, `games: 51`, a float `games`, `gameClockSeconds: 29` or `901`, 1 deck, 5 decks, an empty `dck`, a 65 KB `dck`, a `dck` with NUL, a negative or float seed, a seed above 2147483647, or an extra property at either level: 400 naming the field.
- Spawn ENOENT (bad `JAVA_BIN`): 500 `SPAWN_FAILED`, no temp dir left behind, slot freed.

## Touch points
- 2a.1 (shipped): `forge-service/Dockerfile`, `.dockerignore`, `.gitignore`, `spike/`, `docs/specs/002-forge-spike-results.md`.
- 2a.2a, new: `forge-service/package.json`, `package-lock.json`, `tsconfig.json` (plus a test tsconfig if needed, as in `app/`), `src/runner.ts`, `test/runner.test.ts`, `test/fixtures/fake-forge.mjs`. Changed: `.github/workflows/ci.yml` (new job).
- 2a.2b, new: `forge-service/src/config.ts`, `src/server.ts`, `test/server.test.ts`. Changed: `forge-service/Dockerfile`.
- `test/fixtures/fake-forge.mjs` is a plain Node script driven by env vars (coder's choice of names) that can: print its argv, cwd, and the contents of the files in its `-D` dir; write N bytes to stdout or stderr; write a given line (with or without a trailing newline, optionally split across two writes) to either stream; sleep; ignore `SIGTERM`; spawn a long-sleeping grandchild and print its PID; and exit with a given code.
- Callers: none yet. 2b's `app/src/forge/` client consumes contract v1 as written in 000. Contract changes go to 000 first.

## UI
None.

## Test plan
**2a.1 (done):** G1–G6 as recorded in the results doc.

**2a.2, vitest, fake child only, no Forge or Docker.** Use short injected budgets, grace, and collect windows so the suite stays fast.

| Case | Maps to | Slice |
|---|---|---|
| argv is exactly `-D <tmp> -d deck1.dck … -f Commander -n G -c S` with no `-s` and no `-q`; with a seed, `-s <seed>` is appended; cwd is the injected `cwd` | 12 | a |
| During the run the deck files exist in request order with byte-identical contents | 12 | a |
| stdout chunks reach the callback in order and concatenate to the child's output, including multi-byte characters split across chunks | 12 | a |
| Exit code passes through (0 and non-zero); killed run reports `exitCode: null` | 12 | a |
| Temp dir is gone after normal exit, non-zero exit, budget kill, marker abort, signal abort, and spawn failure | 12 | a |
| Spawn ENOENT rejects, "started" never fires, no temp dir remains | 11, 12 | a |
| stdout over the cap: forwarded bytes equal the cap, `stdoutTruncated: true`, child exits normally | 12 | a |
| stderr over 64 KB: `stderrTail` is the last 64 KB | 12 | a |
| `An unsupported card was requested` on stderr: further marker lines within the window are collected, the child is killed after the window, `aborted.lines` matches, `timedOut: false` | 13 | a |
| `Could not load deck` on stdout followed by a clean exit: ends before the window closes, `aborted` set, real exit code | 13 | a |
| Marker split across two writes, and marker on a final line without newline: both detected | 13 | a |
| 150 marker lines: 100 returned; a 5,000-character marker line is cut to 1,000 | 13 | a |
| No marker: `aborted: null` | 13 | a |
| Budget: a sleeping fake gives `timedOut: true`, and its grandchild PID is dead afterwards (`process.kill(pid, 0)` throws) | 14 | a |
| `SIGTERM`-ignoring fake is gone only after the grace period | 14 | a |
| `AbortSignal` mid-run kills the group and resolves | 14 | a |
| Budget expiring inside a marker window doesn't set `timedOut` | 14 | a |
| Config: each missing required var, and a nonexistent `FORGE_JAR`, fails with a message | 15 | b |
| `/healthz` 200 with version; unknown path 404; `POST /healthz` 405 with `Allow` | 16 | b |
| Every 400 case in Edge cases names the field; 415; 413 over 300 KB; a valid 4 × 64 KB body is accepted | 17 | b |
| Happy path over real HTTP: 200 `application/x-ndjson`, every line parses, `stdout` lines then exactly one final `end` with all fields and `forgeVersion` | 17 | b |
| Single flight: a second request during a run gets 503 with `Retry-After: 30` and the first stream completes intact; a request after completion succeeds | 17 | b |
| Spawn failure: 500 `SPAWN_FAILED`, then the next request is accepted | 17 | b |
| Client destroys the socket mid-run: child and grandchild die, temp dir removed, next request accepted | 17 | b |
| A run longer than an injected short server `requestTimeout` still streams to `end` | 17 | b |
| Run log line has the listed fields and contains no deck text or stdout content | 18 | b |
| `SIGTERM` to a spawned server process with an active run: the child dies, the temp dir is removed, the server exits 0 | 18 | b |

**2a.2b manual integration check (tester, optional, needs Docker):** build the image; `docker run --rm <image> sh -c 'java -version'` still works and `spike/run-spike.sh` still runs R1. Start the image with `--network none` and default command, then `docker exec` a Node one-liner (curl isn't in the image) that posts d1 and d2 with `games: 1, gameClockSeconds: 300`: expect 200 NDJSON with exactly one `^Game Result:` line across the `stdout` chunks and `end.aborted: null`. Repeat with `unknown-card.dck`: expect `end.aborted.lines` naming `Zzyzx Nonexistent Card`, a total time well under a game's length, and no leftover dir under `/tmp`.

## Slices
1. **2a.1 Image and spike** (PR #2, merged). Verdict GO-POD.
2. **2a.2a Runner module and CI** (items 9–14). The package skeleton, `runner.ts`, the fake child, runner tests, and the CI job. No server and no image change, so it ships alone as a tested library. About 190 non-test lines and about 230 test lines (lockfile excluded).
3. **2a.2b HTTP server and image** (items 15–19), after 2a.2a merges. `config.ts`, `server.ts`, server tests, and the Dockerfile stage. About 190 non-test lines and about 200 test lines.

Together 2a.2 is about 800 changed lines with tests, so it's split. Each PR is based on `main`, with no stacking.

## Open questions
None. The earlier questions were resolved by the spike (G4 held with wide margin) and by 000 (progress streams from `Game Result` lines in one call).
