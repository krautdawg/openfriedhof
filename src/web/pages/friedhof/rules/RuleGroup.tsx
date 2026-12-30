import { useId, useState, type FormEvent } from 'react';
import type { SourceOf } from '../../../../shared/friedhof/common.ts';
import type { StatuteDetail, StatuteRules } from '../../../../shared/friedhof/law.ts';
import { versionOf } from '../../../../shared/version.ts';
import { Field } from '../../../components/Field.tsx';
import { useText, type TextKey } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { CheckField, numberOf, SelectField, textOf, useSave } from '../graves/form.tsx';
import type { GROUPS, Input, RuleRow, Unit } from './groups.ts';

type Text = ReturnType<typeof useText>;
export const amount = (tx: Text, n: number, unit: Unit) => (n === 1 ? tx(`graves.rules.u1.${unit}`) : tx(`graves.rules.u.${unit}`, { count: n }));

/** The value of a line in words, null when nothing is entered. */
function wordsOf(tx: Text, row: RuleRow, rules: StatuteRules): string | null {
  if (row.id === 'extensionYears') {
    const [min, max] = [rules.extensionMinYears, rules.extensionMaxYears];
    return min !== null && max !== null ? tx('graves.rules.yearsRange', { min, max }) : min !== null ? `${tx('graves.rules.f.min')}: ${min}` : max !== null ? `${tx('graves.rules.f.max')}: ${max}` : null;
  }
  const first = row.inputs[0]!;
  if (rules[first.key] === null) return null;
  return row.inputs.flatMap((i) => {
    const v = rules[i.key];
    if (v === null || v === false || i.key === 'latestUnit' || i.key === 'ashesUnit') return [];
    if (i.as === 'number') return [amount(tx, v as number, i.key === 'latestValue' ? rules.latestUnit! : i.key === 'ashesValue' ? rules.ashesUnit! : i.unit!)];
    return [i.as === 'tick' ? tx(i.words) : tx(`${i.words}${String(v)}` as TextKey)];
  }).join(', ');
}

/** Paragraph with address and reading day, or that it is the operator's own value. */
export function Source({ source }: { source: SourceOf | undefined }) {
  const tx = useText();
  const f = useFormat();
  if (!source) return null;
  if (source.origin === 'own') return <span>{tx('graves.rules.own')}</span>;
  return <span><a href={source.url ?? undefined} target="_blank" rel="noreferrer">{source.cite}</a>, {tx('graves.rules.readOn', { day: f.day(source.readOn) })}</span>;
}

function RuleInput({ input: i, label, value }: { input: Input; label: string; value: StatuteRules[Input['key']] }) {
  const tx = useText();
  const name = i.label ? tx(i.label) : i.as === 'number' && i.unit ? `${label} (${tx(`graves.rules.n.${i.unit}`)})` : label;
  if (i.as === 'tick') return <CheckField name={i.key} label={tx(i.words)} defaultChecked={value === true} />;
  if (i.as === 'number') return <Field label={name} name={i.key} type="number" min={i.min} max={i.max} defaultValue={value === null ? '' : String(value)} />;
  return (
    <SelectField label={name} name={i.key} defaultValue={value === null ? '' : String(value)}>
      <option value="">{tx('graves.rules.f.choose')}</option>
      {i.options.map((o) => <option key={o} value={o}>{tx(`${i.words}${o}` as TextKey)}</option>)}
    </SelectField>
  );
}

/** A few lines of the statute: read with their source, changed together. */
export function RuleGroup({ group, statute: s, mayWrite, onSaved }: { group: (typeof GROUPS)[number]; statute: StatuteDetail; mayWrite: boolean; onSaved: (s: StatuteDetail) => void }) {
  const tx = useText();
  const id = useId();
  const { busy, run, alert } = useSave();
  const [editing, setEditing] = useState(false);
  const title = tx(`graves.rules.group.${group.id}`);
  const nameOf = (r: RuleRow) => tx(`graves.rules.r.${r.id}` as TextKey);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = Object.fromEntries(group.rows.flatMap((r) => r.inputs).map((i) => [i.key, i.as === 'number' ? numberOf(f, i.key) : i.as === 'tick' ? f.get(i.key) === 'on' : textOf(f, i.key)]));
    if (await run(async () => onSaved(await api<StatuteDetail>(`/statutes/${s.id}`, { method: 'PATCH', body, ifMatch: versionOf(new Date(s.updatedAt)) })))) setEditing(false);
  }

  return (
    <section className="rule-group" id={`regeln-${group.id}`} aria-labelledby={id}>
      <div className="section-line">
        <h3 id={id}>{title}</h3>
        {mayWrite && !editing && <button className="btn" aria-label={tx('graves.rules.changeGroup', { group: title })} onClick={() => setEditing(true)}>{tx('graves.rules.change')}</button>}
      </div>
      {editing ? (
        <form className="form rule-form" onSubmit={(e) => void submit(e)}>
          {alert}
          {group.rows.map((r) => (
            <fieldset key={r.id}>
              {/* A single input carries the name of the rule itself. */}
              <legend className={r.inputs.length === 1 ? 'sr-only' : undefined}>{nameOf(r)}</legend>
              <div className="rule-inputs">{r.inputs.map((i) => <RuleInput key={i.key} input={i} label={nameOf(r)} value={s.rules[i.key]} />)}</div>
              {r.hint && <p className="hint">{tx(r.hint)}</p>}
            </fieldset>
          ))}
          <div className="actions-row"><button className="btn btn-primary" disabled={busy}>{tx('shell.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>{tx('shell.cancel')}</button></div>
        </form>
      ) : (
        <dl className="rule-lines">
          {group.rows.map((r) => {
            const words = wordsOf(tx, r, s.rules);
            return (
              <div key={r.id}>
                <dt>{nameOf(r)}</dt>
                <dd className={words ? undefined : r.needed ? 'lacks' : 'none'}>{words ?? tx(r.needed ? 'graves.rules.empty' : 'graves.rules.notUsed')}</dd>
                <dd className="from"><Source source={s.sources[r.inputs[0]!.key]} /></dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
