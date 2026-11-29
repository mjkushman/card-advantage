// Stand-in for Forge's sim CLI. FAKE_FORGE is a JSON array of steps run in order.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const steps = JSON.parse(process.env.FAKE_FORGE ?? '[]');
const args = process.argv.slice(2);

const write = (stream, data) => new Promise((resolve) => stream.write(data, resolve));

for (const step of steps) {
  if (step.print === 'args') {
    const dir = args[args.indexOf('-D') + 1];
    const files = Object.fromEntries(readdirSync(dir).sort().map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
    await write(process.stdout, JSON.stringify({ args, cwd: process.cwd(), files }) + '\n');
  }
  for (const name of ['stdout', 'stderr']) {
    if (step[name] === undefined) continue;
    const data = typeof step[name] === 'number' ? Buffer.alloc(step[name], 'x') : Buffer.from(step[name]);
    if (step.split) {
      const mid = Math.floor(data.length / 2);
      await write(process[name], data.subarray(0, mid));
      await sleep(30);
      await write(process[name], data.subarray(mid));
    } else {
      await write(process[name], data);
    }
  }
  if (step.sleep) await sleep(step.sleep);
  if (step.ignoreTerm) process.on('SIGTERM', () => {});
  if (step.grandchild) {
    const gc = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' });
    await write(process.stdout, `grandchild ${gc.pid}\n`);
  }
  if (step.exit !== undefined) process.exitCode = step.exit;
}
