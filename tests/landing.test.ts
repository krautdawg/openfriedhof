import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { reqSerializer } from '../src/server/app.ts';
import { config } from '../src/server/config.ts';
import { BRAND } from '../src/shared/brand.ts';
import { setupOrganization, testApp } from './helpers.ts';

// The landing slot at / (docs/BUILDING-A-PRODUCT.md): static HTML per language, placeholders filled from the environment.
const ctx = await testApp();
beforeAll(() => setupOrganization(ctx.app));
afterAll(() => ctx.close());
const saved = { contactUrl: config.contactUrl, hostedSignupUrl: config.hostedSignupUrl, enHosts: config.enHosts, operatorLine: config.operatorLine, imprintUrl: config.imprintUrl, privacyUrl: config.privacyUrl, allowIndexing: config.allowIndexing };
afterEach(() => {
  Object.assign(config, saved);
});

const page = async (lang: 'de' | 'en') => (await ctx.app.inject({ url: `/?lang=${lang}` })).body;
const attrs = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1]!);

describe('landing page', () => {
  it.each([
    ['de', 'Demo öffnen', 'https://legal.example/de/impressum', 'https://legal.example/de/datenschutz'],
    ['en', 'Open the demo', 'https://legal.example/en/impressum', 'https://legal.example/en/datenschutz'],
  ] as const)('%s: the way into the app and legal links from the environment', async (lang, cta, imprint, privacy) => {
    Object.assign(config, { operatorLine: 'Muster GmbH, Musterweg 1', imprintUrl: 'https://legal.example/%LANG%/impressum', privacyUrl: 'https://legal.example/%LANG%/datenschutz' });
    const html = await page(lang);
    expect(html).not.toMatch(/%[A-Z_]+%/);
    expect(html).toContain('Muster GmbH, Musterweg 1.');
    expect(html).toContain(`<html lang="${lang}"`);
    expect(html).toContain(`href="/app/">${cta}`);
    expect(html).toContain(imprint);
    expect(html).toContain(privacy);
    expect(html).toContain(BRAND.sourceUrl);
  });

  it.each([['de', 'https://openfriedhof.saas-killer.de/'], ['en', 'https://openfriedhof.saas-killer.com/']] as const)('%s: names its own address, the other language and a preview picture that exists', async (lang, url) => {
    const html = await page(lang);
    expect(attrs(html, /<link rel="canonical" href="([^"]+)"/g)).toEqual([url]);
    expect(attrs(html, /<link rel="alternate" hreflang="([^"]+)"/g)).toEqual(['de', 'en', 'x-default']);
    const [image] = attrs(html, /<meta property="og:image" content="([^"]+)"/g);
    expect(image).toBe(`${url}landing/img/og-${lang}.png`);
    expect((await ctx.app.inject(new URL(image!).pathname)).statusCode).toBe(200);
  });

  it('shows only the source link when no operator, legal notice or privacy address is set', async () => {
    Object.assign(config, { operatorLine: '', imprintUrl: '', privacyUrl: '' });
    const html = await page('de');
    const foot = html.slice(html.indexOf('<footer'));
    expect(foot).toContain('Quellcode (AGPL-3.0)');
    expect(foot).not.toContain('Impressum');
    expect(foot).not.toContain('betrieben von');
    const cfg = (await ctx.app.inject('/api/v1/config')).json();
    expect(cfg.operator).toMatchObject({ line: '', imprintUrl: '', privacyUrl: '', sourceUrl: BRAND.sourceUrl });
  });

  it.each(['de', 'en'] as const)('%s: loads nothing from third parties and needs no script', async (lang) => {
    const html = await page(lang);
    const resources = [...attrs(html, /<(?:img|script)[^>]* src="([^"]+)"/g), ...attrs(html, /<link rel="(?:stylesheet|icon)" href="([^"]+)"/g)];
    expect(resources.length).toBeGreaterThan(1);
    for (const url of resources) expect(url, url).toMatch(/^\/(app|landing)\//);
    expect(html).not.toMatch(/<script(?! type="application\/ld\+json")/);
  });

  it('takes interest only by the contact link and stores nothing', async () => {
    config.contactUrl = 'https://example.org/contact';
    config.privacyUrl = 'https://legal.example/%LANG%/datenschutz';
    for (const [lang, note] of [['de', 'Kein Newsletter'], ['en', 'No newsletter']] as const) {
      const html = await page(lang);
      expect(html).toContain('href="https://example.org/contact"');
      expect(html).toContain(note);
      // The radio buttons of the example switch a drawing by CSS and send nothing.
      expect(html).not.toMatch(/<form|<input(?! type="radio")|<textarea/);
    }
  });

  it('offers the booking only with HOSTED_SIGNUP_URL', async () => {
    for (const lang of ['de', 'en'] as const) {
      config.hostedSignupUrl = '';
      const contact = await page(lang);
      expect(contact).not.toMatch(/signup|<!--/);
      expect(contact).toContain(`href="${config.contactUrl}"`);
      expect(contact).not.toMatch(/je Friedhof und Monat|per cemetery and month/);
      config.hostedSignupUrl = 'https://start.example.org/signup';
      const bookable = await page(lang);
      expect(bookable).toContain(`href="https://start.example.org/signup?lang=${lang}&amp;src=landing"`);
      expect(bookable).toContain(lang === 'de' ? '<b>15&nbsp;€ netto</b> (17,85&nbsp;€ mit 19&nbsp;% USt.) je Friedhof und Monat' : '<b>€15 net</b> (€17.85 with 19% VAT) per cemetery and month');
      expect(bookable).not.toMatch(/%[A-Z_]+%|<!--|noch nicht buchbar|open for booking/);
    }
  });

  it('promises nothing the law lane forbids and calls a grave no purchase', async () => {
    for (const signup of ['', 'https://start.example.org/signup']) {
      config.hostedSignupUrl = signup;
      for (const lang of ['de', 'en'] as const) {
        const html = await page(lang);
        expect(html).not.toMatch(/rechtssicher|rechtskonform|satzungskonform|(DSGVO|DSG-EKD|KDG|GDPR)[- ]?(konform|compliant)|amtlich|zertifi|certified|standsicher(?!heit)|Grab ?kauf|Grab kaufen|Grabbesitz|buy a grave|32[.,]000/i);
        expect(html).toContain('<code>/mcp</code>');
        // Catholic parishes need a signed contract first, so the offer says "on request" and never shows without the offer.
        expect(/Katholische Kirchengemeinde\? Gern auf Anfrage|A Catholic parish\? Ask us/.test(html)).toBe(signup !== '');
      }
    }
  });

  it('serves English on an EN host without a choice', async () => {
    config.enHosts = ['app.example.com'];
    const r = await ctx.app.inject({ url: '/', headers: { host: 'app.example.com' } });
    expect(r.body).toContain('<html lang="en"');
    expect(r.headers['content-language']).toBe('en');
  });

  it('keeps the repository free of mail addresses', async () => {
    for (const file of ['de.html', 'en.html']) expect(await readFile(join(config.landingDir, file), 'utf8'), file).not.toMatch(/[\w.-]+@[\w-]+\.\w+/);
  });

  it('answers /robots.txt and /sitemap.xml at the root, closed without ALLOW_INDEXING', async () => {
    config.allowIndexing = false;
    expect((await ctx.app.inject('/robots.txt')).body).toBe('User-agent: *\nDisallow: /\n');
    expect((await ctx.app.inject('/sitemap.xml')).statusCode).toBe(404);
    config.allowIndexing = true;
    const robots = (await ctx.app.inject({ url: '/robots.txt', headers: { host: 'app.example' } })).body;
    expect(robots).toMatch(/^Allow: \/\$$/m);
    expect(robots).toContain('Sitemap: http://app.example/sitemap.xml');
    expect((await ctx.app.inject({ url: '/sitemap.xml', headers: { host: 'app.example' } })).body.match(/<loc>/g)).toHaveLength(1);
  });

  it('logs requests without the visitor address', () => {
    const line = reqSerializer({ method: 'GET', url: '/', host: 'app.example', remoteAddress: '203.0.113.9', remotePort: 5555 } as never);
    expect(line).toEqual({ method: 'GET', url: '/', host: 'app.example' });
  });
});
