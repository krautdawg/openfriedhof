import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { Claim, NoticeDetail, NoticeMissing } from '../../../../shared/friedhof/notices.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { Reckoning } from '../shared/Parts.tsx';
import { ErrorBox, LoadError, PersonPick, useFormula, useWrite, type Payer } from './parts.tsx';

/** Open claims of one grave, also those without an amount yet. */
export const useOpenClaims = (graveId: string) => useQuery({ queryKey: ['fees', 'open', graveId], queryFn: () => api<Claim[]>(`/fee-lines?open=true&graveId=${graveId}`), enabled: !!graveId });

/** Only a claim with an amount goes onto a notice. */
const pricedOf = (claims: Claim[] | undefined) => claims?.flatMap((l) => (l.amountCents === null ? [] : [{ ...l, amountCents: l.amountCents }]));

/** /bescheide/neu?grab=…: which claims, who pays. */
export function NewNotice() {
  const tx = useText();
  const f = useFormat();
  const formula = useFormula();
  const navigate = useNavigate();
  const graveId = useSearchParams()[0].get('grab') ?? '';
  useTitle(tx('fees.new.title'));
  const open = useOpenClaims(graveId);
  const claims = pricedOf(open.data);
  // Only for the proposal who pays; without it the person is searched.
  const holder = useQuery({ queryKey: ['graves', graveId], queryFn: () => api<GraveDetail>(`/graves/${graveId}`), enabled: !!graveId, retry: false }).data?.holder ?? null;
  const [off, setOff] = useState<string[]>([]);
  const [picked, setPicked] = useState<Payer>();
  const [search, setSearch] = useState(false);
  const { busy, error, run } = useWrite();
  const payer = picked ?? holder;
  const lineIds = (claims ?? []).filter((l) => !off.includes(l.id)).map((l) => l.id);
  const create = () => run(async () => {
    const n = await api<NoticeDetail>('/fee-notices', { method: 'POST', body: { graveId, debtorPersonId: payer!.id, lineIds } });
    await navigate(`/bescheide/${n.id}`, { replace: true });
  });
  return (
    <div className="page">
      <PageHead title={tx('fees.new.title')} intro={claims?.[0] && tx('fees.new.intro', { grave: claims[0].grave.number })} actions={<Link className="btn" to="/bescheide">{tx('fees.new.back')}</Link>} />
      {open.isError && <LoadError error={open.error} onRetry={() => void open.refetch()} />}
      {(!graveId || claims?.length === 0) && <p className="muted">{tx('fees.new.noClaims')}</p>}
      {!!claims?.length && (
        <div style={{ maxWidth: 720 }}>
          <fieldset className="plain-set">
            <legend><h2>{tx('fees.new.which')}</h2></legend>
            {claims.map((l) => (
              <label key={l.id} className="check fee-pick">
                <input type="checkbox" checked={!off.includes(l.id)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== l.id) : [...off, l.id])} />
                <span><b>{l.text}</b><small>{formula(l)}</small></span><span className="r num">{f.money(l.amountCents)}</span>
              </label>
            ))}
          </fieldset>
          <section className="section" aria-labelledby="fee-payer">
            <h2 id="fee-payer">{tx('fees.debtor.title')}</h2>
            {holder && !search && <p><b>{holder.name}</b><span className="muted"> · {tx('fees.debtor.holder')}</span></p>}
            {holder && !search ? <button type="button" className="btn" style={{ marginTop: 'var(--s-3)' }} onClick={() => setSearch(true)}>{tx('fees.debtor.change')}</button> : <PersonPick value={payer} onPick={setPicked} />}
          </section>
          <div className="section">
            <ErrorBox error={error} />
            <div className="actions-row"><button type="button" className="btn btn-primary" disabled={busy || !payer || !lineIds.length} aria-busy={busy || undefined} onClick={() => void create()}>{tx('fees.new.create')}</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Where a missing thing is entered. */
const FIX: Partial<Record<NoticeMissing, string>> = { sender: '/einstellungen', signatory: '/einstellungen/sicherheit', remedy: '/einstellungen/texte', notice_intro: '/einstellungen/texte', rules: '/einstellungen/satzung' };

/** A draft: the calculation, who pays, what is missing, then issuing it. */
export function Draft({ me, n }: { me: Me; n: NoticeDetail }) {
  const tx = useText();
  const f = useFormat();
  const formula = useFormula();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const mayWrite = me.permissions.fees === 'write';
  useTitle(tx('fees.draft.title', { grave: n.grave.number }));
  const more = pricedOf(useOpenClaims(n.grave.id).data);
  const [change, setChange] = useState<string>();
  const [search, setSearch] = useState(false);
  const [remove, setRemove] = useState(false);
  const patch = useWrite();
  const issue = useWrite();

  const show = (next: NoticeDetail) => qc.setQueryData(['fees', 'notice', n.id], next);
  const save = (body: object) => patch.run(async () => show(await api<NoticeDetail>(`/fee-notices/${n.id}`, { method: 'PATCH', body, ifMatch: versionOf(new Date(n.updatedAt)) })));
  const setAmount = (e: FormEvent<HTMLFormElement>, lineId: string) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const cents = d.get('amount');
    // An empty amount must not become a fee of 0.
    void save({ overrides: [{ lineId, amountCents: cents ? Number(cents) : null, reason: d.get('reason') }] }).then((ok) => ok && setChange(undefined));
  };
  const doIssue = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const lateReason = new FormData(e.currentTarget).get('lateReason');
    void issue.run(async () => show(await api<NoticeDetail>(`/fee-notices/${n.id}/issue`, { method: 'POST', body: { expected: n.expected, ...(lateReason !== null && { lateReason }) } })));
  };
  const ids = n.lines.map((l) => l.id);
  const recalculate = () => patch.run(async () => {
    for (const l of n.lines) if (l.tariffChanged) await api(`/fee-lines/${l.id}/recalculate`, { method: 'POST', body: {} });
    show(await api<NoticeDetail>(`/fee-notices/${n.id}`));
  });
  const lastDay = n.lines.map((l) => l.lastDayToAssess).filter((d) => d !== null).sort()[0];

  return (
    <div className="page">
      <PageHead title={tx('fees.draft.title', { grave: n.grave.number })} intro={`${tx('fees.draft.intro')}${n.replacesId ? ` ${tx('fees.draft.replaces')}` : ''}`} actions={<Link className="btn" to="/bescheide">{tx('fees.new.back')}</Link>} />
      {n.viaAgent && <p className="alert alert-warn">{tx('fees.draft.agent')}</p>}
      {n.replacedPaidCents > 0 && <p className="alert alert-warn">{tx('fees.draft.balance', { amount: f.money(n.replacedPaidCents) })} <Link to={`/bescheide/${n.replacesId}`}>{tx('fees.issued.replaces')}</Link></p>}
      <ErrorBox error={patch.error} />
      <div className="fee-split">
        <div>
          <Reckoning
            title={tx('fees.draft.reckoning')}
            lines={n.lines.map((l) => ({
              label: (
                <div className="fee-line">
                  {l.text}<small>{formula(l)}</small>
                  {l.overrideReason && <small>{tx('fees.draft.overridden', { reason: l.overrideReason })}</small>}
                  {mayWrite && <button type="button" className="linklike" aria-label={tx('fees.draft.changeOf', { text: l.text })} aria-expanded={change === l.id} onClick={() => setChange(change === l.id ? undefined : l.id)}>{tx('fees.draft.change')}</button>}
                  {mayWrite && n.lines.length > 1 && <button type="button" className="linklike" aria-label={tx('fees.draft.takeOffOf', { text: l.text })} disabled={patch.busy} onClick={() => void save({ lineIds: ids.filter((x) => x !== l.id) })}>{tx('fees.draft.takeOff')}</button>}
                </div>
              ),
              value: f.money(l.amountCents),
            }))}
            total={{ label: tx('fees.draft.total'), value: f.money(n.totalCents) }}
          />
          {n.lines.filter((l) => l.id === change).map((l) => (
            <form key={l.id} className="inline-form" noValidate aria-label={tx('fees.draft.changeOf', { text: l.text })} onSubmit={(e) => setAmount(e, l.id)}>
              <div className="form-row">
                <MoneyField label={tx('fees.draft.amount')} name="amount" defaultCents={l.amountCents} error={patch.error?.fieldError('overrides.0.amountCents')} />
                <Field label={tx('fees.draft.reason')} name="reason" hint={tx('fees.draft.reasonHint')} defaultValue={l.overrideReason ?? ''} maxLength={500} error={patch.error?.fieldError('overrides.0.reason')} />
              </div>
              <div className="actions-row" style={{ marginTop: 0 }}><button className="btn" disabled={patch.busy}>{tx('shell.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setChange(undefined)}>{tx('shell.cancel')}</button></div>
            </form>
          ))}
          {mayWrite && !!more?.length && (
            <section aria-labelledby="fee-more">
              <h2 id="fee-more">{tx('fees.draft.more')}</h2>
              <ul className="rows fee-rows">
                {more.map((l) => <li key={l.id}><div className="fee-line">{l.text}<small>{f.money(l.amountCents)}. {tx('fees.claims.arose', { day: f.day(l.aroseOn) })}</small></div><button type="button" className="btn" aria-label={tx('fees.draft.addOf', { text: l.text })} disabled={patch.busy} onClick={() => void save({ lineIds: [...ids, l.id] })}>{tx('fees.draft.add')}</button></li>)}
              </ul>
            </section>
          )}
          <section aria-labelledby="fee-payer">
            <h2 id="fee-payer">{tx('fees.debtor.title')}</h2>
            <p>{n.debtor ? <Link to={`/personen/${n.debtor.id}`}><b>{n.debtor.name}</b></Link> : tx('fees.debtor.hidden')}</p>
            {mayWrite && !search && <button type="button" className="btn" style={{ marginTop: 'var(--s-3)' }} onClick={() => setSearch(true)}>{tx('fees.debtor.change')}</button>}
            {search && <PersonPick value={n.debtor} onPick={(p) => void save({ debtorPersonId: p.id }).then((ok) => ok && setSearch(false))} />}
          </section>
        </div>
        <div>
          {n.missing.length > 0 && (
            <section aria-labelledby="fee-need">
              <h2 id="fee-need">{tx('fees.missing.title')}</h2>
              <ul className="fee-need">
                {n.missing.map((m) => {
                  const to = m === 'debtor_address' ? n.debtor && `/personen/${n.debtor.id}` : FIX[m];
                  return <li key={m}><span>{tx(`fees.missing.${m}`)}</span>{to && <Link to={to} aria-label={tx('fees.missing.fixOf', { what: tx(`fees.missing.${m}`) })}>{tx('fees.missing.fix')}</Link>}{m === 'tariff_changed' && mayWrite && <button type="button" className="linklike" disabled={patch.busy} onClick={() => void recalculate()}>{tx('fees.claims.calculate')}</button>}</li>;
                })}
              </ul>
            </section>
          )}
          <section aria-labelledby="fee-issue">
            <h2 id="fee-issue">{tx('fees.issue.title')}</h2>
            {n.debtor && <p><a className="btn" href={`/api/v1/fee-notices/${n.id}/preview.pdf`} target="_blank" rel="noreferrer">{tx('fees.draft.preview')}</a></p>}
            {mayWrite && (
              <form className="form" style={{ marginTop: 'var(--s-5)' }} noValidate onSubmit={doIssue}>
                {lastDay && <p>{tx(lastDay < todayLocal() ? 'fees.issue.late' : 'fees.claims.lastDay', { day: f.day(lastDay) })}</p>}
                {lastDay && lastDay < todayLocal() && <Field label={tx('fees.issue.lateReason')} name="lateReason" hint={tx('fees.issue.lateHint')} maxLength={500} error={issue.error?.fieldError('lateReason')} />}
                <ErrorBox error={issue.error} fields={['lateReason']} />
                <p className="muted" id="fee-issue-hint">{n.missing.length ? tx('fees.issue.blocked') : `${tx('fees.issue.today')} ${tx('fees.issue.hint')}`}</p>
                <div><button className="btn btn-primary" disabled={issue.busy || n.missing.length > 0} aria-busy={issue.busy || undefined} aria-describedby="fee-issue-hint">{tx('fees.issue.do')}</button></div>
              </form>
            )}
          </section>
          {mayWrite && (
            <section aria-label={tx('fees.draft.delete')}>
              {!remove ? <button type="button" className="btn btn-ghost btn-danger" onClick={() => setRemove(true)}>{tx('fees.draft.delete')}</button> : (
                <>
                  <p className="muted">{tx('fees.draft.deleteHint')}</p>
                  <div className="actions-row"><button type="button" className="btn btn-danger fee-end" disabled={patch.busy} onClick={() => void patch.run(async () => { await api(`/fee-notices/${n.id}`, { method: 'DELETE' }); await navigate('/bescheide'); })}>{tx('fees.draft.deleteYes')}</button><button type="button" className="btn btn-ghost" onClick={() => setRemove(false)}>{tx('shell.cancel')}</button></div>
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
