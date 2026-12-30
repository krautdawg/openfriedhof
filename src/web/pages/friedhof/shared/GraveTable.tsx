import { Link } from 'react-router';
import type { GraveRow } from '../../../../shared/friedhof/graves.ts';
import { useText } from '../../../lang/index.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { listAxis } from './bars.ts';
import { Section, StatusSection } from './Section.tsx';
import { Planned, StateWord, useProtectedUntil } from './Status.tsx';

/** Graves on one time axis (DESIGN.md, "Grave field"): the overview and the list show the same rows. Up to 760 px each row is a block. */
export function GraveTable({ rows, label }: { rows: GraveRow[]; label: string }) {
  const tx = useText();
  const until = useProtectedUntil();
  const axis = listAxis(todayLocal());
  return (
    <table className="graves" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">{tx('fh.grave')}</th>
          <th scope="col" className="ax"><div className="s-only-axis"><Section small years axis={axis} over={[]} under={[]} /></div><span className="sr-only">{tx('fh.axisFrom', { year: axis[0].slice(0, 4) })}</span></th>
          <th scope="col">{tx('fh.until')}</th>
          <th scope="col">{tx('fh.state')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((g) => (
          <tr key={g.id}>
            <th scope="row"><Link to={`/graeber/${g.id}`}>{g.number}</Link><small>{g.typeName}, {tx(g.places === 1 ? 'fh.places.one' : 'fh.places.many', { count: g.places })}{g.formerNumbers.length > 0 && `, ${tx('fh.former', { numbers: g.formerNumbers.join(', ') })}`}</small></th>
            <td className="ax"><StatusSection status={g.status} rightFrom={g.rightFrom} restFrom={g.restFrom} axis={axis} /></td>
            <td className="n"><span className="only-sm">{tx('fh.until')}: </span>{until(g.status)}</td>
            <td><StateWord status={g.status} /><Planned grave={g} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
