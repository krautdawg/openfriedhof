import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { Burial, registerResult } from '../../../../shared/friedhof/burials.ts';
import { BURIAL_KINDS, TIME_LIMIT_CHECKS } from '../../../../shared/friedhof/common.ts';
import type { BurialPlan } from '../../../../shared/friedhof/plan.ts';
import { versionOf } from '../../../../shared/version.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { Link } from 'react-router';
import { Choice, StepBar } from '../shared/Parts.tsx';
import type { z } from 'zod';
import { Answer, useFactors } from './Answer.tsx';
import { CheckReport, Findings } from './Checks.tsx';
import { Checklist } from './Checklist.tsx';
import { BurialForm, burialKey, fieldErrors, GraveFinder, In, mayWrite, PersonFields, PersonPicker, ProofFields, TimeFields, useBurialForm, useBurialWritten, useGrave, words, type Fields, type Patch } from './parts.tsx';

const STEPS = [1, 2, 3, 4, 5] as const;
type Step = (typeof STEPS)[number];
export const stepOf = (v: string | null): Step => STEPS.find((s) => String(s) === v) ?? 1;

/** Saves one change after the other, each with the version the last one returned. */
function useDraft(id: string) {
  const qc = useQueryClient();
  const chain = useRef(Promise.resolve(true));
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [errors, setErrors] = useState<Fields>({});
  const [problem, setProblem] = useState('');
  /** Grows when someone else's state replaces this one: the fields then start again from it. */
  const [epoch, setEpoch] = useState(0);
  const save = (patch: Patch) => (chain.current = chain.current.then(async () => {
    setState('saving');
    try {
      const next = await api<Burial>(`/burials/${id}`, { method: 'PATCH', body: patch, ifMatch: versionOf(new Date(qc.getQueryData<Burial>(burialKey(id))!.updatedAt)) });
      qc.setQueryData(burialKey(id), next);
      for (const queryKey of [['burials'], ['graves'], ['deadlines']]) void qc.invalidateQueries({ queryKey });
      setErrors((old) => Object.fromEntries(Object.entries(old).filter(([k]) => !(k in patch))));
      setProblem('');
      setState('saved');
      return true;
    } catch (err) {
      const fields = fieldErrors(err);
      // A day that clashes with another one: the message belongs to the field that was just written and not saved.
      const names = Object.keys(fields);
      const own = !names.length || names.some((k) => k in patch) ? fields : Object.fromEntries(Object.keys(patch).map((k) => [k, words(err)]));
      setErrors((old) => ({ ...old, ...own }));
      setProblem(words(err));
      setState('idle');
      if (err instanceof ApiError && (err.problem.status === 412 || err.problem.status === 409)) {
        await qc.invalidateQueries({ queryKey: burialKey(id) });
        setEpoch((n) => n + 1);
      }
      return false;
    }
  }));
  return { save, state, errors, problem, epoch, settled: () => chain.current };
}

/** /beisetzungen/:id while it is a draft: five steps, each saved as you go. */
export function Draft({ me, b }: { me: Me; b: Burial }) {
  const tx = useText();
  const [query, setQuery] = useSearchParams();
  const step = stepOf(query.get('schritt'));
  const draft = useDraft(b.id);
  const readOnly = !mayWrite(me);
  const top = useRef<HTMLDivElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    window.scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
  }, [step]);
  /** Leaving a field has already sent it; the next step waits for the answer, so its numbers are right. */
  const go = async (to: number) => { if (await draft.settled()) setQuery({ schritt: String(to) }); };
  const plan = b.plan!;
  const name = b.name ?? tx('burials.noName');
  return (
    <BurialForm.Provider value={{ b, save: (patch) => void draft.save(patch), errors: draft.errors }}>
      <div className="page burial">
        <div ref={top} tabIndex={-1} className="step-top"><PageHead title={tx(`burials.head.${step}`)} intro={b.grave ? tx('burials.intro', { name, grave: b.grave.number }) : tx('burials.intro.noGrave', { name })} /></div>
        <StepBar steps={STEPS.map((s) => tx(`burials.step.${s}`))} current={step - 1} />
        {b.viaAgent && <p className="alert alert-warn agent-note">{tx('burials.viaAgent')}</p>}
        <div key={`${draft.epoch}-${step}`} className="step-body">
          <fieldset className="plain-set form" disabled={readOnly}>
            {step === 1 && <GraveStep b={b} plan={plan} />}
            {step === 2 && <PeriodStep b={b} plan={plan} />}
            {step === 3 && <DetailsStep me={me} b={b} plan={plan} />}
          </fieldset>
          {step === 4 && <FeeStep plan={plan} />}
          {step === 5 && <CheckStep b={b} plan={plan} readOnly={readOnly} save={draft.save} settled={draft.settled} go={go} />}
        </div>
        {draft.problem && <p className="alert alert-error" role="alert">{tx('burials.notSaved')} {draft.problem}</p>}
        <div className="step-nav">
          {step > 1 && <button type="button" className="btn" onClick={() => void go(step - 1)}><ArrowLeft size={20} aria-hidden />{tx('burials.back')}</button>}
          {step < 5 && <button type="button" className="btn btn-primary" onClick={() => void go(step + 1)}>{tx('burials.next')}<ArrowRight size={20} aria-hidden /></button>}
          <span className="hint" role="status">{draft.state === 'saving' ? tx('burials.saving') : draft.state === 'saved' ? tx('burials.saved') : ''}</span>
        </div>
      </div>
    </BurialForm.Provider>
  );
}

function GraveStep({ b, plan }: { b: Burial; plan: BurialPlan }) {
  const tx = useText();
  const { save, errors } = useBurialForm();
  const grave = useGrave(b.grave?.id);
  const [searching, setSearching] = useState(!b.grave);
  const there = (grave?.burials ?? []).filter((o) => o.status === 'registered' && !o.removedOn && !o.clearedOn);
  const names = (no: number | null) => there.filter((o) => o.placeNo === no).map((o) => o.name ?? tx('burials.restrictedName')).join(', ');
  return (
    <>
      {searching ? <GraveFinder cemeteryId={b.cemeteryId} onPick={(g) => { save({ graveId: g.id, placeNo: null }); setSearching(false); }} />
        : b.grave && <div className="picked-grave"><p><b>{b.grave.number}</b>{grave && <span>{grave.typeName}, {tx(grave.places === 1 ? 'fh.places.one' : 'fh.places.many', { count: grave.places })}</span>}</p><div className="actions-row"><button type="button" className="btn" onClick={() => setSearching(true)}>{tx('burials.grave.change')}</button><Link className="btn btn-ghost" to={`/graeber/${b.grave.id}`}>{tx('burials.grave.open')}</Link></div></div>}
      {b.grave && (grave && grave.places <= 4 ? (
        <div>
          <Choice legend={tx('burials.place.legend')} value={b.placeNo ? String(b.placeNo) : null} onChange={(v) => save({ placeNo: Number(v) })} options={Array.from({ length: grave.places }, (_, i) => ({ value: String(i + 1), label: tx('burials.place', { no: i + 1 }) }))} />
          <ul className="who-lies">
            {Array.from({ length: grave.places }, (_, i) => i + 1).map((no) => names(no) && <li key={no}>{tx('burials.place.here', { no, who: names(no) })}</li>)}
            {names(null) && <li>{tx('burials.place.noPosition', { who: names(null) })}</li>}
            {!there.length && <li>{tx('burials.place.empty')}</li>}
          </ul>
        </div>
      ) : <PlaceNumber value={b.placeNo} max={grave?.places ?? 40} error={errors.placeNo} onChange={(placeNo) => save({ placeNo })} />)}
      <Findings checks={plan.checks} ids={b.placeNo ? ['place', 'place_occupied', 'old_positions', 'other_draft', 'closed'] : ['closed', 'other_draft']} />
    </>
  );
}
export function PlaceNumber({ value, max = 40, error, onChange }: { value: number | null; max?: number; error?: string; onChange: (no: number | null) => void }) {
  const tx = useText();
  return <div className="narrow-field"><label className="field"><span className="label">{tx('burials.f.placeNo')}</span><input className="input" type="number" min={1} max={max} step={1} defaultValue={value ?? ''} aria-invalid={error ? true : undefined} onBlur={(e) => { const no = e.target.value ? Math.round(Number(e.target.value)) : null; if (no !== value) onChange(no); }} /><span className={error ? 'error' : 'hint'}>{error ?? tx('burials.place.hint')}</span></label></div>;
}

function PeriodStep({ b, plan }: { b: Burial; plan: BurialPlan }) {
  const tx = useText();
  const { save } = useBurialForm();
  const grave = useGrave(b.grave?.id);
  const [before, setBefore] = useState(!!b.firstBuriedOn);
  return (
    <>
      <div className="ask-row">
        <Choice legend={tx('burials.kind.legend')} value={b.kind} onChange={(kind) => save({ kind })} options={BURIAL_KINDS.map((value) => ({ value, label: tx(`fh.kind.${value}`) }))} />
        <In name="buriedOn" type="date" />
        {before && <In name="firstBuriedOn" type="date" />}
      </div>
      <label className="check"><input type="checkbox" checked={before} onChange={(e) => { setBefore(e.target.checked); if (!e.target.checked && b.firstBuriedOn) save({ firstBuriedOn: null }); }} /> {tx('burials.first.check')}</label>
      <div aria-live="polite"><Answer b={b} plan={plan} grave={grave} /></div>
      <Findings checks={plan.checks.filter((c) => !(c.id === 'right_end' && !c.values.endsOn) && !(c.id === 'day' && !c.values.future))} ids={['kind_fits', 'day', 'right_end', 'place_occupied', ...(b.kind && b.grave ? (['rest_rule'] as const) : [])]} />
    </>
  );
}

function DetailsStep({ me, b, plan }: { me: Me; b: Burial; plan: BurialPlan }) {
  const tx = useText();
  const { save } = useBurialForm();
  const { action } = plan.right;
  return (
    <>
      <section className="form"><h2>{tx('burials.sec.person')}</h2><PersonFields /></section>
      <section className="form"><h2>{tx('burials.sec.times')}</h2><TimeFields /></section>
      <section className="form"><h2>{tx('burials.sec.proof')}</h2><ProofFields /></section>
      <section className="form">
        <h2>{tx('burials.sec.case')}</h2>
        <div className="form-row"><PersonPicker me={me} label={tx('burials.f.client')} value={b.client} onPick={(clientPersonId) => save({ clientPersonId })} /><In name="clientRelation" /></div>
        <div className="form-row"><PersonPicker me={me} label={tx('burials.f.undertaker')} value={b.undertaker} onPick={(undertakerPersonId) => save({ undertakerPersonId })} /></div>
      </section>
      <section className="form">
        <h2>{tx(action === 'none' ? 'burials.sec.holderNone' : 'burials.sec.holder')}</h2>
        <p className="lead-in">{tx(action === 'none' ? 'burials.holder.none' : action === 'first' ? 'burials.holder.first' : 'burials.holder.stays')}</p>
        <div className="form-row"><PersonPicker me={me} label={tx('burials.f.holder')} value={b.holder} onPick={(holderPersonId) => save({ holderPersonId })} />{action !== 'none' && action !== 'first' && <In name="holderConsentOn" type="date" />}</div>
      </section>
      {!b.hidden.includes('note') && <label className="field"><span className="label">{tx('burials.f.note')}</span><textarea className="textarea" defaultValue={b.note ?? ''} maxLength={4000} onBlur={(e) => { if (e.target.value.trim() !== (b.note ?? '')) save({ note: e.target.value }); }} /></label>}
    </>
  );
}

function FeeStep({ plan }: { plan: BurialPlan }) {
  const tx = useText();
  const f = useFormat();
  const factors = useFactors();
  const { lines, aroseOn } = plan;
  if (!lines) return <p className="lead-in">{tx('burials.fee.noRight')}</p>;
  const missing = lines.some((l) => !l.tariffItemId);
  return (
    <>
      <p className="lead-in">{lines.length === 0 ? tx('burials.fee.none') : aroseOn ? tx('burials.fee.arose', { day: f.day(aroseOn) }) : tx('burials.fee.noDay')}</p>
      {lines.length > 0 && (
        <table className="stack fees" aria-label={tx('burials.fee.title')}>
          <thead><tr><th scope="col">{tx('burials.fee.col')}</th><th scope="col">{tx('burials.fee.how')}</th><th scope="col" className="r">{tx('burials.fee.amount')}</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <th scope="row">{l.text ?? tx(`burials.purpose.${l.purpose}`)}{l.tariffItemId && !l.publicFee && <small>{tx('burials.fee.private')}</small>}</th>
                <td>{factors(l)}</td>
                <td className="r">{l.amountCents === null ? <span className="state state--unclear">{tx('burials.fee.missing')}</span> : f.money(l.amountCents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><th scope="row" colSpan={2}>{tx('burials.fee.sum')}</th><td className="r">{f.money(sum(lines))}</td></tr></tfoot>
        </table>
      )}
      {missing && <p className="lead-in">{tx('burials.fee.missingText')} <Link to="/einstellungen/gebuehren">{tx('burials.fee.settings')}</Link></p>}
      {lines.length > 0 && !missing && <p className="lead-in">{tx('burials.fee.later')}</p>}
    </>
  );
}
const sum = (lines: NonNullable<BurialPlan['lines']>) => lines.reduce((a, l) => a + (l.amountCents ?? 0), 0);

function CheckStep({ b, plan, readOnly, save, settled, go }: { b: Burial; plan: BurialPlan; readOnly: boolean; save: (p: Patch) => Promise<boolean>; settled: () => Promise<boolean>; go: (step: number) => Promise<void> }) {
  const tx = useText();
  const f = useFormat();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const written = useBurialWritten();
  const [known, setKnown] = useState(false);
  const [without, setWithout] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isTime = (id: string) => (TIME_LIMIT_CHECKS as readonly string[]).includes(id);
  const undecided = plan.checks.filter((c) => c.result === 'needs-decision');
  const blocked = plan.checks.some((c) => c.result === 'missing') || undecided.some((c) => !isTime(c.id) || !without);
  const { right, lines } = plan;
  const total = lines ? sum(lines) : 0;
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      if (await settled()) await work();
    } catch (err) {
      setError(words(err));
      // Another tariff, another burial in between: show the new numbers, then the person decides again.
      await qc.invalidateQueries({ queryKey: burialKey(b.id) });
    } finally {
      setBusy(false);
    }
  }
  const register = () => act(async () => {
    const done = await api<z.infer<typeof registerResult>>(`/burials/${b.id}/register`, { method: 'POST', body: { expected: plan.expected, occupancyConfirmed: known, withoutDecision: without && undecided.length > 0 } });
    await navigate(`/beisetzungen/${b.id}`, { replace: true, state: { registered: done.burial.registerNo, claims: done.claims } });
    written(done.burial);
  });
  const remove = () => act(async () => {
    await api(`/burials/${b.id}`, { method: 'DELETE' });
    await navigate('/beisetzungen', { replace: true });
    for (const queryKey of [['burials'], ['graves'], ['deadlines']]) void qc.invalidateQueries({ queryKey });
  });
  return (
    <>
      {!plan.checks.some((c) => c.result === 'missing' || c.result === 'needs-decision') && <p className="lead-in">{tx('burials.check.allOk')}</p>}
      <CheckReport checks={plan.checks} exceptions={b.exceptions} graveId={b.grave?.id} goTo={(s) => void go(s)} readOnly={readOnly} onExceptions={(next) => save({ exceptions: next as Patch['exceptions'] })} />
      <Checklist b={b} readOnly={readOnly} />
      {!readOnly && (
        <section className="section will" aria-label={tx('burials.will.title')}>
          <h2>{tx('burials.will.title')}</h2>
          <ul>
            <li>{tx('burials.will.register')}</li>
            {right.transferTo && b.holder && <li>{tx('burials.will.transfer', { name: b.holder.name })}</li>}
            {right.action === 'first' && right.newEnd && <li>{tx('burials.will.first', { day: f.day(right.newEnd) })}</li>}
            {right.action === 'extend' && <li>{tx('burials.will.extend', { day: f.day(right.newEnd) })}</li>}
            {total > 0 && <li>{tx('burials.will.claims', { sum: f.money(total) })}</li>}
            <li>{tx('burials.will.fixed')}</li>
          </ul>
          {undecided.length > 0 && undecided.every((c) => isTime(c.id)) && <label className="check long"><input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} /> {tx('burials.exc.withoutCheck')}</label>}
          {plan.checks.some((c) => c.id === 'occupancy' && c.result === 'warning') && <label className="check long"><input type="checkbox" checked={known} onChange={(e) => setKnown(e.target.checked)} /> {tx('burials.occ.check')}</label>}
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          <div className="actions-row"><button type="button" className="btn btn-danger btn-final" disabled={blocked || busy} onClick={() => void register()}>{tx('burials.register')}</button>{!asking && <button type="button" className="btn btn-ghost" onClick={() => setAsking(true)}>{tx('burials.delete')}</button>}</div>
          {asking && <div className="sure" role="group" aria-label={tx('burials.delete')}><p>{tx('burials.delete.sure')}</p><div className="actions-row"><button type="button" className="btn btn-danger btn-final" disabled={busy} onClick={() => void remove()}>{tx('burials.delete.yes')}</button><button type="button" className="btn" onClick={() => setAsking(false)}>{tx('shell.cancel')}</button></div></div>}
        </section>
      )}
    </>
  );
}
