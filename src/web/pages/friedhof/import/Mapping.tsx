import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { BURIAL_FIELDS, GRAVE_FIELDS, MAX_BURIALS_PER_ROW, type ImportDetail, type ImportMapping, type importRowList } from '../../../../shared/friedhof/imports.ts';
import type { StatuteDetail } from '../../../../shared/friedhof/law.ts';
import type { z } from 'zod';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useRestWord } from '../shared/Status.tsx';
import { problemOf } from './parts.tsx';

const RIGHT = GRAVE_FIELDS.filter((x) => x.startsWith('right') || x.startsWith('holder'));
const GRAVE = GRAVE_FIELDS.filter((x) => !RIGHT.includes(x));

/** Which column means what, and which word is which grave type. Open while something is missing, else one line. */
export function Mapping({ run, statuteId, onDone }: { run: ImportDetail; statuteId: string | undefined; onDone: (d: ImportDetail) => void }) {
  const tx = useText();
  const rest = useRestWord();
  const [m, setMapping] = useState<ImportMapping>(run.mapping);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const statute = useQuery({ queryKey: ['statutes', statuteId], enabled: !!statuteId, queryFn: () => api<StatuteDetail>(`/statutes/${statuteId}`) });
  const first = useQuery({ queryKey: ['import-rows', run.id, 'first'], queryFn: () => api<z.infer<typeof importRowList>>(`/imports/${run.id}/rows`) });
  const example = (h: string) => first.data?.items.find((r) => r.cells[h])?.cells[h] ?? '';

  const columns = Object.entries(m.columns);
  const noNumber = !columns.some(([, x]) => x === 'number');
  const unknown = run.problems.filter((p) => p.code === 'type_unknown').map((p) => p.example);
  const words = [...new Set([...unknown, ...Object.keys(run.mapping.typeMap)])];
  const typeMissing = run.problems.some((p) => p.code === 'type_missing');
  const types = statute.data?.graveTypes.filter((t) => !t.archivedAt) ?? [];
  // As many persons in a row as the file has, and one more.
  const persons = run.layout === 'burials' ? 1 : Math.min(MAX_BURIALS_PER_ROW, Math.max(0, ...columns.map(([, x]) => Number(/^burial\.(\d)/.exec(x)?.[1] ?? 0))) + 1);

  const setColumn = (h: string, field: string) => {
    const { [h]: _, ...others } = m.columns;
    setMapping({ ...m, columns: field ? { ...others, [h]: field } : others });
  };
  const setType = (word: string, id: string) => {
    const { [word]: _, ...others } = m.typeMap;
    setMapping({ ...m, typeMap: id ? { ...others, [word]: id } : others });
  };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      onDone(await api<ImportDetail>(`/imports/${run.id}/mapping`, { method: 'PUT', body: m }));
    } catch (e) {
      setError(problemOf(e));
      setBusy(false);
    }
  };
  const typeSelect = (id: string, label: string, value: string, choose: (id: string) => void) => (
    <select id={id} className="select" aria-label={label} value={value} onChange={(e) => choose(e.target.value)}><option value="">{tx('import.types.choose')}</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
  );
  return (
    <details className="imp-map" open={noNumber || unknown.length > 0 || typeMissing || undefined}>
      <summary><h2>{tx('import.columns')}</h2><span>{tx('import.columns.done', { mapped: Object.keys(run.mapping.columns).length, total: run.header.length })}</span></summary>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {(words.length > 0 || typeMissing || m.graveTypeDefault) && (
          <fieldset className="imp-types">
            <legend>{tx('import.types')}</legend>
            <p className="hint">{tx('import.types.hint')}</p>
            <ul>
              {words.map((w, i) => <li key={w}><span>{w}</span>{typeSelect(`imp-type-${i}`, tx('import.types.word', { word: w }), m.typeMap[w] ?? '', (id) => setType(w, id))}</li>)}
              {(typeMissing || m.graveTypeDefault) && <li><span>{tx('import.types.none')}</span>{typeSelect('imp-type-default', tx('import.types.none'), m.graveTypeDefault ?? '', (id) => setMapping({ ...m, graveTypeDefault: id || null }))}</li>}
            </ul>
          </fieldset>
        )}
        {noNumber && <p className="alert alert-warn">{tx('import.columns.noNumber')}</p>}
        <table className="imp-cols">
          <thead><tr><th scope="col">{tx('import.columns.header')}</th><th scope="col">{tx('import.columns.example')}</th><th scope="col">{tx('import.columns.meaning')}</th></tr></thead>
          <tbody>
            {run.header.map((h) => (
              <tr key={h} className={m.columns[h] ? undefined : 'off'}>
                <th scope="row">{h}</th>
                <td>{example(h)}</td>
                <td>
                  <select className="select" aria-label={tx('import.columns.meaningOf', { column: h })} value={m.columns[h] ?? ''} onChange={(e) => setColumn(h, e.target.value)}>
                    <option value="">{tx('import.field.none')}</option>
                    <optgroup label={tx('import.group.grave')}>{GRAVE.map((x) => <option key={x} value={x}>{tx(`import.field.${x}`, { rest })}</option>)}</optgroup>
                    {Array.from({ length: persons }, (_, i) => i + 1).map((n) => {
                      const group = persons === 1 ? tx('import.group.burial') : tx('import.group.burialN', { n });
                      // The closed select shows only the option, so it names the person too.
                      return <optgroup key={n} label={group}>{BURIAL_FIELDS.map((x) => <option key={x} value={`burial.${n}.${x}`}>{group}: {tx(`import.field.b.${x}`, { rest })}</option>)}</optgroup>;
                    })}
                    <optgroup label={tx('import.group.right')}>{RIGHT.map((x) => <option key={x} value={x}>{tx(`import.field.${x}`)}</option>)}</optgroup>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">{tx('import.columns.hint')}</p>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        <button className="btn" disabled={busy || JSON.stringify(m) === JSON.stringify(run.mapping)}>{tx('import.columns.save')}</button>
      </form>
    </details>
  );
}
