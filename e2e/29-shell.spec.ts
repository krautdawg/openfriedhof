import { expect, test, type Page } from '@playwright/test';
import { deadlinesOf } from '../src/server/friedhof/deadlines.ts';
import { factsOf } from '../src/server/friedhof/facts.ts';
import type { GraveRow } from '../src/shared/friedhof/graves.ts';
import { addExampleGraves, addRegister, EXAMPLE_DAY, EXAMPLE_STATES } from '../tests/friedhof/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** L0: navigation, overview frame and the settings of the cemetery office. The pages themselves belong to the lanes. */
test.beforeEach(({ page }) => signIn(page));

const PAGES = [['Übersicht', '/'], ['Aufgaben', '/aufgaben'], ['Gräber', '/graeber'], ['Beisetzungen', '/beisetzungen'], ['Fristen', '/fristen'], ['Bescheide', '/bescheide'], ['Standsicherheit', '/standsicherheit'], ['Personen', '/personen'], ['Kommunikation', '/kommunikation'], ['Dokumente', '/dokumente']] as const;

test('rail: every entry opens its page, the palette reaches the rest', async ({ page }) => {
  await page.goto('/app/');
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  await expect(nav.getByRole('link')).toHaveCount(PAGES.length);
  for (const [label, path] of PAGES) {
    await nav.getByRole('link', { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`/app${path === '/' ? '/?' : path}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  }
  for (const [word, path] of [['register', '/register'], ['friedh', '/friedhoefe'], ['excel', '/einlesen']] as const) {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Befehl oder Suche' }).fill(word);
    await page.keyboard.press('Enter');
    // While it closes, the next Ctrl+K would only close it again.
    await expect(page.getByRole('combobox', { name: 'Befehl oder Suche' })).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/app${path}$`));
  }
  for (const path of ['/graeber/neu', '/graeber/x', '/graeber/x/recht', '/graeber/x/raeumung', '/beisetzungen/x', '/bescheide/x', '/einlesen/x']) {
    await page.goto(`/app${path}`);
    await expect(page).toHaveURL(new RegExp(`/app${path}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('phone: four places at the bottom, the rest behind Mehr', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/');
  const tabs = page.getByRole('navigation', { name: 'Hauptbereiche' });
  await expect(tabs.getByRole('link')).toHaveText([/^Übersicht/, /^Gräber/, /^Fristen/]);
  await tabs.getByRole('button', { name: 'Mehr' }).click();
  const more = page.getByRole('dialog');
  // A fork's entries (src/web/extensions.ts) may follow these.
  const rest = ['Aufgaben', 'Beisetzungen', 'Bescheide', 'Standsicherheit', 'Personen', 'Kommunikation', 'Dokumente', 'Einstellungen'];
  for (const [i, label] of rest.entries()) await expect(more.getByRole('listitem').getByRole('link').nth(i)).toHaveText(new RegExp(`^${label}`));
  await more.getByRole('link', { name: 'Bescheide' }).click();
  await expect(page).toHaveURL(/\/app\/bescheide$/);
});

/** The eight graves of the worked example alone. The server counts from the real day, so the states of the example day are put into its own answer. */
async function exampleGraves(page: Page) {
  const { facts, deadlines } = await withDb(async (db, org) => {
    const r = await addRegister(db, org, { cemetery: { name: 'Friedhof der Übersicht' } });
    await addExampleGraves(db, r);
    return { facts: await factsOf(db, org, { cemeteryId: r.cemeteryId }, EXAMPLE_DAY), deadlines: await deadlinesOf(db, org, { cemeteryId: r.cemeteryId, today: EXAMPLE_DAY }) };
  });
  await page.route(/\/api\/v1\/graves\?/, async (route) => {
    const response = await route.fetch();
    const items = ((await response.json()) as { items: GraveRow[] }).items.filter((g) => facts.has(g.id)).map((g) => ({ ...g, status: facts.get(g.id)!.status }));
    return route.fulfill({ response, json: { items, nextCursor: null, total: 400 } });
  });
  await page.route(/\/api\/v1\/deadlines$/, (r) => r.fulfill({ json: { items: deadlines } }));
  return deadlines;
}

test('overview: urgent graves first, then every grave on one time line with its state in words', async ({ page }) => {
  await page.clock.setFixedTime(new Date(`${EXAMPLE_DAY}T10:00:00+01:00`));
  const deadlines = await exampleGraves(page);
  await page.goto('/app/');
  const table = page.getByRole('table', { name: 'Alle Gräber' });
  await expect(table.getByRole('row')).toHaveCount(9);
  const WORD = { running: 'läuft', gap: 'Lücke', ending: 'endet 2027', expired: 'abgelaufen, nicht frei', unclear: 'unklar, nicht frei', free: 'frei' };
  for (const [number, e] of Object.entries(EXAMPLE_STATES)) await expect(table.getByRole('row', { name: number }).getByRole('cell').last()).toHaveText(WORD[e.state]);
  await expect(table.getByRole('row', { name: 'A/01/02' })).toContainText('20.06.2032');
  await expect(table.getByRole('row', { name: 'B/02/03' })).toContainText('unbekannt');
  // The dashed bar over the whole width says "unclear" on both sides of the line; a gap is dashed above it only.
  await expect(table.getByRole('row', { name: 'B/02/03' }).locator('.s-bar.unknown')).toHaveCount(2);
  await expect(table.getByRole('row', { name: 'A/01/02' }).locator('.s-bar.gap')).toHaveCount(1);
  await expect(page.locator('.urgent > li')).toHaveCount(3);
  await expect(page.getByRole('link', { name: `Alle ${deadlines.length} Fristen` })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Alle 400 Gräber' })).toBeVisible();
  // Nothing scrolls sideways on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('settings: data protection law, the word of the statute, and the switch for agents', async ({ page }) => {
  await page.goto('/app/einstellungen/friedhof');
  await page.getByLabel('Datenschutzrecht').selectOption({ label: 'Evangelische Kirche: DSG-EKD' });
  await expect(page.getByText('Gespeichert.', { exact: true })).toBeVisible();
  // Twice in a row: the second change carries the version the first one returned.
  await page.getByRole('radio', { name: 'Ruhefrist' }).click();
  await expect(page.getByRole('radio', { name: 'Ruhefrist' })).toBeChecked();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Ruhefrist' })).toBeChecked();
  await expect(page.getByLabel('Datenschutzrecht')).toHaveValue('dsg_ekd');

  await page.goto('/app/einstellungen/agenten');
  await expect(page.getByText('Agenten und API-Schlüssel sind ausgeschaltet.')).toBeVisible();
  const on = page.getByRole('button', { name: 'Agenten einschalten' });
  await expect(on).toBeDisabled();
  await page.getByLabel('Ich habe das gelesen und darf es für den Träger entscheiden.').check();
  await on.click();
  await expect(page.getByText('Agenten und API-Schlüssel sind seit dem')).toBeVisible();
  await page.getByRole('button', { name: 'Agenten ausschalten' }).click();
  await expect(page.getByText('Agenten und API-Schlüssel sind ausgeschaltet.')).toBeVisible();
});
