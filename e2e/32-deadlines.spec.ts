import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addExampleGraves, addGrave, addOldBurial, addPerson, addRegister, addRight, addTariff } from '../tests/friedhof/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** L3: from the list of deadlines to an extension, an announcement and a clearing. All names are invented. */
test.describe.configure({ mode: 'serial' });

let list: string;
let ids: Record<string, string>;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signIn(page);
  await page.close();
  await withDb(async (db, org) => {
    // The word of the statute may still be "Ruhefrist" from the spec of the settings.
    await db.updateTable('friedhof_settings').set({ rest_word: 'Ruhezeit' }).where('organization_id', '=', org).execute();
    // A cemetery of its own: the specs before this one leave graves too.
    const r = await addRegister(db, org, { cemetery: { name: 'Friedhof der Fristen' } });
    const { graves } = await addExampleGraves(db, r);
    await addTariff(db, r);
    const old = await addGrave(db, r, 'Z/09', 'urnenwahl');
    await addOldBurial(db, r, old, { last_name: 'Damals', first_names: 'Ida', kind: 'urn', buried_on: '1995-01-01', rest_years: 20, rest_until: '2015-01-01' });
    await addRight(db, r, old, { holder_person_id: await addPerson(db, org, 'Damals', 'Theo'), starts_on: '1995-01-01', ends_on: '2020-03-31' });
    await db.insertInto('grave_step').values({ organization_id: org, grave_id: old, kind: 'sign', done_on: '2020-01-15', text: 'Schild am Wegrand' }).execute();
    ids = { ...graves, 'Z/09': old, 'N/01': await addGrave(db, r, 'N/01', 'urnenwahl') };
    list = `/app/fristen?friedhof=${r.cemeteryId}`;
    await db.insertInto('text_template').values({ organization_id: org, key: 'public_notice', body: 'Das Grab {grab} auf dem {friedhof} war bis zum {ende} geschützt. Wer dort berechtigt ist, melde sich bitte bei uns.', adopted_at: new Date() })
      .onConflict((oc) => oc.columns(['organization_id', 'key']).doUpdateSet({ body: 'Das Grab {grab} war bis zum {ende} geschützt.', adopted_at: new Date() })).execute();
  });
});

test.beforeEach(async ({ page }) => {
  await signIn(page);
  // A clearing asks for a fresh confirmation; the sign-in of the first spec may be older than ten minutes.
  await withDb((db) => db.updateTable('session').set({ mfa_at: new Date() }).execute());
});

const row = (page: Page, number: string, text: string | RegExp) => page.locator('.urgent > li').filter({ has: page.getByRole('link', { name: `Grab ${number}`, exact: true }) }).filter({ hasText: text });

/** Phone and desktop, light and dark: nothing scrolls sideways, axe finds nothing. SHOTS=dir keeps the pictures. */
async function look(page: Page, name: string) {
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-${colorScheme}.png`, fullPage: !(await page.locator('dialog[open]').count()) });
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.map((v) => `${name} ${width} ${colorScheme} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} ${width}`).toBeLessThanOrEqual(width);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('deadlines: the gap first, each with its reason and one way on; filters', async ({ page }) => {
  await page.goto(list);
  const first = page.locator('.urgent > li').first();
  await expect(first).toContainText('Das Nutzungsrecht endet vor der Ruhezeit');
  await expect(first).toContainText('Nutzungsrecht bis 28.02.2027, letzte Ruhezeit bis 20.06.2032.');
  await expect(page.locator('.urgent .btn-primary')).toHaveCount(1);
  await expect(row(page, 'B/02/01', 'überfällig')).toContainText('Schild am Grab oder öffentliche Bekanntmachung');
  await expect(row(page, 'B/02/03', 'Angaben fehlen')).toBeVisible();
  await expect(page.locator('.urgent')).not.toContainText('Müster');
  await look(page, 'fristen');
  await page.getByLabel('Art', { exact: true }).selectOption({ label: 'Anschrift unbekannt' });
  await expect(page.locator('.urgent > li')).toHaveCount(1);
  await expect(page).toHaveURL(/art=address/);
  await page.getByLabel('Art', { exact: true }).selectOption({ label: 'Zahlung offen' });
  await expect(page.getByText('Mit dieser Auswahl gibt es keine Frist.')).toBeVisible();
});

test('extension: the calculation stands there before anyone confirms it, then the deadline is gone', async ({ page }) => {
  await page.goto(list);
  await page.getByRole('link', { name: 'Verlängerung vorbereiten, Grab A/01/02' }).click();
  const calc = page.getByRole('region', { name: 'So wird gerechnet' });
  await expect(calc).toContainText('5 Jahre 112 Tage');
  await expect(calc).toContainText('150,00');
  await expect(calc.locator('.total')).toContainText('20.06.2032');
  await expect(page.locator('.s-bar.added')).toHaveCount(1);
  await look(page, 'recht');
  await page.getByRole('radio', { name: 'Nach Jahren' }).check();
  await page.getByLabel('Jahre', { exact: true }).fill('31');
  await expect(page.getByText('Erlaubt sind 1 bis 30 Jahre.')).toBeVisible();
  await page.getByLabel('Jahre', { exact: true }).fill('10');
  await page.getByRole('button', { name: 'Recht bis 28.02.2037 verlängern' }).click();
  await expect(page.getByText('Verlängert bis 28.02.2037.', { exact: true })).toBeVisible();
  await expect(page.locator('.right-log')).toContainText('Verlängert von 28.02.2027 bis 28.02.2037.');
  await page.goto(list);
  await expect(row(page, 'A/01/02', 'endet vor der Ruhezeit')).toHaveCount(0);
  // The claim from the tariff is the next thing to do.
  await expect(row(page, 'A/01/02', 'Eine Gebühr ist noch nicht festgesetzt')).toContainText('300,00');
});

test('right: a new successor, written down without leaving the form', async ({ page }) => {
  await page.goto(`/app/graeber/${ids['A/01/01']}/recht`);
  await page.getByRole('button', { name: 'Nachfolge eintragen' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Wer folgt nach?').fill('Niemand-Bekanntes');
  await expect(sheet.getByText('Niemand mit diesem Namen.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Neue Person anlegen' }).click();
  await sheet.getByLabel('Vorname').fill('Lena');
  await sheet.getByLabel('Nachname').fill('Folge');
  await look(page, 'nachfolge');
  await sheet.getByRole('button', { name: 'Person anlegen' }).click();
  await sheet.getByLabel('Zugestimmt am').fill('2024-05-06');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Nachfolge, zugestimmt am 06.05.2024')).toBeVisible();
});

test('right: granted to a person who is already on record, with the end from the statute', async ({ page }) => {
  await page.goto(`/app/graeber/${ids['N/01']}/recht`);
  await page.getByLabel('Wer bekommt das Recht?').fill('Folge');
  await page.getByRole('button', { name: /Lena Folge|Folge, Lena/ }).click();
  await look(page, 'verleihen');
  await page.getByRole('button', { name: 'Nutzungsrecht verleihen' }).click();
  await expect(page.getByText('Das Recht ist eingetragen.', { exact: true })).toBeVisible();
  await expect(page.locator('.right-log')).toContainText('Verliehen bis');
});

test('announcement: address unknown, so the public notice; it gives the first day of a clearing', async ({ page }) => {
  await page.goto(list);
  await page.getByRole('link', { name: 'Bekanntmachung vorbereiten, Grab B/02/01' }).click();
  await expect(page.getByRole('heading', { name: 'Noch kein Tag für die Räumung' })).toBeVisible();
  await expect(page.getByText('Ankündigung fehlt: Schild am Grab oder öffentliche Bekanntmachung.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Brief zum Ende des Rechts' })).toHaveCount(0);
  await look(page, 'raeumung');
  await page.getByRole('button', { name: 'Öffentliche Bekanntmachung' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('link', { name: 'Entwurf ansehen (PDF)' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Erstellen und festhalten' }).click();
  await expect(page.getByText('Das Schreiben ist erstellt')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Räumung frühestens am/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Bekanntmachung B-02-01 .*\.pdf$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Räumung eintragen' })).toHaveCount(0);
});

test('clearing: every check is met, a person confirms with the exact verb', async ({ page }) => {
  await page.goto(`/app/graeber/${ids['Z/09']}/raeumung`);
  await expect(page.getByRole('heading', { name: 'Die Räumung ist möglich' })).toBeVisible();
  await page.getByRole('button', { name: 'Räumung eintragen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Grab Z/09 räumen?' });
  await expect(sheet).toContainText('Das lässt sich nicht zurücknehmen.');
  await look(page, 'raeumen');
  await sheet.getByRole('button', { name: 'Räumung eintragen' }).click();
  await expect(page.getByText('Die Räumung ist eingetragen.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hier wird nichts geräumt' })).toBeVisible();
  await expect(page.locator('.right-log')).toContainText('Geräumt');
});
