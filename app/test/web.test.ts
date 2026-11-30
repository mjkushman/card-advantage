import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { deckText, fixtureIndex, fixtureTags } from './helpers.js';

const PUBLIC = new URL('../public/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, PUBLIC), 'utf8');
const app = buildApp({ index: await fixtureIndex(), updatedAt: new Date('2026-01-01T00:00:00Z'), tags: await fixtureTags() });
const CSP = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

describe('static page', () => {
  it.each(['/', '/index.html'])('serves %s as HTML with security headers', async (url) => {
    const res = await app.inject(url);
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': CSP,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-cache',
    });
    const body = res.body;
    expect(body.slice(0, body.indexOf('</head>'))).toContain('<meta name="color-scheme" content="light dark">');
    expect(body.match(/<h1[ >]/g)).toHaveLength(1);
    expect(body.indexOf('tokens.css')).toBeLessThan(body.indexOf('app.css'));
    expect(body).toContain('<script type="module" src="/main.js"></script>');
    expect(body).not.toMatch(/<script[^>]*>[^<]|<style|style=/);
  });

  it('serves every css and js file with its type and on-disk body', async () => {
    const assets = readdirSync(PUBLIC).filter((f) => /\.(css|js)$/.test(f));
    expect(assets).toEqual(expect.arrayContaining(['tokens.css', 'app.css', 'main.js']));
    for (const name of assets) {
      const res = await app.inject(`/${name}`);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
      expect(res.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
      expect(res.headers['content-security-policy']).toBeUndefined();
      expect(res.body).toBe(read(name));
    }
  });

  it.each(['/../package.json', '/%2e%2e/package.json', '/public/index.html', '/main.ts', '/.DS_Store', '/nope.js', '/tsconfig.json'])(
    'returns 404 for %s',
    async (url) => expect((await app.inject(url)).statusCode).toBe(404),
  );

  it('returns 404 for POST / and leaves the API alone', async () => {
    expect((await app.inject({ method: 'POST', url: '/' })).statusCode).toBe(404);
    expect((await app.inject('/api/health')).statusCode).toBe(200);
    const res = await app.inject({ method: 'POST', url: '/api/analyze', payload: { decks: [{ source: { type: 'text', text: deckText(['Tymna the Weaver'], []) } }] } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-security-policy']).toBeUndefined();
  });

  it('has four labeled deck boxes with helper text and the footer notice', () => {
    const page = read('index.html');
    for (const n of [1, 2, 3, 4]) {
      expect(page).toContain(`<label for="deck-${n}">Deck ${n} decklist</label>`);
      expect(page).toMatch(new RegExp(`<textarea id="deck-${n}"[^>]*aria-describedby="deck-${n}-help"`));
      expect(page).toContain(`id="deck-${n}-help"`);
    }
    expect(page.match(/<textarea/g)).toHaveLength(4);
    expect(page).toMatch(/<footer[\s\S]*Scryfall[\s\S]*Fan Content Policy[\s\S]*<\/footer>/);
  });
});

describe('styles', () => {
  it('keeps raw visual values out of app.css', () => {
    const css = read('app.css')
      .replace(/@media \(min-width: (480|768|1024)px\)/g, '')
      .replace(/\.visually-hidden \{[^}]*\}/, (block) => block.replaceAll('1px', ''));
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|light-dark\(|\d+(\.\d+)?px/i);
  });

  it('defines every token named in docs/design.md', () => {
    const design = readFileSync(new URL('../../docs/design.md', import.meta.url), 'utf8');
    const tableRows = design.split('\n').filter((line) => line.startsWith('| `--')).join('\n');
    const named = new Set(tableRows.match(/--[a-z][a-z0-9-]*/g));
    expect(named.size).toBeGreaterThan(30);
    const defined = new Set([...read('tokens.css').matchAll(/(--[a-z][a-z0-9-]*):/g)].map((m) => m[1]));
    expect([...named].filter((t) => !defined.has(t))).toEqual([]);
  });

  it('keeps the theme in one place', () => {
    const tokens = read('tokens.css');
    expect(tokens).toMatch(/:root \{\s*color-scheme: light dark;/);
    expect(tokens).not.toContain('prefers-color-scheme');
    const themeRules = [...tokens.matchAll(/\[data-theme[^{]*\{([^}]*)\}/g)].map((m) => m[1].trim());
    expect(themeRules).toEqual(['color-scheme: light;', 'color-scheme: dark;']);
  });

  it('sets inline code in the mono font at the surrounding size', () => {
    expect(read('app.css')).toMatch(/(^|\n)code \{[^}]*font-family: var\(--font-mono\);[^}]*font-size: inherit;/);
  });
});
