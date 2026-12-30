import type { Db } from '../../../src/server/db.ts';
import { addGrave, addOldBurial, addPerson, addRegister, addRight, addTariff } from '../fixtures.ts';

/** Grave A/01/01 of the worked example in a cemetery of its own, so other specs keep theirs. */
export async function oneGrave(db: Db, org: string, cemetery = 'Friedhof der Urne') {
  const r = await addRegister(db, org, { cemetery: { name: cemetery } });
  const grave = await addGrave(db, r, 'A/01/01', 'wahl', { places: 2 });
  const holder = await addPerson(db, org, 'Beispiel', 'Erna');
  await addOldBurial(db, r, grave, { last_name: 'Beispiel', first_names: 'Otto', kind: 'coffin', place_no: 1, buried_on: '2001-05-15', rest_years: 25, rest_until: '2026-05-15' });
  await addRight(db, r, grave, { holder_person_id: holder, starts_on: '2001-05-15', ends_on: '2031-05-14' });
  await addTariff(db, r);
  return { ...r, grave, holder };
}
