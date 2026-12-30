import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { BurialsPart } from '../burials/BurialsPart.tsx';
import { MarkersPart } from '../markers/MarkersPart.tsx';
import { ClaimsPart } from '../notices/ClaimsPart.tsx';
import { RightPart } from '../rights/RightPart.tsx';
import { StepsPart } from '../rights/StepsPart.tsx';
import { graveAxis, type Bar } from '../shared/bars.ts';
import { Section } from '../shared/Section.tsx';
import { Planned, StateWord, useProtectedUntil, useRestWord, useStatusReason } from '../shared/Status.tsx';
import { EditGrave } from './EditGrave.tsx';
import { Files } from './Files.tsx';
import { Waiting } from './form.tsx';
import './graves.css';

/** /graeber/:id: until when the grave is protected and why, then the parts of the other lanes. */
export function GravePage({ me }: { me: Me }) {
  const tx = useText();
  const qc = useQueryClient();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['graves', id], queryFn: () => api<GraveDetail>(`/graves/${id}`), retry: false });
  const g = q.data;
  // The list of deadlines sends here to extend or release a reservation.
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(params.has('bearbeiten') && me.permissions.graves === 'write');
  useTitle(g ? tx('graves.page.heading', { number: g.number }) : tx('graves.page.title'));
  const gone = q.error instanceof ApiError && [400, 404].includes(q.error.problem.status);

  if (!g) {
    return (
      <div className="page">
        <PageHead title={tx(gone ? 'graves.page.notFound' : 'graves.page.title')} intro={gone ? tx('graves.page.notFoundHint') : undefined} />
        {gone ? <Link className="btn" to="/graeber">{tx('graves.page.toList')}</Link> : <Waiting q={q} />}
      </div>
    );
  }
  const onChange = () => {
    for (const queryKey of [['graves'], ['cemeteries'], ['deadlines'], ['overview-counts']]) void qc.invalidateQueries({ queryKey });
  };
  const part = { me, grave: g, onChange };
  const place = [`${g.typeName}, ${tx(g.places === 1 ? 'fh.places.one' : 'fh.places.many', { count: g.places })}`, g.sectionName, g.cemeteryName, g.formerNumbers.length > 0 && tx('fh.former', { numbers: g.formerNumbers.join(', ') })].filter(Boolean).join(' · ');

  return (
    <div className="page grave">
      <PageHead title={tx('graves.page.heading', { number: g.number })} intro={place} actions={me.permissions.graves === 'write' && <><button className="btn" onClick={() => setEditing(true)}>{tx('graves.edit')}</button><a className="btn" href={`/api/v1/cemeteries/${g.cemeteryId}/grave-directory.pdf?graveId=${g.id}`} target="_blank" rel="noreferrer"><Printer size={20} aria-hidden />{tx('graves.page.print')}</a></>} />
      <Protected grave={g} />
      {g.anonymous && <p className="alert alert-strong">{tx('graves.page.anonymous')}</p>}
      <div className="two grave-people"><BurialsPart {...part} /><RightPart {...part} /></div>
      <StepsPart {...part} />
      <ClaimsPart {...part} />
      <MarkersPart {...part} />
      <Files grave={g} mayWrite={me.permissions.graves === 'write'} />
      {g.note && <section><h2>{tx('graves.page.note')}</h2><p className="grave-note">{g.note}</p></section>}
      {editing && <EditGrave grave={g} onClose={() => { setEditing(false); setParams({}, { replace: true }); }} onChange={onChange} />}
    </div>
  );
}

const ROWS = 12;

/** The last protected day, its reason, and the drawing with one bar for each person who rests here. */
function Protected({ grave: g }: { grave: GraveDetail }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const reason = useStatusReason();
  const until = useProtectedUntil();
  const today = todayLocal();
  const s = g.status;
  // Without a day the state itself is the headline: free, reserved, closed.
  const word = !s.over && !s.permanentRest && s.state !== 'unclear';

  const over: Bar[] = s.rightUntil ? [{ kind: 'right', from: g.rightFrom, to: s.rightUntil, label: tx('graves.page.rightBar', { day: f.day(s.rightUntil) }) }]
    : s.reason === 'right_end_unknown' || s.reason === 'right_missing' ? [{ kind: 'unknown', from: null, to: null, label: tx('graves.page.rightUnknown') }] : [];
  if (s.state === 'gap') over.push({ kind: 'gap', from: s.rightUntil, to: s.restUntil, label: tx('graves.page.gapBar', { day: f.day(s.restUntil) }) });

  const resting = g.burials.filter((b) => b.status === 'registered' && !b.removedOn && !b.clearedOn);
  // Unknown ends first, then the latest; what is cut off ends earlier. Drawn in the order of burial.
  const shown = new Set([...resting].sort((a, b) => (b.restUntil ?? '9999').localeCompare(a.restUntil ?? '9999')).slice(0, ROWS));
  const under: Bar[][] = resting.filter((b) => shown.has(b)).map((b) => {
    const name = [b.name ?? tx('graves.page.hiddenName'), b.kind && tx(`fh.kind.${b.kind}`)].filter(Boolean).join(', ');
    if (g.permanentRest) return [{ kind: 'rest', from: b.buriedOn, to: null, label: tx('graves.page.restForever', { name }) }];
    if (!b.restUntil) return [{ kind: 'unknown', from: null, to: null, label: tx('graves.page.restUnknown', { name }) }];
    return [{ kind: 'rest', from: b.buriedOn, to: b.restUntil, label: tx('graves.page.restBar', { name, day: f.day(b.restUntil) }) }];
  });
  if (!under.length && s.reason === 'occupancy') under.push([{ kind: 'unknown', from: null, to: null, label: tx('graves.page.occupancyUnknown') }]);
  const axis = graveAxis([g.rightFrom, s.rightUntil, ...resting.flatMap((b) => (shown.has(b) ? [b.buriedOn, b.restUntil] : []))], today);

  return (
    <section className="until">
      {word ? <h2>{tx('fh.state')} <span>{tx(`graves.state.${s.state}`)}</span></h2>
        : <h2>{tx(s.over && s.over < today ? 'graves.page.wasUntil' : 'fh.until')} <span>{s.over && !s.permanentRest && s.state !== 'unclear' ? f.longDay(s.over) : until(s)}</span></h2>}
      {!word && <StateWord status={s} />}
      {g.plannedBurial && <Planned grave={g} />}
      <p>{reason(s)}{g.addressUnknownSince && g.holder ? ` ${tx('graves.page.addressUnknown', { day: f.day(g.addressUnknownSince) })}` : ''}{g.reservedUntil ? ` ${tx('graves.page.reservedUntil', { day: f.day(g.reservedUntil) })}` : ''}</p>
      <Section axis={axis} over={over} under={under} years today={today}
        label={tx('graves.page.drawing', { grave: tx('graves.page.heading', { number: g.number }), over: over[0]?.label ?? tx('graves.page.noRight'), rest, under: under.length ? under.map((b) => b[0]!.label).join('; ') : tx('graves.page.noRest') })} />
      {resting.length > ROWS && <p>{tx('graves.page.moreResting', { count: resting.length - ROWS })}</p>}
    </section>
  );
}
