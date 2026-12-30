import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, CircleDashed, Clock, TriangleAlert } from 'lucide-react';
import type { FeeLine, NoticeRow } from '../../../../shared/friedhof/notices.ts';
import { displayName, type Person } from '../../../../shared/persons.ts';
import { Field } from '../../../components/Field.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError, own } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';

/** What the pages for notices, tariffs and texts share. */

/** Runs a write: busy while it runs, the server's words when it fails, and every fee view fresh afterwards, also after a failure. */
export function useWrite() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError({ type: 'client', title: own('shell.failed'), status: 0 }));
      return false;
    } finally {
      setBusy(false);
      for (const queryKey of [['fees'], ['deadlines'], ['overview-counts']]) void qc.invalidateQueries({ queryKey });
    }
  };
  return { busy, error, run };
}
/** The answer of the server; `fields` are shown at their inputs already. */
export function ErrorBox({ error, fields = [] }: { error: ApiError | null | undefined; fields?: string[] }) {
  if (!error) return null;
  const rest = error.problem.errors?.filter((e) => !fields.includes(e.field)) ?? [];
  if (error.problem.errors?.length && !rest.length) return null;
  return <div className="alert alert-error" role="alert">{error.problem.title} {rest.length ? rest.map((e) => e.message).join(' ') : error.problem.detail}</div>;
}
/** A list or page that did not load: what is the case, one action. */
export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const tx = useText();
  return <div className="alert alert-error" role="alert"><p>{tx('fees.loadFailed')} {error instanceof ApiError ? error.message : ''}</p><button type="button" className="btn" style={{ marginTop: 'var(--s-3)' }} onClick={onRetry}>{tx('fees.retry')}</button></div>;
}

/** "15 Jahre × 2 Stellen × 30,00 € je Stelle und Jahr"; a flat price says only "150,00 € einmal". */
export function useFormula() {
  const tx = useText();
  const f = useFormat();
  const n = (key: 'fees.years' | 'fees.months' | 'fh.places', count: number) => tx(`${key}.${count === 1 ? 'one' : 'many'}`, { count });
  return (l: Pick<FeeLine, 'places' | 'months' | 'steps'> & { unitCents: number | null }) => {
    const unit = l.steps[0]?.unit ?? 'once';
    const years = Math.floor(l.months / 12);
    const time = [years && n('fees.years', years), l.months % 12 && n('fees.months', l.months % 12)].filter(Boolean).join(', ');
    return [unit === 'year' || unit === 'place_year' ? time : '', unit === 'place' || unit === 'place_year' ? n('fh.places', l.places) : '', `${f.money(l.unitCents ?? 0)} ${tx(`fees.unit.${unit}`)}`].filter(Boolean).join(' × ');
  };
}

/** The state of a notice as icon plus word. */
export function NoticeState({ n }: { n: NoticeRow }) {
  const tx = useText();
  const [state, Icon] = n.status === 'draft' ? [n.viaAgent ? 'agent' : 'draft', CircleDashed] as const
    : n.status === 'cancelled' ? ['cancelled', Ban] as const
      : n.paidCents >= n.totalCents ? ['paid', Check] as const
        : n.dueOn! < todayLocal() ? ['overdue', TriangleAlert] as const : ['open', Clock] as const;
  return <span className={`state${state === 'overdue' ? ' state--expired' : ''}`}><Icon size={22} aria-hidden />{tx(`fees.status.${state}`)}</span>;
}

export interface Payer { id: string; name: string }
/** Chooses who has to pay: a search by name, the results as radio buttons. */
export function PersonPick({ value, onPick }: { value: Payer | null; onPick: (p: Payer) => void }) {
  const tx = useText();
  const [q, setQ] = useState('');
  const term = q.trim();
  const found = useQuery({ queryKey: ['persons', 'payer', term], queryFn: () => api<{ items: Person[] }>(`/persons?status=active&limit=8&q=${encodeURIComponent(term)}`), enabled: term.length > 1 });
  return (
    <div className="form">
      <Field label={tx('fees.debtor.search')} hint={tx('fees.debtor.hint')} type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
      <div aria-live="polite">
        {found.isError && <LoadError error={found.error} onRetry={() => void found.refetch()} />}
        {found.data && (found.data.items.length ? (
          <fieldset className="plain-set">
            <legend className="sr-only">{tx('fees.debtor.found')}</legend>
            {found.data.items.map((p) => {
              const name = displayName(p);
              return <label key={p.id} className="check fee-pick"><input type="radio" name="payer" checked={value?.id === p.id} onChange={() => onPick({ id: p.id, name })} /><span><b>{name}</b>{p.city && <small>{[p.street, p.city].filter(Boolean).join(', ')}</small>}</span></label>;
            })}
          </fieldset>
        ) : <p className="muted">{tx('fees.debtor.none')}</p>)}
      </div>
    </div>
  );
}

/** A labelled select in the shape of Field. */
export function Select({ id, label, hint, children, ...rest }: { id: string; label: string; hint?: ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" aria-describedby={hint ? `${id}-hint` : undefined} {...rest}>{children}</select>
      {hint && <span id={`${id}-hint`} className="hint">{hint}</span>}
    </div>
  );
}
