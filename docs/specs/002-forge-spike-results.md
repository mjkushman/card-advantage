# 002 — Forge spike results

> **Status: RUN 2026-11-28.** Every number below comes from `forge-service/spike/logs/` (`summary.tsv` plus gzipped per-run logs).

## How to run
```
docker build -t card-advantage/forge-service:spike forge-service
docker build --build-arg FORGE_SHA256=0eb1338c2f4a8c62e9289b6270caa7fcc38f2441d5ec4d7cff237c2c1a3b15d0 forge-service   # G1: must fail at sha256sum
forge-service/spike/run-spike.sh card-advantage/forge-service:spike
```

## Environment
| | |
|---|---|
| Mac chip | Apple M1 Pro (arm64), macOS 15.6.1 |
| Docker Desktop version, memory | Docker Desktop 4.100.1 (Engine 29.9.3), 7.65 GiB, 10 CPUs |
| Image tag, size | `card-advantage/forge-service:spike`, 1.16 GB |
| `java -version` | Temurin-21.0.13+9 LTS, aarch64 (`uname -m` in container: `aarch64`) |

## Verdict: GO-POD
| Criterion | Result | Evidence |
|---|---|---|
| G1 Build, tampered checksum fails | PASS | Clean build exit 0. Tampered build exit 1 at `[fetch 4/4]`: `forge.tar.bz2: FAILED` / `sha256sum: WARNING: 1 computed checksum did NOT match` |
| G2 Headless R1 | PASS | Exit 0 as `uid=1000(node)`, `--network none`, no X server or xvfb, no extra packages or JVM flags. 1 `Game Result` line |
| G3 Detectable traps | PASS, with one caveat | R5: marker + 0 results. R4: both timeouts marked. R2 and R3: 6 results each. **Caveat:** R6 (malformed) is not a load failure. It plays a Turn 0 "game" and prints a `Game Result`. It can still be told apart from stdout alone (see Log traps) |
| G4 Runtime (R3 pod) | PASS | 6/6 decisive (100%). 5.5 s median load + 6 × 24.7 s mean per-game wall = **2.6 min** (limit 30 min) |
| G5 Memory (R3 peak ≤ 2.5 GB) | PASS | R3 peak 1,095,835,648 B (1045 MiB). The highest of any run was R4 at 1088 MiB |
| G6 Load time (median ≤ 120 s) | PASS | Median 5.5 s over 11 runs (range 5.2–7.8 s) |

## Measurements
Card DB load time is the host-side time from process start to the `Simulation mode` line, read from `logs/<run>.stdout.ts.tsv`. It includes container startup. Peak memory is the container's cgroup `memory.peak`, read at exit. It was populated in every run, so no `docker stats` fallback was needed. Per-game values are formatted as outcome / winner slot / `Game Outcome: Turn` (Forge's global turn counter) / starting slot (first `Turn: Turn 1 (Ai(n)…)`) / `Game Result` ms.

| Run | Exit | Wall | Load | Peak mem | Games |
|---|---|---|---|---|---|
| A1 | 0 | 6.1 s | 5.9 s | 606 MiB | none: `Could not load deck - /decks/d1.dck` (absolute `-d` without `-D`) |
| R1 | 0 | 12.1 s | 7.8 s | 765 MiB | win/2/9/1/3973 |
| R2 | 0 | 32.6 s | 7.0 s | 865 MiB | win/2/8/2/2936 · win/1/12/1/2029 · win/1/11/2/2242 · win/2/8/2/1020 · win/1/13/1/15719 · win/2/9/2/1314 (mean 4.2 s) |
| R3 | 0 | 153.8 s | 5.2 s | 1045 MiB | win/2/53/2/31887 · win/4/23/1/18419 · win/1/21/1/11891 · win/2/19/2/13649 · win/3/37/1/55014 · win/2/36/1/17193 (mean 24.7 s, max 55.0 s) |
| R4 (`-c 30`) | 0 | 67.7 s | 6.9 s | 1088 MiB | timeout/fake 1/25/3/30113 · timeout/fake 1/22/3/30005 |
| R5 | 0 | 5.7 s | 5.5 s | 501 MiB | none: `Could not load deck - missing.dck, match cannot start` |
| R6 | 0 | 6.1 s | 5.5 s | 636 MiB | bogus win/2/0/–/413 (empty deck lost at Turn 0) |
| R7 | 0 | 8.6 s | 5.5 s | 668 MiB | win/2/9/1/2806 (unknown card dropped) |
| R8a (`-s 42`) | 0 | 11.8 s | 6.8 s | 671 MiB | win/2/12/1/4655 |
| R8b (`-s 42`) | 0 | 12.1 s | 5.4 s | 738 MiB | win/2/12/1/6353 |
| R9 (`-q`) | 0 | 11.1 s | 5.5 s | 727 MiB | win/2/14/–/5383 |

No Sentry or network errors appeared under `--network none` in any stdout or stderr. stderr has only card-DB noise (`… was not assigned to any set`, `Upcoming set …`) and AI `Warning: default … implementation` lines.

## Log traps
- **Failed deck load exits 0.** R5 prints `Could not load deck - missing.dck, match cannot start`, exits 0, and prints no `Game Result`. A1 also prints `No deck found in /home/node/.forge/decks/commander/` before the same marker.
- **Timeout with a fake winner (R4).** Each timed-out game prints `Stopping slow match as draw`, then a `Game Outcome` block with several winners (`Ai(1)… has won`, `Ai(2)… has won`, `Ai(4)… has won`, `Ai(3)… has lost`), then a fabricated `Game Result: Game 1 ended in 30113 ms. Ai(1)-Riku Mirror Mastery has won!`. The word "draw" never appears in that `Game Result` line. Detection rule: the game is a timeout if `Stopping slow match as draw` appears between the previous `Game Result` and this one. The marker comes *before* that game's log, because Forge prints the game log in one burst when the game ends (all 2,789 lines of R3 game 1 share one timestamp), while the timer line is printed live. `-c` is per game (30.1 s and 30.0 s).
- **`Game Outcome` twins.** Each decisive game says "has won" twice, in `Game Outcome: <label> has won because all opponents have lost` and in `Game Result: … <label> has won!`. Counting `has won` double-counts (`summary.tsv` `has_won` = 2 × games). Count only `^Game Result:` lines.
- **Duplicated `Game Result` lines:** none observed. Each run printed exactly `-n` lines (`uniq -d` over all logs is empty).
- **Malformed deck plays (R6).** `[Commander` with no closing bracket and garbage lines load as an empty deck named `Malformed`. Forge prints `Mulligan: Ai(1)-Malformed has kept a hand of 0 cards`, `Game Outcome: Turn 0`, `… has lost trying to draw cards from empty library`, then a normal-looking `Game Result: Game 1 ended in 413 ms. Ai(2)-Kaalia Heavenly Inferno has won!`. Detect it with `Game Outcome: Turn 0` or `kept a hand of 0 cards`.
- **Unknown card (R7)** is silently dropped. Stdout shows nothing. Only stderr prints `An unsupported card was requested: "Zzyzx Nonexistent Card" from "null".`, and the game plays with 99 cards.

## Facts for 2b
- **Argument form:** `java -Xmx2g -XX:+DisableExplicitGC -jar $FORGE_JAR sim -D <dir> -d deck1.dck deck2.dck … -f Commander -n N -c S [-s seed] [-q]`, with bare file names plus `-D`. Absolute `-d` paths without `-D` fail (A1). cwd is `/opt/forge`, which is read-only to `node`. No writable path under `FORGE_HOME` was needed. Forge only looked in `/home/node/.forge/`.
- **Player label:** `Ai(<slot>)-<deck Name>`, with slots 1..N in `-d` order. Match header: `Ai(1)-… vs Ai(2)-… - <n> games of Commander[ seed <s>]`.
- **Starting seat is not fixed.** R2 started 2,1,2,2,1,2. R3 started 2,1,1,2,1,1. R4 started 3,3.
- **`-s` is accepted and deterministic for one game.** R8a and R8b stdout are identical except the timing fields (`Match Duration`, `ended in N ms`). Seeded multi-game jobs weren't tested.
- **`-q`** drops all play-by-play, including the `Turn:`, `Phase:` and `Mulligan:` lines, so the starting seat is lost. It keeps the startup banner, the match header, stray `Correcting zone for …` lines, the `Game Outcome` block (turn count included), `Match Result`, and `Game Result`. A one-game R9 stdout is 1.2 KB, versus about 30–50 KB without `-q`.
- **Unknown cards** never fail the run. The app must validate card names itself, or scan stderr for `An unsupported card was requested`. **Malformed decks** produce a Turn 0 bogus result (see Log traps). `toDck` output should never be malformed, but the parser should reject `Turn 0` games.
- **Output timing:** stdout arrives per game, not per turn, so `Game Result` lines can drive per-game progress within one call.

## Recommendations
- **Shape: 4-player pod** (GO-POD). It was 100% decisive, at about 25 s per game.
- **Per-game clock: keep 300 s.** The slowest game in all runs took 55 s (R3 g5), so 300 s leaves more than 5× headroom.
- **Games per job: 6 is cheap.** It took 2.6 min for a pod. These measurements put 20 pod games at about 8–9 min, which is still well under 30 min. Because load is only about 5.5 s, the spec 000 open question (`games: 1` per call for progress) would cost about 22% overhead per pod game. Streaming `Game Result` lines is cheaper (see Facts).
- **Kill budget: keep `120 + games × clock + 60`.** Measured load is at most 7.8 s and the timeout overshoot is at most 0.12 s. The constant only bounds hangs, so tightening it gains nothing.
- **Caveats:** the sample is small (6 games per shape), and d1–d4 are precon approximations written from memory with many basics. Tuned real decks may run slower, so re-check per-game time once 2b's golden decks exist.

## Dockerfile notes
- Extracted only `forge-gui-desktop-2.0.16-jar-with-dependencies.jar` and `res/`. That was enough for every run.
- No extra apt packages. Headless sim ran on `node:22-bookworm-slim` as is (no fontconfig or X libs).
- `forge.sh`'s `-Dio.netty.tryReflectionSetAccessible=true -Dfile.encoding=UTF-8` were **not** added. No run needed them, and no netty or encoding errors appeared.
- Logs total 2.6 MB raw, so `spike/logs/*.log` and `*.stdout.ts.tsv` were gzipped after the run (312 KB, use `zgrep`). `summary.tsv` is left plain.
