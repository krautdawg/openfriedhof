import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { z } from 'zod';
import type { Me } from '../../../../shared/auth.ts';
import type { Cemetery, cemeteryDetail } from '../../../../shared/friedhof/graves.ts';
import type { StatuteRow } from '../../../../shared/friedhof/law.ts';
import { GRAVE_STATES } from '../../../../shared/friedhof/status.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api, uploadFile } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { numberOf, SelectField, textOf, useSave, Waiting } from '../graves/form.tsx';
import '../graves/graves.css';

export type CemeteryDetail = z.infer<typeof cemeteryDetail>;
type Row = CemeteryDetail['sections'][number];

/** /friedhoefe: cemeteries with their sections, plan and numbering. */
export function Cemeteries({ me }: { me: Me }) {
  const tx = useText();
  useTitle(tx('graves.cemeteries.title'));
  const q = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries') });
  const statutes = useQuery({ queryKey: ['statutes'], queryFn: () => api<StatuteRow[]>('/statutes') });
  const [creating, setCreating] = useState(false);
  const mayManage = me.permissions.settings === 'write';
  const add = <button className="btn btn-primary" onClick={() => setCreating(true)}>{tx('graves.cemeteries.new')}</button>;

  return (
    <div className="page">
      <PageHead title={tx('graves.cemeteries.title')} intro={tx('graves.cemeteries.intro')} actions={mayManage && !!q.data?.length && add} />
      {!q.data || !statutes.data ? <Waiting q={q.error ? q : statutes} />
        : q.data.length ? q.data.map((c) => <OneCemetery key={c.id} id={c.id} name={c.name} mayManage={mayManage} mayWrite={me.permissions.graves === 'write'} statutes={statutes.data} />)
          : mayManage && !statutes.data.length ? <div className="empty-state"><h3>{tx('graves.cemeteries.needStatute')}</h3><p>{tx('graves.cemeteries.needStatuteHint')}</p><Link className="btn btn-primary" to="/einstellungen/satzung">{tx('graves.cemeteries.toStatute')}</Link></div>
            : <div className="empty-state"><h3>{tx('graves.cemeteries.empty')}</h3><p>{tx(mayManage ? 'graves.cemeteries.emptyHint' : 'graves.cemeteries.emptyRead')}</p>{mayManage && add}</div>}
      {creating && <EditCemetery statutes={statutes.data ?? []} onClose={() => setCreating(false)} />}
    </div>
  );
}

function useReload() {
  const qc = useQueryClient();
  return () => Promise.all([['cemeteries'], ['graves'], ['overview-counts']].map((queryKey) => qc.invalidateQueries({ queryKey })));
}

function OneCemetery({ id, name, mayManage, mayWrite, statutes }: { id: string; name: string; mayManage: boolean; mayWrite: boolean; statutes: StatuteRow[] }) {
  const tx = useText();
  const f = useFormat();
  const headId = useId();
  const q = useQuery({ queryKey: ['cemeteries', id], queryFn: () => api<CemeteryDetail>(`/cemeteries/${id}`) });
  const [editing, setEditing] = useState(false);
  const c = q.data;
  const address = c && [c.street, [c.postalCode, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  return (
    <section className="cemetery" aria-labelledby={headId}>
      <div className="section-line">
        <h2 id={headId}>{name}</h2>
        {mayManage && c && <button className="btn" onClick={() => setEditing(true)}>{tx('graves.cemeteries.edit')}</button>}
      </div>
      {!c ? <Waiting q={q} /> : (
        <>
          <p className="cemetery-facts">{[address, c.statuteName, tx('graves.cemeteries.numberingNow', { how: tx(c.registerYearly ? 'graves.cemeteries.numbering.yearly' : 'graves.cemeteries.numbering.through'), first: c.registerFirst }), c.closedOn && tx('graves.cemeteries.closed', { day: f.day(c.closedOn) })].filter(Boolean).join(' · ')}</p>
          <div className="cemetery-parts">
            <div>
              <h3>{tx('graves.cemeteries.graves')}</h3>
              {c.graves === 0 ? <p className="muted">{tx('graves.cemeteries.noGraves')}</p> : (
                <ul className="rows counts">
                  {GRAVE_STATES.filter((s) => c.states[s]).map((s) => <li key={s}><Link to={`/graeber?friedhof=${c.id}&stand=${s}`}>{tx(`graves.state.${s}`)}</Link><span>{f.num(c.states[s]!)}</span></li>)}
                </ul>
              )}
            </div>
            <Sections cemetery={c} mayWrite={mayWrite} />
            <Plan cemetery={c} mayWrite={mayWrite} />
          </div>
          {editing && <EditCemetery cemetery={c} statutes={statutes} onClose={() => setEditing(false)} />}
        </>
      )}
    </section>
  );
}

function Sections({ cemetery: c, mayWrite }: { cemetery: CemeteryDetail; mayWrite: boolean }) {
  const tx = useText();
  const f = useFormat();
  const reload = useReload();
  const { busy, run, alert } = useSave();
  const [editing, setEditing] = useState<Row>();

  async function save(e: FormEvent<HTMLFormElement>, x?: Row) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const ok = await run(() => (x ? api(`/sections/${x.id}`, { method: 'PATCH', body: { name: textOf(data, 'name'), closedOn: textOf(data, 'closedOn') } }) : api(`/cemeteries/${c.id}/sections`, { method: 'POST', body: { name: textOf(data, 'name') } })));
    if (!ok) return;
    form.reset();
    setEditing(undefined);
    await reload();
  }

  return (
    <div>
      <h3>{tx('graves.cemeteries.sections')}</h3>
      {c.sections.length === 0 ? <p className="muted">{tx('graves.cemeteries.noSections')}</p> : (
        <ul className="rows counts">
          {c.sections.map((x) => editing?.id === x.id ? (
            <li key={x.id} className="wide">
              <form className="form" onSubmit={(e) => void save(e, x)}>
                <Field label={tx('graves.cemeteries.name')} name="name" required maxLength={80} defaultValue={x.name} autoFocus />
                <Field label={tx('graves.cemeteries.closedOn')} name="closedOn" type="date" defaultValue={x.closedOn ?? ''} hint={tx('graves.cemeteries.closedHint')} />
                <div className="actions-row"><button className="btn btn-primary" disabled={busy}>{tx('shell.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setEditing(undefined)}>{tx('shell.cancel')}</button></div>
              </form>
            </li>
          ) : (
            <li key={x.id}>
              <span>{mayWrite ? <button className="linklike" aria-label={tx('graves.cemeteries.editSection', { name: x.name })} onClick={() => setEditing(x)}>{x.name}</button> : x.name}{x.closedOn && <small>{tx('graves.cemeteries.closed', { day: f.day(x.closedOn) })}</small>}</span>
              <span>{tx(x.graves === 1 ? 'graves.list.one' : 'graves.list.count', { count: f.num(x.graves) })}</span>
            </li>
          ))}
        </ul>
      )}
      {alert}
      {mayWrite && !editing && (
        <form className="add-line" onSubmit={(e) => void save(e)}>
          <Field label={tx('graves.cemeteries.newSection')} name="name" required maxLength={80} />
          <button className="btn" disabled={busy}>{tx('graves.cemeteries.addSection')}</button>
        </form>
      )}
    </div>
  );
}

function Plan({ cemetery: c, mayWrite }: { cemetery: CemeteryDetail; mayWrite: boolean }) {
  const tx = useText();
  const reload = useReload();
  const { busy, run, alert } = useSave();
  const input = useRef<HTMLInputElement>(null);
  async function put(file: File | undefined) {
    if (!file) return;
    await run(() => uploadFile(`/cemeteries/${c.id}/plan`, file, {}, undefined, 'PUT'));
    if (input.current) input.current.value = '';
    await reload();
  }
  return (
    <div>
      <h3>{tx('graves.cemeteries.plan')}</h3>
      {!c.planFileId && <p className="muted">{tx('graves.cemeteries.noPlan')}</p>}
      {alert}
      <div className="plan-actions">
        {c.planFileId && <a className="btn" href={`/api/v1/cemeteries/${c.id}/plan?inline=true`} target="_blank" rel="noreferrer">{tx('graves.cemeteries.openPlan')}</a>}
        {mayWrite && <button className="btn" disabled={busy} onClick={() => input.current?.click()}>{tx(c.planFileId ? 'graves.cemeteries.replacePlan' : 'graves.cemeteries.addPlan')}</button>}
      </div>
      {mayWrite && (
        <>
          <input ref={input} type="file" hidden accept="application/pdf,image/png,image/jpeg" aria-label={tx('graves.cemeteries.addPlan')} onChange={(e) => void put(e.target.files?.[0])} />
          <p className="muted small">{tx('graves.cemeteries.planHint')}</p>
        </>
      )}
    </div>
  );
}

function EditCemetery({ cemetery: c, statutes, onClose }: { cemetery?: CemeteryDetail; statutes: StatuteRow[]; onClose: () => void }) {
  const tx = useText();
  const formId = useId();
  const reload = useReload();
  const { busy, run, alert } = useSave();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    // Locked fields are disabled, so the form leaves them out.
    const body = {
      name: textOf(f, 'name'), street: textOf(f, 'street') ?? '', postalCode: textOf(f, 'postalCode') ?? '', city: textOf(f, 'city') ?? '',
      ...(f.has('statute') && { statuteId: textOf(f, 'statute') }), ...(f.has('numbering') && { registerYearly: f.get('numbering') === 'yearly', registerFirst: numberOf(f, 'first') ?? 1 }), ...(c && { closedOn: textOf(f, 'closedOn') }),
    };
    if (await run(() => (c ? api(`/cemeteries/${c.id}`, { method: 'PATCH', body, ifMatch: versionOf(new Date(c.updatedAt)) }) : api('/cemeteries', { method: 'POST', body })))) {
      await reload();
      onClose();
    }
  }
  return (
    <Sheet title={tx(c ? 'graves.cemeteries.edit' : 'graves.cemeteries.new')} open onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>{tx('shell.cancel')}</button><button className="btn btn-primary" form={formId} disabled={busy}>{tx('shell.save')}</button></>}>
      <form id={formId} className="form" onSubmit={(e) => void submit(e)}>
        {alert}
        <Field label={tx('graves.cemeteries.name')} name="name" required minLength={2} maxLength={160} defaultValue={c?.name} />
        <Field label={tx('graves.cemeteries.street')} name="street" maxLength={160} defaultValue={c?.street ?? ''} />
        <div className="form-row">
          <Field label={tx('graves.cemeteries.postalCode')} name="postalCode" maxLength={10} defaultValue={c?.postalCode ?? ''} />
          <Field label={tx('graves.cemeteries.city')} name="city" maxLength={120} defaultValue={c?.city ?? ''} />
        </div>
        <SelectField label={tx('graves.cemeteries.statute')} name="statute" required defaultValue={c?.statuteId} disabled={c?.statuteLocked} hint={c?.statuteLocked ? tx('graves.cemeteries.statuteLocked') : undefined}>{statutes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
        <SelectField label={tx('graves.cemeteries.numbering')} name="numbering" defaultValue={c?.registerYearly ? 'yearly' : 'through'} disabled={c?.registerLocked} hint={c?.registerLocked ? tx('graves.cemeteries.numberingLocked') : undefined}>
          <option value="through">{tx('graves.cemeteries.numbering.through')}</option>
          <option value="yearly">{tx('graves.cemeteries.numbering.yearly')}</option>
        </SelectField>
        <Field label={tx('graves.cemeteries.first')} name="first" type="number" min={1} max={1_000_000} defaultValue={c?.registerFirst ?? 1} disabled={c?.registerLocked} hint={tx('graves.cemeteries.firstHint')} />
        {c && <Field label={tx('graves.cemeteries.closedOn')} name="closedOn" type="date" defaultValue={c.closedOn ?? ''} hint={tx('graves.cemeteries.closedHint')} />}
      </form>
    </Sheet>
  );
}
