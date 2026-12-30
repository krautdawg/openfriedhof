import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useText } from '../../../lang/index.ts';
import { useFormat } from '../../../lib/format.ts';
import type { GravePartProps } from '../shared/gravePart.ts';
import { useRestWord } from '../shared/Status.tsx';
import './burials.css';
import { startDraft } from './index.tsx';
import { burialKey, mayWrite, words } from './parts.tsx';

/** Who rests here, planned and past burials: a section of the grave page. */
export function BurialsPart({ me, grave, onChange }: GravePartProps) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function prepare() {
    setBusy(true);
    try {
      const b = await startDraft(grave);
      qc.setQueryData(burialKey(b.id), b);
      void qc.invalidateQueries({ queryKey: ['burials'] });
      onChange();
      await navigate(`/beisetzungen/${b.id}?schritt=1`);
    } catch (err) {
      setError(words(err));
      setBusy(false);
    }
  }
  return (
    <section className="section" aria-label={tx('burials.part.title')}>
      <h2>{tx('burials.part.title')}</h2>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {grave.burials.length ? (
        <ul className="rows">
          {grave.burials.map((b) => (
            <li key={b.id}>
              <Link to={`/beisetzungen/${b.id}`}><b>{b.name ?? tx(b.status === 'draft' ? 'burials.noName' : 'burials.restrictedName')}</b></Link>
              <span>{[b.kind && tx(`fh.kind.${b.kind}`), b.placeNo && tx('burials.place', { no: b.placeNo }), b.buriedOn ? f.day(b.buriedOn) : (b.buriedText ?? tx(b.status === 'draft' ? 'burials.noDay' : 'burials.unknown')), b.registerNo && tx('burials.entry.no', { no: b.registerNo })].filter(Boolean).join(', ')}</span>
              <span className="muted">{b.status === 'draft' ? tx('burials.part.draft') : b.removedOn ? tx('burials.part.movedOn', { day: f.day(b.removedOn) }) : b.clearedOn ? tx('burials.part.cleared', { day: f.day(b.clearedOn) }) : `${tx('burials.entry.rest', { rest })} ${grave.permanentRest ? tx('fh.until.permanent') : b.restUntil ? f.day(b.restUntil) : tx('burials.unknown')}`}</span>
            </li>
          ))}
        </ul>
      ) : <p className="lead-in">{tx('burials.part.none')}</p>}
      {mayWrite(me) && <div className="actions-row"><button type="button" className="btn" disabled={busy} onClick={() => void prepare()}><Plus size={20} aria-hidden />{tx('burials.new')}</button></div>}
    </section>
  );
}
