import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Burial } from '../../../../shared/friedhof/burials.ts';
import { versionOf } from '../../../../shared/version.ts';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { burialKey, words } from './parts.tsx';

/** The points of the operator, ticked with the day; also after the entry in the register. */
export function Checklist({ b, readOnly }: { b: Burial; readOnly: boolean }) {
  const tx = useText();
  const f = useFormat();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!b.checklist.length) return null;
  async function tick(at: number, done: boolean) {
    setBusy(true);
    try {
      const items = b.checklist.map((c, i) => (i === at ? { ...c, doneOn: done ? todayLocal() : null } : c));
      qc.setQueryData(burialKey(b.id), await api<Burial>(`/burials/${b.id}/checklist`, { method: 'PUT', body: { items }, ifMatch: versionOf(new Date(b.updatedAt)) }));
      setError('');
    } catch (err) {
      setError(words(err));
      await qc.invalidateQueries({ queryKey: burialKey(b.id) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="section" aria-label={tx('burials.list.check')}>
      <h2>{tx('burials.list.check')}</h2>
      <ul className="ticks">
        {b.checklist.map((c, i) => <li key={i}><label className="check"><input type="checkbox" checked={!!c.doneOn} disabled={readOnly || busy} onChange={(e) => void tick(i, e.target.checked)} /> {c.text}</label>{c.doneOn && <span className="hint">{tx('burials.list.done', { day: f.day(c.doneOn) })}</span>}</li>)}
      </ul>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
    </section>
  );
}
