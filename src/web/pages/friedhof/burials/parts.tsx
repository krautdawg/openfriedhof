import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import type { z } from 'zod';
import type { Me } from '../../../../shared/auth.ts';
import type { Burial, burialPatch } from '../../../../shared/friedhof/burials.ts';
import { PROOF_KINDS, SEXES, type PersonRef } from '../../../../shared/friedhof/common.ts';
import type { GraveDetail, GraveRow } from '../../../../shared/friedhof/graves.ts';
import type { Person } from '../../../../shared/persons.ts';
import { Field } from '../../../components/Field.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError } from '../../../lib/api.ts';
import { StateWord, useRestWord } from '../shared/Status.tsx';

export type Patch = z.input<typeof burialPatch>;
export type Fields = Record<string, string>;
export const words = (err: unknown) => (err instanceof ApiError ? [err.problem.title, err.problem.detail].filter(Boolean).join(' ') : String(err));
/** Messages by field, whether the server found them in a draft or in `changes` of a correction. */
export const fieldErrors = (err: unknown): Fields => (err instanceof ApiError ? Object.fromEntries((err.problem.errors ?? []).map((e) => [e.field.replace(/^changes\./, ''), e.message])) : {});
export const burialKey = (id: string) => ['burial', id];
export const mayWrite = (me: Me) => me.permissions.graves === 'write';

/** After a write the grave, its state, the lists and the deadlines are out of date too. */
export function useBurialWritten() {
  const qc = useQueryClient();
  return (b: Burial) => {
    qc.setQueryData(burialKey(b.id), b);
    for (const queryKey of [['burials'], ['graves'], ['deadlines'], ['fees'], ['overview-counts']]) void qc.invalidateQueries({ queryKey });
  };
}
/** Empty while the grave cannot be read: the drawing then shows the new burial alone. */
export const useGrave = (id: string | undefined) => useQuery({ queryKey: ['graves', id], queryFn: () => api<GraveDetail>(`/graves/${id}`), enabled: !!id, retry: false }).data;

/** "14 Jahre und 300 Tage" */
export function useSpan() {
  const tx = useText();
  const years = (n: number) => tx(n === 1 ? 'burials.years.one' : 'burials.years.many', { n });
  const days = (n: number) => tx(n === 1 ? 'burials.days.one' : 'burials.days.many', { n });
  return { years, span: (g: { years: number; days: number }) => (!g.years ? days(g.days) : !g.days ? years(g.years) : tx('burials.span', { years: years(g.years), days: days(g.days) })) };
}

/** The fields of a burial know their value and how to save it: a draft writes each at once, a correction collects them. */
export const BurialForm = createContext<{ b: Burial; save: (patch: Patch) => void; errors: Fields } | null>(null);
export const useBurialForm = () => useContext(BurialForm)!;

type TextName = 'lastName' | 'firstNames' | 'birthName' | 'birthDate' | 'birthText' | 'birthPlace' | 'diedOn' | 'diedText' | 'deathPlace' | 'lastAddress' | 'religion' | 'deathAt' | 'establishedAt' | 'crematedOn' | 'buriedOn' | 'buriedTime' | 'firstBuriedOn'
  | 'proofShownOn' | 'proofSeenBy' | 'registryOffice' | 'registryNumber' | 'announcedOn' | 'clientRelation' | 'holderConsentOn';
const localTime = (iso: string) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)).replace(' ', 'T');

export function In({ name, type = 'text', hint }: { name: TextName; type?: 'text' | 'date' | 'time' | 'datetime-local'; hint?: string }) {
  const tx = useText();
  const { b, save, errors } = useBurialForm();
  if (b.hidden.includes(name)) return null;
  const moment = type === 'datetime-local';
  const stored = b[name];
  const value = stored ? (moment ? localTime(stored) : stored) : '';
  const send = (v: string) => v !== value && save({ [name]: v ? (moment ? new Date(v).toISOString() : v) : null });
  return (
    <Field
      label={tx(`burials.f.${name}`)} type={type} hint={hint} error={errors[name]} defaultValue={value} autoComplete="off" onBlur={(e) => send(e.target.value.trim())}
      // A complete day answers at once; while someone types the year it is still year 0002.
      onChange={type === 'date' ? (e) => { if (Number(e.target.value.slice(0, 4)) >= 1900) send(e.target.value); } : undefined}
    />
  );
}

export function Pick({ name }: { name: 'sex' | 'proofKind' }) {
  const tx = useText();
  const id = useId();
  const { b, save } = useBurialForm();
  if (b.hidden.includes(name)) return null;
  const options = name === 'sex' ? SEXES.map((v) => [v, tx(`burials.v.sex.${v}`)]) : PROOF_KINDS.map((v) => [v, tx(`burials.v.proofKind.${v}`)]);
  return (
    <div className="field">
      <label htmlFor={id}>{tx(`burials.f.${name}`)}</label>
      <select id={id} className="select" value={b[name] ?? ''} onChange={(e) => save({ [name]: e.target.value || null })}>
        <option value="">{tx('burials.choose')}</option>
        {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    </div>
  );
}

/** Who was interred: the same fields in the draft and in a correction. */
export function PersonFields() {
  const tx = useText();
  const { b, save } = useBurialForm();
  return (
    <>
      <div className="form-row"><In name="lastName" /><In name="firstNames" /></div>
      <div className="form-row"><In name="birthName" /><Pick name="sex" /></div>
      <div className="form-row"><In name="birthDate" type="date" /><In name="birthPlace" /></div>
      <div className="form-row"><In name="diedOn" type="date" /><In name="deathPlace" /></div>
      <div className="form-row"><In name="birthText" hint={tx('burials.hint.inexact')} /><In name="diedText" hint={tx('burials.hint.inexact')} /></div>
      <div className="form-row"><In name="lastAddress" /><In name="religion" /></div>
      {!b.hidden.includes('infectious') && <label className="check"><input type="checkbox" checked={b.infectious ?? false} onChange={(e) => save({ infectious: e.target.checked })} /> {tx('burials.f.infectious')}</label>}
    </>
  );
}
export const TimeFields = () => {
  const tx = useText();
  const { b } = useBurialForm();
  return b.kind === 'urn' ? <div className="form-row"><In name="crematedOn" type="date" /><In name="buriedTime" type="time" /></div> : (
    <>
      <div className="form-row"><In name="deathAt" type="datetime-local" hint={tx('burials.hint.deathAt')} /><In name="establishedAt" type="datetime-local" /></div>
      <div className="form-row"><In name="buriedTime" type="time" /></div>
    </>
  );
};
export const ProofFields = () => (
  <>
    <div className="form-row"><Pick name="proofKind" /><In name="proofShownOn" type="date" /></div>
    <div className="form-row"><In name="proofSeenBy" /><In name="registryOffice" /></div>
    <div className="form-row"><In name="registryNumber" /><In name="announcedOn" type="date" /></div>
  </>
);

/** Search field with up to eight hits below it. */
function Finder<T extends { id: string }>({ label, queryKey, url, row, none, failed, onPick, autoFocus }: { label: string; queryKey: string; url: (q: string) => string; row: (item: T) => ReactNode; none: string; failed: string; onPick: (item: T) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const hits = useQuery({ queryKey: [queryKey, 'find', url(q)], queryFn: () => api<{ items: T[] }>(url(q)), enabled: q.trim().length > 0, retry: false, placeholderData: (before) => before });
  return (
    <div className="finder">
      <Field label={label} type="search" value={q} autoComplete="off" autoFocus={autoFocus} onChange={(e) => setQ(e.target.value)} />
      <div aria-live="polite">
        {q.trim() && hits.isError && <p className="hint">{failed}</p>}
        {q.trim() && hits.data && !hits.data.items.length && <p className="hint">{none}</p>}
      </div>
      {!!q.trim() && !!hits.data?.items.length && <ul className="finder-hits">{hits.data.items.map((i) => <li key={i.id}><button type="button" onClick={() => onPick(i)}>{row(i)}</button></li>)}</ul>}
    </div>
  );
}

export function GraveFinder({ cemeteryId, onPick, label }: { /** Only graves of this cemetery. */ cemeteryId?: string; onPick: (g: GraveRow) => void; label?: string }) {
  const tx = useText();
  return (
    <Finder<GraveRow>
      label={label ?? tx('burials.grave.search')} queryKey="graves" url={(q) => `/graves?${new URLSearchParams({ q: q.trim(), limit: '8', ...(cemeteryId && { cemeteryId }) })}`} none={tx('burials.grave.none')} failed={tx('burials.grave.error')} onPick={onPick}
      row={(g) => <><b>{g.number}</b><span>{g.typeName}, {tx(g.places === 1 ? 'fh.places.one' : 'fh.places.many', { count: g.places })}{!cemeteryId && `, ${g.cemeteryName}`}</span><StateWord status={g.status} /></>}
    />
  );
}

const EMPTY = { firstName: '', lastName: '', street: '', postalCode: '', city: '' };
/** A person from the address book, or a new one on the spot. */
export function PersonPicker({ me, label, value, onPick }: { me: Me; label: string; value: PersonRef | null; onPick: (id: string | null) => void }) {
  const tx = useText();
  const [mode, setMode] = useState<'show' | 'find' | 'new'>('show');
  const [draft, setDraft] = useState(EMPTY);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const pick = (id: string | null) => { onPick(id); setMode('show'); setDraft(EMPTY); };
  if ((me.permissions.persons ?? 'none') === 'none') return <p className="hint">{tx('burials.person.hidden')}</p>;
  if (value && mode === 'show') {
    return (
      <div className="field picked">
        <span className="label">{label}</span>
        <div><b>{value.name}</b><button type="button" className="btn btn-ghost" aria-label={`${label}: ${tx('burials.person.change')}`} onClick={() => setMode('find')}>{tx('burials.person.change')}</button><button type="button" className="icon-btn" aria-label={`${label}: ${tx('burials.person.remove')}`} onClick={() => pick(null)}><X size={20} aria-hidden /></button></div>
      </div>
    );
  }
  async function create() {
    setBusy(true);
    try {
      const p = await api<Person>('/persons', { method: 'POST', body: Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.trim() || null])) });
      setError(undefined);
      pick(p.id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  if (mode === 'new') {
    const input = (key: keyof typeof EMPTY, text: string) => <Field label={text} value={draft[key]} autoComplete="off" error={fieldErrors(error)[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />;
    return (
      <fieldset className="inline-form plain-new">
        <legend>{label}: {tx('burials.person.new')}</legend>
        <div className="form-row">{input('firstName', tx('persons.firstName'))}{input('lastName', tx('persons.lastName'))}</div>
        {input('street', tx('persons.street'))}
        <div className="form-row">{input('postalCode', tx('persons.postalCode'))}{input('city', tx('persons.city'))}</div>
        {!!error && !Object.keys(fieldErrors(error)).length && <p className="alert alert-error" role="alert">{words(error)}</p>}
        <div className="actions-row"><button type="button" className="btn btn-primary" disabled={busy || !draft.lastName.trim()} onClick={() => void create()}>{tx('burials.person.create')}</button><button type="button" className="btn" onClick={() => setMode('show')}>{tx('shell.cancel')}</button></div>
      </fieldset>
    );
  }
  return (
    <div>
      <Finder<Person> label={label} queryKey="persons" url={(q) => `/persons?${new URLSearchParams({ q: q.trim(), limit: '8' })}`} none={tx('burials.person.none')} failed={tx('shell.api.noAnswer')} onPick={(p) => pick(p.id)} autoFocus={mode === 'find'} row={(p) => <><b>{p.name}</b><span>{[p.street, p.city].filter(Boolean).join(', ')}</span></>} />
      <div className="finding-do">
        {me.permissions.persons === 'write' && <button type="button" className="linklike" onClick={() => setMode('new')}>{tx('burials.person.new')}</button>}
        {mode === 'find' && <button type="button" className="linklike" onClick={() => setMode('show')}>{tx('shell.cancel')}</button>}
      </div>
    </div>
  );
}

/** Label of a field with the word of the statute filled in. */
export function useFieldLabel() {
  const tx = useText();
  const rest = useRestWord();
  return (name: string) => tx(`burials.f.${name}` as 'burials.f.lastName', { rest });
}
