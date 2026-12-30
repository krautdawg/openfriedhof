import { useQueryClient } from '@tanstack/react-query';
import type { Me } from '../../../../shared/auth.ts';
import { oneIsEnough, type Announcement, type Deadline } from '../../../../shared/friedhof/deadlines.ts';
import type { AnnounceBy } from '../../../../shared/friedhof/common.ts';
import { useText } from '../../../lang/index.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useRestWord, useStatusReason } from '../shared/Status.tsx';

/** "Aushang oder öffentliche Bekanntmachung": what the statute still asks for. */
export function useAnnouncements() {
  const tx = useText();
  return (missing: readonly Announcement[], by: AnnounceBy | null) => {
    const names = missing.map((k) => tx(`rights.kind.${k}`));
    const last = names.pop() ?? '';
    return names.length ? tx(oneIsEnough(by) ? 'rights.or' : 'rights.and', { a: names.join(', '), b: last }) : last;
  };
}

export interface DeadlineText { title: string; why: string; button: string; to: string }

/** What is wrong, why, and where the next step happens. Readers without the right to act get the way to the grave instead. */
export function useDeadlineText(): (d: Deadline) => DeadlineText {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const reason = useStatusReason();
  const list = useAnnouncements();
  const me = useQueryClient().getQueryData<Me>(['me']);
  const today = todayLocal();
  return (d) => {
    const v = d.values;
    const day = (key: string) => f.day(v[key]);
    const grave = `/graeber/${d.grave.id}`;
    const due = f.day(d.due);
    const text = (title: string, why: string, to: string, button: string = tx(`rights.go.${d.action}`)): DeadlineText => {
      const module = d.action === 'notice' || d.action === 'payment' ? 'fees' : d.action === 'check' ? 'checks' : 'graves';
      return me?.permissions[module] === 'write' ? { title, why, button, to } : { title, why, button: tx('rights.go.open'), to: grave };
    };
    switch (d.kind) {
      case 'gap': return text(tx('rights.d.gap', { rest }), reason(d.status), `${grave}/recht`);
      case 'register': return text(tx('rights.d.register'), tx('rights.d.register.why', { due }), `/beisetzungen/${d.refId}`);
      case 'reserved': return text(tx('rights.d.reserved'), tx('rights.d.reserved.why', { due }), `${grave}?bearbeiten=1`);
      case 'announce': {
        const missing = list((v.missing ?? '').split(',').filter(Boolean) as Announcement[], (v.by || null) as AnnounceBy | null);
        return text(tx(d.overdue ? 'rights.d.announce.late' : 'rights.d.announce', { due }),
          `${tx((v.over ?? '') < today ? 'rights.d.announce.was' : 'rights.d.announce.until', { over: day('over') })} ${tx(v.months === '1' ? 'rights.d.announce.month' : 'rights.d.announce.months', { months: v.months ?? '', kinds: missing })}${v.noLetter ? ` ${tx('rights.d.announce.noLetter')}` : ''}`, `${grave}/raeumung`);
      }
      case 'letter': return text(tx('rights.d.letter'), tx((v.over ?? '') < today ? 'rights.d.letter.was' : 'rights.d.letter.why', { over: day('over') }), `${grave}/raeumung`);
      case 'clear': return text(tx(d.due! <= today ? 'rights.d.clear.now' : 'rights.d.clear', { due }), tx('rights.d.clear.why', { rest, over: day('over') }), `${grave}/raeumung`);
      case 'unclear': return text(tx('rights.d.unclear'), d.status.state === 'unclear' ? reason(d.status) : tx('fh.reason.occupancy'), grave);
      case 'address': return text(tx('rights.d.address'), tx('rights.d.address.why', { since: day('since') }), `${grave}/recht?tun=erreichen`);
      case 'successor': return text(tx('rights.d.successor'), tx(d.due ? 'rights.d.successor.why' : 'rights.d.successor.open', { died: day('died'), due }), `${grave}/recht?tun=uebertragen`);
      case 'claim': return v.purpose ? text(tx('rights.d.fee'), tx('rights.d.fee.why', { text: tx(`fees.purpose.${v.purpose as 'grant' | 'extension' | 'burial'}`), arose: day('arose') }), grave, tx('rights.go.open')) : text(tx('rights.d.claim'), tx(d.due ? 'rights.d.claim.why' : 'rights.d.claim.open', { text: v.text ?? '', amount: f.money(Number(v.cents)), arose: day('arose'), due }), `/bescheide/neu?grab=${d.grave.id}`);
      case 'payment': return text(tx(d.overdue ? 'rights.d.payment.late' : 'rights.d.payment', { number: v.number ?? '', due }), tx(v.collect ? 'rights.d.payment.collect' : 'rights.d.payment.why', { amount: f.money(Number(v.cents)), due, collect: day('collect') }), `/bescheide/${d.refId}`);
      case 'refund': return text(tx('rights.d.refund', { amount: f.money(Number(v.cents)) }), tx(v.cancelled ? 'rights.d.refund.cancelled' : 'rights.d.refund.over', { number: v.number ?? '' }), `/bescheide/${d.refId}`);
      case 'check': return text(tx('rights.d.check'), v.last ? tx('rights.d.check.why', { last: day('last'), due }) : tx('rights.d.check.never'), '/standsicherheit');
      case 'defect': return text(tx(v.result === 'danger' ? 'rights.d.danger' : 'rights.d.defect'), tx(v.open ? 'rights.d.defect.open' : 'rights.d.defect.why', { last: day('last'), due }), '/standsicherheit');
      case 'restrict': return text(tx('rights.d.restrict'), v.cleared ? tx('rights.d.restrict.why', { cleared: day('cleared'), due }) : tx('rights.d.restrict.standing', { rest, over: day('over'), due }), `${grave}/raeumung`);
    }
  };
}
