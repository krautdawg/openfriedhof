import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addGrave, addRegister, type Register } from '../tests/friedhof/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** The round of stability checks on the phone: in walking order, with a defect, a photo and its deadline. */
async function serious(page: Page) {
  const found: string[] = [];
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    found.push(...violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${colorScheme} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`));
  }
  return found;
}
async function shots(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  for (const width of [1280, 768, 390]) for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-${colorScheme}.png`, fullPage: true });
  }
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');

test('the round goes from stone to stone and keeps what was found', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const r: Register = await withDb(async (db, organizationId) => {
    const reg = await addRegister(db, organizationId);
    const section = await db.insertInto('section').values({ organization_id: organizationId, cemetery_id: reg.cemeteryId, name: 'Feld A' }).returning('id').executeTakeFirstOrThrow();
    for (const n of ['A/10', 'A/2', 'A/1']) {
      const grave = await addGrave(db, reg, n, 'wahl', { section_id: section.id });
      await db.insertInto('marker').values({ organization_id: organizationId, grave_id: grave, description: 'Stehender Stein, Granit', height_cm: 110 }).execute();
    }
    return reg;
  });
  await page.goto('/app/standsicherheit');
  await expect(page.getByRole('heading', { name: 'Standsicherheit', level: 1 })).toBeVisible();
  const cemetery = page.getByRole('combobox', { name: 'Friedhof' });
  await expect(page.locator('.seg')).toBeVisible();
  if (await cemetery.isVisible()) await cemetery.selectOption(r.cemeteryId);
  await expect(page.locator('.mk-walk .nr')).toHaveText(['A/1', 'A/2', 'A/10']);
  expect(await serious(page)).toEqual([]);

  await page.getByRole('button', { name: 'A/1 prüfen', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Verfahren').fill('Druckprobe von Hand');
  await dialog.getByRole('radio', { name: 'kein Mangel festgestellt' }).check();
  await dialog.getByRole('button', { name: 'Speichern, weiter zu A/2' }).click();

  // The next stone is open already, with the same person and method.
  await expect(page.getByRole('heading', { name: 'A/2 prüfen' })).toBeVisible();
  await expect(dialog.getByLabel('Verfahren')).toHaveValue('Druckprobe von Hand');
  await dialog.getByRole('radio', { name: 'Gefahr' }).check();
  await dialog.getByLabel('Was ist der Mangel?').fill('Stein kippt nach vorn');
  await dialog.getByLabel('Was wurde sofort getan?').fill('Umgelegt und abgesperrt');
  await dialog.getByLabel('Foto (freiwillig)').setInputFiles({ name: 'stein.png', mimeType: 'image/png', buffer: PNG });
  expect(await serious(page)).toEqual([]);
  await shots(page, 'checks-2-sheet');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.mk-walk .nr')).toHaveText(['A/2', 'A/10']);

  await page.getByRole('radio', { name: 'alle' }).check();
  const first = page.locator('.mk-walk > li').first();
  await expect(first).toContainText('kein Mangel festgestellt, geprüft von Erika Mustermann am');
  await expect(first).toContainText('Druckprobe von Hand');
  await expect(page.locator('main')).not.toContainText('standsicher');
  await expect(page.locator('.mk-walk > li').nth(1)).toContainText('Stein kippt nach vorn');
  await expect(page.locator('.mk-walk > li').nth(1)).toContainText('Noch offen, ohne Frist');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await serious(page)).toEqual([]);
  await shots(page, 'checks-1-round');
  expect(await withDb((db) => db.selectFrom('marker_check').select(['result', 'file_id']).orderBy('id').execute())).toEqual([{ result: 'ok', file_id: null }, { result: 'danger', file_id: expect.any(String) }]);

  const list = await page.request.get(await page.getByRole('link', { name: 'Prüfliste drucken' }).getAttribute('href') as string);
  expect([list.status(), list.headers()['content-type']]).toEqual([200, 'application/pdf']);
});
