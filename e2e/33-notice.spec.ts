import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { exampleClaim } from '../tests/friedhof/fees/example.ts';
import { addRegister } from '../tests/friedhof/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** L4: from an open claim over 900.00 euros to an issued, posted and partly paid notice, with own texts on the way. */
const GRAVE = 'N/33/01';
const shots = process.env.SHOTS_DIR;

/** Phone and desktop, light and dark: nothing scrolls sideways, no serious axe finding. */
async function check(page: Page, name: string) {
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} ${width}`).toBeLessThanOrEqual(width);
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${name} ${width} ${colorScheme} ${v.id}: ${v.nodes[0]!.target.join(' ')}`)).toEqual([]);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-${colorScheme}.png`, fullPage: true });
    }
  }
}

test('notice: claim, draft, own texts, issue, posting, part payment, cancel and replace', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await withDb(async (db, org) => {
    await db.updateTable('organization').set({ street: 'Kirchgasse 2', postal_code: '00000', city: 'Beispielhausen' }).where('id', '=', org).execute();
    await db.deleteFrom('text_template').where('organization_id', '=', org).execute();
    await exampleClaim(db, await addRegister(db, org), GRAVE);
  });

  await page.goto('/app/bescheide');
  const claim = page.locator('.urgent > li').filter({ hasText: GRAVE });
  await expect(claim.getByRole('heading')).toHaveText(/900,00\s€ festzusetzen/);
  await expect(claim).toContainText('Letzter Tag der Festsetzung: 31.12.2030.');
  await check(page, 'list-open');
  await claim.getByRole('link', { name: `Bescheid entwerfen für Grab ${GRAVE}` }).click();

  // The holder of the right is proposed.
  await expect(page.getByText('Erna Beispiel')).toBeVisible();
  await check(page, 'new');
  await page.getByRole('button', { name: 'Entwurf anlegen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: `Entwurf für Grab ${GRAVE}` })).toBeVisible();
  const draft = page.url();
  await expect(page.locator('.reckon')).toContainText(/15 Jahre × 2 Stellen × 30,00\s€ je Stelle und Jahr/);
  await expect(page.locator('.reckon .total')).toContainText(/900,00\s€/);
  await expect(page.locator('.fee-need li')).toHaveText([/Rechtsbehelfsbelehrung/, /Einleitung/]);
  await expect(page.getByRole('button', { name: 'Bescheid festsetzen' })).toBeDisabled();
  await check(page, 'draft');

  // The shipped example cannot be adopted; an own text can.
  await page.getByRole('link', { name: /Eintragen: Eine übernommene Rechtsbehelfsbelehrung/ }).click();
  for (const [name, body] of [['Rechtsbehelfsbelehrung', 'Eigener Text von {traeger}.'], ['Einleitung des Gebührenbescheids', 'Guten Tag {name},\n\n{posten}\n\nVerwendungszweck: {bescheid}.']] as const) {
    const row = page.locator('.rows > li').filter({ has: page.getByRole('heading', { name }) });
    await row.getByRole('button', { name: `Bearbeiten: ${name}` }).click();
    await row.getByRole('button', { name: 'Text übernehmen' }).click();
    await expect(row.getByRole('alert')).toContainText('noch ein Beispiel');
    await row.getByLabel('Dein Text').fill(body);
    if (name === 'Rechtsbehelfsbelehrung') await check(page, 'texts');
    await row.getByRole('button', { name: 'Speichern' }).click();
    await row.getByRole('button', { name: 'Text übernehmen' }).click();
    await expect(row).toContainText('übernommen am');
    await row.getByRole('button', { name: 'Schließen' }).click();
  }

  await page.goto(draft);
  await expect(page.locator('.fee-need')).toHaveCount(0);
  const preview = await page.request.get(await page.getByRole('link', { name: 'Vorschau als PDF' }).getAttribute('href') as string);
  expect((await preview.body()).subarray(0, 5).toString()).toBe('%PDF-');
  await page.getByRole('button', { name: 'Bescheid festsetzen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Bescheid \d{4}\/\d{3}$/ })).toBeVisible();
  await expect(page.locator('.until h2')).toHaveText(/Noch offen\s*900,00\s€/);
  const pdf = await page.request.get(await page.getByRole('link', { name: 'PDF öffnen' }).getAttribute('href') as string);
  expect(pdf.headers()['content-type']).toBe('application/pdf');

  await page.getByRole('button', { name: 'Eintragen', exact: true }).click();
  await expect(page.getByText('Vierter Tag nach Aufgabe zur Post:')).toBeVisible();
  await page.getByLabel('Betrag der Zahlung').fill('400');
  await page.getByRole('button', { name: 'Zahlung eintragen' }).click();
  await expect(page.locator('.until h2')).toHaveText(/Noch offen\s*500,00\s€/);
  await check(page, 'issued');

  // Cancelling asks for a fresh confirmation; how that works is tested in 02-second-factor.
  await withDb((db) => db.updateTable('session').set({ mfa_at: new Date() }).execute());
  await page.getByRole('button', { name: 'Bescheid aufheben' }).click();
  await page.getByLabel('Grund der Aufhebung').fill('Falsche Person');
  await page.getByLabel(/neuen Entwurf mit denselben Posten/).check();
  await check(page, 'cancel');
  await page.getByRole('button', { name: 'Bescheid aufheben' }).click();
  await expect(page.locator('.until')).toContainText('Grund: Falsche Person');
  await page.getByRole('link', { name: 'Zum neuen Bescheid' }).click();
  await expect(page.getByRole('heading', { level: 1, name: `Entwurf für Grab ${GRAVE}` })).toBeVisible();
  await page.goto('/app/bescheide');
  await expect(page.getByRole('table', { name: 'Alle Bescheide' })).toContainText('aufgehoben');
  await check(page, 'list');
});

test('tariffs: a new version by copy, a used item is locked', async ({ page }) => {
  await signIn(page);
  await page.goto('/app/einstellungen/gebuehren');
  // Other specs leave tariffs of other statutes: take the one the notice used.
  const used = await withDb((db) => db.selectFrom('fee_line as l').innerJoin('tariff_item as i', 'i.id', 'l.tariff_item_id').innerJoin('grave as g', 'g.id', 'l.grave_id').select('i.tariff_id').where('g.number', '=', GRAVE).executeTakeFirstOrThrow());
  await page.getByLabel('Fassung', { exact: true }).selectOption(used.tariff_id);
  const items = page.getByRole('table', { name: 'Posten' });
  await expect(items).toContainText(/30,00\s€/);
  await check(page, 'tariffs');
  await items.getByRole('button', { name: 'Verlängerung' }).click();
  await expect(page.getByRole('dialog')).toContainText('schon gerechnet');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Neue Fassung' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name der Fassung').fill('Tarif ab 2027');
  await sheet.getByLabel('Rechtsgrundlage').fill('Beispielgebührensatzung vom 01.01.2027');
  await sheet.getByLabel('Gilt ab').fill('2027-01-01');
  await check(page, 'tariff-sheet');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByLabel('Fassung', { exact: true })).toContainText('Tarif ab 2027');
  await items.getByRole('button', { name: 'Verlängerung' }).click();
  await sheet.getByLabel('Preis').fill('35,00');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(items).toContainText(/35,00\s€/);
});
