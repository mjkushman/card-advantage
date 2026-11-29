# 002 — Forge spike and forge-service runner (slice 2a)

## Goal
Find out, with measurements, whether the pinned Forge 2.0.16 headless `sim` CLI can run Commander games in a container on the user's arm64 Mac fast and reliably enough to power the "Simulate games" feature. Then, only on GO, ship `forge-service`, the thin TypeScript runner described in 000 (contract v1).

## Out of scope
- Anything outside `forge-service/` and `docs/specs/002-forge-spike-results.md`. **Do not edit** `app/`, the root `.gitignore`, `docker-compose.yml`, or `.github/`, because slice 1 is being built there concurrently. Compose wiring belongs to slice 2b.
- Log parsing in TS (`parseSimLog`), `toDck`, golden decks, and contract tests, which are all 2b. The spike may use `grep`/`awk` in its script to tally results.
- amd64 verification, which happens in slice 10's CI job.
- Image size optimization, base image digest pinning, and Forge version bumps.
- Any Java source code.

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
2. In step 1 (the spike), the image has no runner, and the spike invokes `java` directly. Step 2 adds the runner build and `CMD ["node", "dist/server.js"]`, with `EXPOSE 8080`.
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

### D. Runner (step 2, only after GO)
9. `forge-service/` is a Node 22 TypeScript package (ESM, `strict`) with **zero runtime dependencies**.
   - Dev dependencies: `typescript`, `@types/node`, and `vitest`, matching `app`'s test runner.
   - Scripts: `build`, `start`, `test`, `typecheck`.
   - `forge-service/.gitignore` lists `node_modules/` and `dist/`, so the root `.gitignore` isn't touched.
10. Config comes from the environment, read once at startup:
    - `PORT` (default 8080), `HOST` (default `0.0.0.0`)
    - `FORGE_HOME`, `FORGE_JAR`, and `FORGE_VERSION`, all required
    - `JAVA_BIN` (default `java`)

    Startup fails with a clear message if a required variable is missing or `FORGE_JAR` doesn't exist.
11. `GET /healthz` returns `200 {"status":"ok","forgeVersion":"<FORGE_VERSION>"}`. Any other path returns 404 `{error:"NOT_FOUND"}`, and a wrong method returns 405.
12. `POST /v1/matches` implements contract v1 from 000.
    - **Body:** JSON, at most 300 KB (otherwise 413). `Content-Type` must be `application/json` (otherwise 415). Validation is hand-written, with unknown properties rejected.
      - `decks`: array of 2–4 `{dck}` items, where `dck` is a non-empty string of at most 64 KB (UTF-8 bytes) with no NUL characters
      - `games`: integer 1–50
      - `gameClockSeconds`: integer 30–900
      - `seed`: optional integer 0–2147483647
    - Any violation returns 400 `{error:"BAD_REQUEST", message}` naming the field.
    - **Single flight:** while a run is active, returns 503 `{error:"BUSY"}` with `Retry-After: 30`.
    - **Run:**
      1. Create a fresh temp dir (`mkdtemp`) and write `deck1.dck…deckN.dck` in request order.
      2. Spawn `JAVA_BIN` with an argv array (never a shell), using the argument form recorded by the spike, with cwd `FORGE_HOME` and `HOME` set to a writable directory.
      3. The kill budget is `120 + games × gameClockSeconds + 60` seconds, or the constant recommended by the spike. When it passes, kill the whole process group (SIGTERM, then SIGKILL after 5 s) and set `timedOut: true`.
      4. If the client disconnects before the response, kill the run the same way.
      5. Remove the temp dir in every case, including spawn failure and kill.
    - **Output capture:** read stdout continuously, keeping the first 32 MB and discarding the rest (setting `stdoutTruncated: true`), so the child never blocks on a full pipe. Keep the last 64 KB of stderr.
    - **Response 200:** `{forgeVersion, exitCode, timedOut, durationMs, stdout, stdoutTruncated, stderrTail}`. A Forge-level failure (a deck that won't load, a non-zero exit) is still 200. `exitCode` is `null` if the process was killed by a signal.
    - **Spawn failure** (for example ENOENT): 500 `{error:"SPAWN_FAILED", message}`, and the single-flight slot is released.
13. **Logging:** one line per run with deck count, games, clock, exit code, `timedOut`, and duration. Never log deck text or stdout.
14. **Shutdown:** on SIGTERM or SIGINT, kill any active run, remove its temp dir, close the server, and exit 0.
15. **Testability:** the spawn command and the kill budget are injectable, so tests run a fake child process (a small Node script) instead of Java.

## Edge cases and errors
- Checksum mismatch or a failed download fails the build. There is no fallback mirror.
- The spike finds Forge needs a writable path under `FORGE_HOME`: point it at a writable location via env or flag if Forge supports that, otherwise make only that subpath writable. Record which.
- Sentry or network errors under `--network none`: acceptable if the run still completes. Record any added delay.
- R5 and R6 exit 0 with no games (expected): G3 depends on detecting this from stdout.
- `Game Result` count doesn't match `-n` in R2 or R3 for reasons other than load failure: G3 fails. Record the excerpt.
- Runner, request while busy: 503, and the active run is unaffected.
- Runner, client disconnects mid-run: the process group is killed, the temp dir is removed, and the next request is accepted.
- Runner, child ignores SIGTERM: SIGKILL after 5 s.
- Runner, child writes more than 32 MB: the response is capped, `stdoutTruncated: true`, and the child still exits normally.
- Runner, invalid JSON, a wrong type, `games: 0`, `games: 51`, 1 deck, 5 decks, a 65 KB deck, a float seed, or an extra property: 400.

## Touch points
- New: `forge-service/Dockerfile`, `.dockerignore`, `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `src/server.ts`, `src/runner.ts` (plus `src/config.ts` if wanted), `test/*.test.ts`, `test/fixtures/fake-forge.mjs`, `spike/run-spike.sh`, `spike/decks/*.dck`, `spike/logs/*`.
- New: `docs/specs/002-forge-spike-results.md`.
- Callers: none yet. 2b's `app/src/forge/` client consumes contract v1. If the spike changes any contract fact (argv form, budget constant), record it in the results doc. The planner then updates 000 and 2b, and the coder doesn't edit 000.

## UI
None.

## Test plan
**Step 1 (spike), run by the coder and re-checked by the tester:**
- G1: a clean build succeeds. A build with a tampered `FORGE_SHA256` (`--build-arg`) fails at the checksum step.
- `docker run --rm <image> id` shows a non-root user. `java -version` shows Temurin 21 on aarch64.
- `run-spike.sh` runs R1–R9 end to end with one command, writing logs plus `summary.tsv`.
- The tester spot-checks that the numbers in the results doc match `summary.tsv` and the logs (counts of `Game Result` lines, timeout markers, exit codes) for R2, R3, and R4, and that the verdict follows from section C.

**Step 2 (runner), vitest with a fake child and no Forge or Docker:**

| Case | Maps to |
|---|---|
| Config: a missing required var or missing jar fails startup with a message | 10 |
| `/healthz` 200 with the version; unknown path 404; wrong method 405 | 11 |
| Validation: each bad input in Edge cases gives 400 naming the field; 413 over 300 KB; 415 for a wrong content type | 12 |
| Happy path: the fake child receives the expected argv and cwd, and the deck files exist with the right contents during the run; response fields are correct | 12 |
| Temp dir is removed after success, failure exit, kill, and spawn failure | 12 |
| Kill budget: a fake that sleeps past an injected short budget gives `timedOut: true`, a null or signal exit, and the process group is dead (no orphaned grandchild) | 12 |
| SIGTERM-ignoring fake is SIGKILLed after 5 s (injectable grace period allowed) | 12 |
| Single flight: a second request during a run gets 503 with `Retry-After: 30`; a request after completion succeeds | 12 |
| Client abort mid-run kills the child and frees the slot | 12 |
| Output cap: a fake writing more than 32 MB (an injectable cap is fine) gives a truncated stdout, the flag set, and the child completes; stderr tail is the last 64 KB | 12 |
| Spawn ENOENT gives 500 `SPAWN_FAILED` and frees the slot | 12 |
| Logs contain no deck text | 13 |
| SIGTERM to the server kills the active child and removes the temp dir | 14 |

**Step 2 manual check (tester):** start the built image with `--network none`, `docker exec` a `curl` (or a Node one-liner, if curl isn't in the image) to `POST /v1/matches` with d1 and d2, `games: 1`, and confirm a 200 with exactly one `Game Result` line in `stdout`.

## Slices
1. **2a.1 Image and spike:** Dockerfile (no runner), `spike/`, captured logs, and the results doc with the verdict. This ships alone, and it may be over 400 lines only because of `.dck` fixtures and logs.
2. **2a.2 Runner** (only on GO, or after the user's shape decision on GO-1V1): the TS package, the Dockerfile runtime additions, and tests.

## Open questions
- Are the G4 thresholds right (at least 50% decisive, and a default 6-game job at most 30 min)? They're used as stated unless the user objects.
- Should simulations report progress per game? The design doc's running state shows "Simulating games: 412 / 1000", but contract v1 is one synchronous call per job, so slice 9 can only show an indeterminate bar. Calling `/v1/matches` with `games: 1` per game would give progress and seat rotation, but costs one card DB load per game. Decide after the spike's load-time number. Not needed for 2a.
