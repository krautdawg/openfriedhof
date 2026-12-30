import { useState } from 'react';
import type { Me } from '../../../../shared/auth.ts';
import type { PersonRef } from '../../../../shared/friedhof/common.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { Right } from '../../../../shared/friedhof/rights.ts';
import { Field } from '../../../components/Field.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { Choice } from '../shared/Parts.tsx';
import { useRestWord } from '../shared/Status.tsx';
import { Area, FormSheet, PersonPicker, problemIs, useSave, value } from './parts.tsx';

/** What a person can do with an open right; the word also stands in the address (?tun=), so a deadline leads straight to it. */
export const RIGHT_FORMS = ['uebertragen', 'nachfolge', 'erreichen', 'berichtigen', 'beenden'] as const;
export type RightForm = (typeof RIGHT_FORMS)[number];
interface Props { me: Me; grave: GraveDetail; right: Right; onClose: () => void; onDone: () => void }

export function RightFormSheet({ form, ...props }: Props & { form: RightForm }) {
  switch (form) {
    case 'uebertragen': return <Transfer {...props} />;
    case 'nachfolge': return <Successor {...props} />;
    case 'erreichen': return props.right.holder && <Reach {...props} holder={props.right.holder} />;
    case 'berichtigen': return <Correct {...props} />;
    case 'beenden': return <Close {...props} />;
  }
}

function Transfer({ me, right: r, onClose, onDone }: Props) {
  const tx = useText();
  const { busy, error, save } = useSave();
  const [person, setPerson] = useState<PersonRef | null>(r.successor);
  return (
    <FormSheet title={tx('rights.do.uebertragen')} submit={tx('rights.do.uebertragen')} busy={busy} error={error} disabled={!person} onClose={onClose}
      onSubmit={(f) => person && void save(async () => { await api(`/rights/${r.id}/transfer`, { method: 'POST', body: { personId: person.id, consentOn: value(f, 'day'), reason: value(f, 'reason') } }); onDone(); })}>
      {r.holder && <p>{tx('rights.transfer.from', { name: r.holder.name })}</p>}
      <PersonPicker label={tx('rights.transfer.to')} value={person} onChange={setPerson} mayCreate={me.permissions.persons === 'write'} />
      <Field label={tx('rights.transfer.day')} hint={tx('rights.transfer.dayHint')} name="day" type="date" max={todayLocal()} required />
      <Area name="reason" label={tx('rights.reason')} hint={tx('rights.transfer.reasonHint')} required maxLength={500} />
    </FormSheet>
  );
}

function Successor({ me, right: r, onClose, onDone }: Props) {
  const tx = useText();
  const { busy, error, save } = useSave();
  const [person, setPerson] = useState<PersonRef | null>(r.successor);
  return (
    <FormSheet title={tx('rights.do.nachfolge')} submit={tx(person || !r.successor ? 'shell.save' : 'rights.successor.remove')} busy={busy} error={error} disabled={!person && !r.successor} onClose={onClose}
      onSubmit={(f) => void save(async () => { await api(`/rights/${r.id}/successor`, { method: 'PUT', body: { personId: person?.id ?? null, agreedOn: person ? value(f, 'day') : null } }); onDone(); })}>
      <PersonPicker label={tx('rights.successor.who')} value={person} onChange={setPerson} mayCreate={me.permissions.persons === 'write'} />
      {person && <Field label={tx('rights.successor.day')} hint={tx('rights.successor.dayHint')} name="day" type="date" max={todayLocal()} defaultValue={r.successorAgreedOn ?? undefined} />}
    </FormSheet>
  );
}

function Reach({ right: r, holder, onClose, onDone }: Props & { holder: PersonRef }) {
  const tx = useText();
  const { busy, error, save } = useSave();
  return (
    <FormSheet title={tx('rights.do.erreichen')} submit={tx('shell.save')} busy={busy} error={error} onClose={onClose}
      onSubmit={(f) => void save(async () => { await api(`/persons/${holder.id}/holder-info`, { method: 'PUT', body: { addressUnknownSince: value(f, 'unknown'), diedOn: value(f, 'died'), note: value(f, 'note') } }); onDone(); })}>
      <p>{tx('rights.reach.intro', { name: holder.name })}</p>
      <Field label={tx('rights.reach.unknown')} hint={tx('rights.reach.unknownHint')} name="unknown" type="date" max={todayLocal()} defaultValue={r.addressUnknownSince ?? undefined} />
      <Field label={tx('rights.reach.died')} hint={tx('rights.reach.diedHint')} name="died" type="date" max={todayLocal()} defaultValue={r.holderDiedOn ?? undefined} />
      <Area name="note" label={tx('rights.reach.note')} defaultValue={r.holderNote ?? undefined} maxLength={1000} />
    </FormSheet>
  );
}

function Correct({ me, grave: g, right: r, onClose, onDone }: Props) {
  const tx = useText();
  const { busy, error, save } = useSave();
  const [holder, setHolder] = useState<PersonRef | null>(r.holder);
  const sees = (me.permissions.persons ?? 'none') !== 'none';
  return (
    <FormSheet title={tx('rights.do.berichtigen')} submit={tx('rights.do.berichtigen')} busy={busy} error={error} onClose={onClose}
      onSubmit={(f) => void save(async () => {
        const [startsOn, endsOn] = [value(f, 'starts'), value(f, 'ends')];
        await api(`/rights/${r.id}/correct`, { method: 'POST', body: { reason: value(f, 'reason'), ...(startsOn !== r.startsOn && { startsOn }), ...(g.hasRight && endsOn !== r.endsOn && { endsOn }), ...(sees && holder?.id !== r.holder?.id && { holderPersonId: holder?.id ?? null }) } });
        onDone();
      })}>
      <p>{tx('rights.correct.intro')}</p>
      <Field label={tx('rights.starts')} name="starts" type="date" defaultValue={r.startsOn ?? undefined} />
      {g.hasRight && <Field label={tx('rights.ends')} hint={r.endsText ? tx('rights.ends.asWritten', { text: r.endsText }) : undefined} name="ends" type="date" defaultValue={r.endsOn ?? undefined} />}
      {sees && <PersonPicker label={tx(g.hasRight ? 'rights.holder' : 'rights.holder.charge')} value={holder} onChange={setHolder} mayCreate={me.permissions.persons === 'write'} />}
      <Area name="reason" label={tx('rights.reason')} hint={tx('rights.correct.reasonHint')} required maxLength={500} />
    </FormSheet>
  );
}

function Close({ grave: g, right: r, onClose, onDone }: Props) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const { busy, error, save } = useSave();
  const [kind, setKind] = useState<'waived' | 'lapsed' | 'vacated'>('waived');
  const [confirmed, setConfirmed] = useState(false);
  // The server knows whether the frame of the operator leaves this to a person.
  const mayConfirm = !!(error?.problem as { confirmable?: boolean } | undefined)?.confirmable;
  const runs = ['rest-running', 'grave-unclear', 'grave-permanent'].some((t) => problemIs(error, t));
  const today = todayLocal();
  return (
    <FormSheet title={tx('rights.close.title', { number: g.number })} submit={tx('rights.do.beenden')} busy={busy} error={error} danger disabled={mayConfirm && !confirmed} onClose={onClose}
      onSubmit={(d) => void save(async () => { await api(`/rights/${r.id}/close`, { method: 'POST', body: { closedOn: value(d, 'day'), kind, reason: value(d, 'reason'), restRunsOn: confirmed } }); onDone(); })}>
      <p>{tx('rights.close.intro')}</p>
      {g.status.restUntil && g.status.restUntil >= today && <p className="alert alert-warn">{tx('rights.close.rest', { rest, day: f.day(g.status.restUntil) })}</p>}
      {(mayConfirm || confirmed) && <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> {tx('rights.close.confirm', { rest })}</label>}
      {runs && !mayConfirm && <p>{tx('rights.close.church', { rest })}</p>}
      <Choice legend={tx('rights.close.why')} value={kind} onChange={setKind} options={(['waived', 'lapsed', 'vacated'] as const).map((k) => ({ value: k, label: tx(`rights.close.${k}`) }))} />
      <Field label={tx('rights.close.day')} name="day" type="date" max={today} defaultValue={today} required />
      <Area name="reason" label={tx('rights.reason')} required maxLength={500} />
    </FormSheet>
  );
}
