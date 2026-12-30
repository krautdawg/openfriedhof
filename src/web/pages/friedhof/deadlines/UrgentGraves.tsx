import { Link } from 'react-router';
import type { Deadline } from '../../../../shared/friedhof/deadlines.ts';
import { useText } from '../../../lang/index.ts';
import { StatusSection } from '../shared/Section.tsx';
import { useDeadlineText } from './useDeadlineText.ts';

/**
 * What a person has to do next: one row per deadline with grave, what is wrong, why, the drawing and one button (DESIGN.md,
 * "Urgent list"). Only the first row has the filled button. The overview shows the first three, /fristen all of them.
 */
export function UrgentGraves({ items }: { items: Deadline[] }) {
  const tx = useText();
  const say = useDeadlineText();
  return (
    <ol className="urgent">
      {items.map((d, i) => {
        const s = say(d);
        return (
          <li key={d.key}>
            <Link className="nr" to={`/graeber/${d.grave.id}`} aria-label={tx('rights.graveNo', { number: d.grave.number })}>{d.grave.number}</Link>
            <div className="what"><h3>{s.title}</h3><p>{s.why}</p><StatusSection status={d.status} /></div>
            <Link className={`btn${i === 0 ? ' btn-primary' : ''}`} to={s.to} aria-label={tx('rights.graveDo', { action: s.button, number: d.grave.number })}>{s.button}</Link>
          </li>
        );
      })}
    </ol>
  );
}
