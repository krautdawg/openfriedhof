import { sql, type RawBuilder } from 'kysely';
import type { Db } from '../db.ts';
import { deleteChain, lockChain } from '../files/chain.ts';
import { orgToday } from '../tenant.ts';

/** Data protection of the cemetery tables (design §1.6): what the access report shows, what keeps a person from being erased, what an erasure removes. */

const GRAVE = sql<string>`(select c.name || ', ' || g.number from grave g join cemetery c on c.id = g.cemetery_id where g.id = grave_id)`;

/** Sections of the Art. 15 report about a living person. A burial shows only the case, never what it says about the deceased or other people. */
export async function graveSections(db: Db, organizationId: string, personId: string): Promise<[string, Record<string, unknown>[]][]> {
  const role = (column: string, as: string) => sql<boolean>`coalesce(${sql.ref(column)} = ${personId}, false)`.as(as);
  const rights = await db.selectFrom('usage_right').select([GRAVE.as('Grab'), role('holder_person_id', 'Nutzungsberechtigt'), role('successor_person_id', 'Als Nachfolge benannt'), 'successor_agreed_on as Nachfolge zugestimmt am', 'starts_on as Beginn', 'ends_on as Ende', 'closed_on as Beendet am'])
    .where('organization_id', '=', organizationId).where((eb) => eb.or([eb('holder_person_id', '=', personId), eb('successor_person_id', '=', personId)])).orderBy('id').execute();
  const events = await db.selectFrom('usage_right_event as e').innerJoin('usage_right as r', 'r.id', 'e.right_id').select([GRAVE.as('Grab'), 'e.kind as Vorgang', 'e.happened_on as Am', 'e.old_ends_on as Ende vorher', 'e.new_ends_on as Ende danach', 'e.reason as Grund'])
    .where('e.organization_id', '=', organizationId).where((eb) => eb.or([eb('e.old_holder_id', '=', personId), eb('e.new_holder_id', '=', personId)])).orderBy('e.id').execute();
  const info = await db.selectFrom('holder_info').select(['address_unknown_since as Anschrift unbekannt seit', 'died_on as Verstorben am', 'note as Notiz']).where('organization_id', '=', organizationId).where('person_id', '=', personId).execute();
  const cases = await db.selectFrom('burial').select([GRAVE.as('Grab'), 'announced_on as Angemeldet am', role('client_person_id', 'Auftrag gegeben'), sql<string | null>`case when client_person_id = ${personId} then client_relation end`.as('Beziehung'), role('undertaker_person_id', 'Bestattungshaus'), role('holder_person_id', 'Nutzungsberechtigt ab der Beisetzung'), sql<string | null>`case when holder_person_id = ${personId} then holder_consent_on end`.as('Zugestimmt am')])
    .where('organization_id', '=', organizationId).where((eb) => eb.or([eb('client_person_id', '=', personId), eb('undertaker_person_id', '=', personId), eb('holder_person_id', '=', personId)])).orderBy('id').execute();
  const steps = await db.selectFrom('grave_step').select([GRAVE.as('Grab'), 'kind as Art', 'done_on as Am', 'text as Text']).where('organization_id', '=', organizationId).where('person_id', '=', personId).orderBy('id').execute();
  const notices = db.selectFrom('fee_notice').where('fee_notice.organization_id', '=', organizationId).where('debtor_person_id', '=', personId);
  const number = sql<string | null>`fee_notice.year || '/' || lpad(fee_notice.number::text, 3, '0')`.as('Bescheid');
  return [
    ['Nutzungsrechte', rights],
    ['Verlauf der Nutzungsrechte', events],
    ['Erreichbarkeit', info],
    ['Beisetzungen (nur der Vorgang)', cases],
    ['Schritte und Briefe', steps],
    ['Gebührenbescheide', await notices.select([number, GRAVE.as('Grab'), 'status as Stand', 'issued_on as Festgesetzt am', 'due_on as Fällig am', 'total_cents as Summe in Cent', 'cancelled_on as Aufgehoben am', 'cancel_reason as Grund', 'snapshot as Inhalt']).orderBy('id').execute()],
    ['Posten der Bescheide', await notices.innerJoin('fee_line as l', 'l.notice_id', 'fee_notice.id').select([number, 'l.text as Posten', 'l.arose_on as Entstanden am', 'l.amount_cents as Betrag in Cent']).orderBy('l.id').execute()],
    ['Zahlungen', await notices.innerJoin('payment as p', 'p.notice_id', 'fee_notice.id').select([number, 'p.paid_on as Am', 'p.cents as Betrag in Cent', 'p.note as Notiz']).orderBy('p.id').execute()],
  ];
}

/** The whole word `name` in a text, upper or lower case. */
const names = (text: RawBuilder<unknown>, name: string | null) => (name ? sql<boolean>`coalesce(${text} ~* ${`\\m${name.replace(/[^\p{L}\p{N}\s]/gu, '\\$&')}\\M`}, false)` : sql<boolean>`false`);

/** Reasons of the register that keep a person from being anonymised today. */
export async function graveBlockers(tx: Db, organizationId: string, personId: string): Promise<string[]> {
  const today = await orgToday(tx, organizationId);
  const { rows: [r] } = await sql<Record<'open' | 'recent' | 'draft' | 'notice' | 'unpaid' | 'kept', boolean>>`select
    exists (select from usage_right where organization_id = ${organizationId} and closed_on is null and ${personId} in (holder_person_id, successor_person_id)) as open,
    exists (select from usage_right r join grave g on g.id = r.grave_id join statute s on s.id = g.statute_id where r.organization_id = ${organizationId} and r.holder_person_id = ${personId}
      and (r.closed_on + make_interval(months => coalesce(s.restrict_months, 0)))::date >= ${today}::date) as recent,
    exists (select from burial where organization_id = ${organizationId} and status = 'draft' and ${personId} in (client_person_id, holder_person_id)) as draft,
    exists (select from fee_notice where organization_id = ${organizationId} and debtor_person_id = ${personId} and status = 'draft') as notice,
    exists (select from fee_notice n where organization_id = ${organizationId} and debtor_person_id = ${personId} and status = 'issued' and total_cents > (select coalesce(sum(cents), 0) from payment where notice_id = n.id)) as unpaid,
    -- a statute without this period says nothing about how long to keep a notice: it stays
    exists (select from fee_notice n join grave g on g.id = n.grave_id join statute s on s.id = g.statute_id where n.organization_id = ${organizationId} and n.debtor_person_id = ${personId} and n.status <> 'draft' and not n.snapshot ? 'erased'
      and (s.notice_keep_years is null or (n.issued_on + make_interval(years => s.notice_keep_years))::date >= ${today}::date)) as kept`.execute(tx);
  const out: string[] = [];
  if (r!.open) out.push('Die Person ist noch nutzungsberechtigt oder als Nachfolge benannt.');
  if (r!.recent) out.push('Ihr Nutzungsrecht ist erst vor Kurzem beendet worden.');
  if (r!.draft) out.push('Eine Beisetzung mit dieser Person ist noch in Vorbereitung.');
  if (r!.notice) out.push('Für die Person gibt es den Entwurf eines Bescheids.');
  if (r!.unpaid) out.push('Ein Gebührenbescheid ist noch nicht bezahlt.');
  if (r!.kept) out.push('Ein Gebührenbescheid muss noch aufbewahrt werden.');
  return out;
}

/** What someone should look at before the erasure: a reservation is free text without a link to the person, and the name may be another person's too. */
export async function graveHints(tx: Db, organizationId: string, personId: string): Promise<string[]> {
  const p = await tx.selectFrom('person').select(['last_name', 'company_name']).where('id', '=', personId).where('organization_id', '=', organizationId).where('anonymised_at', 'is', null).executeTakeFirst();
  const noted = p ? await tx.selectFrom('grave').select('number').where('organization_id', '=', organizationId).where(names(sql`reserved_note`, p.company_name ?? p.last_name)).orderBy('number').execute() : [];
  const numbers = noted.map((g) => g.number).join(', ');
  return noted.length ? [`Eine Vormerkung nennt diesen Namen: Grab ${numbers}. Ist die Person gemeint, ändere zuerst dort den Text.`] : [];
}

/**
 * The part of an erasure in the cemetery tables, before the chassis removes the person's files. Numbers, days, sums and the
 * history of the grave stay, without a word about the person.
 */
export async function eraseFromGraves(tx: Db, organizationId: string, personId: string, name: string | null) {
  const mine = <T extends { where: (c: 'organization_id', op: '=', v: string) => T }>(q: T) => q.where('organization_id', '=', organizationId);
  await sql`select set_config('ov.scrub', 'on', true)`.execute(tx);
  await mine(tx.deleteFrom('holder_info')).where('person_id', '=', personId).execute();
  const papers = await tx.selectFrom('file').select('id').where('organization_id', '=', organizationId).where('purpose', 'in', ['letter', 'notice'])
    .where((eb) => eb.or([
      eb('id', 'in', eb.selectFrom('fee_notice').select('file_id').where('debtor_person_id', '=', personId).where('file_id', 'is not', null).$castTo<{ file_id: string }>()),
      eb('grave_step_id', 'in', eb.selectFrom('grave_step').select('id').where('person_id', '=', personId)),
    ])).execute();
  await mine(tx.updateTable('fee_notice')).where('debtor_person_id', '=', personId).where('status', '<>', 'draft').set({ snapshot: JSON.stringify({ erased: true }), file_id: null, cancel_reason: sql`case when cancel_reason is not null then '(gelöscht)' end`, late_reason: null }).execute();
  await mine(tx.updateTable('payment')).where('notice_id', 'in', tx.selectFrom('fee_notice').select('id').where('debtor_person_id', '=', personId)).set({ note: null }).execute();
  await mine(tx.updateTable('grave_step')).where('person_id', '=', personId).set({ text: null }).execute();
  await mine(tx.updateTable('burial')).where('client_person_id', '=', personId).set({ client_relation: null }).execute();
  // Reasons are free text; the history of a right names whoever held it, so all of its lines count.
  const rights = tx.selectFrom('usage_right as r').leftJoin('usage_right_event as e', 'e.right_id', 'r.id').select('r.id')
    .where((eb) => eb.or((['r.holder_person_id', 'r.successor_person_id', 'e.old_holder_id', 'e.new_holder_id'] as const).map((c) => eb(c, '=', personId))));
  await mine(tx.updateTable('usage_right_event')).where('reason', 'is not', null).where('right_id', 'in', rights).set({ reason: '(gelöscht)' }).execute();
  // The log repeats such words: about these rights and notices, and what a reservation once said (graveHints).
  await mine(tx.updateTable('audit_event')).where('diff', 'is not', null).where(names(sql`diff::text`, name)).where(sql<boolean>`((entity_type = 'grave' and diff ? 'reserved_note') or entity_id in (${rights.clearSelect().select(sql<string>`r.id::text`.as('t'))})
    or entity_id in (select id::text from fee_notice where debtor_person_id = ${personId}))`).set({ diff: null }).execute();
  for (const p of papers) {
    const chain = await lockChain(tx, p.id);
    if (chain && !chain.some((v) => v.legal_hold)) await deleteChain(tx, chain);
  }
  // The lists people were read from name them too; the graves and persons made from them are what counts now.
  await mine(tx.updateTable('import_row')).where('run_id', 'in', tx.selectFrom('import_run').select('id').where('status', '<>', 'preview')).set({ raw: '{}', problems: '[]' }).execute();
  // A list still being read is thrown away when it names them: it can be read again without them.
  await mine(tx.deleteFrom('import_run')).where('status', '=', 'preview').where(sql<boolean>`exists (select from import_row i where i.run_id = import_run.id and ${names(sql`i.raw::text`, name)})`).execute();
  await sql`select set_config('ov.scrub', 'off', true)`.execute(tx);
}

/** Read lists are thrown away: 90 days after they were taken over or undone, previews after 14 (index.ts, hourly). */
export async function pruneImports(db: Db) {
  await db.transaction().execute(async (tx) => {
    await tx.deleteFrom('import_row').where('run_id', 'in', tx.selectFrom('import_run').select('id').where('status', '<>', 'preview').where(sql<boolean>`greatest(committed_at, undone_at) < now() - interval '90 days'`)).execute();
    await tx.deleteFrom('import_run').where('status', '=', 'preview').where(sql<boolean>`updated_at < now() - interval '14 days'`).execute();
  });
}
