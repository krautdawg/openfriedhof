import { sql, type Transaction } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database, Db } from '../../src/server/db.ts';
import { REFUSALS, refusalOf, type RefusalKey } from '../../src/server/friedhof/refusals.ts';
import { reset, setupOrganization, testApp } from '../helpers.ts';
import { addGrave, addOldBurial, addPerson, addRegister, addRight, addTariff, draftBurial, registered, type Register } from './fixtures.ts';

/** Every named rule of the migrations 1000 to 1003 is provoked once: the database refuses, whatever a route forgets. */
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;

let org: string;
let r: Register;
let person: string;
let today: string;
const day = (shift: number) => new Date(Date.parse(today) + shift * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  await reset(db);
  await setupOrganization(ctx.app);
  org = (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
  today = (await sql<{ d: string }>`select fh_today(${org}::uuid) as d`.execute(db)).rows[0]!.d;
  r = await addRegister(db, org);
  person = await addPerson(db, org, 'Beispiel', 'Erna');
});

/** Runs in a transaction that always rolls back; returns the constraint that refused, checks at commit included. */
async function refusedBy(run: (tx: Transaction<Database>) => Promise<unknown>): Promise<string | undefined> {
  let name: string | undefined;
  await db.transaction().execute(async (tx) => {
    try {
      await run(tx);
      await sql`set constraints all immediate`.execute(tx);
    } catch (err) {
      name = (err as { constraint?: string }).constraint ?? String(err);
    }
    throw new Error('rollback');
  }).catch((err: Error) => {
    if (err.message !== 'rollback') throw err;
  });
  return name;
}

const register = (tx: Db, id: string, until = '2050-01-01', more = {}) => tx.updateTable('burial').set({ ...registered(20, until), ...more }).where('id', '=', id).execute();
/** A registered burial from this app in an own grave, with a right that covers it. */
async function buried(tx: Db, type: 'urnenwahl' | 'gemein' = 'gemein') {
  const grave = await addGrave(tx, r, `T/${Math.random()}`, type);
  const burial = await draftBurial(tx, r, grave);
  if (type === 'urnenwahl') await addRight(tx, r, grave, { holder_person_id: person, starts_on: '2020-01-01', ends_on: '2051-01-01' });
  await register(tx, burial);
  return { grave, burial };
}
const step = (tx: Db, grave: string, kind: 'cleared' | 'sign' | 'letter', done_on = today) => tx.insertInto('grave_step').values({ organization_id: org, grave_id: grave, kind, done_on }).execute();
/** An old urn grave whose rest and right ended on that day. */
async function ended(tx: Db, on: string, over = {}) {
  const grave = await addGrave(tx, r, `E/${Math.random()}`, 'urnenwahl', over);
  await addOldBurial(tx, r, grave, { last_name: 'Fiktiv', kind: 'urn', buried_on: '1990-01-01', rest_years: 20, rest_until: '2010-01-01' });
  await addRight(tx, r, grave, { holder_person_id: person, starts_on: '1990-01-01', ends_on: on });
  return grave;
}
async function notice(tx: Db, item?: string) {
  const { items } = await addTariff(tx, r, { valid_from: '2019-01-01' });
  const { grave } = await buried(tx);
  const id = (await tx.insertInto('fee_notice').values({ organization_id: org, grave_id: grave, debtor_person_id: person }).returning('id').executeTakeFirstOrThrow()).id;
  const line = (over = {}) => tx.insertInto('fee_line').values({ organization_id: org, grave_id: grave, notice_id: id, tariff_item_id: items[item ?? 'B1']!, text: 'Beisetzung', arose_on: today, unit_cents: 15_000, amount_cents: 15_000, ...over }).returning('id').executeTakeFirstOrThrow();
  const issue = async (total: number, over = {}) => tx.updateTable('fee_notice').set({ status: 'issued', issued_on: today, due_on: day(30), total_cents: total, snapshot: JSON.stringify({ erased: true }), ...over }).where('id', '=', id).execute();
  return { id, grave, items, line, issue };
}

const PROVOKED: Record<Exclude<RefusalKey, 'burial_register_key'>, (tx: Transaction<Database>) => Promise<unknown>> = {
  register_fixed: async (tx) => tx.updateTable('burial').set({ last_name: 'Anders' }).where('id', '=', (await buried(tx)).burial).execute(),
  place_occupied: async (tx) => {
    const grave = await addGrave(tx, r, 'P1', 'reihe');
    for (const last_name of ['Eins', 'Zwei']) await register(tx, await draftBurial(tx, r, grave, { kind: 'coffin', cremated_on: null, last_name }));
  },
  place_missing: async (tx) => register(tx, await draftBurial(tx, r, await addGrave(tx, r, 'P2', 'gemein'), { place_no: 2 })),
  grave_blocked: async (tx) => register(tx, await draftBurial(tx, r, await addGrave(tx, r, 'P3', 'gemein', { blocked_reason: 'Baum umgestürzt' }))),
  grave_type_right_open: async (tx) => tx.updateTable('grave').set({ grave_type_id: r.types.gemein }).where('id', '=', await ended(tx, '2050-01-01')).execute(),
  right_before_rest: async (tx) => {
    const grave = await addGrave(tx, r, 'P4', 'urnenwahl');
    await addRight(tx, r, grave, { holder_person_id: person, starts_on: '2020-01-01', ends_on: '2031-05-14' });
    await register(tx, await draftBurial(tx, r, grave));
  },
  right_history: async (tx) => tx.insertInto('usage_right').values({ organization_id: org, grave_id: await addGrave(tx, r, 'P5', 'wahl') }).execute(),
  usage_right_open: async (tx) => {
    const grave = await addGrave(tx, r, 'P6', 'wahl');
    for (let i = 0; i < 2; i++) await addRight(tx, r, grave, { ends_on: '2040-01-01' });
  },
  reservation_end: async (tx) => addGrave(tx, r, 'P7', 'wahl', { reserved_note: 'Familie fragt an' }),
  grave_number_key: async (tx) => {
    await addGrave(tx, r, 'a/7', 'wahl');
    await addGrave(tx, r, 'A/7', 'wahl');
  },
  burial_incomplete: async (tx) => register(tx, await draftBurial(tx, r, await addGrave(tx, r, 'P8', 'gemein'), { proof_seen_by: null })),
  burial_dates: async (tx) => draftBurial(tx, r, await addGrave(tx, r, 'P9', 'gemein'), { died_on: today, buried_on: day(-3) }),
  burial_removal: async (tx) => tx.updateTable('burial').set({ removed_on: today }).where('id', '=', await draftBurial(tx, r, await addGrave(tx, r, 'P10', 'gemein'))).execute(),
  statute_incomplete: async (tx) => tx.updateTable('statute').set({ notice_months: null }).where('id', '=', r.statuteId).execute(),
  statute_months_rest_end: async (tx) => tx.updateTable('statute').set({ extension_round: 'months' }).where('id', '=', r.statuteId).execute(),
  future_day: async (tx) => register(tx, await draftBurial(tx, r, await addGrave(tx, r, 'P11', 'gemein'), { buried_on: day(1) })),
  grave_permanent: async (tx) => step(tx, await ended(tx, '2020-01-01', { permanent_rest: 'war_grave' }), 'cleared'),
  grave_unclear: async (tx) => step(tx, await ended(tx, '2020-01-01', { occupancy_known: false }), 'cleared'),
  rest_running: async (tx) => step(tx, (await buried(tx)).grave, 'cleared'),
  right_running: async (tx) => step(tx, await ended(tx, day(5)), 'cleared'),
  waiting_period: async (tx) => step(tx, await ended(tx, day(-20)), 'cleared'),
  announcement_missing: async (tx) => {
    const grave = await ended(tx, '2020-01-01');
    // Under `public_or_sign` a letter is not enough.
    await step(tx, grave, 'letter', '2021-01-01');
    await step(tx, grave, 'cleared');
  },
  notice_period: async (tx) => {
    const grave = await ended(tx, '2020-01-01');
    await step(tx, grave, 'sign', day(-30));
    await step(tx, grave, 'cleared');
  },
  nothing_to_clear: async (tx) => step(tx, await addGrave(tx, r, 'P12', 'wahl'), 'cleared'),
  rules_open: async (tx) => {
    await tx.updateTable('statute').set({ confirmed_at: null }).where('id', '=', r.statuteId).execute();
    await step(tx, await ended(tx, '2020-01-01'), 'cleared');
  },
  history_fixed: async (tx) => {
    const grave = await ended(tx, '2020-01-01');
    await step(tx, grave, 'letter');
    await tx.updateTable('grave_step').set({ text: 'nachträglich' }).where('grave_id', '=', grave).execute();
  },
  notice_fixed: async (tx) => {
    const n = await notice(tx);
    await n.line();
    await n.issue(15_000);
    await tx.updateTable('fee_notice').set({ total_cents: 1 }).where('id', '=', n.id).execute();
  },
  tariff_in_use: async (tx) => {
    const n = await notice(tx);
    await n.line();
    await tx.updateTable('tariff_item').set({ cents: 1 }).where('id', '=', n.items.B1!).execute();
  },
  notice_incomplete: async (tx) => {
    const n = await notice(tx);
    await n.line();
    await n.issue(15_000, { due_on: null });
  },
  notice_total: async (tx) => {
    const n = await notice(tx);
    await n.line();
    await n.issue(14_999);
  },
  notice_private_price: async (tx) => {
    const n = await notice(tx, 'P1');
    await n.line({ unit_cents: 5000, amount_cents: 5000 });
    await n.issue(5000);
  },
  notice_one_grave: async (tx) => (await notice(tx)).line({ grave_id: await addGrave(tx, r, 'P13', 'wahl') }),
  fee_amount: async (tx) => (await notice(tx)).line({ amount_cents: 1 }),
  file_friedhof_purpose: async (tx) => tx.insertInto('file').values({ organization_id: org, purpose: 'plan', name: 'plan.pdf', mime_type: 'application/pdf', size_bytes: 1, sha256: 'a'.repeat(64) }).execute(),
};

describe('named rules', () => {
  it.each(Object.entries(PROVOKED))('%s', async (name, run) => {
    expect(await refusedBy(run)).toBe(name);
    expect(refusalOf(name)!.status).toBe(REFUSALS[name as RefusalKey][0]);
  });

  it('has a case for every refusal except the net below the register numbers', () => {
    expect(Object.keys(REFUSALS).filter((k) => !(k in PROVOKED))).toEqual(['burial_register_key']);
  });
});

describe('register', () => {
  it('counts without gaps, also over a rolled back entry, and starts a yearly register at one again', async () => {
    const own = await addRegister(db, org, { cemetery: { register_yearly: true, register_first: 41 } });
    const grave = await addGrave(db, own, 'R1', 'gemein');
    const enter = async (tx: Db, buried_on: string) => {
      const id = await draftBurial(tx, own, grave, { buried_on, died_on: '2024-12-01', cremated_on: null });
      await register(tx, id, '2060-01-01');
      return tx.selectFrom('burial').select(['register_year', 'register_no']).where('id', '=', id).executeTakeFirstOrThrow();
    };
    expect(await enter(db, '2025-01-10')).toEqual({ register_year: 2025, register_no: 41 });
    await db.transaction().execute(async (tx) => { await enter(tx, '2025-01-11'); throw new Error('rollback'); }).catch(() => {});
    expect(await enter(db, '2025-01-12')).toEqual({ register_year: 2025, register_no: 42 });
    expect(await enter(db, '2026-01-12')).toEqual({ register_year: 2026, register_no: 1 });
  });

  it('keeps the old value and the reason of a correction', async () => {
    const { burial } = await buried(db);
    await db.transaction().execute(async (tx) => {
      await sql`select set_config('fh.reason', 'Schreibfehler', true)`.execute(tx);
      await tx.updateTable('burial').set({ last_name: 'Beyspiel' }).where('id', '=', burial).execute();
    });
    expect(await db.selectFrom('register_correction').select(['reason', 'changed']).where('burial_id', '=', burial).execute()).toEqual([{ reason: 'Schreibfehler', changed: { last_name: ['Beispiel', 'Beyspiel'] } }]);
  });

  it('lets only one of two people have the last place', async () => {
    const grave = await addGrave(db, r, 'R2', 'reihe');
    const drafts = await Promise.all(['Eins', 'Zwei'].map((last_name) => draftBurial(db, r, grave, { kind: 'coffin', cremated_on: null, last_name })));
    const done = await Promise.allSettled(drafts.map((id) => db.transaction().execute((tx) => register(tx, id))));
    expect(done.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((done.find((d) => d.status === 'rejected') as PromiseRejectedResult).reason.constraint).toBe('place_occupied');
  });
});

describe('import', () => {
  it('takes its own rows back, history included', async () => {
    const run = (await db.insertInto('import_run').values({ organization_id: org, cemetery_id: r.cemeteryId, layout: 'graves', file_name: 'liste.csv', sha256: 'b'.repeat(64), status: 'committed', committed_at: new Date() }).returning('id').executeTakeFirstOrThrow()).id;
    const grave = await addGrave(db, r, 'I1', 'wahl', { import_run_id: run });
    await addOldBurial(db, r, grave, { last_name: 'Probe', import_run_id: run });
    await addRight(db, r, grave, { ends_on: '2030-01-01', import_run_id: run });
    await db.transaction().execute(async (tx) => {
      await sql`select set_config('fh.undo_import', 'on', true)`.execute(tx);
      await tx.deleteFrom('usage_right_event').where('right_id', 'in', tx.selectFrom('usage_right').select('id').where('import_run_id', '=', run)).execute();
      await tx.deleteFrom('usage_right').where('import_run_id', '=', run).execute();
      await tx.deleteFrom('burial').where('import_run_id', '=', run).execute();
      await tx.deleteFrom('grave').where('import_run_id', '=', run).execute();
    });
    expect(await db.selectFrom('grave').select('id').where('id', '=', grave).executeTakeFirst()).toBeUndefined();
  });
});
