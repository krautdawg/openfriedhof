import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addExampleGraves, addRegister } from '../tests/friedhof/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** L1: from an empty office to copied cards, with statute, cemetery, search, grave page and files. All names are invented. */
test.describe.configure({ mode: 'serial' });
test.beforeEach(({ page }) => signIn(page));

const save = (page: Page) => page.getByRole('button', { name: 'Speichern', exact: true }).click();

test('statute: values come with their source, the missing ones are named, a person confirms', async ({ page }) => {
  await page.goto('/app/einstellungen/satzung');
  const fresh = page.getByRole('button', { name: 'Neue Satzung' });
  await expect(fresh.or(page.getByLabel('Name der Satzung'))).toBeVisible();
  if (await fresh.isVisible()) await fresh.click();
  await page.getByLabel('Name der Satzung').fill('Friedhofssatzung Beispielhausen');
  await page.getByLabel('Land', { exact: true }).selectOption({ label: 'Hessen' });
  await expect(page.getByText('Für Hessen gibt es keine Vorlage.')).toBeVisible();
  await page.getByLabel('Land', { exact: true }).selectOption({ label: 'Brandenburg' });
  await page.getByLabel('Kirchliches Gesetz').selectOption({ label: 'EKBO' });
  await page.getByRole('button', { name: 'Satzung anlegen' }).click();

  await expect(page.getByText('Noch nicht bestätigt.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Regeln bestätigen' })).toHaveCount(0);
  await expect(page.locator('.lacking li')).toHaveText(['Letzter Tag der Ruhezeit', 'Zahlungsfrist', 'Aufbewahrung der Bescheide', 'mindestens eine Grabart']);
  const urn = page.locator('#regeln-restRules li', { hasText: 'Urne: 20 Jahre' });
  await expect(urn.getByRole('link')).toHaveText(['§ 32 Abs. 1 BbgBestG', '§ 21 Abs. 3 Friedhofsgesetz ev. der EKBO']);

  if (process.env.SHOTS) for (const width of [390, 1280]) { await page.setViewportSize({ width, height: 900 }); await page.screenshot({ path: `${process.env.SHOTS}/open-${width}.png`, fullPage: true }); }
  await page.getByRole('button', { name: 'Ruhezeit und Verlängerung ändern' }).click();
  await page.getByRole('button', { name: 'Vor der Beisetzung ändern' }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/edit-1280.png`, fullPage: true });
  await page.locator('#regeln-before').getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByLabel('Letzter Tag der Ruhezeit').selectOption({ label: 'gleicher Kalendertag' });
  await save(page);
  await page.getByRole('button', { name: 'Gebühren ändern' }).click();
  await page.getByLabel('Zahlungsfrist (Tage)').fill('30');
  await page.getByLabel('Aufbewahrung der Bescheide (Jahre)').fill('10');
  await save(page);
  await expect(page.locator('#regeln-fees').getByText('eigener Wert')).toHaveCount(2);
  for (const [name, coffins, urns] of [['Wahlgrab', '1', '2'], ['Urnenwahlgrab', '0', '2']] as const) {
    await page.getByRole('button', { name: 'Grabart anlegen' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Name').fill(name);
    await sheet.getByLabel('Särge je Stelle').fill(coffins);
    await sheet.getByLabel('Urnen je Stelle').fill(urns);
    await save(page);
    await expect(sheet).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Regeln bestätigen' }).click();
  await expect(page.getByText(/^Bestätigt am/)).toBeVisible();
});

test('cemetery: numbering, a section and a plan', async ({ page }) => {
  await page.goto('/app/friedhoefe');
  await page.getByRole('button', { name: 'Friedhof anlegen' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name').fill('Alter Friedhof');
  await sheet.getByLabel('Satzung').selectOption({ label: 'Friedhofssatzung Beispielhausen' });
  await sheet.getByLabel('Erste Nummer').fill('412');
  await save(page);
  const c = page.getByRole('region', { name: 'Alter Friedhof' });
  await expect(c.getByText('erste Nummer 412')).toBeVisible();
  await c.getByLabel('Name des Feldes').fill('Feld A');
  await c.getByRole('button', { name: 'Feld anlegen' }).click();
  await expect(c.getByRole('button', { name: 'Feld A ändern' })).toBeVisible();
  await c.getByLabel('Plan hochladen').setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Beispiel') });
  await expect(c.getByRole('link', { name: 'Plan öffnen' })).toBeVisible();
});

test('cards: four fields, the next number, and an unreadable date stays unclear', async ({ page }) => {
  await page.goto('/app/graeber/neu');
  const cemetery = page.getByRole('combobox', { name: 'Friedhof', exact: true });
  await expect(page.getByLabel('Grabnummer')).toBeVisible();
  if (await cemetery.isVisible()) await cemetery.selectOption({ label: 'Alter Friedhof' });
  await page.getByLabel('Grabnummer').fill('K/09');
  await page.getByLabel('Grabart').selectOption({ label: 'Wahlgrab' });
  await page.getByLabel('Nutzungsberechtigte').fill('Muster, Ilse');
  await page.getByLabel('Ende des Nutzungsrechts').fill('14.05.2090');
  await expect(page.getByText('Gelesen als 14. Mai 2090.')).toBeVisible();
  await page.getByRole('button', { name: 'Speichern, nächste Karte' }).click();
  await expect(page.getByText('Gespeichert. Das Formular ist bereit')).toBeVisible();
  await expect(page.getByLabel('Grabnummer')).toHaveValue('K/10');
  await expect(page.getByLabel('Nutzungsberechtigte')).toHaveValue('');

  await page.getByRole('button', { name: 'Verstorbene eintragen' }).click();
  await page.getByLabel('Nachname').fill('Alt');
  await page.getByLabel('Beigesetzt am').fill('1989');
  await expect(page.getByText('Kein vollständiges Datum.')).toBeVisible();
  await page.getByRole('button', { name: 'Speichern, nächste Karte' }).click();
  await expect(page.getByLabel('Grabnummer')).toHaveValue('K/11');
  await expect(page.locator('.recent', { hasText: 'K/10' })).toContainText('unklar, nicht frei');
  await page.getByRole('link', { name: 'Grab K/09' }).click();
  await expect(page.getByRole('heading', { name: 'Geschützt bis 14. Mai 2090' })).toBeVisible();
});

test('list: search, state, and the page of one grave', async ({ page }) => {
  await withDb(async (db, org) => {
    if (!(await db.selectFrom('grave').select('id').where('number', '=', 'A/01/01').executeTakeFirst())) await addExampleGraves(db, await addRegister(db, org));
  });
  await page.goto('/app/graeber');
  const table = page.getByRole('table', { name: 'Gräber' });
  await expect(table).toBeVisible();
  await page.getByPlaceholder('Grabnummer oder Name').fill('Hanna Probe');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByRole('row', { name: 'A/01/03' })).toBeVisible();
  await page.getByPlaceholder('Grabnummer oder Name').fill('');
  await page.getByRole('combobox', { name: 'Stand', exact: true }).selectOption({ label: 'unklar, nicht frei' });
  await expect(table.getByRole('row', { name: 'K/10' })).toBeVisible();
  await expect(table.getByRole('row', { name: 'C/01/01' })).toHaveCount(0);
  await page.getByPlaceholder('Grabnummer oder Name').fill('gibt es nicht');
  await page.getByRole('button', { name: 'Alle Gräber zeigen' }).click();
  await expect(page.getByRole('combobox', { name: 'Stand', exact: true })).toHaveValue('');

  await table.getByRole('link', { name: 'A/01/02' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Grab A/01/02' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Geschützt bis 20. Juni 2032' })).toBeVisible();
  await expect(page.getByRole('group', { name: /Grab A\/01\/02: Nutzungsrecht bis 28.02.2027. Ruhe(zeit|frist) Käthe Müster, Urne, bis 20.06.2032/ })).toBeVisible();
});

test('grave: block, add and remove a paper, and delete only an unused one', async ({ page }) => {
  await page.goto('/app/graeber?q=C/01/01');
  await page.getByRole('link', { name: 'C/01/01' }).click();
  await page.getByRole('button', { name: 'Grab bearbeiten' }).click();
  await page.getByLabel('Gesperrt, weil').fill('Grundwasser zu hoch');
  await save(page);
  await expect(page.getByText('Gesperrt: Grundwasser zu hoch')).toBeVisible();
  await page.getByLabel('Datei oder Foto hinzufügen').setInputFiles({ name: 'Antrag.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Beispiel') });
  await expect(page.getByRole('link', { name: 'Antrag.pdf' })).toBeVisible();
  await page.getByRole('button', { name: 'Antrag.pdf löschen' }).click();
  await page.getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(page.getByText('Noch keine Datei an diesem Grab.')).toBeVisible();
  await page.getByRole('button', { name: 'Grab bearbeiten' }).click();
  await page.getByRole('button', { name: 'Grab löschen' }).click();
  await page.getByRole('button', { name: 'Grab C/01/01 endgültig löschen' }).click();
  await expect(page).toHaveURL(/\/app\/graeber$/);
  await page.goto('/app/graeber?q=A/01/01');
  await page.getByRole('link', { name: 'A/01/01' }).click();
  await page.getByRole('button', { name: 'Grab bearbeiten' }).click();
  await expect(page.getByLabel('Vorgemerkt für')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Grab löschen' })).toHaveCount(0);
});

test('every page is accessible and does not scroll sideways', async ({ page }) => {
  await page.goto('/app/graeber?q=A/01/01');
  const grave = (await page.getByRole('link', { name: 'A/01/01' }).getAttribute('href'))!.replace(/^\/app/, '');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of ['/graeber', '/graeber/neu', grave, '/friedhoefe', '/einstellungen/satzung']) {
      for (const width of [390, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/app${path}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.locator('.skeleton')).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} ${width}`).toBeLessThanOrEqual(width);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${path.split('/')[1]}-${path.split('/')[2]?.slice(0, 8) ?? 'x'}-${width}-${colorScheme}.png`, fullPage: true });
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.map((v) => `${path} ${width} ${colorScheme}: ${v.id} ${v.nodes[0]!.target}`)).toEqual([]);
      }
    }
  }
});
