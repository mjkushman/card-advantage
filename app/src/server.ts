import { buildApp } from './app.js';
import { startCardData, type CardStore } from './cards/scryfallBulk.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const store: CardStore = {};
const app = buildApp(store, true);
await app.listen({ port: config.port, host: config.host });
startCardData(store, { dir: config.cardDataDir, maxAgeHours: config.cardDataMaxAgeHours, log: app.log });
