import type { Db } from '../db.ts';
import { config } from '../config.ts';
import { addDays, todayIn } from '../../shared/dates.ts';
import type { Deadline } from '../../shared/friedhof/deadlines.ts';
import type { UiLang } from '../../shared/lang.ts';
import { msg } from '../lang/index.ts';
import { mailHtml } from '../mail/html.ts';
import { mailer, senderOf } from '../mail/transport.ts';
import { can, loadGrants, type Actor } from '../policy.ts';
import { appUrlOf } from '../tenant.ts';
import { visibleDeadlines } from './access.ts';
import { deadlinesOf } from './deadlines.ts';

const AHEAD_DAYS = 30;
const MOST_GRAVES = 10;
const longDay = (lang: UiLang, day: string) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'de-DE', { timeZone: 'UTC', day: '2-digit', month: lang === 'en' ? 'long' : '2-digit', year: 'numeric' }).format(Date.parse(day));

/** Subject and text of one mail; `items` are the rows with a day this reader may see. */
function digest(lang: UiLang, name: string, organisation: string, rest: string, items: Deadline[], link: string) {
  const graves = [...Map.groupBy(items, (d) => d.grave.id).values()];
  const line = (d: Deadline) => {
    const what = msg(lang, `rights.mail.${d.kind}`, { rest });
    if (d.kind === 'gap') return what;
    return msg(lang, d.overdue ? 'rights.mail.overdue' : d.kind === 'clear' ? 'rights.mail.from' : 'rights.mail.by', { what, day: longDay(lang, d.due!) });
  };
  const list = graves.slice(0, MOST_GRAVES).map((rows) => msg(lang, 'rights.mail.grave', { number: rows[0]!.grave.number, what: [...new Set(rows.map(line))].join('; ') })).join('\n');
  const more = graves.length - MOST_GRAVES;
  return {
    subject: graves.length === 1 ? msg(lang, 'rights.mail.subject_one') : msg(lang, 'rights.mail.subject', { count: graves.length }),
    text: msg(lang, 'rights.mail.body', { name, list: more > 0 ? `${list}\n${msg(lang, more === 1 ? 'rights.mail.more_one' : 'rights.mail.more', { count: more })}` : list, link, organisation }),
  };
}

/**
 * Weekly mail with what is due (design §3.6): Monday from 07:00 in the organisation's time zone, once per person and week
 * (`digest_sent`), grave numbers only, no names. Called every hour (index.ts).
 */
export async function sendDigests(db: Db, now = new Date()): Promise<void> {
  if (config.demoMode) return;
  const orgs = await db.selectFrom('organization as o').leftJoin('friedhof_settings as f', 'f.organization_id', 'o.id').selectAll('o').select('f.rest_word').where('o.is_demo', '=', false).where((eb) => eb.or([eb('f.digest_mail', 'is', null), eb('f.digest_mail', '=', true)])).execute();
  for (const org of orgs) {
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: org.time_zone, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const part = (type: string) => clock.find((p) => p.type === type)!.value;
    if (part('weekday') !== 'Mon' || Number(part('hour')) < 7) continue;
    const monday = todayIn(org.time_zone, now);
    const users = await db.selectFrom('app_user as u').selectAll('u').where('u.organization_id', '=', org.id).where('u.status', '=', 'active')
      .where((eb) => eb.not(eb.exists(eb.selectFrom('digest_sent as d').select('d.user_id').whereRef('d.user_id', '=', 'u.id').where('d.week_of', '=', monday)))).execute();
    if (!users.length) continue;
    const due = (await deadlinesOf(db, org.id, { until: addDays(monday, AHEAD_DAYS), today: monday })).filter((d) => d.due);
    if (!due.length) continue;
    for (const u of users) {
      const actor: Actor = { kind: 'user', id: u.id, userId: u.id, name: u.name, organizationId: org.id, grants: await loadGrants(db, u.id) };
      if (!can(actor, 'graves', 'write')) continue;
      const kinds = visibleDeadlines(actor);
      const items = due.filter((d) => kinds.includes(d.kind));
      if (!items.length) continue;
      // The row first: two servers at the same hour send one mail.
      const { numInsertedOrUpdatedRows } = await db.insertInto('digest_sent').values({ organization_id: org.id, user_id: u.id, week_of: monday }).onConflict((oc) => oc.doNothing()).executeTakeFirst();
      if (!numInsertedOrUpdatedRows) continue;
      const lang = u.ui_language ?? 'de';
      const base = appUrlOf(org);
      const { subject, text } = digest(lang, u.name, org.name, org.rest_word ?? 'Ruhezeit', items, `${base}/fristen`);
      const sender = senderOf(org);
      // Not sent: the next hour tries again.
      await mailer().sendMail({ from: { name: sender.name, address: sender.address }, to: u.email, subject, text, html: mailHtml({ lang, subject, text, base }) })
        .catch(() => db.deleteFrom('digest_sent').where('user_id', '=', u.id).where('week_of', '=', monday).execute());
    }
  }
}
