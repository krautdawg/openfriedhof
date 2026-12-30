import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { ImportLayout } from '../../../../shared/friedhof/common.ts';
import type { Cemetery } from '../../../../shared/friedhof/graves.ts';
import type { ImportDetail, ImportRun } from '../../../../shared/friedhof/imports.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api, uploadFile } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { Choice } from '../shared/Parts.tsx';
import { Failed, problemOf } from './parts.tsx';
import './import.css';

export { ImportPage } from './ImportPage.tsx';

/** /einlesen: choose a file, and the lists read so far. */
export function ImportList({ me }: { me: Me }) {
  const tx = useText();
  const f = useFormat();
  useTitle(tx('import.title'));
  const cemeteries = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries') });
  const runs = useQuery({ queryKey: ['imports'], queryFn: () => api<ImportRun[]>('/imports') });
  const failed = cemeteries.error ?? runs.error;
  return (
    <div className="page imp">
      <PageHead title={tx('import.title')} intro={tx('import.intro')} />
      {failed && <Failed error={failed} retry={() => { void cemeteries.refetch(); void runs.refetch(); }} />}
      {me.permissions.graves === 'write' && cemeteries.data && (cemeteries.data.length
        ? <Upload cemeteries={cemeteries.data} />
        : <div className="empty-state"><h2>{tx('import.noCemetery')}</h2><p>{tx('import.noCemetery.text')}</p><Link className="btn btn-primary" to="/friedhoefe">{tx('import.noCemetery.link')}</Link></div>)}
      {runs.data && (
        <section aria-labelledby="imp-runs">
          <h2 id="imp-runs">{tx('import.runs')}</h2>
          {runs.data.length ? (
            <ul className="rows">
              {runs.data.map((r) => (
                <li key={r.id}>
                  <b><Link to={`/einlesen/${r.id}`}>{r.fileName}</Link></b>
                  <span>{[tx(`import.status.${r.status}`), f.dateTime(r.createdAt), cemeteries.data?.find((c) => c.id === r.cemeteryId)?.name, r.status === 'committed' && `${f.num((r.counts.graves ?? 0) + (r.counts.extended ?? 0))} ${tx('import.runs.graves')}`].filter(Boolean).join(', ')}</span>
                </li>
              ))}
            </ul>
          ) : <p className="muted">{tx('import.runs.none')}</p>}
        </section>
      )}
    </div>
  );
}

function Upload({ cemeteries }: { cemeteries: Cemetery[] }) {
  const tx = useText();
  const navigate = useNavigate();
  const [cemeteryId, setCemetery] = useState(cemeteries[0]!.id);
  const [layout, setLayout] = useState<ImportLayout>('graves');
  const [file, setFile] = useState<File | null>(null);
  /** A file with several sheets is read twice: first to learn their names, then with the chosen one. */
  const [sheets, setSheets] = useState<string[]>([]);
  const [sheet, setSheet] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const read = async () => {
    if (!file) return input.current?.focus();
    setBusy(true);
    setError('');
    try {
      const d = await uploadFile<ImportDetail>(`/cemeteries/${cemeteryId}/imports`, file, { layout, sheet: sheet || undefined });
      if (d.sheets.length > 1 && !sheet) {
        setSheets(d.sheets);
        setSheet(d.sheet ?? d.sheets[0]!);
      } else void navigate(`/einlesen/${d.id}`);
    } catch (e) {
      setError(problemOf(e));
    }
    setBusy(false);
  };
  return (
    <form className="form imp-upload" onSubmit={(e) => { e.preventDefault(); void read(); }}>
      {cemeteries.length > 1 && (
        <div className="field">
          <label htmlFor="imp-cemetery">{tx('import.cemetery')}</label>
          <select id="imp-cemetery" className="select" value={cemeteryId} onChange={(e) => setCemetery(e.target.value)}>{cemeteries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </div>
      )}
      <div className="field">
        <label htmlFor="imp-file">{tx('import.file')}</label>
        <input ref={input} id="imp-file" type="file" required className="input input-file" accept=".csv,.txt,.xlsx,.ods" aria-describedby="imp-file-hint" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setSheets([]); setSheet(''); setError(''); }} />
        <span id="imp-file-hint" className="hint">{tx('import.file.hint')}</span>
      </div>
      {sheets.length > 1 && (
        <div className="field" role="group" aria-label={tx('import.sheet')}>
          <label htmlFor="imp-sheet">{tx('import.sheet.ask', { count: sheets.length })}</label>
          <select id="imp-sheet" className="select" autoFocus value={sheet} onChange={(e) => setSheet(e.target.value)}>{sheets.map((s) => <option key={s}>{s}</option>)}</select>
        </div>
      )}
      <Choice legend={tx('import.layout')} value={layout} onChange={setLayout} options={[{ value: 'graves', label: tx('import.layout.graves') }, { value: 'burials', label: tx('import.layout.burials') }]} />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      <div><button className="btn btn-primary" disabled={busy}>{tx(busy ? 'import.reading' : 'import.read')}</button></div>
    </form>
  );
}
