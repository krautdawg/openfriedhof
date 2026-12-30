import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import { addDays } from '../../../../shared/dates.ts';
import { CHECK_DEADLINES, DEADLINE_KINDS, FEE_DEADLINES, type Deadline } from '../../../../shared/friedhof/deadlines.ts';
import type { Cemetery } from '../../../../shared/friedhof/graves.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { LoadFailed, Waiting } from '../rights/parts.tsx';
import { SectionKey } from '../shared/Section.tsx';
import { useRestWord } from '../shared/Status.tsx';
import { UrgentGraves } from './UrgentGraves.tsx';
import '../rights/rights.css';

const PAGE = 50;
const SPANS = [30, 90, 365] as const;

/** /fristen: everything that is due, computed by the server on every visit. Filters live in the address, so a link keeps them. */
export function Deadlines({ me }: { me: Me }) {
  const tx = useText();
  useTitle(tx('rights.deadlines.title'));
  const rest = useRestWord();
  const [params, setParams] = useSearchParams();
  const [shown, setShown] = useState(PAGE);
  const [kind, cemeteryId, span] = [params.get('art') ?? '', params.get('friedhof') ?? '', params.get('tage') ?? ''];
  const set = (key: string, value: string) => {
    setShown(PAGE);
    setParams((p) => { if (value) p.set(key, value); else p.delete(key); return p; }, { replace: true });
  };
  const query = new URLSearchParams({ ...(kind && { kind }), ...(cemeteryId && { cemeteryId }), ...(span && { until: addDays(todayLocal(), Number(span)) }) }).toString();
  // The unfiltered list shares its cache with the overview.
  const q = useQuery({ queryKey: query ? ['deadlines', query] : ['deadlines'], queryFn: () => api<{ items: Deadline[] }>(`/deadlines${query && `?${query}`}`), retry: false });
  const cemeteries = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries'), retry: false }).data ?? [];
  const sees = (module: string) => (me.permissions[module] ?? 'none') !== 'none';
  const kinds = DEADLINE_KINDS.filter((k) => (sees('fees') || !FEE_DEADLINES.includes(k)) && (sees('checks') || !CHECK_DEADLINES.includes(k)));
  const items = q.data?.items ?? [];
  const n = items.length;

  return (
    <div className="page">
      <PageHead title={tx('rights.deadlines.title')} intro={tx('rights.deadlines.intro')} />
      <div className="deadline-filters">
        <Select label={tx('rights.filter.kind')} value={kind} onChange={(v) => set('art', v)} options={[['', tx('rights.filter.kind.all')], ...kinds.map((k) => [k, tx(`rights.filter.${k}`, { rest })] as const)]} />
        {cemeteries.length > 1 && <Select label={tx('rights.filter.cemetery')} value={cemeteryId} onChange={(v) => set('friedhof', v)} options={[['', tx('rights.filter.cemetery.all')], ...cemeteries.map((c) => [c.id, c.name] as const)]} />}
        <Select label={tx('rights.filter.until')} value={span} onChange={(v) => set('tage', v)} options={[['', tx('rights.filter.until.all')], ...SPANS.map((d) => [String(d), tx('rights.filter.until.days', { days: d })] as const)]} />
      </div>
      {q.isError ? <LoadFailed again={() => void q.refetch()} /> : !q.data ? <Waiting /> : (
        <section aria-labelledby="due">
          <div className="section-line"><h2 id="due" aria-live="polite">{tx(n === 0 ? 'rights.count.none' : n === 1 ? 'rights.count.one' : 'rights.count.many', { count: n })}</h2>{n > 0 && <SectionKey />}</div>
          {n === 0 ? <p className="waiting-empty">{tx(query ? 'rights.empty.filtered' : 'rights.empty')}</p> : <UrgentGraves items={items.slice(0, shown)} />}
          {n > shown && <div className="actions-row"><button type="button" className="btn" onClick={() => setShown(shown + PAGE)}>{tx('rights.more', { count: Math.min(PAGE, n - shown) })}</button></div>}
        </section>
      )}
    </div>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[] }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>
    </div>
  );
}
