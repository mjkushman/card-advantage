import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { fixtureIndex, fixtureTags } from './helpers.js';

const PUBLIC = new URL('../public/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, PUBLIC), 'utf8');
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const app = buildApp({ index: await fixtureIndex(), updatedAt: new Date('2026-01-01T00:00:00Z'), tags: await fixtureTags() });

describe('static route probing', () => {
  it.each([
    '//index.html',
    '/index.html/',
    '/INDEX.HTML',
    '/Main.js',
    '/..%2fpackage.json',
    '/%2e%2e%2fpackage.json',
    '/..\\package.json',
    '/%5c..%5cpackage.json',
    '/index.html%00',
    '/index.html;x',
    '/../src/app.ts',
    '/public/main.js',
    '/main.js.map',
    '/app.css/',
    `/${'a'.repeat(10_000)}.js`,
  ])('returns 404 for %s', async (url) => {
    expect((await app.inject(url)).statusCode).toBe(404);
  });

  it.each(['OPTIONS', 'PUT', 'DELETE', 'PATCH'] as const)('returns 404 for %s on a static file', async (method) => {
    expect((await app.inject({ method, url: '/main.js' })).statusCode).toBe(404);
  });

  it('ignores query strings when serving a file', async () => {
    const res = await app.inject('/main.js?v=1');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(read('main.js'));
  });

  it('serves the same page for / with a script-like query string', async () => {
    const res = await app.inject('/?q=%3Cscript%3Ealert(1)%3C/script%3E');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(read('index.html'));
  });

  it('answers HEAD on an asset with its type and no body', async () => {
    const res = await app.inject({ method: 'HEAD', url: '/app.css' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toBe('');
  });

  it('sends the CSP on HEAD / too', async () => {
    const res = await app.inject({ method: 'HEAD', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it.each([
    ['ENOENT', 404],
    ['EACCES', 500],
  ])('maps a %s read error to %i', async (code, status) => {
    vi.mocked(readFile).mockRejectedValueOnce(Object.assign(new Error(code), { code }));
    expect((await app.inject('/main.js')).statusCode).toBe(status);
  });
});

describe('CSP compatibility of public files', () => {
  const files = readdirSync(PUBLIC).filter((f) => /\.(html|css|js)$/.test(f));

  it.each(files)('%s has no inline handlers, style attributes, or javascript: URLs', (name) => {
    const body = read(name);
    expect(body).not.toMatch(/\son[a-z]+\s*=/i);
    expect(body).not.toMatch(/style\s*=/i);
    expect(body).not.toMatch(/javascript:/i);
  });

  it('css loads nothing from outside the origin', () => {
    for (const name of files.filter((f) => f.endsWith('.css'))) {
      expect(read(name)).not.toMatch(/@import|url\(\s*['"]?(data:|https?:|\/\/)/i);
    }
  });

  it('scripts avoid eval-style sinks the CSP would block or that bypass escaping', () => {
    for (const name of files.filter((f) => f.endsWith('.js'))) {
      expect(read(name)).not.toMatch(/\beval\(|new Function|document\.write|insertAdjacentHTML|outerHTML|setTimeout\(\s*['"`]/);
    }
  });
});

describe('index.html accessibility wiring', () => {
  const page = read('index.html');
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);

  it('has unique ids', () => {
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('points every label and aria reference at an existing id', () => {
    const refs = [
      ...[...page.matchAll(/<label for="([^"]+)"/g)].map((m) => m[1]),
      ...[...page.matchAll(/aria-(?:describedby|labelledby)="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)),
      'form-error',
    ];
    expect(refs.filter((r) => !ids.includes(r))).toEqual([]);
  });

  it('never skips a heading level', () => {
    const levels = [...page.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]));
    expect(levels[0]).toBe(1);
    levels.forEach((level, i) => i && expect(level - levels[i - 1]).toBeLessThanOrEqual(1));
  });

  it('makes focus targets programmatically focusable', () => {
    expect(page).toMatch(/<h2 id="results-heading" tabindex="-1">Results<\/h2>/);
    expect(page).toMatch(/id="page-error"[^>]*tabindex="-1"/);
    expect(page).toMatch(/id="status" role="status"/);
  });

  it('keeps textareas without a name so a default submit leaks nothing into the URL', () => {
    expect(page).not.toMatch(/<textarea[^>]*\sname=/);
  });

  it('hides the results region and the form error until needed', () => {
    expect(page).toMatch(/<section id="results"[^>]*hidden/);
    expect(page).toMatch(/<p id="form-error"[^>]*hidden/);
  });
});
