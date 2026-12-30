import { useState } from 'react';
import { CHECK_RESULTS, type CheckResult } from '../../../../shared/friedhof/common.ts';
import type { Marker, MarkerCheck } from '../../../../shared/friedhof/markers.ts';
import { Field } from '../../../components/Field.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError, uploadFile } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { Choice } from '../shared/Parts.tsx';

/** The result as the statement of the person who checked, never as a verdict of the app. */
export function useCheckLine() {
  const tx = useText();
  const f = useFormat();
  return (c: MarkerCheck) => tx('import.markers.last', { result: tx(`import.check.result.${c.result}`), tester: c.tester, day: f.day(c.checkedOn), method: c.method });
}

const AREA = { finding: 2000, action: 500 } as const;

/** One check of one stone. `next` is the stone after it on the round; saving then goes straight on. */
export function CheckSheet({ marker, tester, method, next, onClose, onSaved }: {
  marker: Marker; tester: string; method: string; next?: Marker | undefined; onClose: () => void;
  onSaved: (used: { tester: string; method: string }, goOn: boolean) => void;
}) {
  const tx = useText();
  const [c, setCheck] = useState({ checkedOn: todayLocal(), tester, method, finding: '', action: '', fixUntil: '' });
  const [result, setResult] = useState<CheckResult | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  /** A photo that is stored already is not sent again when the check itself is refused. */
  const [stored, setStored] = useState<{ file: File; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const set = (k: keyof typeof c) => (e: { target: { value: string } }) => setCheck({ ...c, [k]: e.target.value });
  const save = async (goOn: boolean) => {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      let fileId = stored?.file === photo ? stored?.id : undefined;
      if (photo && !fileId) {
        fileId = (await uploadFile<{ fileId: string }>(`/markers/${marker.id}/photo`, photo, {})).fileId;
        setStored({ file: photo, id: fileId });
      }
      await api(`/markers/${marker.id}/checks`, { method: 'POST', body: { ...c, result, fixUntil: result === 'ok' ? null : c.fixUntil || null, action: result === 'ok' ? null : c.action, fileId: fileId ?? null } });
      onSaved({ tester: c.tester, method: c.method }, goOn);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError({ type: 'client', title: String(e), status: 0 }));
      setBusy(false);
    }
  };
  const area = (k: keyof typeof AREA, label: string, required: boolean, hint?: string) => (
    <div className="field">
      <label htmlFor={`chk-${k}`}>{label}</label>
      <textarea id={`chk-${k}`} className="textarea" rows={2} maxLength={AREA[k]} required={required} value={c[k]} onChange={set(k)} aria-describedby={hint ? `chk-${k}-hint` : undefined} />
      {hint && <span id={`chk-${k}-hint`} className="hint">{hint}</span>}
    </div>
  );
  return (
    <Sheet title={tx('import.markers.checkOf', { number: marker.grave.number })} open onClose={onClose}
      footer={<><button className={next ? 'btn' : 'btn btn-primary'} form="chk" value="stay" disabled={busy}>{tx(busy ? 'import.check.saving' : 'shell.save')}</button>{next && <button className="btn btn-primary" form="chk" value="next" disabled={busy}>{tx('import.check.next', { number: next.grave.number })}</button>}</>}>
      {/* Return in a field saves and stays: the first button of the form. */}
      <form id="chk" className="form" onSubmit={(e) => { e.preventDefault(); void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'next'); }}>
        <p>{marker.description}</p>
        <div className="chk-result">
          <Choice legend={tx('import.check.result')} value={result} onChange={setResult} options={CHECK_RESULTS.map((r) => ({ value: r, label: tx(`import.check.result.${r}`) }))} />
        </div>
        {result && area('finding', tx(result === 'ok' ? 'import.check.note' : 'import.check.finding'), result !== 'ok')}
        {result && result !== 'ok' && (
          <>
            {area('action', tx(result === 'danger' ? 'import.check.action.danger' : 'import.check.action'), result === 'danger', tx('import.check.action.hint'))}
            <Field label={tx('import.check.fixUntil')} type="date" min={c.checkedOn} value={c.fixUntil} onChange={set('fixUntil')} error={error?.fieldError('fixUntil')} />
          </>
        )}
        <div className="field">
          <label htmlFor="chk-photo">{tx('import.check.photo')}</label>
          <input id="chk-photo" type="file" className="input input-file" accept="image/jpeg,image/png,image/webp" capture="environment" aria-describedby="chk-photo-hint" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
          <span id="chk-photo-hint" className="hint">{tx('import.check.photo.hint')}</span>
        </div>
        <Field label={tx('import.check.tester')} required minLength={2} maxLength={120} value={c.tester} onChange={set('tester')} />
        <Field label={tx('import.check.method')} required minLength={2} maxLength={200} hint={tx('import.check.method.hint')} value={c.method} onChange={set('method')} />
        <Field label={tx('import.check.day')} type="date" required max={todayLocal()} value={c.checkedOn} onChange={set('checkedOn')} />
        {error && <p className="alert alert-error" role="alert">{[error.problem.title, error.problem.errors?.[0]?.message ?? error.problem.detail].filter(Boolean).join(' ')}</p>}
        <p className="hint">{tx('import.check.fixed')}</p>
      </form>
    </Sheet>
  );
}
