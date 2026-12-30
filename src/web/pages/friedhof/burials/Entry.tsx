import { FileDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import type { z } from 'zod';
import type { Me } from '../../../../shared/auth.ts';
import type { Burial, LeftBehind, moveResult } from '../../../../shared/friedhof/burials.ts';
import { BURIAL_KINDS } from '../../../../shared/friedhof/common.ts';
import type { GraveRow } from '../../../../shared/friedhof/graves.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText, type TextKey } from '../../../lang/index.ts';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { Choice } from '../shared/Parts.tsx';
import { useRestWord } from '../shared/Status.tsx';
import { Checklist } from './Checklist.tsx';
import { PlaceNumber } from './Draft.tsx';
import { BurialForm, fieldErrors, GraveFinder, In, mayWrite, PersonFields, ProofFields, TimeFields, useBurialWritten, useFieldLabel, useSpan, words, type Patch } from './parts.tsx';

/** /beisetzungen/:id once it stands in the register: nothing changes silently any more. */
export function Entry({ me, b }: { me: Me; b: Burial }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const { years } = useSpan();
  const label = useFieldLabel();
  const just = useLocation().state as { registered?: string; claims?: number } | null;
  const [open, setOpen] = useState<'correct' | 'move' | null>(null);
  const [done, setDone] = useState('');
  const mine = mayWrite(me);
  /** A restricted entry has no name for this reader, so there is nothing to correct or confirm. */
  const readable = !b.hidden.includes('lastName');
  const value = useValue();
  const facts = (names: (keyof Burial & string)[]) => names.filter((n) => b[n] !== null && b[n] !== undefined && b[n] !== '' && b[n] !== false).map((n) => [label(n), value(n, b[n])] as const);
  const Facts = ({ title, rows }: { title: string; rows: (readonly [string, ReactNode])[] }) => (rows.length ? <section aria-label={title}><h2>{title}</h2><dl className="facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section> : null);
  const from = b.firstBuriedOn ?? b.buriedOn;
  return (
    <div className="page burial">
      <PageHead
        title={b.name ?? tx('burials.restrictedName')}
        intro={<>{b.registerNo ? tx('burials.entry.no', { no: b.registerNo }) : tx('burials.entry.imported')}{b.grave && <>, <Link to={`/graeber/${b.grave.id}`}>{tx('fh.grave')} {b.grave.number}</Link></>}{b.placeNo && `, ${tx('burials.place', { no: b.placeNo })}`}</>}
        actions={readable && <a className="btn" href={`/api/v1/burials/${b.id}/confirmation.pdf`} download><FileDown size={20} aria-hidden />{tx('burials.pdf')}</a>}
      />
      <div aria-live="polite">
        {just?.registered && !done && <p className="alert alert-ok">{tx('burials.done', { no: just.registered })} {!!just.claims && tx('burials.done.claims', { n: just.claims })}</p>}
        {done && <p className="alert alert-ok">{done}</p>}
      </div>
      <section className="until section">
        <h2>{b.restUntil ? <>{tx('burials.entry.rest', { rest })} <span>{f.longDay(b.restUntil)}</span></> : tx('burials.entry.restUnknown', { rest })}</h2>
        {b.restYears !== null && from && <p>{tx('burials.entry.restFrom', { years: years(b.restYears), day: f.day(from), source: b.restSource ?? '' })}</p>}
        {b.removedOn && <p><b>{tx('burials.entry.movedTo', { day: f.day(b.removedOn), to: b.removedTo ?? '' })}</b> {b.removalAuthority}, {b.removalReference}, {f.day(b.removalDecidedOn)}</p>}
        {b.movedFromId && <p>{tx('burials.entry.movedFrom')} <Link to={`/beisetzungen/${b.movedFromId}`}>{tx('burials.entry.movedFromLink')}</Link></p>}
      </section>
      <div className="two section">
        <Facts title={tx('burials.sec.person')} rows={facts(['lastName', 'firstNames', 'birthName', 'sex', 'birthDate', 'birthText', 'birthPlace', 'diedOn', 'diedText', 'deathPlace', 'lastAddress', 'religion', 'infectious'])} />
        <div className="facts-stack">
          <Facts title={tx('burials.sec.burial')} rows={facts(['kind', 'buriedOn', 'buriedText', 'buriedTime', 'firstBuriedOn', 'deathAt', 'establishedAt', 'crematedOn', 'legacyNo', 'clearedOn'])} />
          <Facts title={tx('burials.sec.proof')} rows={facts(['proofKind', 'proofShownOn', 'proofSeenBy', 'registryOffice', 'registryNumber', 'announcedOn'])} />
          <Facts title={tx('burials.sec.case')} rows={[...([['client', b.client], ['undertaker', b.undertaker], ['holder', b.holder]] as const).flatMap(([n, p]) => (p ? [[label(n), <Link key={n} to={`/personen/${p.id}`}>{p.name}</Link>] as const] : [])), ...facts(['clientRelation', 'holderConsentOn', 'note'])]} />
        </div>
      </div>
      {b.exceptions.length > 0 && (
        <section className="section" aria-label={tx('burials.entry.exceptions')}>
          <h2>{tx('burials.entry.exceptions')}</h2>
          <ul className="rows">{b.exceptions.map((e) => <li key={e.check}><b>{tx(`burials.check.${e.check}`)}</b><span>{e.withoutDecision ? tx('burials.exc.without') : [e.authority, f.day(e.decidedOn), e.reference].filter(Boolean).join(', ')}</span></li>)}</ul>
        </section>
      )}
      {b.corrections.length > 0 && (
        <section className="section" aria-label={tx('burials.entry.corrections')}>
          <h2>{tx('burials.entry.corrections')}</h2>
          <ul className="rows">
            {b.corrections.map((c) => (
              <li key={c.id}>
                <b>{tx('burials.entry.correctionBy', { day: f.date(c.createdAt), who: c.createdBy ?? tx('burials.unknown') })}</b>
                <dl className="was-now">{Object.entries(c.changed).map(([k, [was, now]]) => <div key={k}><dt>{label(k)}</dt><dd><del><span className="sr-only">{tx('burials.entry.was')}: </span>{value(k, was)}</del> <ins><span className="sr-only">{tx('burials.entry.now')}: </span>{value(k, now)}</ins></dd></div>)}</dl>
                {c.reason && <span className="muted">{tx('burials.entry.reason', { reason: c.reason })}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <Checklist b={b} readOnly={!mine} />
      {mine && readable && (
        <div className="actions-row entry-do">
          <button type="button" className="btn" onClick={() => setOpen('correct')}>{tx('burials.correct')}</button>
          {!b.removedOn && !b.clearedOn && <button type="button" className="btn" onClick={() => setOpen('move')}>{tx('burials.move')}</button>}
        </div>
      )}
      <Correct key={b.updatedAt} b={b} open={open === 'correct'} onClose={() => setOpen(null)} onDone={() => { setOpen(null); setDone(tx('burials.correct.done')); }} />
      <Move b={b} open={open === 'move'} onClose={() => setOpen(null)} onDone={() => { setOpen(null); setDone(tx('burials.move.done')); }} />
    </div>
  );
}

/** A stored value as a person reads it. */
function useValue() {
  const tx = useText();
  const f = useFormat();
  return (name: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return tx('burials.entry.empty');
    if (typeof v === 'boolean') return tx(v ? 'burials.yes' : 'burials.no');
    const s = String(v);
    if (name === 'sex' || name === 'proofKind') return tx(`burials.v.${name}.${s}` as TextKey);
    if (name === 'kind') return tx(`fh.kind.${s}` as TextKey);
    if (name === 'deathAt' || name === 'establishedAt') return f.dateTime(s);
    if (name === 'buriedTime') return s.slice(0, 5);
    return /^\d{4}-\d\d-\d\d$/.test(s) ? f.day(s) : s;
  };
}

type Changes = Patch & { restYears?: number; restUntil?: string; restSource?: string };
function Correct({ b, open, onClose, onDone }: { b: Burial; open: boolean; onClose: () => void; onDone: () => void }) {
  const tx = useText();
  const rest = useRestWord();
  const written = useBurialWritten();
  const [changes, setChanges] = useState<Changes>({});
  const [grave, setGrave] = useState<GraveRow>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [openClaims, setOpenClaims] = useState<'keep' | 'drop' | null>(null);
  const f = useFormat();
  const errors = fieldErrors(error);
  /** What registering this burial did at the grave it now leaves. */
  const left = error instanceof ApiError ? (error.problem as { left?: LeftBehind }).left : undefined;
  const set = (patch: Changes) => setChanges((old) => ({ ...old, ...patch }));
  const now = { ...b, ...changes } as Burial;
  async function submit() {
    setBusy(true);
    try {
      written(await api<Burial>(`/burials/${b.id}/correct`, { method: 'POST', body: { reason, changes, ...(openClaims && { openClaims }) } }));
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const changed = Object.keys(changes).length > 0;
  return (
    <Sheet title={tx('burials.correct')} open={open} onClose={onClose} footer={<div className="actions-row"><button className="btn btn-danger btn-final" form="correct" disabled={busy || !changed || (!!left && !openClaims)}>{tx('burials.correct.save')}</button><button type="button" className="btn" onClick={onClose}>{tx('shell.cancel')}</button></div>}>
      <BurialForm.Provider value={{ b: now, save: set, errors }}>
        <form id="correct" className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <p className="lead-in">{tx('burials.correct.intro')}</p>
          <Field label={tx('burials.correct.reason')} required minLength={3} maxLength={500} value={reason} error={errors.reason} onChange={(e) => setReason(e.target.value)} />
          <h3>{tx('burials.sec.person')}</h3>
          <PersonFields />
          <h3>{tx('burials.sec.burial')}</h3>
          <Choice legend={tx('burials.kind.legend')} value={now.kind} onChange={(kind) => set({ kind })} options={BURIAL_KINDS.map((v) => ({ value: v, label: tx(`fh.kind.${v}`) }))} />
          <div className="form-row"><In name="buriedOn" type="date" /><In name="firstBuriedOn" type="date" /></div>
          <div className="form-row"><Field label={tx('burials.f.restYears', { rest })} type="number" min={0} max={99} defaultValue={b.restYears ?? ''} error={errors.restYears} onChange={(e) => e.target.value && set({ restYears: Number(e.target.value) })} /><Field label={tx('burials.f.restSource', { rest })} defaultValue={b.restSource ?? ''} minLength={3} maxLength={300} error={errors.restSource} onBlur={(e) => e.target.value.trim() && e.target.value !== (b.restSource ?? '') && set({ restSource: e.target.value })} /></div>
          <TimeFields />
          <GraveFinder cemeteryId={b.cemeteryId} label={`${tx('burials.f.grave')}: ${grave?.number ?? b.grave?.number ?? ''}`} onPick={(g) => { setGrave(g); set({ graveId: g.id }); }} />
          <PlaceNumber value={now.placeNo} error={errors.placeNo} onChange={(placeNo) => set({ placeNo })} />
          <h3>{tx('burials.sec.proof')}</h3>
          <ProofFields />
          {!!error && !left && <p className="alert alert-error" role="alert">{words(error)}</p>}
          {left && (
            <div className="alert alert-warn" role="alert">
              <p>{words(error)}</p>
              <ul>
                {left.right.map((e, i) => <li key={i}>{tx(`burials.correct.left.right.${e.kind}`)}{e.endsOn && `, ${tx('burials.correct.left.until', { day: f.day(e.endsOn) })}`}</li>)}
                {left.claims?.map((c) => <li key={c.id}>{c.text}: {c.amountCents === null ? tx('burials.correct.left.unpriced') : f.money(c.amountCents)}{!c.open && `, ${tx('burials.correct.left.onNotice')}`}</li>)}
              </ul>
              <p><Link to={`/graeber/${left.graveId}`}>{tx('burials.correct.left.grave')}</Link></p>
            </div>
          )}
          {left && <Choice legend={tx('burials.correct.left.legend')} value={openClaims} onChange={setOpenClaims} options={(['drop', 'keep'] as const).map((v) => ({ value: v, label: tx(`burials.correct.left.${v}`) }))} />}
          {!changed && <p className="hint">{tx('burials.correct.none')}</p>}
        </form>
      </BurialForm.Provider>
    </Sheet>
  );
}

function Move({ b, open, onClose, onDone }: { b: Burial; open: boolean; onClose: () => void; onDone: () => void }) {
  const tx = useText();
  const rest = useRestWord();
  const written = useBurialWritten();
  const [where, setWhere] = useState<'in' | 'out'>('in');
  const [grave, setGrave] = useState<GraveRow>();
  const [placeNo, setPlaceNo] = useState<number | null>(1);
  const [form, setForm] = useState({ removedOn: todayLocal(), authority: '', reference: '', decidedOn: '', destination: '' });
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(error);
  const input = (key: keyof typeof form, text: string, type = 'text') => <Field label={text} type={type} required value={form[key]} error={errors[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />;
  async function submit() {
    setBusy(true);
    try {
      const { destination, ...removal } = form;
      const done = await api<z.infer<typeof moveResult>>(`/burials/${b.id}/move`, { method: 'POST', body: { ...removal, ...(where === 'in' ? { graveId: grave!.id, placeNo } : { destination }) } });
      written(done.from);
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={tx('burials.move')} open={open} onClose={onClose} footer={<div className="actions-row"><button className="btn btn-danger btn-final" form="move" disabled={busy || (where === 'in' && (!grave || !placeNo))}>{tx('burials.move')}</button><button type="button" className="btn" onClick={onClose}>{tx('shell.cancel')}</button></div>}>
      <form id="move" className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="lead-in">{tx('burials.move.intro', { rest })}</p>
        <Choice legend={tx('burials.move.where')} value={where} onChange={setWhere} options={[{ value: 'in', label: tx('burials.move.in') }, { value: 'out', label: tx('burials.move.out') }]} />
        {where === 'in' ? (
          <>
            {grave && <p className="picked-grave"><b>{grave.number}</b> <span>{grave.cemeteryName}, {grave.typeName}</span></p>}
            <GraveFinder onPick={setGrave} />
            <PlaceNumber value={placeNo} max={grave?.places} onChange={setPlaceNo} />
          </>
        ) : input('destination', tx('burials.move.destination'))}
        <div className="form-row">{input('removedOn', tx('burials.f.removedOn'), 'date')}{input('decidedOn', tx('burials.exc.decidedOn'), 'date')}</div>
        <div className="form-row">{input('authority', tx('burials.exc.authority'))}{input('reference', tx('burials.exc.reference'))}</div>
        {!!error && <p className="alert alert-error" role="alert">{words(error)}</p>}
      </form>
    </Sheet>
  );
}
