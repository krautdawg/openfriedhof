import type { Db } from '../../../src/server/db.ts';
import { forcedExtension } from '../../../src/shared/friedhof/clocks.ts';
import { addGrave, addOldBurial, addPerson, addRight, addTariff, type Register } from '../fixtures.ts';

/** The worked example (design §8) up to the open claim: an urn in A/01/01 forces 15 years on 2 places, 900.00 euros. Used by the tests and by e2e 33. */
export async function exampleClaim(db: Db, r: Register, number = 'A/01/01') {
  const own = { organization_id: r.organizationId };
  const holder = await addPerson(db, r.organizationId, 'Beispiel', 'Erna');
  const graveId = await addGrave(db, r, number, 'wahl', { places: 2 });
  const rightId = await addRight(db, r, graveId, { holder_person_id: holder, ends_on: '2031-05-14' });
  const burialId = await addOldBurial(db, r, graveId, { last_name: 'Beispiel', first_names: 'Magda', kind: 'urn', buried_on: '2026-03-10', rest_years: 20, rest_until: '2046-03-10', place_no: null, sex: null });
  const tariff = await db.selectFrom('tariff').select('id').where('statute_id', '=', r.statuteId).executeTakeFirst();
  const item = tariff ? (await db.selectFrom('tariff_item').select('id').where('tariff_id', '=', tariff.id).where('code', '=', 'V1').executeTakeFirstOrThrow()).id : (await addTariff(db, r)).items.V1!;
  const x = forcedExtension('2031-05-14', '2046-03-10', { extension_end: 'full_years', extension_round: 'half_year' })!;
  const eventId = await db.transaction().execute(async (tx) => {
    await tx.updateTable('usage_right').set({ ends_on: x.newEnd }).where('id', '=', rightId).execute();
    return (await tx.insertInto('usage_right_event').values({ ...own, right_id: rightId, kind: 'extended', happened_on: '2026-03-10', old_ends_on: '2031-05-14', new_ends_on: x.newEnd, new_holder_id: holder, burial_id: burialId, calculation: JSON.stringify(x) }).returning('id').executeTakeFirstOrThrow()).id;
  });
  const { id: lineId } = await db.insertInto('fee_line').values({
    ...own, grave_id: graveId, burial_id: burialId, right_event_id: eventId, tariff_item_id: item, text: 'Verlängerung', arose_on: '2026-03-10', places: 2, months: x.months, unit_cents: 3000, amount_cents: 90_000,
    steps: JSON.stringify([{ cents: 3000, unit: 'place_year', places: 2, months: x.months, amount: 90_000 }]),
  }).returning('id').executeTakeFirstOrThrow();
  return { graveId, holder, burialId, lineId, item };
}

export const INTRO = 'Guten Tag {name},\n\nfür das Grab {grab} setzen wir eine Gebühr fest.\n\n{posten}\n\nUnser Konto: DE00 0000 0000 0000 0000 00. Verwendungszweck: {bescheid}.';
export const REMEDY = 'Hier steht der eigene Text von {traeger} zum Rechtsbehelf.';

/** The operator's address and both texts of a notice, adopted. */
export async function readyToIssue(db: Db, organizationId: string) {
  await db.updateTable('organization').set({ street: 'Kirchgasse 2', postal_code: '00000', city: 'Beispielhausen' }).where('id', '=', organizationId).execute();
  for (const [key, body] of [['notice_intro', INTRO], ['remedy', REMEDY]] as const) await db.insertInto('text_template').values({ organization_id: organizationId, key, body, adopted_at: new Date() }).execute();
}
