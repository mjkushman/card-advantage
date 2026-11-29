import type { FastifyInstance } from 'fastify';
import type { CardStore } from '../cards/scryfallBulk.js';

export function healthRoutes(app: FastifyInstance, store: CardStore): void {
  app.get('/api/health', async (_req, reply) =>
    store.index
      ? { status: 'ok', cardData: { ready: true, updatedAt: store.updatedAt!.toISOString() } }
      : reply.code(503).send({ status: 'starting', cardData: { ready: false, updatedAt: null } }),
  );
}
