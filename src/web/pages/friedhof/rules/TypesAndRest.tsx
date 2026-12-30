import { useId, useState, type FormEvent } from 'react';
import { BURIAL_KINDS } from '../../../../shared/friedhof/common.ts';
import type { GraveType, RestRule, StatuteDetail, StatutePreset } from '../../../../shared/friedhof/law.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { CheckField, numberOf, SelectField, textOf, useSave } from '../graves/form.tsx';
import { amount, Source } from './RuleGroup.tsx';

interface Props { statute: StatuteDetail; mayWrite: boolean; onChange: () => Promise<unknown> }

export function GraveTypes({ statute: s, mayWrite, onChange }: Props) {
  const tx = useText();
  const id = useId();
  const [editing, setEditing] = useState<GraveType | 'new'>();
  const words = (t: GraveType) => [
    tx(t.places === 1 ? 'fh.places.one' : 'fh.places.many', { count: t.places }), tx('graves.rules.types.room', { coffins: t.coffinsPerPlace, urns: t.urnsPerPlace }),
    !t.hasRight ? tx('graves.rules.types.noRight') : t.rightYears ? tx('graves.rules.types.right', { years: amount(tx, t.rightYears, 'years') }) : tx('graves.rules.types.rightAsRest'),
    t.hasRight && !t.extendable && tx('graves.rules.types.noExtension'), t.anonymous && tx('graves.rules.types.anonymousShort'), t.archivedAt && tx('graves.rules.types.archived'),
  ].filter(Boolean).join(', ');
  return (
    <section className="rule-group" id="regeln-graveTypes" aria-labelledby={id}>
      <div className="section-line">
        <h3 id={id}>{tx('graves.rules.types')}</h3>
        {mayWrite && <button className="btn" onClick={() => setEditing('new')}>{tx('graves.rules.types.add')}</button>}
      </div>
      {s.graveTypes.length === 0 ? <p className="muted">{tx('graves.rules.types.empty')}</p> : (
        <ul className="rows rule-list">
          {s.graveTypes.map((t) => <li key={t.id}><div><b>{t.name}</b><small>{words(t)}</small></div>{mayWrite && <button className="btn" aria-label={tx('graves.rules.types.edit', { name: t.name })} onClick={() => setEditing(t)}>{tx('graves.rules.change')}</button>}</li>)}
        </ul>
      )}
      {editing && <EditType statuteId={s.id} type={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} onChange={onChange} />}
    </section>
  );
}

function EditType({ statuteId, type: t, onClose, onChange }: { statuteId: string; type?: GraveType; onClose: () => void; onChange: () => Promise<unknown> }) {
  const tx = useText();
  const formId = useId();
  const { busy, run, alert } = useSave();
  const [hasRight, setHasRight] = useState(t?.hasRight ?? true);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: textOf(f, 'name'), hasRight, extendable: hasRight && f.get('extendable') === 'on', rightYears: hasRight ? numberOf(f, 'rightYears') : null, places: numberOf(f, 'places'), coffinsPerPlace: numberOf(f, 'coffins'), urnsPerPlace: numberOf(f, 'urns'),
      anonymous: f.get('anonymous') === 'on', ...(t && { archived: f.get('archived') === 'on' }),
    };
    if (await run(() => (t ? api(`/grave-types/${t.id}`, { method: 'PATCH', body, ifMatch: versionOf(new Date(t.updatedAt)) }) : api(`/statutes/${statuteId}/grave-types`, { method: 'POST', body })))) {
      await onChange();
      onClose();
    }
  }
  return (
    <Sheet title={t ? tx('graves.rules.types.edit', { name: t.name }) : tx('graves.rules.types.add')} open onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>{tx('shell.cancel')}</button><button className="btn btn-primary" form={formId} disabled={busy}>{tx('shell.save')}</button></>}>
      <form id={formId} className="form" onSubmit={(e) => void submit(e)}>
        {alert}
        <Field label={tx('graves.cemeteries.name')} name="name" required minLength={2} maxLength={120} defaultValue={t?.name} />
        <CheckField label={tx('graves.rules.types.hasRight')} hint={tx('graves.rules.types.hasRightHint')} checked={hasRight} onChange={setHasRight} />
        {hasRight && <CheckField name="extendable" label={tx('graves.rules.types.extendable')} defaultChecked={t?.extendable ?? true} />}
        {hasRight && <Field label={tx('graves.rules.types.rightYears')} name="rightYears" type="number" min={1} max={99} defaultValue={t?.rightYears ?? ''} hint={tx('graves.rules.types.rightYearsHint')} />}
        <Field label={tx('graves.rules.types.places')} name="places" type="number" required min={1} max={40} defaultValue={t?.places ?? 1} />
        <div className="form-row">
          <Field label={tx('graves.rules.types.coffins')} name="coffins" type="number" required min={0} max={4} defaultValue={t?.coffinsPerPlace} />
          <Field label={tx('graves.rules.types.urns')} name="urns" type="number" required min={0} max={500} defaultValue={t?.urnsPerPlace} />
        </div>
        <CheckField name="anonymous" label={tx('graves.rules.types.anonymous')} defaultChecked={t?.anonymous} />
        {t && <CheckField name="archived" label={tx('graves.rules.types.archived')} defaultChecked={!!t.archivedAt} />}
      </form>
    </Sheet>
  );
}

export function RestRules({ statute: s, presets, mayWrite, onChange }: Props & { presets: StatutePreset[] }) {
  const tx = useText();
  const f = useFormat();
  const id = useId();
  const { busy, run, alert } = useSave();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const words = (r: RestRule) => [tx(`fh.kind.${r.kind}`), r.ageBelow && tx('graves.rules.rest.below', { age: r.ageBelow })].filter(Boolean).join(' ');
  /** A row filled from a preset names its paragraphs; the addresses come from the presets themselves. */
  const read = (r: RestRule) => presets.flatMap((p) => p.rest.filter((x) => x.kind === r.kind && x.ageBelow === r.ageBelow && r.source.includes(x.source.cite!)).map((x) => ({ key: p.key, source: x.source })));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const body = { graveTypeId: textOf(d, 'type'), kind: textOf(d, 'kind'), ageBelow: numberOf(d, 'age'), years: numberOf(d, 'years'), validFrom: textOf(d, 'from'), source: textOf(d, 'source') };
    if (await run(() => api(`/statutes/${s.id}/rest-rules`, { method: 'POST', body }))) {
      setAdding(false);
      await onChange();
    }
  }
  async function remove(ruleId: string) {
    if (deleting !== ruleId) return setDeleting(ruleId);
    if (await run(() => api(`/rest-rules/${ruleId}`, { method: 'DELETE' }))) await onChange();
    setDeleting(undefined);
  }

  return (
    <section className="rule-group" id="regeln-restRules" aria-labelledby={id}>
      <div className="section-line">
        <h3 id={id}>{tx('graves.rules.rest')}</h3>
        {mayWrite && !adding && <button className="btn" onClick={() => setAdding(true)}>{tx('graves.rules.rest.add')}</button>}
      </div>
      <p className="muted">{tx('graves.rules.rest.hint')}</p>
      {alert}
      {adding && (
        <form className="form rule-form" onSubmit={(e) => void submit(e)}>
          <div className="form-row">
            <SelectField label={tx('graves.rules.rest.kind')} name="kind" required defaultValue=""><option value="" disabled>{tx('graves.rules.f.choose')}</option>{BURIAL_KINDS.map((k) => <option key={k} value={k}>{tx(`fh.kind.${k}`)}</option>)}</SelectField>
            <Field label={tx('graves.rules.rest.years')} name="years" type="number" required min={0} max={99} />
          </div>
          <Field label={tx('graves.rules.rest.source')} name="source" required minLength={3} maxLength={300} hint={tx('graves.rules.rest.sourceHint')} />
          <SelectField label={tx('graves.rules.rest.type')} name="type" defaultValue=""><option value="">{tx('graves.rules.rest.allTypes')}</option>{s.graveTypes.filter((t) => !t.archivedAt).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
          <div className="form-row">
            <Field label={tx('graves.rules.rest.age')} name="age" type="number" min={1} max={18} hint={tx('graves.rules.rest.ageHint')} />
            <Field label={tx('graves.rules.rest.from')} name="from" type="date" hint={tx('graves.rules.rest.fromHint')} />
          </div>
          <div className="actions-row"><button className="btn btn-primary" disabled={busy}>{tx('shell.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>{tx('shell.cancel')}</button></div>
        </form>
      )}
      {s.restRules.length === 0 ? <p className="muted">{tx('graves.rules.rest.empty')}</p> : (
        <ul className="rows rule-list">
          {s.restRules.map((r) => {
            const type = s.graveTypes.find((t) => t.id === r.graveTypeId)?.name;
            return (
              <li key={r.id}>
                <div>
                  <b>{words(r)}: {amount(tx, r.years, 'years')}</b>
                  <small>{[type ?? tx('graves.rules.rest.allTypes'), r.validFrom && tx('graves.rules.rest.since', { day: f.day(r.validFrom) }), r.source].filter(Boolean).join(', ')}</small>
                  {s.belowMinimum.filter((b) => b.ruleId === r.id).map((b) => <small key="below" className="state state--expired">{tx('graves.rules.below.short', { minimum: amount(tx, b.minimum, 'years'), cite: b.cite })}</small>)}
                  {read(r).map((x) => <small key={x.key}><Source source={x.source} /></small>)}
                </div>
                {mayWrite && <button className="btn btn-danger" disabled={busy} aria-label={deleting === r.id ? undefined : tx('graves.rules.rest.delete', { what: words(r) })} onClick={() => void remove(r.id)}>{tx(deleting === r.id ? 'graves.files.deleteNow' : 'graves.delete')}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
