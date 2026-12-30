import { Check } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useText } from '../../../lang/index.ts';

/** "So wird gerechnet": one line per step, the result last and large. Used for extensions, fees and rest periods. */
export function Reckoning({ title, lines, total, hint }: { title: string; lines: { label: ReactNode; value: ReactNode }[]; total?: { label: ReactNode; value: ReactNode }; hint?: ReactNode }) {
  const id = useId();
  return (
    <section className="reckon" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <dl>
        {lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}
        {total && <div className="total"><dt>{total.label}</dt><dd>{total.value}</dd></div>}
      </dl>
      {hint && <p className="reckon-hint">{hint}</p>}
    </section>
  );
}

/** Named steps of a longer entry; `current` counts from 0. */
export function StepBar({ steps, current }: { steps: string[]; current: number }) {
  const tx = useText();
  return (
    <ol className="stepbar" aria-label={tx('fh.steps', { n: current + 1, total: steps.length })}>
      {steps.map((s, i) => <li key={s} className={i < current ? 'done' : undefined} aria-current={i === current ? 'step' : undefined}>{i < current && <Check size={20} aria-hidden />}{s}{i < current && <span className="sr-only"> ({tx('fh.steps.done')})</span>}</li>)}
    </ol>
  );
}

/** Two to four choices as joined fields (radio buttons, so arrow keys work). */
export function Choice<T extends string>({ legend, options, value, onChange }: { legend: string; options: readonly { value: T; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className="seg">
      <legend>{legend}</legend>
      {options.map((o) => <label key={o.value}><input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} /><span>{o.label}</span></label>)}
    </fieldset>
  );
}
