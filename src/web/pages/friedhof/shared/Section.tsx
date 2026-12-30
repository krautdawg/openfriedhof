import type { CSSProperties } from 'react';
import type { GraveStatus } from '../../../../shared/friedhof/status.ts';
import { useText } from '../../../lang/index.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useRestWord } from './Status.tsx';
import { at, listAxis, statusBars, ticks, type Axis, type Bar } from './bars.ts';

const pos = (a: number, b = a) => ({ '--a': a.toFixed(2), '--b': b.toFixed(2) }) as CSSProperties;

function Row({ bars, axis, now, below }: { bars: Bar[]; axis: Axis; now: number; below?: boolean }) {
  const placed = bars.map((b) => ({ ...b, a: b.from ? at(b.from, axis) : 0, b: b.to ? at(b.to, axis) : 100 }));
  const texts = placed.some((b) => b.label) && (
    <div className="s-ts">
      {/* A text that begins just before today moves clear of the mark. */}
      {placed.map((b, i) => b.label && <span key={i} className={`s-t ${b.kind}${now > b.a && now - b.a < 3 ? ' late' : ''}`} style={pos(b.a, b.b)}>{b.label}</span>)}
    </div>
  );
  return (
    <div className="s-row">
      {!below && texts}
      <div className="s-bars" aria-hidden>{placed.map((b, i) => <i key={i} className={`s-bar ${b.kind}${b.to === null && b.kind !== 'unknown' ? ' endless' : ''}`} style={pos(b.a, b.b)} />)}</div>
      {below && texts}
    </div>
  );
}

/**
 * The ground line (DESIGN.md): the right of use above, one row per burial below, all on one time axis. The bars are hidden from
 * screen readers: a large drawing carries `label` with both ends, a small one stands beside its dates as text.
 */
export function Section({ axis, over, under, label, years, small, today = todayLocal() }: { axis: Axis; over: Bar[]; under: Bar[][]; label?: string; /** Write the years below. */ years?: boolean; small?: boolean; today?: string }) {
  const tx = useText();
  const now = at(today, axis);
  return (
    <div className={`s${small ? ' s--sm' : ''}`} {...(label ? { role: 'group', 'aria-label': label } : { 'aria-hidden': true })} style={{ '--now': now.toFixed(2) } as CSSProperties}>
      {over.length ? <Row bars={over} axis={axis} now={now} /> : <div className="s-row s-empty" />}
      <div className="s-line" />
      {under.length ? under.map((bars, i) => <Row key={i} bars={bars} axis={axis} now={now} below />) : <div className="s-row s-empty" />}
      {years && (
        <div className="s-axis" aria-hidden>
          {/* On a phone the year beside "today" would touch it. */}
          {ticks(axis, today).map((t) => <span key={t.year} className={`${t.x < 3 ? 'first' : ''}${Math.abs(t.x - now) < 14 ? ' near' : ''}`} style={pos(t.x)}>{t.year}</span>)}
          <span className="s-now" style={pos(now)}>{tx('fh.today')}</span>
        </div>
      )}
    </div>
  );
}

/** The small drawing of a computed state, for rows. */
export function StatusSection({ status, rightFrom, restFrom, axis = listAxis(todayLocal()) }: { status: GraveStatus; rightFrom?: string | null; restFrom?: string | null; axis?: Axis }) {
  const { over, under } = statusBars(status, { right: rightFrom, rest: restFrom });
  return <Section small axis={axis} over={over} under={under.length ? [under] : []} />;
}

/** What the bars mean. */
export function SectionKey() {
  const tx = useText();
  const rest = useRestWord();
  return (
    <p className="s-key">
      <span><i className="k right" aria-hidden />{tx('fh.right')}</span>
      <span><i className="k rest" aria-hidden />{rest.charAt(0).toUpperCase() + rest.slice(1)}</span>
      <span><i className="k unknown" aria-hidden />{tx('fh.dateMissing')}</span>
    </p>
  );
}
