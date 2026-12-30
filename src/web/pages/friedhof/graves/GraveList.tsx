import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { Cemetery, GraveRow } from '../../../../shared/friedhof/graves.ts';
import { GRAVE_STATES } from '../../../../shared/friedhof/status.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { GraveTable } from '../shared/GraveTable.tsx';
import { SectionKey } from '../shared/Section.tsx';
import { Waiting } from './form.tsx';
import './graves.css';

/** /graeber: every grave on one time axis, found by number or name, filtered by its computed state. */
export function GraveList({ me }: { me: Me }) {
  const tx = useText();
  const f = useFormat();
  useTitle(tx('graves.title'));
  const [params, setParams] = useSearchParams();
  const [q, state, cemeteryId] = ['q', 'stand', 'friedhof'].map((k) => params.get(k) ?? '') as [string, string, string];
  // The input keeps its own text while someone types; a new key empties it.
  const [reset, setReset] = useState(0);
  const set = (k: string, v: string) => {
    // From the address, not from the last render: two quick changes would otherwise undo each other.
    const p = new URLSearchParams(window.location.search);
    if (v) p.set(k, v); else p.delete(k);
    setParams(p, { replace: true });
  };
  const list = useInfiniteQuery({
    queryKey: ['graves', 'list', q, state, cemeteryId],
    queryFn: ({ pageParam }) => api<{ items: GraveRow[]; nextCursor: string | null; total: number }>(`/graves?${new URLSearchParams({ limit: '50', ...(q && { q }), ...(state && { state }), ...(cemeteryId && { cemeteryId }), ...(pageParam && { cursor: pageParam }) })}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const cemeteries = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries') }).data ?? [];
  const mayWrite = me.permissions.graves === 'write';
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const filtered = !!(q || state || cemeteryId);

  return (
    <div className="page">
      <PageHead title={tx('graves.title')} intro={list.data && total > 0 ? tx(total === 1 ? 'graves.list.one' : 'graves.list.count', { count: f.num(total) }) : undefined}
        actions={mayWrite && <><Link className="btn btn-primary" to="/graeber/neu">{tx('graves.list.card')}</Link><Link className="btn" to="/einlesen">{tx('graves.list.import')}</Link><Link className="btn" to="/friedhoefe">{tx('graves.list.cemeteries')}</Link></>} />
      <div className="toolbar grave-filter">
        <label className="search">
          <Search size={18} aria-hidden />
          <span className="sr-only">{tx('shell.search')}</span>
          <input key={reset} className="input" type="search" placeholder={tx((me.permissions.persons ?? 'none') === 'none' ? 'graves.list.search' : 'graves.list.searchPeople')} defaultValue={q} onChange={(e) => set('q', e.target.value.trim())} />
        </label>
        <select className="select" aria-label={tx('fh.state')} value={state} onChange={(e) => set('stand', e.target.value)}>
          <option value="">{tx('graves.list.allStates')}</option>
          {GRAVE_STATES.map((s) => <option key={s} value={s}>{tx(`graves.state.${s}`)}</option>)}
        </select>
        {cemeteries.length > 1 && (
          <select className="select" aria-label={tx('graves.card.cemetery')} value={cemeteryId} onChange={(e) => set('friedhof', e.target.value)}>
            <option value="">{tx('graves.list.allCemeteries')}</option>
            {cemeteries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>
      {!list.data ? <Waiting q={list} /> : rows.length ? (
        <>
          <SectionKey />
          <GraveTable rows={rows} label={tx('graves.title')} />
          {list.hasNextPage && <p className="overview-more"><button className="btn" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{tx('graves.list.more')}</button></p>}
        </>
      ) : filtered ? (
        <div className="empty-state"><h3>{tx('graves.list.nothing')}</h3><p>{tx('graves.list.nothingHint')}</p><button className="btn" onClick={() => { setParams({}, { replace: true }); setReset(reset + 1); }}>{tx('graves.list.reset')}</button></div>
      ) : (
        <div className="empty-state"><h3>{tx('graves.list.empty')}</h3><p>{tx(mayWrite ? 'graves.list.emptyHint' : 'graves.list.emptyRead')}</p></div>
      )}
    </div>
  );
}
