import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { tariffOn } from '../../../../shared/friedhof/fees.ts';
import type { Cemetery } from '../../../../shared/friedhof/graves.ts';
import type { Claim as OpenClaim, NoticeRow, TariffDetail } from '../../../../shared/friedhof/notices.ts';
import { Field } from '../../../components/Field.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import type { GravePartProps } from '../shared/gravePart.ts';
import { useOpenClaims } from './Draft.tsx';
import { ErrorBox, LoadError, NoticeState, Select, useFormula, useWrite } from './parts.tsx';
import './notices.css';

/** Open claims and fee notices of the grave, a section of the grave page. Nothing without fees:read. */
export function ClaimsPart(props: GravePartProps) {
  return (props.me.permissions.fees ?? 'none') === 'none' ? null : <Claims {...props} />;
}

function Claims({ me, grave, onChange }: GravePartProps) {
  const tx = useText();
  const f = useFormat();
  const mayWrite = me.permissions.fees === 'write' && !grave.permanentRest;
  const claims = useOpenClaims(grave.id);
  // shortcut: the newest 100 notices of a grave; page here when a grave ever has more
  const notices = useQuery({ queryKey: ['fees', 'notices', 'grave', grave.id], queryFn: () => api<{ items: NoticeRow[] }>(`/fee-notices?limit=100&graveId=${grave.id}`) });
  const [adding, setAdding] = useState(false);
  const failed = claims.isError ? claims : notices.isError ? notices : null;
  return (
    <section className="section" aria-labelledby="fee-part">
      <h2 id="fee-part">{tx('fees.part.title')}</h2>
      {failed && <LoadError error={failed.error} onRetry={() => void failed.refetch()} />}
      {claims.data?.length === 0 && notices.data?.items.length === 0 && <p className="muted">{tx('fees.part.none')}</p>}
      {!!claims.data?.length && (
        <>
          <h3>{tx('fees.part.open')}</h3>
          <ul className="rows fee-rows">{claims.data.map((l) => <Claim key={l.id} l={l} mayWrite={mayWrite} onChange={onChange} />)}</ul>
        </>
      )}
      {mayWrite && (
        <div className="actions-row">
          {claims.data?.some((l) => l.amountCents !== null) && <Link className="btn" to={`/bescheide/neu?grab=${grave.id}`}>{tx('fees.claims.draft')}</Link>}
          {!adding && <button type="button" className="btn btn-ghost" onClick={() => setAdding(true)}>{tx('fees.part.add')}</button>}
        </div>
      )}
      {adding && <AddClaim grave={grave} onDone={(saved) => { setAdding(false); if (saved) onChange(); }} />}
      {!!notices.data?.items.length && (
        <>
          <h3 style={{ marginTop: 'var(--s-6)' }}>{tx('fees.part.notices')}</h3>
          <ul className="rows fee-rows">
            {notices.data.items.map((n) => <li key={n.id}><div><Link to={`/bescheide/${n.id}`}><b>{n.number ?? tx('fees.status.draft')}</b></Link> <span className="num">{f.money(n.totalCents)}</span></div><NoticeState n={n} /></li>)}
          </ul>
        </>
      )}
    </section>
  );
}

function Claim({ l, mayWrite, onChange }: { l: OpenClaim; mayWrite: boolean; onChange: () => void }) {
  const tx = useText();
  const f = useFormat();
  const formula = useFormula();
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useWrite();
  const name = l.amountCents === null ? tx(`fees.purpose.${l.purpose!}`) : l.text;
  const calculate = () => void run(() => api(`/fee-lines/${l.id}/recalculate`, { method: 'POST', body: {} })).then((ok) => ok && onChange());
  const drop = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const reason = new FormData(e.currentTarget).get('reason');
    void run(() => api(`/fee-lines/${l.id}/drop`, { method: 'POST', body: { reason } })).then((ok) => ok && onChange());
  };
  return (
    <li>
      <div className="fee-line">
        <b>{l.amountCents === null ? tx('fees.claims.unpriced', { text: name }) : `${name}, ${f.money(l.amountCents)}`}</b>
        <small>{l.amountCents === null ? tx('fees.claims.unpricedWhy') : formula(l)}</small>
        {l.amountCents !== null && l.tariffChanged && <small>{tx('fees.claims.changed')}</small>}
        <small>{tx('fees.claims.arose', { day: f.day(l.aroseOn) })} {l.lastDayToAssess && tx('fees.claims.lastDay', { day: f.day(l.lastDayToAssess) })}</small>
      </div>
      {mayWrite && !open && (
        <div className="actions-row" style={{ marginTop: 0 }}>
          {l.tariffChanged && <button type="button" className="btn" disabled={busy} aria-label={tx('fees.claims.calculateOf', { text: name })} onClick={calculate}>{tx('fees.claims.calculate')}</button>}
          <button type="button" className="btn btn-ghost" aria-label={tx('fees.part.dropOf', { text: name })} onClick={() => setOpen(true)}>{tx('fees.part.drop')}</button>
        </div>
      )}
      {!open && error && <div className="fee-full"><ErrorBox error={error} /></div>}
      {open && (
        <form className="inline-form fee-full" noValidate onSubmit={drop}>
          <Field label={tx('fees.part.dropReason')} name="reason" autoFocus maxLength={500} error={error?.fieldError('reason')} />
          <ErrorBox error={error} fields={['reason']} />
          <div className="actions-row" style={{ marginTop: 0 }}><button className="btn btn-danger fee-end" disabled={busy}>{tx('fees.part.dropDo')}</button><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>{tx('shell.cancel')}</button></div>
        </form>
      )}
    </li>
  );
}

/** A claim by hand: the day decides which version of the tariff counts, the item decides whether places and months matter. */
function AddClaim({ grave, onDone }: { grave: GravePartProps['grave']; onDone: (saved: boolean) => void }) {
  const tx = useText();
  const f = useFormat();
  const [day, setDay] = useState(todayLocal());
  const [itemId, setItemId] = useState('');
  const { busy, error, run } = useWrite();
  const cemeteries = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries') });
  const tariffs = useQuery({ queryKey: ['fees', 'tariffs'], queryFn: () => api<{ id: string; statuteId: string; validFrom: string }[]>('/tariffs') });
  const statuteId = cemeteries.data?.find((c) => c.id === grave.cemeteryId)?.statuteId;
  const version = tariffOn((tariffs.data ?? []).filter((t) => t.statuteId === statuteId).map((t) => ({ id: t.id, valid_from: t.validFrom })), day);
  const tariff = useQuery({ queryKey: ['fees', 'tariff', version?.id], queryFn: () => api<TariffDetail>(`/tariffs/${version!.id}`), enabled: !!version });
  const items = version ? (tariff.data?.items ?? []).filter((i) => !i.graveTypeId || i.graveTypeId === grave.typeId) : [];
  const item = items.find((i) => i.id === itemId);
  const loadError = cemeteries.error ?? tariffs.error ?? tariff.error;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const number = (key: string) => (d.get(key) ? Number(d.get(key)) : undefined);
    void run(() => api('/fee-lines', { method: 'POST', body: { graveId: grave.id, tariffItemId: itemId, aroseOn: day, places: number('places'), months: number('months'), burialId: d.get('burialId') || null } })).then((ok) => ok && onDone(true));
  };
  return (
    <form className="inline-form" noValidate onSubmit={submit} aria-label={tx('fees.part.add')}>
      <p className="muted">{tx('fees.part.addHint')}</p>
      {loadError && <LoadError error={loadError} onRetry={() => { void cemeteries.refetch(); void tariffs.refetch(); }} />}
      <div className="form-row">
        <Field label={tx('fees.part.day')} type="date" value={day} onChange={(e) => setDay(e.target.value)} error={error?.fieldError('aroseOn')} />
        <Select id="claim-item" label={tx('fees.part.item')} value={item ? itemId : ''} onChange={(e) => setItemId(e.target.value)} hint={!loadError && tariffs.data && cemeteries.data && !items.length && !tariff.isFetching ? tx('fees.part.noTariff') : undefined}>
          <option value="">{tx('fees.part.choose')}</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name}, {f.money(i.cents)} {tx(`fees.unit.${i.unit}`)}</option>)}
        </Select>
      </div>
      {item && item.unit !== 'once' && (
        <div className="form-row">
          {item.unit !== 'year' && <Field label={tx('fees.part.places')} name="places" type="number" min={1} max={grave.places} defaultValue={grave.places} error={error?.fieldError('places')} />}
          {item.unit !== 'place' && <Field label={tx('fees.part.months')} name="months" type="number" min={1} max={1200} defaultValue={12} error={error?.fieldError('months')} />}
        </div>
      )}
      {grave.burials.length > 0 && (
        <Select id="claim-burial" label={tx('fees.part.burial')} name="burialId">
          <option value="">{tx('fees.part.noBurial')}</option>
          {grave.burials.map((b) => <option key={b.id} value={b.id}>{[b.name, b.kind && tx(`fh.kind.${b.kind}`), f.day(b.buriedOn) || b.buriedText].filter(Boolean).join(', ')}</option>)}
        </Select>
      )}
      <ErrorBox error={error} fields={['aroseOn', 'places', 'months']} />
      <div className="actions-row" style={{ marginTop: 0 }}><button className="btn btn-primary" disabled={busy || !item}>{tx('fees.part.add')}</button><button type="button" className="btn btn-ghost" onClick={() => onDone(false)}>{tx('shell.cancel')}</button></div>
    </form>
  );
}
