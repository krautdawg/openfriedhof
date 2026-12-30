import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import type { Me } from '../../../../shared/auth.ts';
import { FRAMES, LANDS, type Frame, type Land } from '../../../../shared/friedhof/common.ts';
import { presetsFor, type StatuteDetail, type StatutePreset, type StatuteRow } from '../../../../shared/friedhof/law.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { useText, type TextKey } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { AreaField, SelectField, textOf, useSave, Waiting } from '../graves/form.tsx';
import '../graves/graves.css';
import { GROUPS } from './groups.ts';
import { amount, RuleGroup } from './RuleGroup.tsx';
import { GraveTypes, RestRules } from './TypesAndRest.tsx';
import './rules.css';

/** /einstellungen/satzung, inside the settings layout: the rules every date is computed from, each with its source. */
export function Rules({ me }: { me: Me }) {
  const tx = useText();
  const statutes = useQuery({ queryKey: ['statutes'], queryFn: () => api<StatuteRow[]>('/statutes') });
  const presets = useQuery({ queryKey: ['statute-presets'], queryFn: () => api<StatutePreset[]>('/statute-presets'), staleTime: Infinity });
  const [chosen, setChosen] = useState('');
  const mayWrite = me.permissions.settings === 'write';
  const rows = statutes.data;
  const creating = chosen === 'new' || (rows?.length === 0 && mayWrite);
  const id = rows?.find((s) => s.id === chosen)?.id ?? rows?.[0]?.id;

  return (
    <div className="rules">
      <div className="section-line">
        <h2>{tx('graves.rules.title')}</h2>
        {mayWrite && !!rows?.length && !creating && <button className="btn" onClick={() => setChosen('new')}>{tx('graves.rules.new')}</button>}
      </div>
      <p className="muted rules-intro">{tx('graves.rules.intro')}</p>
      {!rows || !presets.data ? <Waiting q={statutes.error ? statutes : presets} />
        : creating ? <NewStatute presets={presets.data} onDone={setChosen} onCancel={rows.length ? () => setChosen('') : undefined} />
          : id && (
            <>
              {rows.length > 1 && <SelectField label={tx('graves.rules.which')} value={id} onChange={(e) => setChosen(e.target.value)}>{rows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>}
              <Statute key={id} id={id} several={rows.length > 1} presets={presets.data} mayWrite={mayWrite} />
            </>
          )}
    </div>
  );
}

function NewStatute({ presets, onDone, onCancel }: { presets: StatutePreset[]; onDone: (id: string) => void; onCancel?: () => void }) {
  const tx = useText();
  const qc = useQueryClient();
  const { busy, run, alert } = useSave();
  const [land, setLand] = useState<Land | ''>('');
  const [frame, setFrame] = useState<Frame>('none');
  const found = land ? presetsFor(presets, land, frame) : [];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = textOf(new FormData(e.currentTarget), 'name');
    await run(async () => {
      const s = await api<StatuteDetail>('/statutes', { method: 'POST', body: { name, land, frame } });
      await Promise.all([qc.invalidateQueries({ queryKey: ['statutes'] }), qc.invalidateQueries({ queryKey: ['overview-counts'] })]);
      onDone(s.id);
    });
  }
  return (
    <form className="form rule-form" onSubmit={(e) => void submit(e)}>
      <p>{tx('graves.rules.newIntro')}</p>
      {alert}
      <Field label={tx('graves.rules.name')} name="name" required minLength={2} maxLength={160} hint={tx('graves.rules.nameHint')} />
      <div className="form-row">
        <SelectField label={tx('graves.rules.land')} required value={land} onChange={(e) => setLand(e.target.value as Land)}>
          <option value="" disabled>{tx('graves.rules.f.choose')}</option>
          {LANDS.map((l) => <option key={l} value={l}>{tx(`graves.land.${l}`)}</option>)}
        </SelectField>
        <SelectField label={tx('graves.rules.frame')} value={frame} onChange={(e) => setFrame(e.target.value as Frame)}>{FRAMES.map((x) => <option key={x} value={x}>{tx(`graves.rules.frame.${x}`)}</option>)}</SelectField>
      </div>
      <div role="status">
        {land && !found.some((p) => p.land) && <p className="alert alert-warn">{tx('graves.rules.noPreset', { land: tx(`graves.land.${land}`) })}</p>}
        {found.length > 0 && <p>{tx('graves.rules.withPreset', { names: found.map((p) => p.name).join(', ') })}</p>}
      </div>
      <div className="actions-row"><button className="btn btn-primary" disabled={busy}>{tx('graves.rules.create')}</button>{onCancel && <button type="button" className="btn btn-ghost" onClick={onCancel}>{tx('shell.cancel')}</button>}</div>
    </form>
  );
}

/** Where a missing value is entered. */
const placeOf = (rule: string) => `#regeln-${GROUPS.find((g) => g.rows.some((r) => r.id === rule))?.id ?? rule}`;

function Statute({ id, several, presets, mayWrite }: { id: string; several: boolean; presets: StatutePreset[]; mayWrite: boolean }) {
  const tx = useText();
  const f = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['statutes', id], queryFn: () => api<StatuteDetail>(`/statutes/${id}`) });
  const { busy, run, alert } = useSave();
  const s = q.data;
  if (!s) return <Waiting q={q} />;

  const onSaved = (next: StatuteDetail) => {
    qc.setQueryData(['statutes', id], next);
    void qc.invalidateQueries({ queryKey: ['statutes'] });
    void qc.invalidateQueries({ queryKey: ['overview-counts'] });
  };
  const onChange = () => Promise.all([qc.invalidateQueries({ queryKey: ['statutes'] }), qc.invalidateQueries({ queryKey: ['overview-counts'] })]);
  const used = presetsFor(presets, s.land, s.frame);
  const confirm = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const minimumSource = textOf(new FormData(e.currentTarget), 'minimumSource');
    void run(async () => onSaved(await api<StatuteDetail>(`/statutes/${id}/confirm`, { method: 'POST', body: minimumSource ? { minimumSource } : {} })));
  };
  const below = s.belowMinimum.length > 0 && (
    <>
      <p><b>{tx('graves.rules.below')}</b></p>
      <ul className="lacking">
        {s.belowMinimum.map((b) => (
          <li key={b.ruleId ?? b.what}>{b.what === 'wait'
            ? tx('graves.rules.below.wait', { value: b.value === null ? tx('graves.rules.below.none') : amount(tx, b.value, 'hours'), minimum: amount(tx, b.minimum, 'hours'), cite: b.cite })
            : tx('graves.rules.below.rest', { what: [tx(`fh.kind.${b.kind!}`), b.ageBelow && tx('graves.rules.rest.below', { age: b.ageBelow })].filter(Boolean).join(' '), value: amount(tx, b.value!, 'years'), minimum: amount(tx, b.minimum, 'years'), cite: b.cite })}</li>
        ))}
      </ul>
    </>
  );
  const notes = [...new Set(used.flatMap((p) => p.notes))];

  return (
    <>
      <p className="rules-of">{[!several && s.name, tx(`graves.land.${s.land}`), s.frame !== 'none' && tx(`graves.rules.frame.${s.frame}`)].filter(Boolean).join(' · ')}</p>
      <section className={`rules-state${s.confirmedAt ? '' : ' open'}`} aria-label={tx('graves.rules.confirm')}>
        <p><b>{s.confirmedAt ? tx('graves.rules.confirmed', { day: f.date(s.confirmedAt) }) : tx('graves.rules.open')}</b> {tx(s.confirmedAt ? 'graves.rules.confirmedHint' : 'graves.rules.openHint')}</p>
        {s.missing.length > 0 ? (
          <><p>{tx('graves.rules.missing')}</p><ul className="lacking">{s.missing.map((k) => <li key={k}><a href={placeOf(k)}>{tx(`graves.rules.r.${k}` as TextKey)}</a></li>)}</ul></>
        ) : !s.confirmedAt && (
          <form className="form" noValidate onSubmit={confirm}>
            <p>{tx('graves.rules.ready')}</p>
            {below}
            {mayWrite && s.belowMinimum.length > 0 && <Field label={tx('graves.rules.below.source')} name="minimumSource" hint={tx('graves.rules.below.sourceHint')} maxLength={300} defaultValue={s.minimumSource ?? ''} />}
            {alert}
            {mayWrite && <div><button className="btn btn-primary" disabled={busy}>{tx('graves.rules.confirm')}</button></div>}
          </form>
        )}
        {s.confirmedAt && below}
        {s.confirmedAt && s.minimumSource && <p>{tx('graves.rules.below.confirmed', { source: s.minimumSource })}</p>}
      </section>
      {!used.some((p) => p.land) && <p className="muted">{tx('graves.rules.noPreset', { land: tx(`graves.land.${s.land}`) })}</p>}
      <RestRules statute={s} presets={used} mayWrite={mayWrite} onChange={onChange} />
      <GraveTypes statute={s} mayWrite={mayWrite} onChange={onChange} />
      {GROUPS.map((g) => <RuleGroup key={g.id} group={g} statute={s} mayWrite={mayWrite} onSaved={onSaved} />)}
      <Checklist statute={s} mayWrite={mayWrite} onSaved={onSaved} />
      {notes.length > 0 && <section className="rule-group"><h3>{tx('graves.rules.notes')}</h3><ul className="rule-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul></section>}
    </>
  );
}

function Checklist({ statute: s, mayWrite, onSaved }: { statute: StatuteDetail; mayWrite: boolean; onSaved: (s: StatuteDetail) => void }) {
  const tx = useText();
  const id = useId();
  const { busy, run, alert } = useSave();
  const [editing, setEditing] = useState(false);
  const title = tx('graves.rules.checklist');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const checklist = (textOf(new FormData(e.currentTarget), 'list') ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
    if (await run(async () => onSaved(await api<StatuteDetail>(`/statutes/${s.id}`, { method: 'PATCH', body: { checklist }, ifMatch: versionOf(new Date(s.updatedAt)) })))) setEditing(false);
  }
  return (
    <section className="rule-group" aria-labelledby={id}>
      <div className="section-line">
        <h3 id={id}>{title}</h3>
        {mayWrite && !editing && <button className="btn" aria-label={tx('graves.rules.changeGroup', { group: title })} onClick={() => setEditing(true)}>{tx('graves.rules.change')}</button>}
      </div>
      {editing ? (
        <form className="form rule-form" onSubmit={(e) => void submit(e)}>
          {alert}
          <AreaField label={title} name="list" rows={8} defaultValue={s.rules.checklist.join('\n')} hint={tx('graves.rules.checklist.hint')} />
          <div className="actions-row"><button className="btn btn-primary" disabled={busy}>{tx('shell.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>{tx('shell.cancel')}</button></div>
        </form>
      ) : s.rules.checklist.length ? <ol className="rule-notes">{s.rules.checklist.map((x, i) => <li key={i}>{x}</li>)}</ol> : <p className="muted">{tx('graves.rules.checklist.empty')}</p>}
    </section>
  );
}
