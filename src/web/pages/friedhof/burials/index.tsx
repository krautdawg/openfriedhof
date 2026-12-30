import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Plus, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { z } from 'zod';
import type { Me } from '../../../../shared/auth.ts';
import type { Burial, burialList, BurialRow } from '../../../../shared/friedhof/burials.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useRestWord } from '../shared/Status.tsx';
import './burials.css';
import { Draft } from './Draft.tsx';
import { Entry } from './Entry.tsx';
import { burialKey, GraveFinder, mayWrite, words } from './parts.tsx';

type Page = z.infer<typeof burialList>;

/** Drafts and entries as rows; on a phone each row is a block. */
function Rows({ rows, drafts, label }: { rows: BurialRow[]; drafts?: boolean; label: string }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  return (
    <table className="stack burials" aria-label={label}>
      <thead><tr><th scope="col">{tx('burials.col.name')}</th><th scope="col">{tx('burials.col.grave')}</th><th scope="col">{tx(drafts ? 'burials.col.planned' : 'burials.col.day')}</th>{!drafts && <><th scope="col">{tx('burials.col.rest', { rest })}</th><th scope="col">{tx('burials.col.no')}</th></>}</tr></thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.id}>
            <th scope="row"><Link to={`/beisetzungen/${b.id}${drafts ? `?schritt=${b.grave && b.placeNo ? (b.kind && b.buriedOn ? 3 : 2) : 1}` : ''}`}>{b.name ?? tx(drafts ? 'burials.noName' : 'burials.restrictedName')}</Link><small>{[b.kind && tx(`fh.kind.${b.kind}`), b.removedOn && tx('burials.moved')].filter(Boolean).join(', ')}{b.viaAgent && drafts && <Bot size={18} role="img" aria-label={tx('burials.viaAgent')} />}</small></th>
            <td>{b.grave?.number}{b.placeNo && <small>{tx('burials.place', { no: b.placeNo })}</small>}</td>
            <td><span className="only-sm">{tx(drafts ? 'burials.col.planned' : 'burials.col.day')}: </span>{b.buriedOn ? f.day(b.buriedOn) : (b.buriedText ?? tx(drafts ? 'burials.noDay' : 'burials.unknown'))}</td>
            {!drafts && <><td><span className="only-sm">{tx('burials.col.rest', { rest })}: </span>{b.restUntil ? f.day(b.restUntil) : tx('burials.unknown')}</td><td>{b.registerNo && <><span className="only-sm">{tx('burials.col.no')} </span>{b.registerNo}</>}</td></>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** /beisetzungen: what is being prepared, then the register. */
export function BurialList({ me }: { me: Me }) {
  const tx = useText();
  useTitle(tx('burials.title'));
  const [q, setQ] = useState('');
  const drafts = useQuery({ queryKey: ['burials', 'draft'], queryFn: () => api<Page>('/burials?status=draft&limit=200') });
  const entries = useInfiniteQuery({
    queryKey: ['burials', 'registered', q.trim()], initialPageParam: '', getNextPageParam: (last: Page) => last.nextCursor ?? undefined, placeholderData: (before) => before,
    queryFn: ({ pageParam }) => api<Page>(`/burials?${new URLSearchParams({ status: 'registered', limit: '50', ...(q.trim() && { q: q.trim() }), ...(pageParam && { cursor: pageParam }) })}`),
  });
  const rows = entries.data?.pages.flatMap((p) => p.items) ?? [];
  const write = mayWrite(me);
  return (
    <div className="page burial">
      <PageHead title={tx('burials.title')} intro={tx('burials.list.intro')} actions={<>{write && <Link className="btn" to="/register"><Printer size={20} aria-hidden />{tx('burials.toRegister')}</Link>}{write && <Link className="btn btn-primary" to="/beisetzungen/neu"><Plus size={20} aria-hidden />{tx('burials.new')}</Link>}</>} />
      {(drafts.isError || entries.isError) && <p className="alert alert-error" role="alert">{tx('burials.loadError')} <button type="button" className="linklike" onClick={() => { void drafts.refetch(); void entries.refetch(); }}>{tx('burials.retry')}</button></p>}
      <section className="section" aria-label={tx('burials.drafts')}>
        <h2>{tx('burials.drafts')}</h2>
        {drafts.data && (drafts.data.items.length ? <Rows rows={drafts.data.items} drafts label={tx('burials.drafts')} /> : <p className="lead-in">{tx('burials.drafts.none')}</p>)}
      </section>
      <section className="section" aria-label={tx('burials.registered')}>
        <div className="section-head"><h2>{tx('burials.registered')}</h2><input className="input search-box" type="search" aria-label={tx('burials.search')} placeholder={tx('burials.search')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {entries.data ? (rows.length ? <Rows rows={rows} label={tx('burials.registered')} /> : <p className="lead-in" role="status">{tx(q.trim() ? 'burials.noHit' : 'burials.none')}</p>) : !entries.isError && <div className="skeleton" style={{ width: '60%' }} />}
        {entries.hasNextPage && <div className="actions-row"><button type="button" className="btn" disabled={entries.isFetchingNextPage} onClick={() => void entries.fetchNextPage()}>{tx('burials.more')}</button></div>}
      </section>
    </div>
  );
}

/** A draft begins with a grave; from the grave page the same call is made without asking again. */
export const startDraft = (grave: { id: string; cemeteryId: string }) => api<Burial>('/burials', { method: 'POST', body: { cemeteryId: grave.cemeteryId, graveId: grave.id, announcedOn: todayLocal() } });

function NewDraft() {
  const tx = useText();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  async function start(grave: { id: string; cemeteryId: string }) {
    try {
      const b = await startDraft(grave);
      qc.setQueryData(burialKey(b.id), b);
      void qc.invalidateQueries({ queryKey: ['burials'] });
      await navigate(`/beisetzungen/${b.id}?schritt=1`, { replace: true });
    } catch (err) {
      setError(words(err));
    }
  }
  return (
    <div className="page burial">
      <PageHead title={tx('burials.head.1')} intro={tx('burials.new.intro')} />
      <GraveFinder onPick={(g) => void start(g)} />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
    </div>
  );
}

/** /beisetzungen/:id, and /beisetzungen/neu for a new one. */
export function BurialPage({ me }: { me: Me }) {
  const tx = useText();
  const { id = '' } = useParams();
  const isNew = id === 'neu';
  const { data: b, error, refetch } = useQuery({ queryKey: burialKey(id), queryFn: () => api<Burial>(`/burials/${id}`), enabled: !isNew, retry: false, refetchOnWindowFocus: false });
  useTitle(b?.name ?? tx(isNew ? 'burials.new' : 'burials.page.title'));
  if (isNew && mayWrite(me)) return <NewDraft />;
  if (error || isNew) {
    const gone = isNew || (error instanceof ApiError && [400, 404].includes(error.problem.status));
    return <div className="page"><PageHead title={tx(gone ? 'burials.notFound' : 'burials.loadError')} /><div className="actions-row">{!gone && <button type="button" className="btn" onClick={() => void refetch()}>{tx('burials.retry')}</button>}<Link className="btn" to="/beisetzungen">{tx('burials.toList')}</Link></div></div>;
  }
  if (!b) return <div className="page"><PageHead title={tx('burials.page.title')} /><div className="skeleton" style={{ width: '60%' }} /></div>;
  return b.status === 'draft' ? <Draft key={b.id} me={me} b={b} /> : <Entry key={b.id} me={me} b={b} />;
}
