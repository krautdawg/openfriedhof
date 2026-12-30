import { Check, CircleX, Landmark, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DECIDABLE_CHECKS, type BurialCheckId, type BurialException } from '../../../../shared/friedhof/common.ts';
import type { BurialCheck } from '../../../../shared/friedhof/plan.ts';
import { Field } from '../../../components/Field.tsx';
import { useText, type TextKey } from '../../../lang/index.ts';
import { useFormat } from '../../../lib/format.ts';
import { useRestWord } from '../shared/Status.tsx';

/** Where a check is put right: a step of the draft, or the statute. */
const STEP: Partial<Record<BurialCheckId, 1 | 2 | 3>> = {
  place: 1, place_occupied: 1, other_draft: 1, day: 2, kind_fits: 2, deceased: 3, announced: 3, proof: 3, age: 3, waiting_time: 3, latest_day: 3, ashes_period: 3, registry_number: 3, birth_date: 3, birth_place: 3, death_place: 3, holder: 3, holder_consent: 3, deceased_holder: 3,
};
const GRAVE: BurialCheckId[] = ['right_end', 'old_positions', 'occupancy'];
const RULES: BurialCheckId[] = ['rules', 'rest_rule'];

/** One sentence per finding, from the values the server sent. */
export function useCheckText() {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const shown = (v: string | number) => (/^\d{4}-\d\d-\d\d/.test(String(v)) ? `${f.day(String(v))}${String(v).slice(10).replace('T', ', ')}` : v);
  return (c: BurialCheck) => {
    const v = c.values;
    const variant = c.id === 'day' && v.future ? 'day.future' : c.id === 'place' && v.blocked ? 'place.blocked' : c.id === 'right_end' && v.endsOn ? 'right_end.short'
      : c.id === 'waiting_time' && c.result === 'warning' ? (v.earliest ? 'waiting_time.warning' : 'waiting_time.open') : (c.id === 'latest_day' || c.id === 'ashes_period') && !v.latest ? `${c.id}.open` : `${c.id}.not`;
    return tx(`burials.why.${variant}` as TextKey, { rest, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shown(x)])) });
  };
}

const ICON = { missing: CircleX, 'needs-decision': Landmark, warning: TriangleAlert, ok: Check };
export function CheckLine({ check: c, children }: { check: BurialCheck; children?: React.ReactNode }) {
  const tx = useText();
  const text = useCheckText();
  const rest = useRestWord();
  const Icon = ICON[c.result];
  return <li className={`finding finding--${c.result}`}><Icon size={22} aria-hidden /><div><b>{tx(`burials.check.${c.id}`, { rest })}</b><p>{text(c)}</p>{children}</div></li>;
}

/** Findings that belong to a step, shown right there. */
export function Findings({ checks, ids }: { checks: BurialCheck[]; ids: BurialCheckId[] }) {
  const open = checks.filter((c) => ids.includes(c.id) && c.result !== 'ok');
  return <div aria-live="polite">{open.length > 0 && <ul className="findings">{open.map((c) => <CheckLine key={c.id} check={c} />)}</ul>}</div>;
}

const NEW = { authority: '', decidedOn: '', reference: '' };
/** Everything the server checked, in the order a person works it off. A decision of an authority is entered here. */
export function CheckReport({ checks, exceptions, graveId, goTo, onExceptions, readOnly }: { checks: BurialCheck[]; exceptions: BurialException[]; graveId?: string; goTo: (step: number) => void; onExceptions: (next: BurialException[]) => Promise<boolean>; readOnly: boolean }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const [adding, setAdding] = useState<BurialCheckId | null>(null);
  const [form, setForm] = useState(NEW);
  const group = (result: BurialCheck['result']) => checks.filter((c) => c.result === result);
  const decided = checks.filter((c) => c.values.decision);
  const link = (c: BurialCheck) => {
    const step = STEP[c.id];
    if (step) return <button type="button" className="linklike" onClick={() => goTo(step)}>{tx('burials.check.goto', { step: tx(`burials.step.${step}`) })}</button>;
    if (RULES.includes(c.id)) return <Link to="/einstellungen/satzung">{tx('burials.check.rulesLink')}</Link>;
    return GRAVE.includes(c.id) && graveId ? <Link to={`/graeber/${graveId}`}>{tx('burials.done.grave')}</Link> : null;
  };
  async function add(check: (typeof DECIDABLE_CHECKS)[number]) {
    if (await onExceptions([...exceptions.filter((e) => e.check !== check), { check, ...form, note: null }])) { setAdding(null); setForm(NEW); }
  }
  const decidable = (id: BurialCheckId): id is (typeof DECIDABLE_CHECKS)[number] => (DECIDABLE_CHECKS as readonly string[]).includes(id);
  return (
    <>
      {(['missing', 'needs-decision', 'warning'] as const).map((result) => group(result).length > 0 && (
        <section key={result} className="section" aria-label={tx(result === 'missing' ? 'burials.check.missing' : result === 'warning' ? 'burials.check.warning' : 'burials.check.decision')}>
          <h2>{tx(result === 'missing' ? 'burials.check.missing' : result === 'warning' ? 'burials.check.warning' : 'burials.check.decision')}</h2>
          <ul className="findings">
            {group(result).map((c) => (
              <CheckLine key={c.id} check={c}>
                <div className="finding-do">{link(c)}{result === 'needs-decision' && !readOnly && decidable(c.id) && adding !== c.id && <button type="button" className="btn" onClick={() => { setForm(NEW); setAdding(c.id); }}>{tx('burials.exc.add')}</button>}</div>
                {result === 'needs-decision' && !readOnly && decidable(c.id) && adding === c.id && (
                  <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void add(c.id as (typeof DECIDABLE_CHECKS)[number]); }}>
                    <Field label={tx('burials.exc.authority')} required minLength={2} value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })} />
                    <div className="form-row"><Field label={tx('burials.exc.decidedOn')} type="date" required value={form.decidedOn} onChange={(e) => setForm({ ...form, decidedOn: e.target.value })} /><Field label={tx('burials.exc.reference')} required value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></div>
                    <div className="actions-row"><button className="btn btn-primary">{tx('shell.save')}</button><button type="button" className="btn" onClick={() => setAdding(null)}>{tx('shell.cancel')}</button></div>
                  </form>
                )}
              </CheckLine>
            ))}
          </ul>
        </section>
      ))}
      {exceptions.length > 0 && (
        <section className="section" aria-label={tx('burials.entry.exceptions')}>
          <h2>{tx('burials.entry.exceptions')}</h2>
          <ul className="findings">
            {exceptions.map((e) => (
              <li key={e.check} className="finding finding--ok"><Landmark size={22} aria-hidden /><div><b>{tx(`burials.check.${e.check}`)}</b><p>{[e.authority, f.day(e.decidedOn), e.reference].filter(Boolean).join(', ')}</p>
                {!readOnly && <button type="button" className="linklike" onClick={() => void onExceptions(exceptions.filter((x) => x.check !== e.check))}>{tx('burials.exc.remove')}</button>}</div></li>
            ))}
          </ul>
        </section>
      )}
      <details className="quiet section"><summary>{tx('burials.check.ok', { n: group('ok').length })}</summary><p>{group('ok').filter((c) => !decided.includes(c)).map((c) => tx(`burials.check.${c.id}`, { rest })).join(', ')}</p></details>
    </>
  );
}
