import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CircleAlert, Info } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { Cemetery } from '../../../../shared/friedhof/graves.ts';
import type { ImportDetail, importRow, importRowList } from '../../../../shared/friedhof/imports.ts';
import { GRAVE_STATES } from '../../../../shared/friedhof/status.ts';
import type { z } from 'zod';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { listAxis } from '../shared/bars.ts';
import { Choice } from '../shared/Parts.tsx';
import { Section, SectionKey, StatusSection } from '../shared/Section.tsx';
import { StateWord, useProtectedUntil } from '../shared/Status.tsx';
import { Mapping } from './Mapping.tsx';
import { Failed, problemOf, useProblemText } from './parts.tsx';
import './import.css';

type Row = z.infer<typeof importRow>;
type Rows = z.infer<typeof importRowList>;
type Level = 'all' | 'error' | 'warning';

/** /einlesen/:id: what the list turns into, before and after it is taken over. */
export function ImportPage({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const tx = useText();
  const f = useFormat();
  const qc = useQueryClient();
  const run = useQuery({ queryKey: ['import', id], queryFn: () => api<ImportDetail>(`/imports/${id}`) });
  const cemeteries = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries') });
  const d = run.data;
  const title = tx(!d || d.status === 'preview' ? 'import.page.title' : `import.page.title.${d.status}`);
  useTitle(title);
  /** The answer of a write is the new state of the run; its rows are read again. */
  const changed = (next?: ImportDetail) => {
    if (next) qc.setQueryData(['import', id], next);
    else void qc.invalidateQueries({ queryKey: ['import', id] });
    void qc.invalidateQueries({ queryKey: ['import-rows', id] });
    // Taking over and taking back change every list of graves.
    for (const queryKey of [['imports'], ['graves'], ['cemeteries'], ['deadlines'], ['markers'], ['overview-counts']]) void qc.invalidateQueries({ queryKey });
  };
  const open = d?.status === 'preview' && me.permissions.graves === 'write';
  const cemetery = cemeteries.data?.find((c) => c.id === d?.cemeteryId);
  return (
    <div className="page imp">
      <Link className="imp-back" to="/einlesen"><ArrowLeft size={20} aria-hidden />{tx('import.back')}</Link>
      <PageHead title={title} intro={d && <>{tx('import.page.of', { file: d.fileName, cemetery: cemetery?.name ?? tx('import.cemetery'), layout: tx(`import.layout.${d.layout}`) })} {d.sheet && tx('import.page.sheet', { sheet: d.sheet })}</>} />
      {run.error && <Failed error={run.error} retry={() => void run.refetch()} />}
      {d && (
        <>
          {d.status === 'undone' && <p className="alert alert-strong">{tx('import.undone.text', { day: f.date(d.undoneAt!) })}</p>}
          {d.status === 'preview' && d.sameAs && <p className="alert alert-warn">{tx('import.same')} <Link to={`/einlesen/${d.sameAs}`}>{tx('import.same.link')}</Link></p>}
          {d.droppedColumns.length > 0 && <p className="alert alert-strong">{tx('import.dropped', { columns: d.droppedColumns.join(', ') })}</p>}
          {open && <Mapping key={JSON.stringify(d.mapping)} run={d} statuteId={cemetery?.statuteId} onDone={changed} />}
          <Result run={d} write={me.permissions.graves === 'write'} onDone={changed} />
          <RowList run={d} open={open} onDone={() => changed()} />
        </>
      )}
    </div>
  );
}

const COUNTS = ['graves', 'extended', 'burials', 'rights', 'skipped'] as const;

function Result({ run, write, onDone }: { run: ImportDetail; write: boolean; onDone: (d?: ImportDetail) => void }) {
  const tx = useText();
  const f = useFormat();
  const say = useProblemText();
  const states = GRAVE_STATES.filter((s) => run.counts[`state.${s}`]);
  return (
    <section aria-labelledby="imp-result" className="imp-result">
      <h2 id="imp-result">{tx(run.status === 'preview' ? 'import.result' : 'import.result.done')}</h2>
      <dl className="imp-counts">
        {COUNTS.filter((k) => k === 'graves' || run.counts[k]).map((k) => <div key={k}><dt>{tx(run.counts[k] === 1 ? `import.count.${k}.one` : `import.count.${k}`)}</dt><dd>{f.num(run.counts[k] ?? 0)}</dd></div>)}
      </dl>
      <div className="two">
        <div>
          <h3>{tx('import.found')}</h3>
          {run.problems.length ? (
            <ul className="rows">
              {run.problems.map((p) => (
                <li key={`${p.code} ${p.example}`} className={`imp-found ${p.level}`}>
                  {p.level === 'error' ? <CircleAlert size={22} aria-hidden /> : <Info size={22} aria-hidden />}
                  <span><b>{tx(`import.found.${p.level}`)}, {p.count === 1 ? tx('import.found.rows.one') : tx('import.found.rows.many', { count: f.num(p.count) })}</b>{say({ code: p.code, text: p.example })}</span>
                </li>
              ))}
            </ul>
          ) : <p className="muted">{tx('import.found.none')}</p>}
        </div>
        <div>
          {states.length > 0 && run.status !== 'undone' && (
            <>
              <h3>{tx('import.states')}</h3>
              <ul className="rows imp-states">{states.map((s) => <li key={s}><StateLabel state={s} /><b>{f.num(run.counts[`state.${s}`]!)}</b></li>)}</ul>
            </>
          )}
          {write && run.status === 'preview' && <Commit run={run} onDone={onDone} />}
          {run.status === 'committed' && <Committed run={run} write={write} onDone={onDone} />}
        </div>
      </div>
    </section>
  );
}

/** "endet" without a year: the count covers several. */
const StateLabel = ({ state }: { state: (typeof GRAVE_STATES)[number] }) => <StateWord status={{ state, over: null }} />;

function Commit({ run, onDone }: { run: ImportDetail; onDone: (d?: ImportDetail) => void }) {
  const tx = useText();
  const f = useFormat();
  const [skip, setSkip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const errors = run.counts.errors ?? 0;
  const graves = (run.counts.graves ?? 0) + (run.counts.extended ?? 0);
  if (!graves) return <p className="alert alert-strong imp-commit">{tx('import.commit.nothing')}</p>;
  const commit = async () => {
    setBusy(true);
    setError('');
    try {
      onDone(await api<ImportDetail>(`/imports/${run.id}/commit`, { method: 'POST', body: { expected: run.expected, skipErrors: skip } }));
    } catch (e) {
      setError(problemOf(e));
      // The register may have changed since the page was loaded: show what is true now.
      onDone();
    }
    setBusy(false);
  };
  return (
    <div className="imp-commit">
      {errors > 0 && <label className="check"><input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />{errors === 1 ? tx('import.commit.skip.one') : tx('import.commit.skip.many', { count: f.num(errors) })}</label>}
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy || (errors > 0 && !skip)} onClick={() => void commit()}>{busy ? tx('import.commit.busy') : graves === 1 ? tx('import.commit.one') : tx('import.commit.many', { count: f.num(graves) })}</button>
      <p className="hint">{tx('import.commit.hint')}</p>
    </div>
  );
}

function Committed({ run, write, onDone }: { run: ImportDetail; write: boolean; onDone: (d?: ImportDetail) => void }) {
  const tx = useText();
  const f = useFormat();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const undo = async () => {
    setBusy(true);
    setError('');
    try {
      const next = await api<ImportDetail>(`/imports/${run.id}/undo`, { method: 'POST' });
      setAsk(false);
      onDone(next);
    } catch (e) {
      setError(problemOf(e));
    }
    setBusy(false);
  };
  return (
    <div className="imp-commit">
      <p className="alert alert-ok" role="status">{tx('import.commit.done', { day: f.date(run.committedAt!) })}</p>
      <div className="actions-row"><Link className="btn btn-primary" to="/graeber">{tx('import.commit.open')}</Link>{write && <button className="btn" onClick={() => setAsk(true)}>{tx('import.undo')}</button>}</div>
      <Sheet title={tx('import.undo')} open={ask} onClose={() => setAsk(false)} footer={<><button className="btn" onClick={() => setAsk(false)}>{tx('shell.cancel')}</button><button className="btn btn-danger" disabled={busy} onClick={() => void undo()}>{tx(busy ? 'import.undo.busy' : 'import.undo.confirm')}</button></>}>
        <p>{tx('import.undo.text')}</p>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
      </Sheet>
    </div>
  );
}

/** Each row with the ground line it leads to, so a wrong date shows before it is in the register. */
function RowList({ run, open, onDone }: { run: ImportDetail; open: boolean; onDone: () => void }) {
  const tx = useText();
  const say = useProblemText();
  const until = useProtectedUntil();
  const [level, setLevel] = useState<Level>('all');
  const [edit, setEdit] = useState<Row | null>(null);
  const axis = listAxis(todayLocal());
  const rows = useInfiniteQuery({
    queryKey: ['import-rows', run.id, level], initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => api<Rows>(`/imports/${run.id}/rows?${new URLSearchParams({ ...(level !== 'all' && { level }), ...(pageParam && { cursor: String(pageParam) }) })}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const numbers = run.header.filter((h) => run.mapping.columns[h] === 'number');
  const list = rows.data?.pages.flatMap((p) => p.items) ?? [];
  /** Those who rest there, as the file writes them. */
  const names = (r: Row) => Object.values(Object.groupBy(run.header.filter((h) => /^burial\.\d\.(name|lastName|firstNames)$/.test(run.mapping.columns[h] ?? '')), (h) => run.mapping.columns[h]!.slice(0, 8)))
    .map((columns) => columns!.map((h) => r.cells[h]).filter(Boolean).join(', ')).filter(Boolean).join('; ');
  return (
    <section aria-labelledby="imp-rows">
      <h2 id="imp-rows">{tx('import.rows')}</h2>
      <div className="toolbar imp-filter">
        <Choice legend={tx('import.rows.filter')} value={level} onChange={setLevel} options={[{ value: 'all', label: tx('import.rows.all') }, { value: 'error', label: tx('import.rows.error') }, { value: 'warning', label: tx('import.rows.warning') }]} />
        <SectionKey />
      </div>
      {rows.error && <Failed error={rows.error} retry={() => void rows.refetch()} />}
      {rows.data && !list.length && <p className="muted">{tx('import.rows.none')}</p>}
      {list.length > 0 && (
        <>
          <div className="imp-axis" aria-hidden><div className="s-only-axis"><Section small years axis={axis} over={[]} under={[]} /></div></div>
          <ul className="imp-rows">
            {list.map((r) => {
              const number = numbers.map((h) => r.cells[h]).filter(Boolean).join('/') || tx('import.rows.noNumber');
              return (
                <li key={r.rowNo} className={r.skip ? 'skipped' : undefined}>
                  <div className="nr">{r.graveId ? <Link to={`/graeber/${r.graveId}`}>{number}</Link> : <b>{number}</b>}<small>{tx('import.rows.line', { n: r.rowNo })}{open && <button className="link-btn" aria-label={tx('import.rows.editLabel', { n: r.rowNo })} onClick={() => setEdit(r)}>{tx('import.rows.edit')}</button>}</small></div>
                  <div className="what">
                    {r.status && <StatusSection status={r.status} axis={axis} />}
                    {names(r) && <small>{names(r)}</small>}
                    {r.problems.length > 0 && <ul>{r.problems.map((p, i) => <li key={i} className={p.level}>{p.level === 'error' ? <CircleAlert size={18} aria-hidden /> : <Info size={18} aria-hidden />}<span><span className="sr-only">{tx(`import.found.${p.level}`)}: </span>{say(p)}</span></li>)}</ul>}
                  </div>
                  <div className="end">
                    {r.status ? <><StateWord status={r.status} /><small>{tx('fh.until')}: {until(r.status)}</small></> : <span className="muted">{tx(r.skip ? 'import.rows.skipped' : 'import.rows.notTaken')}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.hasNextPage && <button className="btn" disabled={rows.isFetchingNextPage} onClick={() => void rows.fetchNextPage()}>{tx('import.rows.more')}</button>}
        </>
      )}
      {edit && <EditRow key={edit.rowNo} run={run} row={edit} onClose={() => setEdit(null)} onDone={onDone} />}
    </section>
  );
}

function EditRow({ run, row, onClose, onDone }: { run: ImportDetail; row: Row; onClose: () => void; onDone: () => void }) {
  const tx = useText();
  const say = useProblemText();
  const columns = run.header.filter((h) => Object.hasOwn(run.mapping.columns, h));
  const [cells, setCells] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState(row.skip);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    try {
      await api(`/imports/${run.id}/rows/${row.rowNo}`, { method: 'PATCH', body: { skip, cells } });
      onDone();
      onClose();
    } catch (e) {
      setError(problemOf(e));
      setBusy(false);
    }
  };
  return (
    <Sheet title={tx('import.rows.editLabel', { n: row.rowNo })} open onClose={onClose} footer={<><button className="btn" onClick={onClose}>{tx('shell.cancel')}</button><button className="btn btn-primary" form="imp-row" disabled={busy}>{tx('shell.save')}</button></>}>
      <form id="imp-row" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="check"><input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />{tx('import.rows.skip')}</label>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {columns.map((h, i) => {
          const found = row.problems.filter((p) => p.column === h);
          return (
            <div className="field" key={h}>
              <label htmlFor={`imp-cell-${i}`}>{h}</label>
              <input id={`imp-cell-${i}`} className="input" maxLength={1000} value={cells[h] ?? row.cells[h] ?? ''} aria-invalid={found.some((p) => p.level === 'error') || undefined} aria-describedby={found.length ? `imp-cell-${i}-p` : undefined} onChange={(e) => setCells({ ...cells, [h]: e.target.value })} />
              {found.length > 0 && <span id={`imp-cell-${i}-p`} className={found.some((p) => p.level === 'error') ? 'error' : 'hint'}>{found.map((p) => say(p)).join(' ')}</span>}
            </div>
          );
        })}
      </form>
    </Sheet>
  );
}
