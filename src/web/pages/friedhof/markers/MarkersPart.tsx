import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Marker, MarkerCheck } from '../../../../shared/friedhof/markers.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { Failed, problemOf } from '../import/parts.tsx';
import type { GravePartProps } from '../shared/gravePart.ts';
import { CheckSheet, useCheckLine } from './CheckSheet.tsx';
import { Due } from './index.tsx';
import './markers.css';

/** Stones and their stability checks: a section of the grave page. */
export function MarkersPart({ me, grave, onChange }: GravePartProps) {
  const tx = useText();
  const f = useFormat();
  const line = useCheckLine();
  const qc = useQueryClient();
  const level = me.permissions.checks ?? 'none';
  const [check, setCheck] = useState<Marker | null>(null);
  const [edit, setEdit] = useState<Marker | 'new' | null>(null);
  const stones = useQuery({ queryKey: ['markers', 'grave', grave.id], enabled: level !== 'none', queryFn: () => api<Marker[]>(`/markers?graveId=${grave.id}`) });
  if (level === 'none') return null;
  const done = () => {
    setCheck(null);
    setEdit(null);
    void qc.invalidateQueries({ queryKey: ['markers'] });
    void qc.invalidateQueries({ queryKey: ['marker-checks'] });
    onChange();
  };
  return (
    <section className="mk-part" aria-labelledby="mk-part">
      <h2 id="mk-part">{tx('import.part.title')}</h2>
      {stones.error && <Failed error={stones.error} retry={() => void stones.refetch()} />}
      {stones.data && !stones.data.length && <p className="muted">{tx('import.part.none')}</p>}
      {!!stones.data?.length && (
        <ul className="rows">
          {stones.data.map((m) => (
            <li key={m.id}>
              <b>{m.description}</b>
              <span>{[m.heightCm && tx('import.markers.height', { cm: m.heightCm }), m.permitOn && `${tx('import.part.permitOn')} ${f.day(m.permitOn)}`, m.permitReference, m.originProof && `${tx('import.part.originProof')}: ${m.originProof}`, m.removedOn && tx('import.part.removed', { day: f.day(m.removedOn) })].filter(Boolean).join(', ')}</span>
              <span>{m.lastCheck ? line(m.lastCheck) : tx('import.markers.never')}</span>
              <Due marker={m} />
              {m.lastCheck && <History markerId={m.id} />}
              {level === 'write' && <div className="actions-row">{!m.removedOn && <button className="btn" onClick={() => setCheck(m)}>{tx('import.markers.check')}</button>}<button className="btn" aria-label={tx('import.part.editOf', { stone: m.description })} onClick={() => setEdit(m)}>{tx('import.part.edit')}</button></div>}
            </li>
          ))}
        </ul>
      )}
      {level === 'write' && <div className="actions-row"><button className="btn" onClick={() => setEdit('new')}>{tx('import.part.add')}</button></div>}
      {check && <CheckSheet marker={check} tester={me.name} method={check.lastCheck?.method ?? ''} onClose={() => setCheck(null)} onSaved={done} />}
      {edit && <StoneSheet graveId={grave.id} stone={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={done} />}
    </section>
  );
}

function History({ markerId }: { markerId: string }) {
  const tx = useText();
  const f = useFormat();
  const line = useCheckLine();
  const [open, setOpen] = useState(false);
  const checks = useQuery({ queryKey: ['marker-checks', markerId], enabled: open, queryFn: () => api<MarkerCheck[]>(`/markers/${markerId}/checks`) });
  return (
    <details className="mk-history" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{tx('import.part.history')}</summary>
      {checks.error && <Failed error={checks.error} retry={() => void checks.refetch()} />}
      <ul>
        {checks.data?.map((c) => (
          <li key={c.id}>
            {[line(c), c.finding, c.action, c.fixUntil && tx('import.markers.fixUntil', { day: f.day(c.fixUntil) })].filter(Boolean).join('. ')}
            {c.hasPhoto && <> <a href={`/api/v1/marker-checks/${c.id}/photo?inline=true`} target="_blank" rel="noreferrer">{tx('import.check.photo.open')}</a></>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function StoneSheet({ graveId, stone, onClose, onSaved }: { graveId: string; stone: Marker | null; onClose: () => void; onSaved: () => void }) {
  const tx = useText();
  const [m, setStone] = useState({ description: stone?.description ?? '', heightCm: stone?.heightCm?.toString() ?? '', permitOn: stone?.permitOn ?? '', permitReference: stone?.permitReference ?? '', originProof: stone?.originProof ?? '', removedOn: stone?.removedOn ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof m) => (e: { target: { value: string } }) => setStone({ ...m, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    setError('');
    const body = { description: m.description, heightCm: m.heightCm ? Number(m.heightCm) : null, permitOn: m.permitOn || null, permitReference: m.permitReference || null, originProof: m.originProof || null };
    try {
      if (stone) await api(`/markers/${stone.id}`, { method: 'PATCH', ifMatch: versionOf(new Date(stone.updatedAt)), body: { ...body, removedOn: m.removedOn || null } });
      else await api(`/graves/${graveId}/markers`, { method: 'POST', body });
      onSaved();
    } catch (e) {
      setError(problemOf(e));
      setBusy(false);
    }
  };
  return (
    <Sheet title={tx(stone ? 'import.part.title' : 'import.part.add')} open onClose={onClose} footer={<><button className="btn" onClick={onClose}>{tx('shell.cancel')}</button><button className="btn btn-primary" form="mk-stone" disabled={busy}>{tx('shell.save')}</button></>}>
      <form id="mk-stone" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label={tx('import.part.description')} hint={tx('import.part.description.hint')} required minLength={2} maxLength={300} value={m.description} onChange={set('description')} />
        <Field label={tx('import.part.heightCm')} type="number" inputMode="numeric" min={1} max={1000} value={m.heightCm} onChange={set('heightCm')} />
        <Field label={tx('import.part.permitOn')} type="date" value={m.permitOn} onChange={set('permitOn')} />
        <Field label={tx('import.part.permitReference')} maxLength={100} value={m.permitReference} onChange={set('permitReference')} />
        <Field label={tx('import.part.originProof')} hint={tx('import.part.originProof.hint')} maxLength={300} value={m.originProof} onChange={set('originProof')} />
        {stone && <Field label={tx('import.part.removedOn')} type="date" max={todayLocal()} value={m.removedOn} onChange={set('removedOn')} />}
        {error && <p className="alert alert-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
