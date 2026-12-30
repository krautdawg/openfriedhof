import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { NoticeDetail } from '../../../../shared/friedhof/notices.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { Choice, Reckoning } from '../shared/Parts.tsx';
import { ErrorBox, useFormula, useWrite } from './parts.tsx';

/** An issued or cancelled notice: what is open, what was charged, posting, payments, cancelling. */
export function Issued({ me, n }: { me: Me; n: NoticeDetail }) {
  const tx = useText();
  const f = useFormat();
  const formula = useFormula();
  useTitle(`${tx('fees.notice.title')} ${n.number}`);
  const mayWrite = me.permissions.fees === 'write';
  const cancelled = n.status === 'cancelled';
  const left = n.totalCents - n.paidCents;
  return (
    <div className="page">
      <PageHead title={`${tx('fees.notice.title')} ${n.number}`} intro={tx('fees.issued.intro', { grave: n.grave.number, day: f.day(n.issuedOn) })}
        actions={<><Link className="btn" to="/bescheide">{tx('fees.new.back')}</Link>{n.debtor && <a className="btn btn-primary" href={`/api/v1/fee-notices/${n.id}/notice.pdf`} target="_blank" rel="noreferrer">{tx('fees.issued.pdf')}</a>}</>} />
      <section className="until" aria-live="polite">
        <h2>{tx(cancelled ? 'fees.issued.cancelled' : left > 0 ? 'fees.issued.left' : left < 0 ? 'fees.issued.over' : 'fees.issued.paid')}<span>{f.money(cancelled || left === 0 ? n.totalCents : Math.abs(left))}</span></h2>
        <p>
          {cancelled ? tx('fees.issued.cancelledOn', { day: f.day(n.cancelledOn), reason: n.cancelReason ?? '' }) : `${tx('fees.issued.dueOn', { day: f.day(n.dueOn) })}${n.lastDayToCollect ? ` ${tx('fees.issued.collect', { day: f.day(n.lastDayToCollect) })}` : ''}`}
          {n.lateReason && ` ${tx('fees.issued.lateReason', { reason: n.lateReason })}`}
          {cancelled && n.paidCents > 0 && ` ${tx('fees.issued.refund', { amount: f.money(n.paidCents) })}`}
          {n.replacedById && <> <Link to={`/bescheide/${n.replacedById}`}>{tx('fees.issued.replacedBy')}</Link></>}
          {n.replacesId && <> <Link to={`/bescheide/${n.replacesId}`}>{tx('fees.issued.replaces')}</Link></>}
        </p>
      </section>
      <div className="fee-split">
        <div>
          <Reckoning
            title={tx('fees.issued.lines')}
            lines={n.lines.map((l) => ({ label: <div className="fee-line">{l.text}<small>{formula(l)}</small>{l.overrideReason && <small>{tx('fees.draft.overridden', { reason: l.overrideReason })}</small>}</div>, value: f.money(l.amountCents) }))}
            total={{ label: tx('fees.draft.total'), value: f.money(n.totalCents) }}
          />
          <section aria-labelledby="fee-debtor"><h2 id="fee-debtor">{tx('fees.issued.debtor')}</h2><p>{n.debtor ? <Link to={`/personen/${n.debtor.id}`}><b>{n.debtor.name}</b></Link> : tx('fees.debtor.hidden')}</p></section>
          {(n.postedOn || (mayWrite && !cancelled)) && <Posting me={me} n={n} />}
        </div>
        <div>
          <Payments n={n} mayWrite={mayWrite} />
          {mayWrite && !cancelled && <Cancel n={n} />}
        </div>
      </div>
    </div>
  );
}

/** Shows the answer of a write at once. */
function useShow() {
  const qc = useQueryClient();
  return (n: NoticeDetail) => qc.setQueryData(['fees', 'notice', n.id], n);
}

function Posting({ me, n }: { me: Me; n: NoticeDetail }) {
  const tx = useText();
  const f = useFormat();
  const show = useShow();
  const { busy, error, run } = useWrite();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    void run(async () => show(await api<NoticeDetail>(`/fee-notices/${n.id}/post`, { method: 'POST', body })));
  };
  return (
    <section aria-labelledby="fee-post">
      <h2 id="fee-post">{tx('fees.post.title')}</h2>
      {n.postedOn ? (
        <>
          <p>{tx('fees.post.done', { day: f.day(n.postedOn), name: n.postedBy ?? '' })}</p>
          <p><b>{tx('fees.post.fourth', { day: f.day(n.fourthDayAfterPosting) })}</b></p>
          <p className="muted">{tx('fees.post.noDeadline')}</p>
        </>
      ) : (
        <form className="form" noValidate onSubmit={submit}>
          <div className="form-row">
            <Field label={tx('fees.post.day')} name="postedOn" type="date" defaultValue={todayLocal()} min={n.issuedOn!} max={todayLocal()} error={error?.fieldError('postedOn')} />
            <Field label={tx('fees.post.by')} name="postedBy" defaultValue={me.name} maxLength={120} error={error?.fieldError('postedBy')} />
          </div>
          <ErrorBox error={error} fields={['postedOn', 'postedBy']} />
          <p className="muted">{tx('fees.post.hint')}</p>
          <div><button className="btn" disabled={busy} aria-busy={busy || undefined}>{tx('fees.post.do')}</button></div>
        </form>
      )}
    </section>
  );
}

function Payments({ n, mayWrite }: { n: NoticeDetail; mayWrite: boolean }) {
  const tx = useText();
  const f = useFormat();
  const show = useShow();
  const [kind, setKind] = useState<'in' | 'back'>('in');
  // A new key empties the form after each entry.
  const [round, setRound] = useState(0);
  const { busy, error, run } = useWrite();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    void run(async () => show(await api<NoticeDetail>(`/fee-notices/${n.id}/payments`, { method: 'POST', body: { paidOn: d.get('paidOn'), cents: Number(d.get('cents')) * (kind === 'in' ? 1 : -1), note: d.get('note') } }))).then((ok) => ok && setRound(round + 1));
  };
  return (
    <div>
      {n.payments.length ? (
        <Reckoning
          title={tx('fees.pay.title')}
          lines={n.payments.map((p) => ({ label: <div className="fee-line">{tx(p.cents > 0 ? 'fees.pay.in' : 'fees.pay.back', { day: f.day(p.paidOn) })}{p.note && <small>{p.note}</small>}</div>, value: f.money(p.cents) }))}
          total={n.status === 'issued' ? { label: tx('fees.issued.left'), value: f.money(Math.max(0, n.totalCents - n.paidCents)) } : { label: tx('fees.pay.sum'), value: f.money(n.paidCents) }}
        />
      ) : <><h2>{tx('fees.pay.title')}</h2><p className="muted">{tx('fees.pay.none')}</p></>}
      {mayWrite && (
        <form key={round} className="form" style={{ marginTop: 'var(--s-5)' }} noValidate onSubmit={submit}>
          <Choice legend={tx('fees.pay.kind')} options={(['in', 'back'] as const).map((value) => ({ value, label: tx(`fees.pay.kind.${value}`) }))} value={kind} onChange={setKind} />
          <div className="form-row">
            <MoneyField label={tx('fees.pay.amount')} name="cents" error={error?.fieldError('cents')} />
            <Field label={tx('fees.pay.day')} name="paidOn" type="date" defaultValue={todayLocal()} max={todayLocal()} error={error?.fieldError('paidOn')} />
          </div>
          <Field label={tx('fees.pay.note')} name="note" maxLength={300} />
          <ErrorBox error={error} fields={['cents', 'paidOn']} />
          <div><button className="btn" disabled={busy} aria-busy={busy || undefined}>{tx('fees.pay.do')}</button></div>
        </form>
      )}
    </div>
  );
}

function Cancel({ n }: { n: NoticeDetail }) {
  const tx = useText();
  const show = useShow();
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useWrite();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    void run(async () => show((await api<{ notice: NoticeDetail }>(`/fee-notices/${n.id}/cancel`, { method: 'POST', body: { reason: d.get('reason'), replace: d.has('replace') } })).notice));
  };
  if (!open) return <div><button type="button" className="btn btn-ghost btn-danger" onClick={() => setOpen(true)}>{tx('fees.cancel.title')}</button></div>;
  return (
    <section aria-labelledby="fee-cancel">
      <h2 id="fee-cancel">{tx('fees.cancel.title')}</h2>
      <form className="form" noValidate onSubmit={submit}>
        <p className="muted">{tx('fees.cancel.hint')}</p>
        <Field label={tx('fees.cancel.reason')} name="reason" autoFocus maxLength={500} error={error?.fieldError('reason')} />
        <label className="check"><input type="checkbox" name="replace" /> {tx('fees.cancel.replace')}</label>
        <ErrorBox error={error} fields={['reason']} />
        <div className="actions-row" style={{ marginTop: 0 }}><button className="btn btn-danger fee-end" disabled={busy} aria-busy={busy || undefined}>{tx('fees.cancel.do')}</button><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>{tx('shell.cancel')}</button></div>
      </form>
    </section>
  );
}
