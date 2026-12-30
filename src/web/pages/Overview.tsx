import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { OVERVIEW_SECTIONS, type Me, type OverviewCounts, type OverviewSection } from '../../shared/auth.ts';
import { PageHead } from '../components/PageHead.tsx';
import { RemindLater } from '../components/SecondFactor.tsx';
import { api } from '../lib/api.ts';
import { useTitle } from '../lib/useTitle.ts';
import { useFormat } from '../lib/format.ts';
import { useText, useUiLang } from '../lang/index.ts';
import { waitingRows } from '../lib/waiting.ts';
import type { Deadline } from '../../shared/friedhof/deadlines.ts';
import type { GraveRow } from '../../shared/friedhof/graves.ts';
import type { Task } from '../../shared/tasks.ts';
import { UrgentGraves } from './friedhof/deadlines/UrgentGraves.tsx';
import { GraveTable } from './friedhof/shared/GraveTable.tsx';
import { SectionKey } from './friedhof/shared/Section.tsx';
import { TaskRow } from './Tasks.tsx';

const HEAD = 3;
const GRAVES = 50;

export function Overview({ me }: { me: Me }) {
  const tx = useText();
  const { lang } = useUiLang();
  const fmt = useFormat();
  useTitle(tx('overview.title'));
  const mayGraves = (me.permissions.graves ?? 'none') !== 'none';
  const { data: counts } = useQuery({ queryKey: ['overview-counts'], queryFn: () => api<OverviewCounts>('/overview/counts') });
  const deadlines = useQuery({ queryKey: ['deadlines'], queryFn: () => api<{ items: Deadline[] }>('/deadlines'), enabled: mayGraves });
  const rows = waitingRows(counts, lang);
  const [arranging, setArranging] = useState(false);
  const hidden = me.overviewLayout.hidden;
  const due = counts?.deadlines ?? 0;

  const sections: Record<OverviewSection, React.ReactNode> = {
    steps: (
      <section aria-labelledby="now">
        <h2 id="now" className="sr-only">{tx('overview.section.steps')}</h2>
        {deadlines.error && <LoadFailed again={() => void deadlines.refetch()} />}
        {!!deadlines.data?.items.length && (
          <>
            <UrgentGraves items={deadlines.data.items.slice(0, HEAD)} />
            {deadlines.data.items.length > HEAD && <p className="overview-more"><Link to="/fristen">{tx('overview.allDeadlines', { count: deadlines.data.items.length })}</Link></p>}
          </>
        )}
        {rows.length > 0 && (
          <ol className="waiting" aria-labelledby="now">
            {rows.map((r) => (
              <li key={r.key}>
                <span className="what">{r.what}</span>
                <span className="why">{r.why}</span>
                <Link className="btn" to={r.to} aria-label={`${r.action}: ${r.what}`}><span>{r.action}</span><ChevronRight size={18} aria-hidden /></Link>
                {r.later && <RemindLater />}
              </li>
            ))}
          </ol>
        )}
        {counts && due === 0 && rows.length === 0 && <p className="waiting-empty">{tx('overview.empty')}</p>}
      </section>
    ),
    tasks: <MyTasks meId={me.id} />,
    graves: mayGraves && <AllGraves mayWrite={me.permissions.graves === 'write'} />,
  };
  const order = arrange(me.overviewLayout).filter((k) => !hidden.includes(k));
  const title = !counts ? tx('overview.title') : due === 1 ? tx('overview.head.one') : due > 1 ? tx('overview.head.many', { count: due }) : tx(rows.length ? 'overview.head.open' : 'overview.head.none');

  return (
    <div className="page">
      <PageHead title={title} intro={fmt.date(new Date().toISOString(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} actions={<button className="btn btn-ghost" aria-expanded={arranging} onClick={() => setArranging(!arranging)}>{tx('overview.arrange')}</button>} />
      {arranging && <ArrangeOverview layout={me.overviewLayout} onDone={() => setArranging(false)} />}
      <div className="overview">{order.map((k) => <Fragment key={k}>{sections[k]}</Fragment>)}</div>
    </div>
  );
}

function LoadFailed({ again }: { again: () => void }) {
  const tx = useText();
  return <div className="alert alert-error load-failed" role="alert">{tx('overview.loadFailed')} <button type="button" className="linklike" onClick={again}>{tx('overview.retry')}</button></div>;
}

/** Every grave on one time axis; a long list ends after the first fifty with a way to the rest. */
function AllGraves({ mayWrite }: { mayWrite: boolean }) {
  const tx = useText();
  const q = useQuery({ queryKey: ['graves', 'overview'], queryFn: () => api<{ items: GraveRow[]; total: number }>(`/graves?limit=${GRAVES}`) });
  if (!q.data && !q.error) return null;
  return (
    <section aria-labelledby="all-graves">
      <div className="section-line"><h2 id="all-graves">{tx('overview.section.graves')}</h2>{!!q.data?.items.length && <SectionKey />}</div>
      {!q.data ? <LoadFailed again={() => void q.refetch()} /> : q.data.items.length === 0 ? (
        <>
          <p className="waiting-empty">{tx('overview.graves.empty')}</p>
          {mayWrite && <div className="actions-row"><Link className="btn" to="/einlesen">{tx('overview.graves.import')}</Link><Link className="btn" to="/graeber/neu">{tx('overview.graves.card')}</Link></div>}
        </>
      ) : <GraveTable rows={q.data.items} label={tx('overview.section.graves')} />}
      {q.data && q.data.total > q.data.items.length && <p className="overview-more"><Link to="/graeber">{tx('overview.allGraves', { count: q.data.total })}</Link></p>}
    </section>
  );
}

/** The saved order, with sections not yet in it (new ones) at their default place at the end. */
function arrange(layout: { order: string[] }): OverviewSection[] {
  const all = Object.keys(OVERVIEW_SECTIONS) as OverviewSection[];
  return [...layout.order.filter((k): k is OverviewSection => all.includes(k as OverviewSection)), ...all.filter((k) => !layout.order.includes(k))];
}

/** Show, hide and move the overview's sections; saved per access right away. */
function ArrangeOverview({ layout, onDone }: { layout: { order: string[]; hidden: string[] }; onDone: () => void }) {
  const qc = useQueryClient();
  const tx = useText();
  const label = (k: OverviewSection) => tx(`overview.section.${k}`);
  const order = arrange(layout);
  // One save at a time, each from the layout the last one returned: quick clicks cannot undo each other.
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  async function save(next: { order: string[]; hidden: string[] }) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      qc.setQueryData(['me'], await api<Me>('/auth/me/overview', { method: 'PUT', body: next }));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const move = (i: number, d: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    void save({ order: next, hidden: layout.hidden });
  };
  return (
    <section className="section" aria-labelledby="arrange" style={{ marginBottom: 'var(--s-7)' }}>
      <h2 id="arrange">{tx('overview.arrange')}</h2>
      <ol className="arrange-list">
        {order.map((k, i) => (
          <li key={k}>
            <label className="check"><input type="checkbox" disabled={saving} checked={!layout.hidden.includes(k)} onChange={(e) => void save({ order, hidden: e.target.checked ? layout.hidden.filter((h) => h !== k) : [...layout.hidden, k] })} /> {label(k)}</label>
            <span className="actions-inline">
              <button className="btn btn-ghost" aria-label={tx('overview.moveUp', { name: label(k) })} disabled={saving || i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} aria-hidden /></button>
              <button className="btn btn-ghost" aria-label={tx('overview.moveDown', { name: label(k) })} disabled={saving || i === order.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} aria-hidden /></button>
            </span>
          </li>
        ))}
      </ol>
      <div className="actions-row"><button className="btn" onClick={onDone}>{tx('overview.done')}</button></div>
    </section>
  );
}

/** Open tasks assigned to me, soonest first; hidden when there are none. */
function MyTasks({ meId }: { meId: string }) {
  const qc = useQueryClient();
  const tx = useText();
  const { data } = useQuery({ queryKey: ['tasks', 'mine'], queryFn: () => api<Task[]>('/tasks?filter=mine') });
  if (!data?.length) return null;
  return (
    <section className="section" aria-labelledby="my-tasks">
      <h2 id="my-tasks">{tx('overview.section.tasks')}</h2>
      <ul className="task-list" aria-label={tx('overview.section.tasks')}>
        {data.slice(0, 5).map((t) => <TaskRow key={t.id} t={t} meId={meId} onChange={() => qc.invalidateQueries({ queryKey: ['tasks'] })} />)}
      </ul>
      <p className="meta" style={{ marginTop: 'var(--s-2)' }}><Link to="/aufgaben">{data.length > 5 ? tx('overview.allTasks', { count: data.length }) : tx('overview.toTasks')}</Link></p>
    </section>
  );
}
