import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Me } from '../../../../shared/auth.ts';
import { BURIAL_KINDS, TARIFF_PURPOSES, TARIFF_UNITS } from '../../../../shared/friedhof/common.ts';
import { tariffOn } from '../../../../shared/friedhof/fees.ts';
import type { TariffDetail, TariffItem } from '../../../../shared/friedhof/notices.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { ErrorBox, LoadError, Select, useWrite } from '../notices/parts.tsx';
import '../notices/notices.css';

type Row = Omit<TariffDetail, 'items'> & { items: number };
type Statute = { id: string; name: string };

/** /einstellungen/gebuehren, inside the settings layout: the versions of the fee schedule and their items. */
export function Tariffs({ me }: { me: Me }) {
  const tx = useText();
  const f = useFormat();
  useTitle(tx('fees.tariffs.title'));
  const mayWrite = me.permissions.settings === 'write';
  const q = useQuery({ queryKey: ['fees', 'tariffs'], queryFn: () => api<Row[]>('/tariffs') });
  const [chosen, setChosen] = useState<string>();
  const [sheet, setSheet] = useState<'new' | 'edit'>();
  const rows = q.data ?? [];
  const inForce = (statuteId: string) => tariffOn(rows.filter((t) => t.statuteId === statuteId).map((t) => ({ id: t.id, valid_from: t.validFrom })), todayLocal())?.id;
  const current = rows.find((t) => t.id === chosen) ?? rows.find((t) => t.id === inForce(t.statuteId)) ?? rows[0];
  return (
    <>
      <div className="section-head"><h2>{tx('fees.tariffs.title')}</h2>{mayWrite && q.data && <button type="button" className={`btn${rows.length ? '' : ' btn-primary'}`} onClick={() => setSheet('new')}>{tx('fees.tariffs.new')}</button>}</div>
      <p className="muted" style={{ marginBottom: 'var(--s-5)', maxWidth: '62ch' }}>{tx('fees.tariffs.intro')}</p>
      {q.isError && <LoadError error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending && <div className="skeleton" style={{ width: 280 }} />}
      {q.data && !rows.length && <><h3>{tx('fees.tariffs.none')}</h3><p className="muted">{tx('fees.tariffs.noneHint')}</p></>}
      {current && (
        <>
          <div style={{ maxWidth: '34rem' }}>
            <Select id="tariff-version" label={tx('fees.tariffs.version')} value={current.id} onChange={(e) => setChosen(e.target.value)}>
              {rows.map((t) => <option key={t.id} value={t.id}>{t.name}, {tx('fees.tariffs.from', { day: f.day(t.validFrom) })}{t.id === inForce(t.statuteId) ? ` (${tx('fees.tariffs.current')})` : ''}</option>)}
            </Select>
          </div>
          {current.claims > 0 && <Waiting key={`w${current.id}`} t={current} mayWrite={me.permissions.fees === 'write'} />}
          <dl className="facts" style={{ marginBlock: 'var(--s-5)' }}>
            <dt>{tx('fees.tariffs.statute')}</dt><dd>{current.statuteName}</dd>
            <dt>{tx('fees.tariffs.legal')}</dt><dd>{current.legalBasis}</dd>
            <dt>{tx('fees.tariffs.validFrom')}</dt><dd>{f.day(current.validFrom)}{current.used && <span className="muted"> · {tx('fees.tariffs.used')}</span>}</dd>
          </dl>
          {mayWrite && <button type="button" className="btn" onClick={() => setSheet('edit')}>{tx('fees.tariffs.edit')}</button>}
          <Items key={current.id} tariffId={current.id} mayWrite={mayWrite} />
        </>
      )}
      {sheet && <VersionSheet rows={rows} tariff={sheet === 'edit' ? current : undefined} source={current} onClose={(id) => { setSheet(undefined); if (id) setChosen(id); }} />}
    </>
  );
}

/** Claims that arose under this version before it was entered: a person has them calculated once the prices are right. */
function Waiting({ t, mayWrite }: { t: Row; mayWrite: boolean }) {
  const tx = useText();
  const { busy, error, run } = useWrite();
  const [left, setLeft] = useState(0);
  const count = (key: 'fees.tariffs.waiting' | 'fees.tariffs.left', n: number) => tx(`${key}.${n === 1 ? 'one' : 'many'}`, { count: n });
  return (
    <div className="alert alert-warn" style={{ marginTop: 'var(--s-5)', maxWidth: '62ch' }} role="status">
      <p>{left ? count('fees.tariffs.left', left) : count('fees.tariffs.waiting', t.claims)} {tx('fees.tariffs.waitingHint')}</p>
      <ErrorBox error={error} />
      {mayWrite && <button type="button" className="btn" style={{ marginTop: 'var(--s-3)' }} disabled={busy} aria-busy={busy || undefined} onClick={() => void run(async () => setLeft((await api<{ left: number }>(`/tariffs/${t.id}/recalculate`, { method: 'POST', body: {} })).left))}>{tx('fees.tariffs.recalculate')}</button>}
    </div>
  );
}

function VersionSheet({ rows, tariff, source, onClose }: { rows: Row[]; tariff?: Row; source?: Row; onClose: (id?: string) => void }) {
  const tx = useText();
  const f = useFormat();
  const { busy, error, run } = useWrite();
  const statutes = useQuery({ queryKey: ['statutes'], queryFn: () => api<Statute[]>('/statutes'), enabled: !tariff });
  // A statute that already has a version is known here without asking the rules page.
  const known = [...new Map([...rows.map((t) => [t.statuteId, { id: t.statuteId, name: t.statuteName }] as const), ...(statutes.data ?? []).map((s) => [s.id, s] as const)]).values()];
  const [picked, setPicked] = useState(source?.statuteId);
  const statuteId = picked ?? known[0]?.id;
  const copies = rows.filter((t) => t.statuteId === statuteId);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const body = { name: d.get('name'), legalBasis: d.get('legalBasis'), ...(d.has('validFrom') ? { validFrom: d.get('validFrom') } : {}) };
    let id: string | undefined;
    void run(async () => {
      id = (await (tariff
        ? api<Row>(`/tariffs/${tariff.id}`, { method: 'PATCH', body, ifMatch: versionOf(new Date(tariff.updatedAt)) })
        : api<Row>('/tariffs', { method: 'POST', body: { ...body, statuteId, copyOf: d.get('copyOf') || null } }))).id;
    }).then((ok) => ok && onClose(id));
  };
  return (
    <Sheet open title={tx(tariff ? 'fees.tariffs.edit' : 'fees.tariffs.new')} onClose={() => onClose()}
      footer={<><button form="version-form" className="btn btn-primary" disabled={busy || (!tariff && !statuteId)} aria-busy={busy || undefined}>{tx('shell.save')}</button><button type="button" className="btn btn-ghost" onClick={() => onClose()}>{tx('shell.cancel')}</button></>}>
      <form id="version-form" className="form" noValidate onSubmit={submit}>
        {!tariff && (
          <>
            {statutes.isError && !known.length && <LoadError error={statutes.error} onRetry={() => void statutes.refetch()} />}
            <Select id="version-statute" label={tx('fees.tariffs.statute')} value={statuteId ?? ''} onChange={(e) => setPicked(e.target.value)}>{known.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          </>
        )}
        <Field label={tx('fees.tariffs.name')} name="name" defaultValue={tariff?.name} maxLength={160} error={error?.fieldError('name')} />
        <Field label={tx('fees.tariffs.legal')} name="legalBasis" hint={tx('fees.tariffs.legalHint')} defaultValue={tariff?.legalBasis} maxLength={500} error={error?.fieldError('legalBasis')} />
        <Field label={tx('fees.tariffs.validFrom')} name="validFrom" type="date" defaultValue={tariff?.validFrom} disabled={tariff?.used} hint={tariff?.used ? tx('fees.tariffs.validLocked') : undefined} error={error?.fieldError('validFrom')} />
        {!tariff && copies.length > 0 && (
          <Select key={statuteId} id="version-copy" label={tx('fees.tariffs.copy')} name="copyOf" defaultValue={copies.some((t) => t.id === source?.id) ? source!.id : ''}>
            <option value="">{tx('fees.tariffs.copyNone')}</option>
            {copies.map((t) => <option key={t.id} value={t.id}>{t.name}, {tx('fees.tariffs.from', { day: f.day(t.validFrom) })}</option>)}
          </Select>
        )}
        <ErrorBox error={error} fields={['name', 'legalBasis', 'validFrom']} />
      </form>
    </Sheet>
  );
}

function Items({ tariffId, mayWrite }: { tariffId: string; mayWrite: boolean }) {
  const tx = useText();
  const f = useFormat();
  const q = useQuery({ queryKey: ['fees', 'tariff', tariffId], queryFn: () => api<TariffDetail>(`/tariffs/${tariffId}`) });
  const types = useQuery({ queryKey: ['statutes', q.data?.statuteId], queryFn: () => api<{ graveTypes: { id: string; name: string }[] }>(`/statutes/${q.data!.statuteId}`), enabled: !!q.data }).data?.graveTypes ?? [];
  const [open, setOpen] = useState<TariffItem | 'new'>();
  if (q.isError) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="skeleton" style={{ width: 280 }} />;
  const only = (i: TariffItem) => [i.graveTypeId && types.find((t) => t.id === i.graveTypeId)?.name, i.burialKind && tx(`fh.kind.${i.burialKind}`), !i.publicFee && tx('fees.item.privateShort'), i.used && tx('fees.item.lockedShort')].filter(Boolean).join(', ');
  return (
    <section className="section" aria-labelledby="tariff-items">
      <div className="section-head"><h3 id="tariff-items">{tx('fees.tariffs.items')}</h3>{mayWrite && <button type="button" className="btn" onClick={() => setOpen('new')}>{tx('fees.tariffs.addItem')}</button>}</div>
      {!q.data.items.length ? <p className="muted">{tx('fees.tariffs.noItems')}</p> : (
        <div className="table-wrap">
          <table className="table fee-table" aria-label={tx('fees.tariffs.items')}>
            <thead><tr><th scope="col" className="hide-sm">{tx('fees.item.code')}</th><th scope="col">{tx('fees.item.name')}</th><th scope="col" className="hide-sm">{tx('fees.item.purpose')}</th><th scope="col" className="num">{tx('fees.item.price')}</th></tr></thead>
            <tbody>
              {q.data.items.map((i) => (
                <tr key={i.id}>
                  <td className="hide-sm">{i.code}</td>
                  <td>{mayWrite ? <button type="button" className="linklike name" onClick={() => setOpen(i)}>{i.name}</button> : <span className="name">{i.name}</span>}{only(i) && <small>{only(i)}</small>}</td>
                  <td className="hide-sm">{tx(`fees.purpose.${i.purpose}`)}</td>
                  <td className="num">{f.money(i.cents)}<small>{tx(`fees.unit.${i.unit}`)}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <ItemSheet tariffId={tariffId} item={open === 'new' ? undefined : open} types={types} nextSort={Math.max(0, ...q.data.items.map((i) => i.sort)) + 10} onClose={() => setOpen(undefined)} />}
    </section>
  );
}

function ItemSheet({ tariffId, item, types, nextSort, onClose }: { tariffId: string; item?: TariffItem; types: { id: string; name: string }[]; nextSort: number; onClose: () => void }) {
  const tx = useText();
  const { busy, error, run } = useWrite();
  const locked = !!item?.used;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const text = (key: string) => d.get(key) || null;
    const body = {
      code: d.get('code'), name: d.get('name'), purpose: d.get('purpose'), unit: d.get('unit'), graveTypeId: text('graveTypeId'), burialKind: text('burialKind'), publicFee: !d.has('private'), taxText: text('taxText'),
      // An empty price must not become 0.
      cents: d.get('cents') ? Number(d.get('cents')) : null, sort: Number(d.get('sort')),
    };
    void run(() => (item ? api(`/tariff-items/${item.id}`, { method: 'PATCH', body }) : api(`/tariffs/${tariffId}/items`, { method: 'POST', body }))).then((ok) => ok && onClose());
  };
  const field = (name: 'code' | 'name' | 'taxText' | 'sort') => ({ name, error: error?.fieldError(name), disabled: locked, defaultValue: item?.[name] ?? undefined });
  // The type may be missing from the list while the rules do not load: keep the stored one selectable.
  const known = item?.graveTypeId && !types.some((t) => t.id === item.graveTypeId) ? [...types, { id: item.graveTypeId, name: '…' }] : types;
  return (
    <Sheet open title={item ? item.name : tx('fees.tariffs.addItem')} onClose={onClose}
      footer={locked ? <button type="button" className="btn" onClick={onClose}>{tx('shell.close')}</button> : (
        <>
          <button form="item-form" className="btn btn-primary" disabled={busy} aria-busy={busy || undefined}>{tx('shell.save')}</button>
          {item && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(() => api(`/tariff-items/${item.id}`, { method: 'DELETE' })).then((ok) => ok && onClose())}>{tx('fees.item.delete')}</button>}
        </>
      )}>
      {locked && <p className="alert alert-warn" style={{ marginBottom: 'var(--s-5)' }}>{tx('fees.tariffs.locked')}</p>}
      <form id="item-form" className="form" noValidate onSubmit={submit}>
        <Field label={tx('fees.item.name')} {...field('name')} maxLength={200} />
        <div className="form-row">
          <Field label={tx('fees.item.code')} {...field('code')} maxLength={20} />
          {locked ? <Field label={tx('fees.item.price')} disabled defaultValue={(item.cents / 100).toFixed(2).replace('.', ',')} /> : <MoneyField label={tx('fees.item.price')} name="cents" defaultCents={item?.cents} error={error?.fieldError('cents')} />}
        </div>
        <Select id="item-unit" name="unit" label={tx('fees.item.unit')} defaultValue={item?.unit ?? 'once'} disabled={locked}>{TARIFF_UNITS.map((u) => <option key={u} value={u}>{tx(`fees.unit.${u}`)}</option>)}</Select>
        <Select id="item-purpose" name="purpose" label={tx('fees.item.purpose')} defaultValue={item?.purpose ?? 'extension'} disabled={locked}>{TARIFF_PURPOSES.map((p) => <option key={p} value={p}>{tx(`fees.purpose.${p}`)}</option>)}</Select>
        <Select id="item-type" key={known.length} name="graveTypeId" label={tx('fees.item.graveType')} defaultValue={item?.graveTypeId ?? ''} disabled={locked}><option value="">{tx('fees.item.anyType')}</option>{known.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <Select id="item-kind" name="burialKind" label={tx('fees.item.kind')} defaultValue={item?.burialKind ?? ''} disabled={locked}><option value="">{tx('fees.item.anyKind')}</option>{BURIAL_KINDS.map((k) => <option key={k} value={k}>{tx(`fh.kind.${k}`)}</option>)}</Select>
        <div className="field"><label className="check"><input type="checkbox" name="private" defaultChecked={item ? !item.publicFee : false} disabled={locked} aria-describedby="item-private" /> {tx('fees.item.private')}</label><span id="item-private" className="hint">{tx('fees.item.privateHint')}</span></div>
        <Field label={tx('fees.item.tax')} {...field('taxText')} maxLength={80} />
        <Field label={tx('fees.item.sort')} type="number" min={0} max={10000} {...field('sort')} defaultValue={item?.sort ?? nextSort} />
        <ErrorBox error={error} fields={['name', 'code', 'cents', 'taxText', 'sort']} />
      </form>
    </Sheet>
  );
}
