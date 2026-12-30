import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Printer, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { Cemetery } from '../../../../shared/friedhof/graves.ts';
import type { Marker } from '../../../../shared/friedhof/markers.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { Failed } from '../import/parts.tsx';
import { Choice } from '../shared/Parts.tsx';
import { CheckSheet, useCheckLine } from './CheckSheet.tsx';
import './markers.css';

/** When the next look is due, or a defect has to be repaired; amber once the day has passed. */
export function Due({ marker: { lastCheck: c, dueOn } }: { marker: Marker }) {
  const tx = useText();
  const f = useFormat();
  if (!c || !dueOn) return null;
  const defect = c.result !== 'ok';
  const open = defect && !c.fixUntil;
  const late = !open && dueOn < todayLocal();
  return (
    <span className={`state${late || defect ? ' state--gap' : ''}`}>
      {late || defect ? <TriangleAlert size={22} aria-hidden /> : <Clock size={22} aria-hidden />}
      {open ? tx('import.markers.open') : tx(defect && c.fixUntil === dueOn ? 'import.markers.fixUntil' : 'import.markers.dueOn', { day: f.day(dueOn) })}{late && `, ${tx('import.markers.overdue')}`}
    </span>
  );
}

/** /standsicherheit: the round on the phone, stone by stone in walking order. */
export function Markers({ me }: { me: Me }) {
  const tx = useText();
  const line = useCheckLine();
  const qc = useQueryClient();
  useTitle(tx('import.markers.title'));
  const [chosen, setCemetery] = useState('');
  const [show, setShow] = useState<'due' | 'all'>('due');
  const [open, setOpen] = useState<Marker | null>(null);
  const [saved, setSaved] = useState('');
  /** Who checks and how stays the same for the whole round. */
  const [used, setUsed] = useState<{ tester: string; method: string } | null>(null);
  const cemeteries = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries') });
  const cemeteryId = chosen || cemeteries.data?.[0]?.id;
  const all = useQuery({ queryKey: ['markers', cemeteryId, show], enabled: !!cemeteryId, queryFn: () => api<Marker[]>(`/markers?cemeteryId=${cemeteryId}${show === 'due' ? '&due=true' : ''}`) });
  const list = all.data ?? [];
  const next = open && list[list.findIndex((m) => m.id === open.id) + 1];
  const write = me.permissions.checks === 'write';
  const failed = cemeteries.error ?? all.error;
  const nothing = cemeteries.data && (!cemeteryId || (all.data && !list.length));
  return (
    <div className="page mk">
      <PageHead title={tx('import.markers.title')} intro={tx('import.markers.intro')} actions={cemeteryId && <a className="btn" href={`/api/v1/cemeteries/${cemeteryId}/check-list.pdf`} target="_blank" rel="noreferrer"><Printer size={20} aria-hidden />{tx('import.markers.print')}</a>} />
      {failed && <Failed error={failed} retry={() => { void cemeteries.refetch(); void all.refetch(); }} />}
      <div className="toolbar">
        {(cemeteries.data?.length ?? 0) > 1 && (
          <div className="field">
            <label htmlFor="mk-cemetery">{tx('import.cemetery')}</label>
            <select id="mk-cemetery" className="select" value={cemeteryId} onChange={(e) => setCemetery(e.target.value)}>{cemeteries.data!.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </div>
        )}
        {cemeteryId && <Choice legend={tx('import.markers.show')} value={show} onChange={setShow} options={[{ value: 'due', label: tx('import.markers.due') }, { value: 'all', label: tx('import.markers.all') }]} />}
      </div>
      <p className="mk-count" role="status">{[saved, list.length > 0 && (list.length === 1 ? tx('import.markers.progress.one') : tx('import.markers.progress.many', { count: list.length }))].filter(Boolean).join(' ')}</p>
      {nothing && (show === 'due' && cemeteryId
        ? <div className="empty-state"><h2>{tx('import.markers.nothingDue')}</h2><p>{tx('import.markers.nothingDue.text')}</p></div>
        : <div className="empty-state"><h2>{tx('import.markers.none')}</h2><p>{tx('import.markers.none.text')}</p><Link className="btn" to="/graeber">{tx('import.markers.none.link')}</Link></div>)}
      {/* A new heading where the round enters another field. */}
      {[...Map.groupBy(list, (m) => m.sectionName ?? '')].map(([section, stones]) => (
        <section key={section} aria-label={section || tx('import.markers.noSection')}>
          <h2>{section || tx('import.markers.noSection')}</h2>
          <ul className="mk-walk">
            {stones.map((m) => (
              <li key={m.id}>
                <Link className="nr" to={`/graeber/${m.grave.id}`}>{m.grave.number}</Link>
                <div>
                  <p><b>{m.description}</b>{m.heightCm && `, ${tx('import.markers.height', { cm: m.heightCm })}`}</p>
                  <p>{m.lastCheck ? line(m.lastCheck) : tx('import.markers.never')}</p>
                  {m.lastCheck && m.lastCheck.result !== 'ok' && <p>{m.lastCheck.finding}</p>}
                  <Due marker={m} />
                </div>
                {write && <button className="btn" aria-label={tx('import.markers.checkOf', { number: m.grave.number })} onClick={() => { setSaved(''); setOpen(m); }}>{tx('import.markers.check')}</button>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {open && (
        <CheckSheet key={open.id} marker={open} next={next ?? undefined} tester={used?.tester ?? me.name} method={used?.method ?? open.lastCheck?.method ?? list.find((m) => m.lastCheck)?.lastCheck?.method ?? ''} onClose={() => setOpen(null)}
          onSaved={(u, goOn) => { setUsed(u); setSaved(tx('import.markers.saved', { number: open.grave.number })); setOpen(goOn && next ? next : null); for (const queryKey of [['markers'], ['deadlines']]) void qc.invalidateQueries({ queryKey }); }} />
      )}
    </div>
  );
}
