import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { codeAt, currentStep } from '../src/server/auth/totp.ts';
import { addRegister, sample, type Register } from '../tests/friedhof/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** Reading a list from the file to the register and back, on the desktop and on the phone. */
async function serious(page: Page) {
  const found: string[] = [];
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    found.push(...violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${colorScheme} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`));
  }
  return found;
}
/** Commit and undo ask for a fresh confirmation; in a full run the sign-in is older than that. */
async function confirm(page: Page) {
  const { secret } = JSON.parse(readFileSync('test-results/.e2e-admin.json', 'utf8')) as { secret: string };
  for (const off of [0, 1, 2]) if ((await page.request.post('/api/v1/auth/step-up', { data: { code: codeAt(secret, currentStep() + off) } })).ok()) break;
}
/** For looking at the screens: SHOTS=/some/folder. */
async function shots(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  for (const width of [390, 768, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-${colorScheme}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

const register = () => withDb((db, organizationId) => addRegister(db, organizationId));
/** With one cemetery there is nothing to choose. */
const choose = async (page: Page, r: Register) => {
  await expect(page.getByRole('button', { name: 'Vorschau ansehen' })).toBeVisible();
  const cemetery = page.getByRole('combobox', { name: 'Friedhof' });
  if (await cemetery.isVisible()) await cemetery.selectOption(r.cemeteryId);
};

test('a list of graves: preview with the state of each row, commit, and back again', async ({ page }) => {
  await signIn(page);
  const r = await register();
  await confirm(page);
  await page.goto('/app/einlesen');
  await expect(page.getByRole('heading', { name: 'Liste einlesen', level: 1 })).toBeVisible();
  await page.getByLabel('Tabelle', { exact: true }).setInputFiles({ name: 'gräber.csv', mimeType: 'text/csv', buffer: sample('excel-grab-pro-zeile.csv') });
  await choose(page, r);
  expect(await serious(page)).toEqual([]);
  await shots(page, 'import-1-file');
  await page.getByRole('button', { name: 'Vorschau ansehen' }).click();

  await expect(page.getByRole('heading', { name: 'Vorschau der Liste' })).toBeVisible();
  const row = (number: string) => page.locator('.imp-rows > li').filter({ hasText: number });
  await expect(page.locator('.imp-rows > li')).toHaveCount(8);
  await expect(row('B/02/03')).toContainText('unklar, nicht frei');
  await expect(row('B/02/03')).toContainText('„1989“ ist kein Tag');
  await expect(row('C/01/01')).toContainText('frei');
  expect(await serious(page)).toEqual([]);
  await shots(page, 'import-2-preview');

  // Leave one row out, then take the rest over.
  await page.getByRole('button', { name: 'Zeile 9 bearbeiten' }).click();
  await page.getByLabel('Diese Zeile auslassen').check();
  await shots(page, 'import-3-row');
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await page.getByRole('button', { name: '7 Gräber übernehmen' }).click();
  await expect(page.getByRole('heading', { name: 'Übernommene Liste' })).toBeVisible();
  await expect(page.getByText('Übernommen am')).toBeVisible();
  expect(await withDb((db) => db.selectFrom('grave').select('number').where('cemetery_id', '=', r.cemeteryId).orderBy('number').execute())).toHaveLength(7);
  await shots(page, 'import-4-done');

  await page.getByRole('button', { name: 'Übernahme zurücknehmen' }).click();
  await page.getByRole('button', { name: 'Alles aus dieser Liste löschen' }).click();
  await expect(page.getByRole('heading', { name: 'Zurückgenommene Liste' })).toBeVisible();
  expect(await withDb((db) => db.selectFrom('grave').select('number').where('cemetery_id', '=', r.cemeteryId).execute())).toHaveLength(0);
});

test('several sheets, unknown grave types and bank data, on the phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const r = await register();
  await page.goto('/app/einlesen');
  await choose(page, r);
  const file = page.getByLabel('Tabelle', { exact: true });
  await file.setInputFiles({ name: 'auszug.xlsx', mimeType: 'application/octet-stream', buffer: sample('friedaweb-auszug.xlsx') });
  await page.getByRole('button', { name: 'Vorschau ansehen' }).click();
  await page.getByLabel('Die Datei hat 2 Blätter. Welches soll es sein?').selectOption('Verstorbene');
  await page.getByRole('radio', { name: 'eine Bestattung' }).check();
  await page.getByRole('button', { name: 'Vorschau ansehen' }).click();
  await expect(page.getByText('Blatt „Verstorbene“')).toBeVisible();
  await expect(page.locator('.imp-rows > li').filter({ hasText: '?99' })).toContainText('ist keine Grabnummer');

  await page.goto('/app/einlesen');
  await choose(page, r);
  await file.setInputFiles({ name: 'liste.csv', mimeType: 'text/csv', buffer: Buffer.from('Grab;Grabart;IBAN;Bemerkung\nA/1;Doppelgrab;DE02120300000000202051;frei\n') });
  await page.getByRole('button', { name: 'Vorschau ansehen' }).click();
  await expect(page.getByText('Nicht gespeichert, weil es Bankdaten sind: IBAN.')).toBeVisible();
  await expect(page.getByText('Noch lässt sich nichts übernehmen.')).toBeVisible();
  await page.getByLabel('Grabart für Doppelgrab').selectOption({ label: 'Wahlgrab' });
  expect(await serious(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shots(page, 'import-5-mapping');
  await page.getByRole('button', { name: 'Zuordnung anwenden' }).click();
  await expect(page.getByRole('button', { name: '1 Grab übernehmen' })).toBeEnabled();
});
