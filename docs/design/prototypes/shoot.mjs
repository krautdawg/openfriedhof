// Pictures for the landing page, the sample PDF, the mail logo and the review shots. Run: node shoot.mjs [img|shots]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = (f) => new URL(f, import.meta.url).href, path = (f) => fileURLToPath(new URL(f, import.meta.url));
mkdirSync(path('img'), { recursive: true }); mkdirSync(path('../shots'), { recursive: true });
const b = await chromium.launch({ channel: 'chrome' });
const open = async (file, width, height, colorScheme, deviceScaleFactor = 1) => { const p = await b.newPage({ viewport: { width, height }, colorScheme, deviceScaleFactor, reducedMotion: 'reduce' }); await p.goto(url(file)); await p.evaluate(() => document.fonts.ready); return p; };
const what = process.argv[2] ?? 'all';
if (what !== 'shots') {
  const logo = await b.newPage({ viewport: { width: 108, height: 108 } });
  await logo.setContent(`<style>body{margin:0}path:first-child{display:none}</style>${readFileSync(new URL('../favicon.svg', import.meta.url), 'utf8')}`); await logo.screenshot({ path: path('logo-mail.png'), omitBackground: true }); await logo.close();
  const pdf = await open('pdf-bescheid.html', 1000, 1123, 'light', 2);
  await pdf.locator('.a4').screenshot({ path: path('img/bescheid.png') });
  await pdf.pdf({ path: path('bescheid-beispiel.pdf'), preferCSSPageSize: true, printBackground: true, tagged: true });
  await pdf.close();
  for (const c of ['light', 'dark']) for (const [w, h, n] of [[1240, 900, ''], [390, 844, '-390']]) { const p = await open('app-uebersicht.html', w, h, c, 2); await p.screenshot({ path: path(`img/uebersicht${n}${c === 'dark' ? '-dark' : ''}.png`) }); await p.close(); }
}
const pages = [['index.html', 'landing'], ['app-uebersicht.html', 'uebersicht'], ['app-grab.html', 'grab'], ['app-beisetzung.html', 'beisetzung'], ['app-zustaende.html', 'zustaende'], ['mail-frist.de.html', 'mail-de'], ['mail-frist.en.html', 'mail-en']];
if (what !== 'img') for (const [f, n] of pages) for (const w of n.startsWith('mail') ? [360, 1280] : [360, 390, 768, 1280, 1920]) for (const c of ['light', 'dark']) {
  const p = await open(f, w, w < 400 ? 844 : w === 768 ? 1024 : w === 1920 ? 1080 : 800, c);
  await p.evaluate(async () => { document.querySelectorAll('img').forEach((x) => { x.loading = 'eager'; }); await Promise.all([...document.images].map((x) => x.decode().catch(() => {}))); });
  const over = await p.evaluate(() => Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('body *')].filter((e) => !e.closest('.hero-over, .skip, .vh')).map((e) => Math.round(e.getBoundingClientRect().right))) - innerWidth);
  if (over > 0) console.log('overflow', n, w, c, over, await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => !e.closest('.hero-over, .skip, .vh') && e.getBoundingClientRect().right > innerWidth + 0.6).map((e) => e.className || e.tagName).slice(0, 4).join(' | ')));
  if (n === 'landing') await p.screenshot({ path: path(`../shots/${n}-${w}-${c}-fold.png`) });
  if (n === 'landing' && w === 1280) { await p.focus('.hero .btn'); await p.screenshot({ path: path(`../shots/${n}-${w}-${c}-focus.png`) }); await p.click('label[for=k-Sarg]'); await p.locator('.try').screenshot({ path: path(`../shots/${n}-${w}-${c}-sarg.png`) }); await p.click('label[for=k-Urne]'); await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); }); }
  await p.setViewportSize({ width: w, height: await p.evaluate(() => document.documentElement.scrollHeight) }); // whole page in one screen, so sticky bars sit at the end
  await p.screenshot({ path: path(`../shots/${n}-${w}-${c}.png`) }); await p.close();
}
await b.close();
