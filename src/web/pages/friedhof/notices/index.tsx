import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { Claim, NoticeDetail, NoticeRow } from '../../../../shared/friedhof/notices.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { Choice } from '../shared/Parts.tsx';
import { Draft, NewNotice } from './Draft.tsx';
import { Issued } from './Issued.tsx';
import { LoadError, NoticeState } from './parts.tsx';
import './notices.css';

const FILTERS = { all: '', drafts: '&status=draft', unpaid: '&unpaid=true' } as const;
type Filter = keyof typeof FILTERS;
const FIRST = 5;

/** /bescheide: first the claims that are on no notice yet, then every notice. */
export function NoticeList({ me }: { me: Me }) {
  const tx = useText();
  useTitle(tx('fees.notices.title'));
  return (
    <div className="page">
      <PageHead title={tx('fees.notices.title')} intro={tx('fees.notices.intro')} />
      <OpenClaims mayWrite={me.permissions.fees === 'write'} />
      <Notices />
    </div>
  );
}

function OpenClaims({ mayWrite }: { mayWrite: boolean }) {
  const tx = useText();
  const f = useFormat();
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ['fees', 'open'], queryFn: () => api<Claim[]>('/fee-lines?open=true') });
  // The server sorts by the day a claim arose, so the oldest grave comes first.
  const graves = [...Map.groupBy(q.data ?? [], (l) => l.grave.id).values()];
  return (
    <section className="fee-claims" aria-labelledby="fee-open">
      <h2 id="fee-open" style={{ marginBottom: 'var(--s-4)' }}>{tx('fees.claims.title')}</h2>
      {q.isError && <LoadError error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending && <div className="skeleton" style={{ width: 280 }} />}
      {q.data && !graves.length && <p className="muted">{tx('fees.claims.none')}</p>}
      {graves.length > 0 && (
        <ul className="urgent">
          {(all ? graves : graves.slice(0, FIRST)).map((lines, i) => {
            const { grave } = lines[0]!;
            const priced = lines.filter((l) => l.amountCents !== null);
            const last = lines.map((l) => l.lastDayToAssess).filter((d) => d !== null).sort()[0];
            return (
              <li key={grave.id}>
                <Link className="nr" to={`/graeber/${grave.id}`}>{grave.number}</Link>
                <div className="what">
                  <h3>{priced.length ? tx('fees.claims.due', { amount: f.money(priced.reduce((sum, l) => sum + l.amountCents!, 0)) }) : tx('rights.d.fee')}</h3>
                  {lines.map((l) => <p key={l.id}>{l.amountCents === null ? tx('fees.claims.unpricedLine', { text: tx(`fees.purpose.${l.purpose!}`), day: f.day(l.aroseOn) }) : tx('fees.claims.line', { text: l.text, day: f.day(l.aroseOn) })}</p>)}
                  {last && <p>{tx('fees.claims.lastDay', { day: f.day(last) })}</p>}
                </div>
                {mayWrite && (priced.length ? <Link className={`btn${i === 0 ? ' btn-primary' : ''}`} to={`/bescheide/neu?grab=${grave.id}`} aria-label={tx('fees.claims.draftFor', { grave: grave.number })}>{tx('fees.claims.draft')}</Link> : <Link className="btn" to={`/graeber/${grave.id}`}>{tx('fees.claims.openGrave', { grave: grave.number })}</Link>)}
              </li>
            );
          })}
        </ul>
      )}
      {!all && graves.length > FIRST && <button type="button" className="btn" style={{ marginTop: 'var(--s-4)' }} onClick={() => setAll(true)}>{tx('fees.claims.all', { count: graves.length })}</button>}
    </section>
  );
}

function Notices() {
  const tx = useText();
  const [filter, setFilter] = useState<Filter>('all');
  const q = useInfiniteQuery({
    queryKey: ['fees', 'notices', filter], initialPageParam: '', getNextPageParam: (p: { nextCursor: string | null }) => p.nextCursor,
    queryFn: ({ pageParam }) => api<{ items: NoticeRow[]; nextCursor: string | null }>(`/fee-notices?limit=50${FILTERS[filter]}${pageParam && `&cursor=${pageParam}`}`),
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section className="section" aria-labelledby="fee-all">
      <h2 id="fee-all">{tx('fees.list.title')}</h2>
      <div style={{ marginBottom: 'var(--s-5)' }}><Choice legend={tx('fees.list.show')} options={(['all', 'drafts', 'unpaid'] as const).map((value) => ({ value, label: tx(`fees.list.${value}`) }))} value={filter} onChange={setFilter} /></div>
      {q.isError && <LoadError error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending && <div className="skeleton" style={{ width: 280 }} />}
      {q.data && (rows.length ? <NoticeTable rows={rows} label={tx('fees.list.title')} /> : <p className="muted">{tx('fees.list.empty')}</p>)}
      {q.hasNextPage && <button type="button" className="btn" style={{ marginTop: 'var(--s-4)' }} disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{tx('fees.list.more')}</button>}
    </section>
  );
}

function NoticeTable({ rows, label }: { rows: NoticeRow[]; label: string }) {
  const tx = useText();
  const f = useFormat();
  return (
    <div className="table-wrap">
      <table className="table fee-table" aria-label={label}>
        <thead><tr><th scope="col">{tx('fees.list.number')}</th><th scope="col" className="hide-sm">{tx('fees.list.debtor')}</th><th scope="col">{tx('fh.state')}</th><th scope="col" className="hide-sm">{tx('fees.list.due')}</th><th scope="col" className="num hide-sm">{tx('fees.list.total')}</th><th scope="col" className="num">{tx('fees.list.left')}</th></tr></thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id}>
              <td><Link className="name" to={`/bescheide/${n.id}`}>{n.number ?? tx('fees.status.draft')}</Link><small>{tx('fh.grave')} {n.grave.number}</small></td>
              <td className="hide-sm">{n.debtor?.name ?? tx('fees.debtor.hidden')}</td>
              <td><NoticeState n={n} /></td>
              <td className="hide-sm">{n.dueOn ? f.day(n.dueOn) : '–'}</td>
              <td className="num hide-sm">{f.money(n.totalCents)}</td>
              <td className="num">{n.status === 'issued' ? f.money(Math.max(0, n.totalCents - n.paidCents)) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** /bescheide/:id: the draft or the issued notice; /bescheide/neu?grab= starts one. */
export function NoticePage({ me }: { me: Me }) {
  const { id } = useParams();
  return id === 'neu' ? <NewNotice /> : <OneNotice key={id} me={me} id={id!} />;
}

function OneNotice({ me, id }: { me: Me; id: string }) {
  const tx = useText();
  useTitle(tx('fees.notice.title'));
  const q = useQuery({ queryKey: ['fees', 'notice', id], queryFn: () => api<NoticeDetail>(`/fee-notices/${id}`), retry: false });
  if (q.data) return q.data.status === 'draft' ? <Draft me={me} n={q.data} /> : <Issued me={me} n={q.data} />;
  return (
    <div className="page">
      <PageHead title={tx('fees.notice.title')} actions={<Link className="btn" to="/bescheide">{tx('fees.new.back')}</Link>} />
      {q.isError ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : <div className="skeleton" style={{ width: 280 }} />}
    </div>
  );
}
