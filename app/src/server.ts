import { buildApp } from './app.js';
import { startCardData, startTagData, type CardStore } from './cards/scryfallBulk.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const store: CardStore = {};
const app = buildApp(store, true);
await app.listen({ port: config.port, host: config.host });
const bulkOptions = { dir: config.cardDataDir, maxAgeHours: config.cardDataMaxAgeHours, log: app.log };
startCardData(store, bulkOptions);
startTagData(store, bulkOptions);
