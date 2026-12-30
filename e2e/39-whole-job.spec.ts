import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { codeAt, currentStep } from '../src/server/auth/totp.ts';
import { addDays, formatDate } from '../src/shared/dates.ts';
import { readyToIssue } from '../tests/friedhof/fees/example.ts';
import { addRegister, addTariff, EXAMPLE_DAY, sample } from '../tests/friedhof/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** The whole job of an office: read the list, work off three urgent graves, enter an urn, send the notice. No answer is replaced. */
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
/** The sample list, every day as far from today as it was from the day it was written for. */
const list = Buffer.from(new TextDecoder('windows-1252').decode(sample('excel-grab-pro-zeile.csv'))
  .replace(/(\d\d)\.(\d\d)\.(\d{4})/g, (_, d: string, m: string, y: string) => formatDate(addDays(`${y}-${m}-${d}`, Math.round((Date.parse(today) - Date.parse(EXAMPLE_DAY)) / 86_400_000)))));

/** Phone and desktop, light and dark: nothing scrolls sideways, axe finds nothing. SHOTS=dir keeps the pictures. */
async function look(page: Page, name: string) {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-${colorScheme}.png`, fullPage: true });
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.map((v) => `${name} ${width} ${colorScheme} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} ${width}`).toBeLessThanOrEqual(width);
  }
}

test('from the list to the notice', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  const r = await withDb(async (db, org) => {
    await db.updateTable('friedhof_settings').set({ rest_word: 'Ruhezeit' }).execute();
    await db.deleteFrom('text_template').where('organization_id', '=', org).execute();
    await readyToIssue(db, org);
    const reg = await addRegister(db, org, { cemetery: { name: 'Friedhof am Hang' } });
    await addTariff(db, reg);
    return reg;
  });
  // Taking over a list asks for a fresh confirmation.
  const { secret } = JSON.parse(readFileSync('test-results/.e2e-admin.json', 'utf8')) as { secret: string };
  for (const off of [0, 1, 2]) if ((await page.request.post('/api/v1/auth/step-up', { data: { code: codeAt(secret, currentStep() + off) } })).ok()) break;

  // ---- 1 The list
  await page.goto('/app/einlesen');
  await page.getByLabel('Tabelle', { exact: true }).setInputFiles({ name: 'gräber.csv', mimeType: 'text/csv', buffer: list });
  await expect(page.getByRole('button', { name: 'Vorschau ansehen' })).toBeVisible();
  const cemetery = page.getByRole('combobox', { name: 'Friedhof' });
  if (await cemetery.isVisible()) await cemetery.selectOption(r.cemeteryId);
  await page.getByRole('button', { name: 'Vorschau ansehen' }).click();
  await expect(page.locator('.imp-rows > li')).toHaveCount(8);
  await page.getByRole('button', { name: '8 Gräber übernehmen' }).click();
  await expect(page.getByRole('heading', { name: 'Übernommene Liste' })).toBeVisible();

  // ---- 2 Three urgent graves
  const deadlines = `/app/fristen?friedhof=${r.cemeteryId}`;
  const row = (number: string) => page.locator('.urgent > li').filter({ has: page.getByRole('link', { name: `Grab ${number}`, exact: true }) });
  await page.goto(deadlines);
  await expect(page.locator('.urgent > li').first()).toContainText('A/01/02');
  await page.getByRole('link', { name: 'Verlängerung vorbereiten, Grab A/01/02' }).click();
  await page.getByRole('button', { name: /^Recht bis .* verlängern$/ }).click();
  await expect(page.getByText(/^Verlängert bis/)).toBeVisible();

  await page.goto(deadlines);
  await expect(row('B/02/01').first()).toContainText('überfällig');
  await page.getByRole('link', { name: 'Bekanntmachung vorbereiten, Grab B/02/01' }).click();
  await page.getByRole('button', { name: 'Schild festhalten' }).click();
  const step = page.getByRole('dialog');
  await expect(step).toBeVisible();
  await look(page, 'step');
  await step.getByRole('button', { name: 'Festhalten' }).click();
  await expect(step).toBeHidden();

  // The card said "1989": someone looked it up in the old book.
  await page.goto(deadlines);
  await row('B/02/03').first().getByRole('link', { name: 'Grab B/02/03', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Grab B/02/03' })).toBeVisible();
  await expect(page.getByText('unklar, nicht frei').first()).toBeVisible();

  // ---- 3 The urn
  await page.goto('/app/beisetzungen');
  await page.getByRole('link', { name: 'Beisetzung vorbereiten' }).click();
  await page.getByLabel('Nummer, Name oder Grabart').fill('A/01/01');
  await page.getByRole('button', { name: /A\/01\/01.*Friedhof am Hang/ }).click();
  await page.getByRole('radio', { name: 'Stelle 2' }).click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByRole('radio', { name: 'Urne' }).click();
  await page.getByLabel('Tag der Beisetzung').fill(today);
  await expect(page.getByRole('heading', { name: /^Nein, es fehlen 15 Jahre/ })).toBeVisible();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByLabel('Nachname').fill('Neu');
  await page.getByLabel('Vornamen').fill('Nora');
  await page.getByLabel('Todestag', { exact: true }).fill(addDays(today, -12));
  await page.getByLabel('Tag der Einäscherung').fill(addDays(today, -8));
  await page.getByLabel('Art des Nachweises').selectOption({ label: 'Sterbeurkunde' });
  await page.getByLabel('Vorgelegt am').fill(addDays(today, -9));
  await page.getByLabel('Geprüft von').fill('Ruth Probe');
  await page.getByLabel('Auftrag von').fill('Erna');
  await page.getByRole('button', { name: /Beispiel/ }).first().click();
  await page.getByLabel('Nummer des Sterbefalls').fill('S 39');
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByText('Es fehlt nichts.')).toBeVisible();
  // The office knows who lies there: the list alone does not prove it.
  await page.getByRole('checkbox', { name: /Alle|alle/ }).last().check();
  await page.getByRole('button', { name: 'Ins Register eintragen' }).click();
  await expect(page.getByText(/^Eingetragen unter Nummer 1\./)).toBeVisible();

  // ---- 4 The grave with all its parts, then the notice
  const grave = (await withDb((db) => db.selectFrom('grave').select('id').where('cemetery_id', '=', r.cemeteryId).where('number', '=', 'A/01/01').executeTakeFirstOrThrow())).id;
  await page.goto(`/app/graeber/${grave}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Grab A/01/01' })).toBeVisible();
  for (const text of ['Nora Neu', 'Otto Beispiel', 'Erna Beispiel']) await expect(page.locator('.grave-people')).toContainText(text);
  await expect(page.getByRole('region', { name: /Gebühren|Bescheide/ })).toContainText('150,00');
  await look(page, 'grave');
  const print = await page.request.get((await page.getByRole('link', { name: 'Grabblatt drucken' }).getAttribute('href'))!);
  expect(print.headers()['content-type']).toBe('application/pdf');
  await page.getByRole('region', { name: /Gebühren|Bescheide/ }).getByRole('link', { name: /Bescheid/ }).first().click();
  // The holder is proposed as the one who pays.
  await expect(page.getByRole('heading', { level: 1, name: 'Bescheid entwerfen' })).toBeVisible();
  await expect(page.getByText('Erna Beispiel')).toBeVisible();
  await page.getByRole('button', { name: 'Entwurf anlegen' }).click();
  await expect(page.locator('.reckon .total')).toContainText(/1\.110,00\s€/);
  await page.getByRole('button', { name: 'Bescheid festsetzen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Bescheid \d{4}\/\d{3}$/ })).toBeVisible();
  await expect(page.locator('.until h2')).toHaveText(/Noch offen\s*1\.110,00\s€/);

  // What was urgent is done.
  await page.goto(deadlines);
  await expect(row('A/01/02').filter({ hasText: 'endet vor der Ruhezeit' })).toHaveCount(0);
  await expect(row('B/02/01').filter({ hasText: 'überfällig' })).toHaveCount(0);
});
