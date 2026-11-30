import type { FastifyInstance } from 'fastify';
import type { CardStore } from '../cards/scryfallBulk.js';

export function healthRoutes(app: FastifyInstance, store: CardStore): void {
  app.get('/api/health', async (_req, reply) => {
    const { index, updatedAt, tags } = store;
    const body = {
      cardData: index ? { ready: true, updatedAt: updatedAt!.toISOString() } : { ready: false, updatedAt: null },
      tagData: tags
        ? { ready: true, updatedAt: tags.updatedAt.toISOString(), missingSlugs: tags.missingSlugs }
        : { ready: false, updatedAt: null, missingSlugs: [] },
    };
    return index && tags ? { status: 'ok', ...body } : reply.code(503).send({ status: 'starting', ...body });
  });
}
