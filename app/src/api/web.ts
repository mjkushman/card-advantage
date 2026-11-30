import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const PUBLIC = new URL('../../public/', import.meta.url);
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const HTML_HEADERS = {
  'content-security-policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'referrer-policy': 'no-referrer',
};

export function webRoutes(app: FastifyInstance): void {
  const files = readdirSync(PUBLIC, { withFileTypes: true }).filter((f) => f.isFile() && TYPES[extname(f.name)]);
  for (const { name } of files) {
    const type = extname(name);
    const headers = {
      'content-type': `${TYPES[type]}; charset=utf-8`,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      ...(type === '.html' ? HTML_HEADERS : {}),
    };
    const serve = async (_req: FastifyRequest, reply: FastifyReply) => {
      const body = await readFile(new URL(name, PUBLIC)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      return body ? reply.headers(headers).send(body) : reply.callNotFound();
    };
    app.get(`/${name}`, serve);
    if (name === 'index.html') app.get('/', serve);
  }
}
