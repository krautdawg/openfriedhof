import type { Me } from '../../../../shared/auth.ts';
import type { Right } from '../../../../shared/friedhof/rights.ts';
import { TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { useText } from '../../../lang/index.ts';
import { useFormat } from '../../../lib/format.ts';

/** Who holds the right and who follows, with what the office knows about reaching them. Names only for readers of persons. */
export function Holder({ right: r, hasRight, me }: { right: Right; hasRight: boolean; me: Me }) {
  const tx = useText();
  const f = useFormat();
  const sees = (me.permissions.persons ?? 'none') !== 'none';
  return (
    <ul className="rows">
      <li>
        {r.holder ? <b><Link to={`/personen/${r.holder.id}`}>{r.holder.name}</Link></b> : <b>{tx(r.holderKnown ? 'rights.holder.hidden' : 'rights.holder.unknown')}</b>}
        <span>{tx(hasRight ? (r.startsOn ? 'rights.holder.since' : 'rights.holder') : 'rights.holder.charge', { day: f.day(r.startsOn) })}</span>
        {r.holderDiedOn && <span className="state state--gap"><TriangleAlert size={22} aria-hidden />{tx('rights.holder.died', { day: f.day(r.holderDiedOn) })}</span>}
        {r.addressUnknownSince && <span className="state state--gap"><TriangleAlert size={22} aria-hidden />{tx('rights.holder.noAddress', { day: f.day(r.addressUnknownSince) })}</span>}
        {r.holderNote && <span className="muted">{r.holderNote}</span>}
      </li>
      {hasRight && sees && (
        <li>
          <b>{r.successor ? <Link to={`/personen/${r.successor.id}`}>{r.successor.name}</Link> : tx('rights.successor.none')}</b>
          <span>{r.successor ? tx(r.successorAgreedOn ? 'rights.successor.agreed' : 'rights.successor.open', { day: f.day(r.successorAgreedOn) }) : tx('rights.successor.ask')}</span>
        </li>
      )}
    </ul>
  );
}

/** Every change of every right of the grave, newest first: old and new state, reason, who wrote it down. */
export function History({ rights }: { rights: Right[] }) {
  const tx = useText();
  const f = useFormat();
  const events = rights.flatMap((r) => r.events.map((e) => ({ ...e, right: r }))).sort((a, b) => b.id.localeCompare(a.id));
  if (!events.length) return null;
  const words = (e: (typeof events)[number]) => {
    const [from, to] = [f.day(e.oldEndsOn), f.day(e.newEndsOn)];
    const names = e.oldHolder && e.newHolder ? { from: e.oldHolder.name, to: e.newHolder.name } : null;
    switch (e.kind) {
      case 'granted': case 'taken_over': return tx(to ? `rights.event.${e.kind}` : `rights.event.${e.kind}.open`, { to, name: e.newHolder?.name ?? '' });
      case 'extended': return tx('rights.event.extended', { from, to });
      case 'transferred': return names ? tx('rights.event.transferred', names) : tx('rights.event.transferred.short');
      case 'corrected': {
        const start = (e.calculation as { startsOn?: [string | null, string | null] } | null)?.startsOn;
        const open = tx('rights.event.unknown');
        return [
          e.oldEndsOn !== e.newEndsOn && tx('rights.event.corrected.end', { from: from || open, to: to || open }),
          start && tx('rights.event.corrected.start', { from: f.day(start[0]) || open, to: f.day(start[1]) || open }),
          names && names.from !== names.to && tx('rights.event.corrected.holder', names),
        ].filter(Boolean).join(' ') || tx('rights.event.corrected');
      }
      case 'closed': return tx(`rights.event.closed.${e.right.closedReason ?? 'lapsed'}`);
    }
  };
  return (
    <ul className="right-log">
      {events.map((e) => (
        <li key={e.id}>
          <time dateTime={e.happenedOn}>{f.day(e.happenedOn)}</time>
          <div><p>{words(e)}</p>{(e.reason || e.createdBy) && <p className="muted">{[e.reason, e.createdBy].filter(Boolean).join(' · ')}</p>}</div>
        </li>
      ))}
    </ul>
  );
}
