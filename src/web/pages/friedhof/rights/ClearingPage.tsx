import { useQuery } from '@tanstack/react-query';
import { Check, CircleX, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { Me } from '../../../../shared/auth.ts';
import { oneIsEnough, type Deadline } from '../../../../shared/friedhof/deadlines.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { Clearing } from '../../../../shared/friedhof/rights.ts';
import { Field } from '../../../components/Field.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useAnnouncements } from '../deadlines/useDeadlineText.ts';
import { useRestWord, useStatusReason } from '../shared/Status.tsx';
import { FormSheet, GraveDrawing, GraveFrame, isManagement, LoadFailed, mayWrite, useSave, useWritten, value, Waiting } from './parts.tsx';
import { LetterSheet, StepList, StepSheet, type LetterKind, type StepKind } from './Steps.tsx';

/** /graeber/:id/raeumung: when the grave may be cleared, what is still missing, announcements, and the clearing itself. */
export const ClearingPage = ({ me }: { me: Me }) => <GraveFrame title="rights.clearing.title" heading="rights.clearing.heading">{(g) => <ClearingOfGrave key={g.id} me={me} grave={g} />}</GraveFrame>;

type Open = { letter: LetterKind } | { step?: StepKind } | 'clear' | 'restrict' | null;

function ClearingOfGrave({ me, grave: g }: { me: Me; grave: GraveDetail }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const reason = useStatusReason();
  const written = useWritten();
  const list = useAnnouncements();
  const [open, setOpen] = useState<Open>(null);
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: ['graves', g.id, 'clearing'], queryFn: () => api<Clearing>(`/graves/${g.id}/clearing`), retry: false });
  const restrict = useQuery({ queryKey: ['deadlines', 'restrict'], queryFn: () => api<{ items: Deadline[] }>('/deadlines?kind=restrict'), retry: false }).data?.items.find((d) => d.grave.id === g.id);
  const c = q.data;
  const write = mayWrite(me);
  const today = todayLocal();
  if (q.isError) return <LoadFailed again={() => void q.refetch()} />;
  if (!c) return <Waiting />;

  const show = (o: Open) => { setNote(''); setOpen(o); };
  const done = (text: string) => { setOpen(null); setNote(text); written(); };
  const missing = c.checks.filter((x) => x.result === 'missing');
  const ready = missing.length === 0;
  const nothing = missing.some((x) => x.id === 'nothing' || x.id === 'permanent');
  const noLetter = !g.holder || !!g.addressUnknownSince;
  const running = !!g.status.over && !g.status.permanentRest && g.status.state !== 'unclear';
  // What the statute still asks for, the letter replaced by the public notice when nobody can be written to.
  const todo = [...new Set(c.missing.map((k) => (k === 'letter' && noLetter ? 'public_notice' : k)))];
  const first = todo.includes('public_notice') && noLetter ? 'public_notice' : todo[0];
  const announce: { key: string; label: string; open: Open; first?: boolean }[] = running && write ? [
    ...(g.hasRight && !noLetter ? [{ key: 'letter', label: tx('rights.letter.right_ending'), open: { letter: 'right_ending' } as const, first: first === 'letter' }] : []),
    { key: 'public_notice', label: tx('rights.letter.public_notice'), open: { letter: 'public_notice' }, first: first === 'public_notice' },
    { key: 'sign', label: tx('rights.record.sign'), open: { step: 'sign' }, first: first === 'sign' },
    ...(!noLetter ? [{ key: 'removal', label: tx('rights.letter.removal_request'), open: { letter: 'removal_request' } as const }] : []),
  ] : [];
  const headline = ready ? tx('rights.clearing.ready') : c.earliest ? undefined : tx(nothing ? 'rights.clearing.never' : 'rights.clearing.noDay');

  return (
    <>
      <div aria-live="polite">{note && <p className="alert alert-ok">{note}</p>}</div>
      <section className="until">
        <h2>{headline ?? <>{tx('rights.clearing.earliest')} <span>{f.longDay(c.earliest!)}</span></>}</h2>
        <p>{reason(g.status)}</p>
        <GraveDrawing grave={g} />
      </section>

      <section aria-labelledby="checks">
        <h2 id="checks">{tx('rights.checks.title')}</h2>
        <ul className="clear-checks">
          {c.checks.map((x) => (
            <li key={x.id} data-result={x.result}>
              {x.result === 'ok' ? <Check size={22} aria-hidden /> : x.result === 'warning' ? <TriangleAlert size={22} aria-hidden /> : <CircleX size={22} aria-hidden />}
              <span><span className="sr-only">{tx(`rights.checks.${x.result}`)}: </span>
                {x.id === 'announced' && x.result === 'missing' ? (c.missing.length ? tx('rights.check.announced.missing', { kinds: list(c.missing, c.announceBy) }) : tx('rights.check.announced.later'))
                  : x.until ? tx(`rights.check.${x.id as 'rest'}.${x.result === 'ok' ? 'over' : 'runs'}`, { day: f.day(x.until), rest })
                    : x.result === 'ok' ? tx(`rights.check.${x.id}.ok`, { rest }) : tx(`rights.check.${x.id}.missing`, { rest })}
              </span>
            </li>
          ))}
        </ul>
        {ready && write && <div className="actions-row"><button type="button" className="btn btn-danger btn-final" onClick={() => show('clear')}>{tx('rights.clear.do')}</button></div>}
      </section>

      {announce.length > 0 && (
        <section aria-labelledby="announce">
          <h2 id="announce">{tx('rights.announce.title')}</h2>
          <p className="prose">{c.missing.length ? tx(oneIsEnough(c.announceBy) ? 'rights.announce.one' : 'rights.announce.all', { kinds: list(c.missing, c.announceBy) }) : tx('rights.announce.enough')}{noLetter && c.missing.length > 0 && ` ${tx('rights.d.announce.noLetter')}`}</p>
          <div className="actions-row">{announce.map((a) => <button key={a.key} type="button" className={`btn${a.first ? ' btn-primary' : ''}`} onClick={() => show(a.open)}>{a.label}</button>)}</div>
        </section>
      )}

      <section aria-labelledby="steps">
        <h2 id="steps">{tx('rights.steps.done')}</h2>
        <StepList grave={g} me={me} />
        {write && <div className="actions-row"><button type="button" className="btn" onClick={() => show({})}>{tx('rights.record')}</button></div>}
      </section>

      {restrict && (
        <section aria-labelledby="restrict">
          <h2 id="restrict">{tx('rights.d.restrict')}</h2>
          <p className="prose">{tx('rights.restrict.what')} {restrict.due! > today ? tx('rights.restrict.from', { day: f.day(restrict.due) }) : !isManagement(me) && tx('rights.restrict.who')}</p>
          {isManagement(me) && restrict.due! <= today && <div className="actions-row"><button type="button" className="btn btn-danger btn-final" onClick={() => show('restrict')}>{tx('rights.restrict.do')}</button></div>}
        </section>
      )}

      {open && typeof open === 'object' && ('letter' in open
        ? <LetterSheet grave={g} kind={open.letter} onClose={() => setOpen(null)} onDone={done} />
        : <StepSheet grave={g} kind={open.step} onClose={() => setOpen(null)} onDone={done} />)}
      {open === 'clear' && <ClearSheet grave={g} clearing={c} onClose={() => { setOpen(null); void q.refetch(); }} onDone={() => done(tx('rights.clear.done'))} />}
      {open === 'restrict' && <RestrictSheet grave={g} onClose={() => setOpen(null)} onDone={() => done(tx('rights.restrict.done'))} />}
    </>
  );
}

function ClearSheet({ grave: g, clearing: c, onClose, onDone }: { grave: GraveDetail; clearing: Clearing; onClose: () => void; onDone: () => void }) {
  const tx = useText();
  const rest = useRestWord();
  const { busy, error, save } = useSave();
  const today = todayLocal();
  return (
    <FormSheet title={tx('rights.clear.title', { number: g.number })} submit={tx('rights.clear.do')} busy={busy} error={error} danger onClose={onClose}
      onSubmit={(d) => void save(async () => { await api(`/graves/${g.id}/clear`, { method: 'POST', body: { doneOn: value(d, 'day'), expected: c.expected } }); onDone(); })}>
      <p>{tx('rights.clear.what', { rest })}</p>
      <Field label={tx('rights.clear.day')} hint={tx('rights.clear.dayHint')} name="day" type="date" min={c.earliest ?? undefined} max={today} defaultValue={today} required />
    </FormSheet>
  );
}

function RestrictSheet({ grave: g, onClose, onDone }: { grave: GraveDetail; onClose: () => void; onDone: () => void }) {
  const tx = useText();
  const { busy, error, save } = useSave();
  return (
    <FormSheet title={tx('rights.restrict.title', { number: g.number })} submit={tx('rights.restrict.do')} busy={busy} error={error} danger onClose={onClose}
      onSubmit={() => void save(async () => { await api(`/graves/${g.id}/restrict`, { method: 'POST', body: {} }); onDone(); })}>
      <p>{tx('rights.restrict.what')} {tx('rights.restrict.final')}</p>
    </FormSheet>
  );
}
