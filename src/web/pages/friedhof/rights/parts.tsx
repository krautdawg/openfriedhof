import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { ADMIN_ROLE } from '../../../../shared/access.ts';
import type { Me } from '../../../../shared/auth.ts';
import type { PersonRef } from '../../../../shared/friedhof/common.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { ExtensionPreview, GraveStep, Right } from '../../../../shared/friedhof/rights.ts';
import type { Person } from '../../../../shared/persons.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText, type TextKey } from '../../../lang/index.ts';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { graveAxis, type Bar } from '../shared/bars.ts';
import { Section } from '../shared/Section.tsx';
import { useRestWord } from '../shared/Status.tsx';
import './rights.css';

export const mayWrite = (me: Me) => me.permissions.graves === 'write';
export const isManagement = (me: Me) => me.roles.includes(ADMIN_ROLE);

// ---- Loading and saving
export const useRights = (graveId: string) => useQuery({ queryKey: ['graves', graveId, 'rights'], queryFn: () => api<Right[]>(`/graves/${graveId}/rights`), retry: false });
export const useSteps = (graveId: string) => useQuery({ queryKey: ['graves', graveId, 'steps'], queryFn: () => api<GraveStep[]>(`/graves/${graveId}/steps`), retry: false });

/** After a write the grave, its state, the lists and the deadlines are out of date. */
export function useWritten() {
  const qc = useQueryClient();
  return () => { for (const queryKey of [['graves'], ['deadlines'], ['overview-counts'], ['fees']]) void qc.invalidateQueries({ queryKey }); };
}

/** One write at a time, its error for the form. The answer of a failed write says first that nothing was saved. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();
  async function save(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}
export const problemIs = (error: ApiError | undefined | null, type: string) => !!error?.problem.type.endsWith(`/${type}`);

/** `plain`: nothing was to be saved, only read. */
export function SaveError({ error, plain }: { error: ApiError | undefined | null; plain?: boolean }) {
  const tx = useText();
  if (!error) return null;
  const p = error.problem;
  return (
    <div className="alert alert-error" role="alert">
      {!plain && <><b>{tx('rights.notSaved')}</b> </>}{[p.title, p.detail].filter(Boolean).join(' ')}
      {problemIs(error, 'text-not-adopted') && <> <Link to="/einstellungen/texte">{tx('rights.toTexts')}</Link></>}
    </div>
  );
}
export function LoadFailed({ again }: { again: () => void }) {
  const tx = useText();
  return <div className="alert alert-error load-failed" role="alert">{tx('rights.loadFailed')} <button type="button" className="linklike" onClick={again}>{tx('rights.retry')}</button></div>;
}
export const Waiting = () => <div aria-busy="true"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>;

/** Frame of the two pages of one grave: loads it, names it in the head, and says so when it cannot be read. */
export function GraveFrame({ title, heading, children }: { title: TextKey; heading: TextKey; children: (grave: GraveDetail) => ReactNode }) {
  const tx = useText();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['graves', id], queryFn: () => api<GraveDetail>(`/graves/${id}`), retry: false });
  const g = q.data;
  useTitle(g ? tx(heading, { number: g.number }) : tx(title));
  if (!g) {
    const gone = q.error instanceof ApiError && [400, 404].includes(q.error.problem.status);
    return (
      <div className="page">
        <PageHead title={tx(title)} intro={gone ? tx('rights.noGrave') : undefined} />
        {gone ? <Link className="btn" to="/graeber">{tx('rights.toGraves')}</Link> : q.isError ? <LoadFailed again={() => void q.refetch()} /> : <Waiting />}
      </div>
    );
  }
  return (
    <div className="page right-page">
      <PageHead title={tx(heading, { number: g.number })} intro={`${g.typeName}, ${tx(g.places === 1 ? 'fh.places.one' : 'fh.places.many', { count: g.places })}`} actions={<Link className="btn" to={`/graeber/${g.id}`}>{tx('rights.toGrave')}</Link>} />
      {children(g)}
    </div>
  );
}

// ---- The drawing
/** The grave in section; with `plan` the time an extension would add stands outlined behind the right (DESIGN.md, "Extension"). */
export function GraveDrawing({ grave: g, plan }: { grave: GraveDetail; plan?: ExtensionPreview }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const today = todayLocal();
  const s = g.status;
  const over: Bar[] = s.rightUntil ? [{ kind: 'right', from: g.rightFrom, to: s.rightUntil, label: tx('rights.bar.right', { day: f.day(s.rightUntil) }) }]
    : s.reason === 'right_end_unknown' || s.reason === 'right_missing' ? [{ kind: 'unknown', from: null, to: null, label: tx('rights.bar.rightUnknown') }] : [];
  if (plan) over.push({ kind: 'added', from: plan.endsOn, to: plan.extension.newEnd, label: tx('rights.bar.added', { day: f.day(plan.extension.newEnd) }) });
  else if (s.state === 'gap') over.push({ kind: 'gap', from: s.rightUntil, to: s.restUntil, label: tx('rights.bar.gap') });
  // The clock that counts is the last one; the grave page draws a bar for each person.
  const under: Bar[] = s.permanentRest || s.restUntil ? [{ kind: 'rest', from: g.restFrom, to: s.permanentRest ? null : s.restUntil, label: s.permanentRest ? tx('fh.state.permanent') : tx('rights.bar.rest', { rest, day: f.day(s.restUntil) }) }]
    : s.state === 'unclear' ? [{ kind: 'unknown', from: null, to: null, label: tx('rights.bar.restUnknown', { rest }) }] : [];
  const axis = graveAxis([g.rightFrom, s.rightUntil, plan?.extension.newEnd, g.restFrom, s.restUntil], today);
  return <Section axis={axis} over={over} under={under.length ? [under] : []} years today={today} label={`${tx('rights.graveNo', { number: g.number })}: ${[...over, ...under].map((b) => b.label).join('; ') || tx('fh.reason.nothing')}`} />;
}

// ---- Forms
/** A sheet with one form: fields, the error of the server, cancel and one button that names what it does. */
export function FormSheet({ title, submit, busy, error, danger, disabled, onClose, onSubmit, children }: { title: string; submit: string; busy: boolean; error?: ApiError; /** Cannot be taken back: red outline instead of the filled button. */ danger?: boolean; disabled?: boolean; onClose: () => void; onSubmit: (f: FormData) => void; children: ReactNode }) {
  const tx = useText();
  const submitted = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  };
  return (
    <Sheet title={title} open onClose={onClose} footer={<><button type="button" className="btn btn-ghost" onClick={onClose}>{tx('shell.cancel')}</button><button className={`btn ${danger ? 'btn-danger btn-final' : 'btn-primary'}`} form="fh-right-form" aria-busy={busy} disabled={busy || disabled}>{submit}</button></>}>
      <form id="fh-right-form" className="form" onSubmit={submitted}>
        <SaveError error={error} />
        {children}
      </form>
    </Sheet>
  );
}
/** Value of a text or date field, null when empty. */
export const value = (f: FormData, name: string) => (f.get(name) as string | null)?.trim() || null;

export function Area({ name, label, hint, defaultValue, required, maxLength }: { name: string; label: string; hint?: string; defaultValue?: string; required?: boolean; maxLength: number }) {
  return (
    <div className="field">
      <label htmlFor={`fh-${name}`}>{label}</label>
      <textarea id={`fh-${name}`} name={name} className="textarea" rows={3} defaultValue={defaultValue} required={required} minLength={required ? 3 : undefined} maxLength={maxLength} aria-describedby={hint && `fh-${name}-hint`} />
      {hint && <span id={`fh-${name}-hint`} className="hint">{hint}</span>}
    </div>
  );
}

/** Finds a person by name, or writes a new one down without leaving the form. */
export function PersonPicker({ label, hint, value: picked, onChange, mayCreate }: { label: string; hint?: string; value: PersonRef | null; onChange: (p: PersonRef | null) => void; mayCreate: boolean }) {
  const tx = useText();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const { busy, error, save } = useSave();
  const term = q.trim();
  const hits = useQuery({ queryKey: ['persons', 'pick', term], queryFn: () => api<{ items: Person[] }>(`/persons?q=${encodeURIComponent(term)}&limit=8`), enabled: term.length > 1, retry: false });
  if (picked) {
    return (
      <div className="field" role="group" aria-label={label}>
        <span className="label">{label}</span>
        <span className="picked"><b>{picked.name}</b> <button type="button" className="linklike" onClick={() => onChange(null)}>{tx('rights.person.other')}</button></span>
      </div>
    );
  }
  const create = (e: { currentTarget: HTMLElement }) => {
    const input = (name: string) => e.currentTarget.closest('fieldset')!.querySelector<HTMLInputElement>(`[name=${name}]`)!.value.trim() || null;
    const body = { firstName: input('newFirst'), lastName: input('newLast'), street: input('newStreet'), postalCode: input('newPostal'), city: input('newCity') };
    void save(async () => {
      const p = await api<Person>('/persons', { method: 'POST', body });
      onChange({ id: p.id, name: [p.firstName, p.lastName].filter(Boolean).join(' ') });
    });
  };
  if (adding) {
    return (
      <fieldset className="new-person">
        <legend>{tx('rights.person.new')}</legend>
        <SaveError error={error} />
        <div className="form-row"><Field label={tx('rights.person.first')} name="newFirst" autoFocus /><Field label={tx('rights.person.last')} name="newLast" error={error?.fieldError('lastName')} /></div>
        <Field label={tx('rights.person.street')} name="newStreet" />
        <div className="form-row"><Field label={tx('rights.person.postal')} name="newPostal" inputMode="numeric" error={error?.fieldError('postalCode')} /><Field label={tx('rights.person.city')} name="newCity" /></div>
        <div className="actions-row"><button type="button" className="btn" disabled={busy} onClick={create}>{tx('rights.person.create')}</button><button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>{tx('rights.person.search')}</button></div>
      </fieldset>
    );
  }
  return (
    <div className="person-pick">
      <Field label={label} hint={hint ?? tx('rights.person.hint')} type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
      {term.length > 1 && hits.data && (
        <ul className="pick-list" aria-label={tx('rights.person.found')}>
          {hits.data.items.map((p) => (
            <li key={p.id}><button type="button" onClick={() => onChange({ id: p.id, name: p.name })}><b>{p.name}</b>{p.city && <span>{[p.street, p.city].filter(Boolean).join(', ')}</span>}</button></li>
          ))}
        </ul>
      )}
      <p aria-live="polite" className="hint">{hits.isError ? tx('rights.loadFailed') : hits.data && !hits.data.items.length ? tx('rights.person.none') : ''}</p>
      {mayCreate && <button type="button" className="linklike" onClick={() => setAdding(true)}>{tx('rights.person.new')}</button>}
    </div>
  );
}
