import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { Me } from '../../../../shared/auth.ts';
import { STEP_KINDS } from '../../../../shared/friedhof/common.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { GraveStep, LETTER_KINDS } from '../../../../shared/friedhof/rights.ts';
import { Field } from '../../../components/Field.tsx';
import { useText } from '../../../lang/index.ts';
import { api, ApiError, uploadFile } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { Area, FormSheet, LoadFailed, SaveError, useSave, useSteps, value, Waiting } from './parts.tsx';

export type LetterKind = (typeof LETTER_KINDS)[number];
export type StepKind = Exclude<GraveStep['kind'], 'cleared'>;
const FILE_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';
const fileUrl = (graveId: string, fileId: string) => `/api/v1/graves/${graveId}/files/${fileId}?inline=true`;

/** What was done at the grave, newest first, each with its papers. */
export function StepList({ grave: g, me, limit }: { grave: GraveDetail; me: Me; limit?: number }) {
  const tx = useText();
  const f = useFormat();
  const q = useSteps(g.id);
  if (q.isError) return <LoadFailed again={() => void q.refetch()} />;
  if (!q.data) return <Waiting />;
  if (!q.data.length) return <p className="part-none">{tx('rights.steps.none')}</p>;
  return (
    <ul className="right-log">
      {q.data.slice(0, limit).map((s) => (
        <li key={s.id}>
          <time dateTime={s.doneOn}>{f.day(s.doneOn)}</time>
          <div>
            <p><b>{tx(`rights.step.${s.kind}`)}</b>{s.person && ` ${tx('rights.step.to', { name: s.person.name })}`}</p>
            {s.aboutEnd && <p className="muted">{tx('rights.step.about', { day: f.day(s.aboutEnd) })}</p>}
            {s.text && <p className="pre">{s.text}</p>}
            {s.files.map((x) => <p key={x.id}><a href={fileUrl(g.id, x.id)} target="_blank" rel="noreferrer">{x.name}</a></p>)}
            {s.createdBy && <p className="muted">{s.createdBy}</p>}
            {me.permissions.graves === 'write' && !limit && s.kind !== 'cleared' && <AddFile grave={g} step={s} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

function AddFile({ grave: g, step: s }: { grave: GraveDetail; step: GraveStep }) {
  const tx = useText();
  const qc = useQueryClient();
  const id = useId();
  const { busy, error, save } = useSave();
  return (
    <div className="add-file">
      <label className="linklike" htmlFor={id}>{tx(busy ? 'rights.file.loading' : 'rights.file.add')}</label>
      <input id={id} type="file" className="sr-only" accept={FILE_TYPES} disabled={busy} onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void save(async () => { await uploadFile(`/graves/${g.id}/files`, file, { stepId: s.id }); await qc.invalidateQueries({ queryKey: ['graves', g.id] }); });
      }} />
      <SaveError error={error} />
    </div>
  );
}

/** Something that was done outside the app: a sign put up, a letter written by hand, things removed. */
export function StepSheet({ grave: g, kind: preset, onClose, onDone }: { grave: GraveDetail; kind?: StepKind; onClose: () => void; onDone: (text: string) => void }) {
  const tx = useText();
  const id = useId();
  const { busy, error, save } = useSave();
  const [kind, setKind] = useState<StepKind | ''>(preset ?? '');
  const today = todayLocal();
  return (
    <FormSheet title={tx(preset ? `rights.record.${preset as 'sign'}` : 'rights.record')} submit={tx('rights.record.do')} busy={busy} error={error} disabled={!kind} onClose={onClose}
      onSubmit={(f) => void save(async () => {
        const step = await api<GraveStep>(`/graves/${g.id}/steps`, { method: 'POST', body: { kind, doneOn: value(f, 'day'), text: value(f, 'text') } });
        const file = f.get('file') as File;
        try {
          if (file.size) await uploadFile(`/graves/${g.id}/files`, file, { stepId: step.id });
          onDone(tx('rights.record.done'));
        } catch (err) {
          // The step is on record and stays; only the file has to be added again, in the list.
          if (!(err instanceof ApiError)) throw err;
          onDone(tx('rights.record.noFile', { why: err.problem.title }));
        }
      })}>
      {!preset && (
        <div className="field">
          <label htmlFor={id}>{tx('rights.record.what')}</label>
          <select id={id} className="select" required value={kind} onChange={(e) => setKind(e.target.value as StepKind)}>
            <option value="" disabled>{tx('rights.record.choose')}</option>
            {STEP_KINDS.filter((k) => k !== 'cleared').map((k) => <option key={k} value={k}>{tx(`rights.step.${k}`)}</option>)}
          </select>
        </div>
      )}
      <Field label={tx('rights.record.day')} hint={tx('rights.record.dayHint')} name="day" type="date" max={today} defaultValue={today} required />
      <Area name="text" label={tx('rights.record.text')} hint={kind === 'sign' ? tx('rights.record.signHint') : undefined} maxLength={4000} />
      <Field label={tx('rights.record.file')} hint={tx('rights.record.fileHint')} name="file" type="file" accept={FILE_TYPES} />
    </FormSheet>
  );
}

/** A paper from the text the operator adopted: look at it first, then it is made, stored and recorded in one go. */
export function LetterSheet({ grave: g, kind, onClose, onDone }: { grave: GraveDetail; kind: LetterKind; onClose: () => void; onDone: (text: string) => void }) {
  const tx = useText();
  const { busy, error, save } = useSave();
  const today = todayLocal();
  // The browser cannot tell us why a preview in a new tab failed, so the sheet asks first.
  const url = `/graves/${g.id}/letters/preview.pdf?kind=${kind}`;
  const preview = useQuery({
    queryKey: ['graves', g.id, 'preview', kind], retry: false, gcTime: 0,
    queryFn: async () => {
      const res = await fetch(`/api/v1${url}`, { credentials: 'same-origin' });
      if (!res.ok) throw new ApiError(await res.json());
      return true;
    },
  });
  const missing = preview.error instanceof ApiError ? preview.error : undefined;
  return (
    <FormSheet title={tx(`rights.letter.${kind}`)} submit={tx('rights.letter.do')} busy={busy} error={error} disabled={!!missing} onClose={onClose}
      onSubmit={(f) => void save(async () => { await api(`/graves/${g.id}/letters`, { method: 'POST', body: { kind, doneOn: value(f, 'day') } }); onDone(tx('rights.letter.done')); })}>
      <SaveError error={missing} plain />
      <p>{tx(`rights.letter.${kind}.what`)}</p>
      {preview.data && <p><a href={`/api/v1${url}`} target="_blank" rel="noreferrer">{tx('rights.letter.preview')}</a></p>}
      <Field label={tx('rights.letter.day')} hint={tx('rights.letter.dayHint')} name="day" type="date" max={today} defaultValue={today} required />
    </FormSheet>
  );
}
