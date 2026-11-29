function int(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}="${raw}": expected an integer from ${min} to ${max}`);
  }
  return value;
}

export function loadConfig() {
  return {
    port: int('PORT', 3000, 0, 65535),
    host: process.env.HOST || '127.0.0.1',
    cardDataDir: process.env.CARD_DATA_DIR || './data/cards',
    cardDataMaxAgeHours: int('CARD_DATA_MAX_AGE_HOURS', 24, 0, 100_000),
  };
}
