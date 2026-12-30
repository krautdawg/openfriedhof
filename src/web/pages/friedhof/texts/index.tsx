import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CircleDashed } from 'lucide-react';
import type { Me } from '../../../../shared/auth.ts';
import type { TextTemplate } from '../../../../shared/friedhof/texts.ts';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { ErrorBox, LoadError, useWrite } from '../notices/parts.tsx';
import '../notices/notices.css';

const KEY = ['fees', 'texts'];

/** /einstellungen/texte, inside the settings layout: the operator's own texts, each valid only once adopted. */
export function Texts({ me }: { me: Me }) {
  const tx = useText();
  const f = useFormat();
  useTitle(tx('fees.texts.title'));
  const q = useQuery({ queryKey: KEY, queryFn: () => api<TextTemplate[]>('/text-templates') });
  const [open, setOpen] = useState<string>();
  const mayWrite = me.permissions.settings === 'write';
  return (
    <>
      <h2>{tx('fees.texts.title')}</h2>
      <p className="muted" style={{ marginBlock: 'var(--s-3) var(--s-5)', maxWidth: '62ch' }}>{tx('fees.texts.intro')}</p>
      {q.isError && <LoadError error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending && <div className="skeleton" style={{ width: 280 }} />}
      {q.data && (
        <ul className="rows fee-rows">
          {q.data.map((t) => {
            const name = tx(`fees.texts.key.${t.key}`);
            const Icon = t.adoptedAt ? Check : CircleDashed;
            return (
              <li key={t.key}>
                <div>
                  <h3>{name}</h3>
                  <p className="muted">{tx(`fees.texts.for.${t.key}`)}</p>
                  <span className={`state${t.adoptedAt ? '' : ' state--unclear'}`}><Icon size={22} aria-hidden />{t.adoptedAt ? tx('fees.texts.adopted', { day: f.date(t.adoptedAt) }) : tx(t.updatedAt ? 'fees.texts.changed' : 'fees.texts.example')}</span>
                </div>
                {open !== t.key && <button type="button" className="btn" aria-label={tx('fees.texts.editOf', { what: name })} onClick={() => setOpen(t.key)}>{tx('fees.texts.edit')}</button>}
                {open === t.key && <Editor t={t} mayWrite={mayWrite} onClose={() => setOpen(undefined)} />}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Editor({ t, mayWrite, onClose }: { t: TextTemplate; mayWrite: boolean; onClose: () => void }) {
  const tx = useText();
  const qc = useQueryClient();
  const [body, setBody] = useState(t.body);
  const { busy, error, run } = useWrite();
  const id = `text-${t.key}`;
  const put = async (path: string, method: string, payload: object) => {
    const next = await api<TextTemplate>(`/text-templates/${t.key}${path}`, { method, body: payload });
    qc.setQueryData<TextTemplate[]>(KEY, (all) => all?.map((x) => (x.key === t.key ? next : x)));
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(() => put('', 'PUT', { body }));
  };
  const changed = body !== t.body;
  return (
    <form className="form fee-full" noValidate onSubmit={save}>
      <div className="field">
        <label htmlFor={id}>{tx('fees.texts.body')}</label>
        <textarea id={id} className="textarea fee-text" lang="de" value={body} readOnly={!mayWrite} maxLength={6000} aria-describedby={`${id}-ph`} onChange={(e) => setBody(e.target.value)} />
        <div id={`${id}-ph`} className="hint">{tx('fees.texts.placeholders')} <span className="fee-names">{t.placeholders.map((p) => <code key={p}>{`{${p}}`}</code>)}</span></div>
      </div>
      <ErrorBox error={error} />
      {mayWrite && <p className="muted">{tx(changed || t.adoptedAt ? 'fees.texts.saveHint' : 'fees.texts.adoptHint')}</p>}
      <div className="actions-row" style={{ marginTop: 0 }}>
        {mayWrite && <button className={`btn${changed ? ' btn-primary' : ''}`} disabled={busy || !changed}>{tx('shell.save')}</button>}
        {mayWrite && !t.adoptedAt && <button type="button" className={`btn${changed ? '' : ' btn-primary'}`} disabled={busy || changed} onClick={() => void run(() => put('/adopt', 'POST', {}))}>{tx('fees.texts.adopt')}</button>}
        <button type="button" className="btn btn-ghost" onClick={onClose}>{tx('shell.close')}</button>
      </div>
    </form>
  );
}
