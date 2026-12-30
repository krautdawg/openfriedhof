import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import { BURIAL_KINDS } from '../../../../shared/friedhof/common.ts';
import { nextNumber, readDay, type Cemetery, type GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { StatuteDetail } from '../../../../shared/friedhof/law.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { StateWord, useProtectedUntil } from '../shared/Status.tsx';
import type { CemeteryDetail } from '../cemeteries/index.tsx';
import { CheckField, numberOf, SelectField, textOf, useSave, Waiting } from './form.tsx';
import './graves.css';

/** A day copied from a card: below the input stands how it was read. */
function DayField({ label, name }: { label: string; name: string }) {
  const tx = useText();
  const f = useFormat();
  const [written, setWritten] = useState('');
  const { day, text } = readDay(written);
  return <Field label={label} name={name} maxLength={40} inputMode="text" autoComplete="off" value={written} onChange={(e) => setWritten(e.target.value)} hint={day ? tx('graves.card.dayRead', { day: f.longDay(day) }) : tx(text ? 'graves.card.dayText' : 'graves.card.dayHint')} />;
}

/** /graeber/neu: copying paper cards one after another. Four fields are enough; what is not on the card stays unknown. */
export function GraveNew({ me }: { me: Me }) {
  const tx = useText();
  useTitle(tx('graves.new.title'));
  const cemeteries = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries') });
  const [chosen, setChosen] = useState('');
  const c = cemeteries.data?.find((x) => x.id === chosen) ?? cemeteries.data?.[0];
  const detail = useQuery({ queryKey: ['cemeteries', c?.id], queryFn: () => api<CemeteryDetail>(`/cemeteries/${c!.id}`), enabled: !!c });
  const statute = useQuery({ queryKey: ['statutes', c?.statuteId], queryFn: () => api<StatuteDetail>(`/statutes/${c!.statuteId}`), enabled: !!c });
  const types = statute.data?.graveTypes.filter((t) => !t.archivedAt);

  return (
    <div className="page">
      <PageHead title={tx('graves.new.title')} intro={tx('graves.card.intro')} />
      {cemeteries.data && !c ? <Need title="graves.card.needCemetery" hint="graves.card.needCemeteryHint" to="/friedhoefe" action="graves.cemeteries.title" />
        : types?.length === 0 ? <Need title="graves.card.needType" hint="graves.card.needTypeHint" to="/einstellungen/satzung" action="graves.rules.title" />
          : !c || !types || !detail.data ? <Waiting q={cemeteries.error ? cemeteries : detail.error ? detail : statute} />
            : <CardForm key={c.id} me={me} cemeteries={cemeteries.data!} cemetery={detail.data} types={types} onCemetery={setChosen} />}
    </div>
  );
}

function Need({ title, hint, to, action }: Record<'title' | 'hint' | 'action', Parameters<ReturnType<typeof useText>>[0]> & { to: string }) {
  const tx = useText();
  return <div className="empty-state"><h3>{tx(title)}</h3><p>{tx(hint)}</p><Link className="btn btn-primary" to={to}>{tx(action)}</Link></div>;
}

function CardForm({ me, cemeteries, cemetery, types, onCemetery }: { me: Me; cemeteries: Cemetery[]; cemetery: CemeteryDetail; types: StatuteDetail['graveTypes']; onCemetery: (id: string) => void }) {
  const tx = useText();
  const qc = useQueryClient();
  const until = useProtectedUntil();
  const { busy, run, alert } = useSave();
  const [number, setNumber] = useState('');
  const [typeId, setTypeId] = useState(types[0]!.id);
  const [sectionId, setSectionId] = useState('');
  // Row ids of the burials; the values live in the form. `card` empties every other field for the next card.
  const [rows, setRows] = useState<number[]>([]);
  const [card, setCard] = useState(0);
  const [saved, setSaved] = useState<GraveDetail[]>([]);
  const first = useRef<HTMLInputElement>(null);
  const numberId = useId();
  const type = types.find((t) => t.id === typeId)!;
  const mayPeople = me.permissions.persons === 'write';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const end = readDay(String(f.get('end') ?? ''));
    await run(async () => {
      const g = await api<GraveDetail>('/graves/cards', { method: 'POST', body: {
        cemeteryId: cemetery.id, number, typeId, sectionId: sectionId || null, places: numberOf(f, 'places') ?? undefined, occupancyKnown: f.get('known') === 'on',
        holderName: textOf(f, 'holder'), holderAddress: textOf(f, 'address'), rightEndsOn: end.day, rightEndsText: end.text,
        burials: rows.map((r) => {
          const day = readDay(String(f.get(`buried-${r}`) ?? ''));
          return { lastName: textOf(f, `last-${r}`) ?? '', firstNames: textOf(f, `first-${r}`), kind: textOf(f, `kind-${r}`), buriedOn: day.day, buriedText: day.text, placeNo: numberOf(f, `place-${r}`) };
        }),
      } });
      setSaved((s) => [g, ...s].slice(0, 5));
      setNumber(nextNumber(g.number) ?? '');
      setRows([]);
      setCard((n) => n + 1);
      first.current?.focus();
      first.current?.select();
      void qc.invalidateQueries({ queryKey: ['graves'] });
      void qc.invalidateQueries({ queryKey: ['cemeteries'] });
      void qc.invalidateQueries({ queryKey: ['overview-counts'] });
    });
  }

  return (
    <div className="card-entry">
      <form className="form" onSubmit={(e) => void submit(e)}>
        {cemeteries.length > 1 && <SelectField label={tx('graves.card.cemetery')} value={cemetery.id} onChange={(e) => onCemetery(e.target.value)}>{cemeteries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>}
        <div className="form-row">
          <div className="field">
            <label htmlFor={numberId}>{tx('graves.card.number')}</label>
            <input id={numberId} ref={first} className="input" required maxLength={60} autoComplete="off" autoFocus value={number} onChange={(e) => setNumber(e.target.value)} />
          </div>
          <SelectField label={tx('graves.card.type')} value={typeId} onChange={(e) => setTypeId(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
        </div>
        {/* Everything below starts empty for the next card. */}
        <div className="form" key={card}>
          <div className="form-row">
            {mayPeople && <Field label={tx(type.hasRight ? 'graves.card.holder' : 'graves.card.holderCare')} name="holder" maxLength={200} autoComplete="off" hint={tx('graves.card.holderHint')} />}
            {type.hasRight && <DayField label={tx('graves.card.end')} name="end" />}
          </div>
          <fieldset className="card-burials">
            <legend>{tx('graves.card.burials')}</legend>
            {rows.map((r, i) => (
              <div key={r} className="card-burial">
                <Field label={tx('graves.card.lastName')} name={`last-${r}`} required maxLength={120} autoComplete="off" autoFocus />
                <Field label={tx('graves.card.firstNames')} name={`first-${r}`} maxLength={160} autoComplete="off" />
                <DayField label={tx('graves.card.buried')} name={`buried-${r}`} />
                <SelectField label={tx('graves.card.kind')} name={`kind-${r}`} defaultValue="">
                  <option value="">{tx('graves.card.kindUnknown')}</option>
                  {BURIAL_KINDS.map((k) => <option key={k} value={k}>{tx(`fh.kind.${k}`)}</option>)}
                </SelectField>
                <Field label={tx('graves.card.placeNo')} name={`place-${r}`} type="number" min={1} max={40} />
                <button type="button" className="icon-btn" aria-label={tx('graves.card.removeBurial', { n: i + 1 })} onClick={() => setRows(rows.filter((x) => x !== r))}><X size={20} aria-hidden /></button>
              </div>
            ))}
            <button type="button" className="btn" disabled={rows.length >= 20} onClick={() => setRows([...rows, (rows.at(-1) ?? 0) + 1])}>{tx('graves.card.addBurial')}</button>
          </fieldset>
          <CheckField name="known" label={tx('graves.card.known')} hint={tx('graves.card.knownHint')} />
          <details className="card-more">
            <summary>{tx('graves.card.more')}</summary>
            <div className="form">
              {mayPeople && <Field label={tx('graves.card.address')} name="address" maxLength={300} autoComplete="off" hint={tx('graves.card.addressHint')} />}
              <div className="form-row">
                <SelectField label={tx('graves.card.section')} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                  <option value="">{tx('graves.card.noSection')}</option>
                  {cemetery.sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </SelectField>
                <Field label={tx('graves.edit.places')} name="places" type="number" min={1} max={40} placeholder={String(type.places)} hint={tx('graves.card.placesHint')} />
              </div>
            </div>
          </details>
        </div>
        {alert}
        <p className="actions-row"><button className="btn btn-primary" disabled={busy}>{tx('graves.card.save')}</button></p>
      </form>
      <div role="status">{saved.length > 0 && <p className="alert alert-ok">{tx('graves.card.done')}</p>}</div>
      {saved.length > 0 && (
        <section aria-labelledby={`${numberId}-r`}>
          <h2 id={`${numberId}-r`}>{tx('graves.card.recent')}</h2>
          <ul className="rows">
            {saved.map((g) => <li key={g.id} className="recent"><Link to={`/graeber/${g.id}`}>{tx('graves.page.heading', { number: g.number })}</Link><span>{tx('fh.until')} {until(g.status)}</span><StateWord status={g.status} /></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
