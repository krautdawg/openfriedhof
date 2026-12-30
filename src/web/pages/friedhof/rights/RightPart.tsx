import { Link } from 'react-router';
import { useText } from '../../../lang/index.ts';
import type { GravePartProps } from '../shared/gravePart.ts';
import { Holder, History } from './Holder.tsx';
import { LoadFailed, mayWrite, useRights } from './parts.tsx';

/** Holder, successor, end and history of the right of use: a section of the grave page. */
export function RightPart({ me, grave: g }: GravePartProps) {
  const tx = useText();
  const q = useRights(g.id);
  const open = q.data?.find((r) => !r.closedOn);
  const write = mayWrite(me);
  return (
    <section aria-labelledby="right-part">
      <h2 id="right-part">{tx('rights.part.title')}</h2>
      {q.isError ? <LoadFailed again={() => void q.refetch()} /> : q.data && (
        <>
          {open ? <Holder right={open} hasRight={g.hasRight} me={me} /> : <p className="part-none">{tx(g.hasRight ? 'rights.part.none' : 'rights.part.noneCharge')}</p>}
          {(open || write) && <div className="actions-row"><Link className="btn" to={`/graeber/${g.id}/recht`}>{tx(!write ? 'rights.part.view' : !open ? (g.hasRight ? 'rights.grant' : 'rights.grant.charge') : g.hasRight ? 'rights.part.open' : 'rights.part.openCharge')}</Link></div>}
          {q.data.length > 0 && <details className="right-history"><summary>{tx('rights.history')}</summary><History rights={q.data} /></details>}
        </>
      )}
    </section>
  );
}
