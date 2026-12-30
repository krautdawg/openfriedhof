import { useState } from 'react';
import { Link } from 'react-router';
import { useText } from '../../../lang/index.ts';
import type { GravePartProps } from '../shared/gravePart.ts';
import { mayWrite, useSteps, useWritten } from './parts.tsx';
import { StepList, StepSheet } from './Steps.tsx';

const NEWEST = 3;

/** Letters, signs, notices and the clearing: a section of the grave page with the newest steps; everything else is on /graeber/:id/raeumung. */
export function StepsPart({ me, grave: g, onChange }: GravePartProps) {
  const tx = useText();
  const written = useWritten();
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState('');
  const count = useSteps(g.id).data?.length ?? 0;
  return (
    <section aria-labelledby="steps-part">
      <h2 id="steps-part">{tx('rights.steps.title')}</h2>
      <div className="part-note" aria-live="polite">{note && <p className="alert alert-ok">{note}</p>}</div>
      <StepList grave={g} me={me} limit={NEWEST} />
      <div className="actions-row">
        <Link className="btn" to={`/graeber/${g.id}/raeumung`}>{count > NEWEST ? tx('rights.steps.all', { count }) : tx('rights.steps.open')}</Link>
        {mayWrite(me) && <button type="button" className="btn" onClick={() => setRecording(true)}>{tx('rights.record')}</button>}
      </div>
      {recording && <StepSheet grave={g} onClose={() => setRecording(false)} onDone={(text) => { setRecording(false); setNote(text); written(); onChange(); }} />}
    </section>
  );
}
