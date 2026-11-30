import type { FastifyInstance } from 'fastify';
import { analyzeDecks, type AnalyzeInput } from '../analyzeDecks.js';
import { SCORING_VERSION } from '../analysis/scoring.js';
import type { CardStore } from '../cards/scryfallBulk.js';

const schema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['decks'],
    properties: {
      decks: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['source'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 80 },
            source: {
              type: 'object',
              additionalProperties: false,
              required: ['type', 'text'],
              properties: { type: { const: 'text' }, text: { type: 'string' } },
            },
          },
        },
      },
    },
  },
};

export function analyzeRoutes(app: FastifyInstance, store: CardStore): void {
  app.post<{ Body: AnalyzeInput }>('/api/analyze', { schema, bodyLimit: 128 * 1024 }, async (req, reply) => {
    if (!store.index || !store.tags) {
      return reply
        .code(503)
        .header('Retry-After', '10')
        .send({ error: 'CARD_DATA_UNAVAILABLE', message: 'Card data is still loading. Try again shortly.' });
    }
    return {
      cardDataUpdatedAt: store.updatedAt!.toISOString(),
      tagDataUpdatedAt: store.tags.updatedAt.toISOString(),
      scoringVersion: SCORING_VERSION,
      decks: analyzeDecks(req.body, { cards: store.index, tags: store.tags.index }, req.log),
    };
  });
}
