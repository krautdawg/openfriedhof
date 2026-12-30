import { useId, useState, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { useText } from '../../../lang/index.ts';
import { ApiError } from '../../../lib/api.ts';

/** Labelled select and textarea in the shape of components/Field.tsx, and saving with the error said out loud. */
export function SelectField({ label, hint, children, ...select }: { label: string; hint?: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" aria-describedby={hint && `${id}-hint`} {...select}>{children}</select>
      {hint && <span id={`${id}-hint`} className="hint">{hint}</span>}
    </div>
  );
}

export function AreaField({ label, hint, ...area }: { label: string; hint?: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} className="textarea" aria-describedby={hint && `${id}-hint`} {...area} />
      {hint && <span id={`${id}-hint`} className="hint">{hint}</span>}
    </div>
  );
}

export function CheckField({ label, hint, name, defaultChecked, checked, onChange, disabled }: { label: string; hint?: string; name?: string; defaultChecked?: boolean; checked?: boolean; onChange?: (on: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="field">
      <label className="check"><input type="checkbox" name={name} defaultChecked={defaultChecked} checked={checked} disabled={disabled} onChange={onChange && ((e) => onChange(e.target.checked))} aria-describedby={hint && `${id}-hint`} />{label}</label>
      {hint && <span id={`${id}-hint`} className="hint">{hint}</span>}
    </div>
  );
}

/** One write at a time; the server's sentence is the error text. */
export function useSave() {
  const tx = useText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error>();
  async function run(work: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      return true;
    } catch (err) {
      setError(err as Error);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const p = error instanceof ApiError ? error.problem : undefined;
  const text = error && (p ? [p.title, p.detail, ...(p.errors?.map((e) => e.message) ?? [])].filter(Boolean).join(' ') : tx('shell.tryAgain'));
  return { busy, run, alert: text ? <div className="alert alert-error" role="alert">{text}</div> : null };
}

/** What a page shows while its data is on the way or did not arrive. */
export function Waiting({ q }: { q: { error: Error | null; refetch: () => unknown } }) {
  const tx = useText();
  if (!q.error) return <div className="skeleton" style={{ height: '12rem' }} aria-hidden />;
  return (
    <div className="empty-state" role="alert">
      <h3>{tx('graves.loadFailed')}</h3>
      <p>{q.error instanceof ApiError ? [q.error.problem.title, q.error.problem.detail].filter(Boolean).join(' ') : ''}</p>
      <button className="btn" onClick={() => void q.refetch()}>{tx('graves.retry')}</button>
    </div>
  );
}

/** An empty input is no value. */
export const textOf = (f: FormData, name: string) => String(f.get(name) ?? '').trim() || null;
export const numberOf = (f: FormData, name: string) => (textOf(f, name) === null ? null : Number(textOf(f, name)));
