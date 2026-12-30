import { expect, test, type Page } from '@playwright/test';
import { oneGrave } from '../tests/friedhof/burials/oneGrave.ts';
import { signIn, withDb } from './helpers.ts';

/** Lane l2: an urn in A/01/01, from the first click to the entry in the register and the claims (the worked example). */
test.beforeEach(async ({ page }) => {
  await signIn(page);
  // An earlier spec may have switched the word of the statute.
  await withDb((db) => db.updateTable('friedhof_settings').set({ rest_word: 'Ruhezeit' }).execute());
});

const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test('urn in A/01/01: five steps, the entry, the longer right and the claims', async ({ page }) => {
  const one = await withDb(oneGrave);
  await page.goto('/app/beisetzungen');
  await page.getByRole('link', { name: 'Beisetzung vorbereiten' }).click();
  await page.getByLabel('Nummer, Name oder Grabart').fill('A/01');
  await page.getByRole('button', { name: /A\/01\/01.*Friedhof der Urne/ }).click();

  // 1 Grab
  await expect(page).toHaveURL(/\/beisetzungen\/[0-9a-f-]{36}\?schritt=1$/);
  await expect(page.getByText('Stelle 1: Otto Beispiel')).toBeVisible();
  await page.getByRole('radio', { name: 'Stelle 2' }).click();
  await page.getByRole('button', { name: 'Weiter' }).click();

  // 2 Frist: the answer appears as soon as kind and day are there
  await expect(page.getByRole('heading', { level: 1, name: 'Reicht das Nutzungsrecht?' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dafür fehlen noch Angaben' })).toBeVisible();
  await page.getByRole('radio', { name: 'Urne' }).click();
  await page.getByLabel('Tag der Beisetzung').fill('2026-03-10');
  await expect(page.getByRole('heading', { name: 'Nein, es fehlen 14 Jahre und 300 Tage' })).toBeVisible();
  await expect(page.getByText('Die Ruhezeit läuft bis 10.03.2046, das Nutzungsrecht nur bis 14.05.2031.')).toBeVisible();
  const reckon = page.getByRole('region', { name: 'So wird verlängert' });
  await expect(reckon).toContainText('15 Jahre');
  await expect(reckon).toContainText('14.05.2046');
  await expect(reckon).toContainText('15 Jahre mal 2 Stellen mal 30,00 €');
  await expect(reckon).toContainText('900,00 €');
  await page.getByRole('button', { name: 'Weiter' }).click();

  // 3 Angaben; the last field is saved by the click on "Weiter"
  await page.getByLabel('Nachname').fill('Neu');
  await page.getByLabel('Vornamen').fill('Nora');
  await page.getByLabel('Todestag', { exact: true }).fill('2026-02-25');
  await page.getByLabel('Tag der Einäscherung').fill('2026-03-01');
  await page.getByLabel('Art des Nachweises').selectOption({ label: 'Sterbeurkunde' });
  await page.getByLabel('Vorgelegt am').fill('2026-02-27');
  await page.getByLabel('Geprüft von').fill('Ruth Probe');
  await page.getByLabel('Auftrag von').fill('Erna');
  await page.getByRole('button', { name: /Beispiel/ }).first().click();
  await expect(page.locator('.picked')).toContainText('Erna Beispiel');
  await page.getByLabel('Nummer des Sterbefalls').fill('S 1/2026');
  await page.getByRole('button', { name: 'Weiter' }).click();

  // 4 Gebühr
  await expect(page.getByRole('table', { name: 'Gebühren' }).getByRole('row').last()).toContainText('1.050,00 €');
  await page.getByRole('button', { name: 'Weiter' }).click();

  // 5 Prüfen
  await expect(page.getByText('Es fehlt nichts.')).toBeVisible();
  await expect(page.getByText('Das Nutzungsrecht läuft neu bis 14.05.2046.')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Grab öffnen' }).click();
  await expect(page.getByRole('checkbox', { name: 'Grab öffnen' })).toBeChecked();
  await page.getByRole('button', { name: 'Ins Register eintragen' }).click();
  await expect(page.getByText('Eingetragen unter Nummer 1. 2 Posten sind für den Bescheid offen.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ruhezeit bis 10. März 2046' })).toBeVisible();

  const stored = await withDb(async (db) => ({
    right: await db.selectFrom('usage_right').select('ends_on').where('grave_id', '=', one.grave).executeTakeFirstOrThrow(),
    claims: await db.selectFrom('fee_line').select('amount_cents').where('grave_id', '=', one.grave).orderBy('amount_cents').execute(),
  }));
  expect(stored).toEqual({ right: { ends_on: '2046-05-14' }, claims: [{ amount_cents: 15_000 }, { amount_cents: 90_000 }] });

  // A correction keeps the old state in sight.
  await page.getByRole('button', { name: 'Berichtigen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Berichtigen' });
  await sheet.getByLabel('Grund der Berichtigung').fill('Schreibfehler');
  await sheet.getByLabel('Nachname').fill('Neumann');
  await sheet.getByLabel('Vornamen').click();
  await sheet.getByRole('button', { name: 'Berichtigung eintragen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Nora Neumann' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Berichtigungen' })).toContainText('Neu');
  await expect(page.getByRole('region', { name: 'Berichtigungen' })).toContainText('Grund: Schreibfehler');

  // Entered at the wrong grave: the question what becomes of the fees there comes before anything is saved.
  await withDb(async (db) => {
    const old = await db.selectFrom('grave').selectAll().where('id', '=', one.grave).executeTakeFirstOrThrow();
    await db.insertInto('grave').values({ organization_id: old.organization_id, cemetery_id: old.cemetery_id, statute_id: old.statute_id, grave_type_id: old.grave_type_id, places: old.places, number: 'Z/31', occupancy_known: true }).execute();
  });
  await page.getByRole('button', { name: 'Berichtigen' }).click();
  await sheet.getByLabel('Grund der Berichtigung').fill('Falsches Grab');
  await sheet.getByLabel(/^Grab: A\/01\/01/).fill('Z/31');
  await sheet.getByRole('button', { name: /Z\/31/ }).click();
  await sheet.getByRole('button', { name: 'Berichtigung eintragen' }).click();
  await expect(sheet.getByRole('alert')).toContainText('An dem alten Grab bleibt etwas zurück.');
  await expect(sheet.getByRole('alert')).toContainText('Nutzungsrecht verlängert, bis 14.05.2046');
  await expect(sheet.getByRole('alert')).toContainText(/900,00\s€/);
  await expect(sheet.getByRole('button', { name: 'Berichtigung eintragen' })).toBeDisabled();
  for (const [width, colorScheme] of [[390, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    await noSideways(page);
    await sheet.getByRole('radio', { name: 'fallen lassen' }).scrollIntoViewIfNeeded();
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/left-behind-${width}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: null });
  await sheet.getByRole('radio', { name: 'stehen lassen' }).click();
  await expect(sheet.getByRole('button', { name: 'Berichtigung eintragen' })).toBeEnabled();
  await sheet.getByRole('button', { name: 'Abbrechen' }).click();

  const [confirmation] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Bestätigung als PDF' }).click()]);
  expect(confirmation.suggestedFilename()).toBe('Bestaetigung-Beisetzung.pdf');
  await page.goto('/app/beisetzungen');
  await page.getByRole('link', { name: 'Register drucken' }).click();
  const [register] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Beisetzungsregister: Als PDF' }).click()]);
  expect(register.suggestedFilename()).toBe('Beisetzungsregister.pdf');

  // Moved out: the entry stays and says where to.
  await page.goto('/app/beisetzungen');
  await page.getByLabel('Name oder Grab suchen').fill('Neumann');
  await page.getByRole('link', { name: 'Nora Neumann' }).click();
  await page.getByRole('button', { name: 'Umbettung eintragen' }).click();
  const move = page.getByRole('dialog', { name: 'Umbettung eintragen' });
  await move.getByRole('radio', { name: 'Anderer Friedhof' }).click();
  await move.getByLabel('Friedhof und Ort').fill('Friedhof Musterstadt');
  await move.getByLabel('Entschieden am').fill('2026-06-01');
  await move.getByLabel('Behörde').fill('Ordnungsamt Beispielhausen');
  await move.getByLabel('Aktenzeichen').fill('U 3/2026');
  await move.getByRole('button', { name: 'Umbettung eintragen' }).click();
  await expect(page.getByText(/Umgebettet am \d\d\.\d\d\.\d{4} nach Friedhof Musterstadt\./)).toBeVisible();
});

test('phone: a planned coffin with a missed deadline is named step by step, and cannot be entered yet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const one = await withDb((db, org) => oneGrave(db, org, 'Friedhof des Sargs'));
  const id = await withDb(async (db) => (await db.insertInto('burial').values({ organization_id: one.organizationId, cemetery_id: one.cemeteryId, grave_id: one.grave, place_no: 2, kind: 'coffin', last_name: 'Plan', died_on: '2026-02-20', established_at: new Date('2026-02-20T08:00:00Z'), buried_on: '2026-03-10', announced_on: '2026-02-21' }).returning('id').executeTakeFirstOrThrow()).id);
  for (const step of [1, 2, 3, 4, 5]) {
    await page.goto(`/app/beisetzungen/${id}?schritt=${step}`);
    await expect(page.getByRole('list', { name: `Schritt ${step} von 5` })).toBeVisible();
    await noSideways(page);
  }
  await expect(page.getByRole('region', { name: 'Das fehlt noch' })).toContainText('Nachweis');
  await expect(page.getByRole('button', { name: 'Ins Register eintragen' })).toBeDisabled();
  const decision = page.getByRole('region', { name: 'Hier entscheidet eine Behörde' });
  await expect(decision).toContainText('Der späteste Tag war der 02.03.2026.');
  await decision.getByRole('button', { name: 'Entscheidung eintragen' }).click();
  await decision.getByLabel('Behörde').fill('Ordnungsamt Beispielhausen');
  await decision.getByLabel('Entschieden am').fill('2026-03-01');
  await decision.getByLabel('Aktenzeichen').fill('B 7/2026');
  await decision.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('region', { name: 'Ausnahmen' })).toContainText('Ordnungsamt Beispielhausen, 01.03.2026, B 7/2026');
  await page.getByRole('button', { name: 'Zu: Angaben' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Wer wird beigesetzt?' })).toBeVisible();

  await page.goto(`/app/beisetzungen/${id}?schritt=5`);
  await page.getByRole('button', { name: 'Entwurf löschen' }).click();
  await page.getByRole('button', { name: 'Ja, Entwurf löschen' }).click();
  await expect(page).toHaveURL(/\/app\/beisetzungen$/);
  await noSideways(page);
});
