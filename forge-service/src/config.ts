import { existsSync } from 'node:fs';
import type { RunOptions } from './runner.js';

export interface Config {
  port: number;
  host: string;
  forgeVersion: string;
  run: RunOptions;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  for (const name of ['FORGE_HOME', 'FORGE_JAR', 'FORGE_VERSION']) {
    if (!env[name]) throw new Error(`${name} is required`);
  }
  const { FORGE_HOME, FORGE_JAR, FORGE_VERSION } = env as Record<string, string>;
  if (!existsSync(FORGE_JAR)) throw new Error(`FORGE_JAR does not exist: ${FORGE_JAR}`);
  return {
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '0.0.0.0',
    forgeVersion: FORGE_VERSION,
    run: { command: env.JAVA_BIN ?? 'java', argsPrefix: ['-Xmx2g', '-XX:+DisableExplicitGC', '-jar', FORGE_JAR, 'sim'], cwd: FORGE_HOME },
  };
}
