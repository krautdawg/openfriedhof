import { useQuery } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { PERMANENT_REST } from '../../../../shared/friedhof/common.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { StatuteDetail } from '../../../../shared/friedhof/law.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import type { CemeteryDetail } from '../cemeteries/index.tsx';
import { AreaField, CheckField, numberOf, SelectField, textOf, useSave, Waiting } from './form.tsx';

/** Everything a person may type about a grave: its state is not among it. */
export function EditGrave({ grave: g, onClose, onChange }: { grave: GraveDetail; onClose: () => void; onChange: () => void }) {
  const tx = useText();
  const navigate = useNavigate();
  const formId = useId();
  const { busy, run, alert } = useSave();
  const [deleting, setDeleting] = useState(false);
  const cemetery = useQuery({ queryKey: ['cemeteries', g.cemeteryId], queryFn: () => api<CemeteryDetail>(`/cemeteries/${g.cemeteryId}`) });
  const statuteId = cemetery.data?.statuteId;
  const statute = useQuery({ queryKey: ['statutes', statuteId], queryFn: () => api<StatuteDetail>(`/statutes/${statuteId}`), enabled: !!statuteId });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      number: textOf(f, 'number'), typeId: textOf(f, 'type'), places: numberOf(f, 'places'), sectionId: textOf(f, 'section'), blockedReason: textOf(f, 'blocked'), reservedNote: textOf(f, 'reserved'), reservedUntil: textOf(f, 'reservedUntil'),
      permanentRest: textOf(f, 'permanent'), occupancyKnown: f.get('known') === 'on', note: textOf(f, 'note'),
    };
    if (await run(() => api(`/graves/${g.id}`, { method: 'PATCH', body, ifMatch: versionOf(new Date(g.updatedAt)) }))) {
      onChange();
      onClose();
    }
  }
  async function remove() {
    if (await run(() => api(`/graves/${g.id}`, { method: 'DELETE' }))) {
      void navigate('/graeber', { replace: true });
      onChange();
    }
  }

  return (
    <Sheet title={tx('graves.edit')} open onClose={onClose} footer={statute.data && <><button className="btn btn-ghost" onClick={onClose}>{tx('shell.cancel')}</button><button className="btn btn-primary" form={formId} disabled={busy}>{tx('shell.save')}</button></>}>
      {!cemetery.data || !statute.data ? <Waiting q={cemetery.error ? cemetery : statute} /> : (
        <form id={formId} className="form" onSubmit={(e) => void submit(e)}>
          <p className="muted">{tx('graves.edit.hint')}</p>
          {alert}
          <div className="form-row">
            <Field label={tx('graves.card.number')} name="number" required maxLength={60} defaultValue={g.number} />
            <Field label={tx('graves.edit.places')} name="places" type="number" required min={1} max={40} defaultValue={g.places} />
          </div>
          <SelectField label={tx('graves.card.type')} name="type" defaultValue={g.typeId}>{statute.data.graveTypes.filter((t) => !t.archivedAt || t.id === g.typeId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
          <SelectField label={tx('graves.card.section')} name="section" defaultValue={g.sectionId ?? ''}>
            <option value="">{tx('graves.card.noSection')}</option>
            {cemetery.data.sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </SelectField>
          <CheckField name="known" label={tx('graves.edit.known')} hint={tx('graves.edit.knownHint')} defaultChecked={g.occupancyKnown} />
          <Field label={tx('graves.edit.blocked')} name="blocked" minLength={3} maxLength={300} defaultValue={g.blockedReason ?? ''} hint={tx('graves.edit.blockedHint')} />
          <Field label={tx('graves.edit.reserved')} name="reserved" minLength={3} maxLength={300} defaultValue={g.reservedNote ?? ''} hint={tx('graves.edit.reservedHint')} />
          <Field label={tx('graves.edit.reservedUntil')} name="reservedUntil" type="date" defaultValue={g.reservedUntil ?? ''} hint={tx('graves.edit.reservedUntilHint')} />
          <SelectField label={tx('graves.edit.permanent')} name="permanent" defaultValue={g.permanentRest ?? ''}>
            <option value="">{tx('graves.edit.permanent.none')}</option>
            {PERMANENT_REST.map((k) => <option key={k} value={k}>{tx(`graves.edit.permanent.${k}`)}</option>)}
          </SelectField>
          <AreaField label={tx('graves.page.note')} name="note" maxLength={4000} defaultValue={g.note ?? ''} />
          {g.deletable && (
            <div className="grave-delete">
              <p>{tx('graves.edit.deleteHint')}</p>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => (deleting ? void remove() : setDeleting(true))}>{deleting ? tx('graves.edit.deleteNow', { number: g.number }) : tx('graves.edit.delete')}</button>
            </div>
          )}
        </form>
      )}
    </Sheet>
  );
}
