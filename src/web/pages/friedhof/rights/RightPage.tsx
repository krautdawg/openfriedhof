import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { PersonRef } from '../../../../shared/friedhof/common.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { ExtensionPreview, Right } from '../../../../shared/friedhof/rights.ts';
import { Field } from '../../../components/Field.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { Choice, Reckoning } from '../shared/Parts.tsx';
import { useRestWord, useStatusReason } from '../shared/Status.tsx';
import { RIGHT_FORMS, RightFormSheet, type RightForm } from './Forms.tsx';
import { Holder, History } from './Holder.tsx';
import { GraveDrawing, GraveFrame, LoadFailed, mayWrite, PersonPicker, problemIs, SaveError, useRights, useSave, useWritten, value, Waiting } from './parts.tsx';

/** /graeber/:id/recht: extend with the calculation in view, then who holds the right and its history. */
export const RightPage = ({ me }: { me: Me }) => <GraveFrame title="rights.title" heading="rights.heading">{(g) => <RightOfGrave key={g.id} me={me} grave={g} />}</GraveFrame>;

function RightOfGrave({ me, grave: g }: { me: Me; grave: GraveDetail }) {
  const tx = useText();
  const q = useRights(g.id);
  const written = useWritten();
  const [params, setParams] = useSearchParams();
  const [note, setNote] = useState('');
  const write = mayWrite(me);
  if (q.isError) return <LoadFailed again={() => void q.refetch()} />;
  if (!q.data) return <Waiting />;
  const open = q.data.find((r) => !r.closedOn);
  const wanted = params.get('tun') as RightForm | null;
  const form = write && open && RIGHT_FORMS.includes(wanted!) ? wanted : null;
  const go = (to: RightForm | null) => { setNote(''); setParams(to ? { tun: to } : {}, { replace: true }); };
  const done = (text: string) => { written(); setParams({}, { replace: true }); setNote(text); };
  // How to reach someone is part of the person's data, and an unknown holder has none.
  const forms = RIGHT_FORMS.filter((f) => (f !== 'erreichen' || (open?.holder && me.permissions.persons === 'write')) && (f !== 'nachfolge' || g.hasRight) && (['berichtigen', 'beenden'].includes(f) || (me.permissions.persons ?? 'none') !== 'none'));

  return (
    <>
      <div aria-live="polite">{note && <p className="alert alert-ok">{note}</p>}</div>
      {!open ? (
        <><Head grave={g} />{write && <Grant me={me} grave={g} onDone={() => done(tx('rights.granted'))} />}</>
      ) : write && g.hasRight && open.endsOn && !g.permanentRest ? (
        <Extend key={open.endsOn} grave={g} right={open} onDone={(day) => done(tx('rights.extended', { day }))} />
      ) : (
        <Head grave={g}>{g.hasRight && !open.endsOn && write && <button type="button" className="btn btn-primary" onClick={() => go('berichtigen')}>{tx('rights.ends.add')}</button>}</Head>
      )}
      {open && (
        <section aria-labelledby="holder">
          <h2 id="holder">{tx('rights.part.title')}</h2>
          <Holder right={open} hasRight={g.hasRight} me={me} />
          <div className="actions-row">
            {(me.permissions.persons ?? 'none') !== 'none' && g.hasRight && <Certificate right={open} />}
            {write && forms.map((f) => <button key={f} type="button" className={`btn${f === 'beenden' ? ' btn-danger btn-final' : ''}`} onClick={() => go(f)}>{tx(`rights.do.${f}`)}</button>)}
          </div>
        </section>
      )}
      {q.data.length > 0 && <section aria-labelledby="history"><h2 id="history">{tx('rights.history')}</h2><History rights={q.data} /></section>}
      {form && open && <RightFormSheet key={form} form={form} me={me} grave={g} right={open} onClose={() => go(null)} onDone={() => done(tx('rights.saved'))} />}
    </>
  );
}

/** Until when, why, and the drawing; `plan` adds the time of an extension. */
function Head({ grave: g, plan, children }: { grave: GraveDetail; plan?: ExtensionPreview; children?: ReactNode }) {
  const tx = useText();
  const f = useFormat();
  const reason = useStatusReason();
  const rest = useRestWord();
  const until = g.status.rightUntil;
  return (
    <section className="until">
      <h2>{until ? <>{tx('rights.until')} <span>{f.longDay(until)}</span></> : tx(!g.hasRight ? 'rights.until.rest' : g.rightId ? 'rights.until.none' : 'rights.until.noRight', { rest })}</h2>
      <p>{reason(g.status)}</p>
      <GraveDrawing grave={g} plan={plan} />
      {children && <div className="actions-row">{children}</div>}
    </section>
  );
}

/** The certificate is opened by fetch first: a missing text is a sentence here, not a page of JSON in a new tab. */
function Certificate({ right }: { right: Right }) {
  const tx = useText();
  const { busy, error, save } = useSave();
  const url = `/rights/${right.id}/certificate.pdf`;
  const open = () => void save(async () => {
    const res = await fetch(`/api/v1${url}`, { credentials: 'same-origin' });
    if (!res.ok) throw new ApiError(await res.json());
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await res.blob());
    link.download = `${tx('rights.certificate')}.pdf`;
    link.click();
    // Some browsers start the download only after the click has returned.
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  });
  return <><button type="button" className="btn" aria-busy={busy} onClick={open}>{tx('rights.certificate')}</button>{error && <div className="full"><SaveError error={error} plain /></div>}</>;
}

/** Choose the time, see the calculation, confirm exactly that. */
function Extend({ grave: g, right: r, onDone }: { grave: GraveDetail; right: Right; onDone: (day: string) => void }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const qc = useQueryClient();
  const { busy, error, save } = useSave();
  const short = !!g.status.restUntil && r.endsOn! < g.status.restUntil;
  const [mode, setMode] = useState<'rest' | 'years'>(short ? 'rest' : 'years');
  const [typed, setTyped] = useState('');
  const [years, setYears] = useState<number>();
  useEffect(() => {
    // Asks the server once the typing pauses.
    const t = setTimeout(() => setYears(/^[1-9]\d?$/.test(typed) ? Number(typed) : undefined), 250);
    return () => clearTimeout(t);
  }, [typed]);
  const wanted = mode === 'rest' ? 0 : years;
  const key = ['graves', g.id, 'extension', r.id, wanted];
  const q = useQuery({ queryKey: key, queryFn: () => api<ExtensionPreview>(`/rights/${r.id}/extension?years=${wanted}`), enabled: wanted !== undefined, retry: false });
  const plan = wanted === undefined ? undefined : q.data;
  const refused = q.error instanceof ApiError ? q.error : null;
  const notAtAll = ['not-extendable', 'rules-open'].some((t) => problemIs(refused, t));

  const span = (y: number, d: number) => [y > 0 && tx(y === 1 ? 'rights.year' : 'rights.years', { count: y }), d > 0 && tx(d === 1 ? 'rights.day' : 'rights.days', { count: d })].filter(Boolean).join(' ');
  const months = (m: number) => (m === 0 ? tx('rights.noTime') : m % 12 === 0 ? span(m / 12, 0) : tx('rights.months', { count: m }));
  const total = plan?.lines?.reduce((n, l) => n + (l.amountCents ?? 0), 0) ?? 0;
  const lines = !plan ? [] : [
    { label: tx('rights.calc.now'), value: f.day(plan.endsOn) },
    ...plan.extension.steps.flatMap((s) => {
      if (s.kind === 'gap') return [{ label: tx('rights.calc.gap', { rest, day: f.day(s.to) }), value: span(s.years, s.days) }];
      if (s.kind === 'counting_day') return [{ label: tx('rights.calc.countingDay'), value: tx('rights.calc.free') }];
      if (s.kind === 'round') return [{ label: tx(`rights.calc.round.${s.round}`), value: months(s.months) }];
      if (s.kind === 'years') return [{ label: tx('rights.calc.chosen'), value: span(s.years, 0) }];
      return [];
    }),
    ...(plan.lines ?? []).map((l) => (l.amountCents === null || !l.step
      ? { label: tx('rights.calc.noTariff'), value: tx('rights.calc.open') }
      : { label: tx('rights.calc.line', { text: l.text ?? '', formula: [f.money(l.step.cents), l.places > 1 && tx('fh.places.many', { count: l.places }), l.step.unit.includes('year') && months(l.months)].filter(Boolean).join(' × ') }), value: f.money(l.amountCents) })),
    ...((plan.lines?.filter((l) => l.amountCents !== null).length ?? 0) > 1 ? [{ label: tx('rights.calc.sum'), value: f.money(total) }] : []),
  ];

  return (
    <>
      <Head grave={g} plan={plan} />
      <section aria-labelledby="extend" className="extend">
        <h2 id="extend">{tx('rights.extend.title')}</h2>
        {notAtAll ? <p>{[refused!.problem.title, refused!.problem.detail].join(' ')}</p> : (
          <form className="form" onSubmit={(e) => {
            e.preventDefault();
            if (!plan) return;
            void save(async () => {
              try {
                await api(`/rights/${r.id}/extend`, { method: 'POST', body: { years: wanted, expected: plan.expected } });
                onDone(f.day(plan.extension.newEnd));
              } catch (err) {
                // The new calculation replaces the one on the screen before anybody confirms again.
                if (err instanceof ApiError && problemIs(err, 'calculation-changed')) await qc.invalidateQueries({ queryKey: key });
                throw err;
              }
            });
          }}>
            {short && <Choice legend={tx('rights.extend.how')} value={mode} onChange={setMode} options={[{ value: 'rest', label: tx('rights.extend.toRest', { rest }) }, { value: 'years', label: tx('rights.extend.byYears') }]} />}
            {mode === 'years' && <div className="years-field"><Field label={tx('rights.extend.years')} hint={tx('rights.extend.yearsHint')} error={refused ? [refused.problem.title, refused.problem.detail].filter(Boolean).join(' ') : undefined} inputMode="numeric" maxLength={2} value={typed} onChange={(e) => setTyped(e.target.value.trim())} /></div>}
            {mode === 'rest' && refused && <p className="alert alert-error" role="alert">{[refused.problem.title, refused.problem.detail].filter(Boolean).join(' ')}</p>}
            {plan && (
              <>
                <Reckoning title={tx('rights.calc.title')} lines={lines} total={{ label: tx('rights.calc.newEnd'), value: f.day(plan.extension.newEnd) }}
                  hint={[plan.lines === null && tx('rights.calc.noFees'), plan.beyond40Years && tx('rights.calc.forty')].filter(Boolean).join(' ') || undefined} />
                <SaveError error={error} />
                <div className="actions-row"><button className="btn btn-primary" aria-busy={busy} disabled={busy}>{tx('rights.extend.do', { day: f.day(plan.extension.newEnd) })}</button></div>
              </>
            )}
          </form>
        )}
      </section>
    </>
  );
}

function Grant({ me, grave: g, onDone }: { me: Me; grave: GraveDetail; onDone: () => void }) {
  const tx = useText();
  const { busy, error, save } = useSave();
  const [person, setPerson] = useState<PersonRef | null>(null);
  if ((me.permissions.persons ?? 'none') === 'none') return null;
  return (
    <section aria-labelledby="grant" className="extend">
      <h2 id="grant">{tx(g.hasRight ? 'rights.grant' : 'rights.grant.charge')}</h2>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        const startsOn = value(new FormData(e.currentTarget), 'day');
        if (person) void save(async () => { await api(`/graves/${g.id}/rights`, { method: 'POST', body: { holderPersonId: person.id, startsOn } }); onDone(); });
      }}>
        <SaveError error={error} />
        <PersonPicker label={tx(g.hasRight ? 'rights.grant.who' : 'rights.holder.charge')} value={person} onChange={setPerson} mayCreate={me.permissions.persons === 'write'} />
        <div className="day-field"><Field label={tx('rights.starts')} hint={tx(g.hasRight ? 'rights.grant.dayHint' : 'rights.grant.dayHintCharge')} name="day" type="date" max={todayLocal()} defaultValue={todayLocal()} required /></div>
        <div className="actions-row"><button className="btn btn-primary" aria-busy={busy} disabled={busy || !person}>{tx(g.hasRight ? 'rights.grant' : 'shell.save')}</button></div>
      </form>
    </section>
  );
}
