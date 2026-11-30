import Fastify, { type FastifyError } from 'fastify';
import { analyzeRoutes } from './api/analyze.js';
import { healthRoutes } from './api/health.js';
import { webRoutes } from './api/web.js';
import type { CardStore } from './cards/scryfallBulk.js';

export function buildApp(store: CardStore, logger = false) {
  const app = Fastify({ logger, ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: err.statusCode === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', message: err.message });
    }
    req.log.error({ err }, 'Unhandled error');
    return reply.code(500).send({ error: 'INTERNAL' });
  });
  healthRoutes(app, store);
  analyzeRoutes(app, store);
  webRoutes(app);
  return app;
}
