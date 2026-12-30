import type { Burial } from '../../../../shared/friedhof/burials.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';
import type { BurialPlan } from '../../../../shared/friedhof/plan.ts';
import { useText } from '../../../lang/index.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { at, graveAxis, type Bar } from '../shared/bars.ts';
import { Reckoning } from '../shared/Parts.tsx';
import { Section } from '../shared/Section.tsx';
import { useRestWord } from '../shared/Status.tsx';
import { useSpan } from './parts.tsx';

type Line = NonNullable<BurialPlan['lines']>[number];
/** "15 Jahre mal 2 Stellen mal 30,00 €" */
export function useFactors() {
  const tx = useText();
  const f = useFormat();
  const { years } = useSpan();
  return (l: Line) => {
    if (!l.step) return '';
    const { unit, places, months, cents } = l.step;
    const time = months % 12 ? tx('burials.reckon.months', { n: months }) : years(months / 12);
    const parts = [...(unit === 'year' || unit === 'place_year' ? [time] : []), ...(unit === 'place' || unit === 'place_year' ? [tx(places === 1 ? 'fh.places.one' : 'fh.places.many', { count: places })] : []), f.money(cents)];
    return unit === 'once' ? tx('burials.fee.once') : parts.reduce((a, b) => tx('burials.times', { a, b }));
  };
}

/** Does the right last as long as the rest? In words, as the drawing, and as the sum that follows. */
export function Answer({ b, plan, grave }: { b: Burial; plan: BurialPlan; grave?: GraveDetail }) {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  const { years, span } = useSpan();
  const factors = useFactors();
  const { right, rest: r } = plan;
  const today = todayLocal();
  if (!r.until && !(right.action === 'covered' && !right.endsOn)) {
    const noEnd = plan.checks.some((c) => c.id === 'right_end' && c.result === 'missing' && !c.values.endsOn);
    return <section className="until"><h2>{tx(noEnd ? 'burials.answer.noEnd' : 'burials.answer.open')}</h2><p>{tx(noEnd ? 'burials.answer.noEndText' : 'burials.answer.openText')}</p></section>;
  }
  const restUntil = f.day(r.until);
  const noEnd = right.action === 'open';
  const gap = right.extension?.gap;
  const [head, big, text] = noEnd ? [tx('burials.answer.noEnd'), '', tx('burials.answer.noEndText')]
    : right.action === 'covered' ? (right.endsOn && r.until && !grave?.permanentRest ? [tx('burials.answer.covered'), f.longDay(right.endsOn), tx('burials.answer.coveredText', { rest, restUntil })] : [tx('burials.answer.permanent'), '', tx('burials.answer.permanentText')])
      : right.action === 'extend' ? [tx('burials.answer.gap'), span(gap!), tx('burials.answer.gapText', { rest, restUntil, right: f.day(right.endsOn) })]
        : right.action === 'first' ? [tx('burials.answer.first'), f.longDay(right.newEnd!), tx('burials.answer.firstText', { rest, restUntil })]
          : [tx('burials.answer.none', { rest }), f.longDay(r.until!), tx('burials.answer.noneText', { rest })];

  const over: Bar[] = right.action === 'first' ? [{ kind: 'added', from: b.buriedOn, to: right.newEnd, label: tx('burials.draw.newRight', { day: f.day(right.newEnd) }) }]
    : right.endsOn ? [{ kind: 'right', from: grave?.rightFrom ?? null, to: right.endsOn, label: tx('burials.draw.right', { day: f.day(right.endsOn) }) }] : noEnd ? [{ kind: 'unknown', from: null, to: null, label: tx('fh.dateMissing') }] : [];
  if (gap) over.push({ kind: 'gap', from: right.endsOn, to: r.until });
  const resting = (grave?.burials ?? []).filter((o) => o.status === 'registered' && !o.removedOn && !o.clearedOn && o.id !== b.id);
  const under: Bar[][] = [
    ...resting.map((o): Bar[] => {
      const name = [o.name ?? tx('burials.restrictedName'), o.kind && tx(`fh.kind.${o.kind}`)].filter(Boolean).join(', ');
      return o.restUntil ? [{ kind: 'rest', from: o.buriedOn, to: o.restUntil, label: tx('burials.draw.old', { name, day: f.day(o.restUntil) }) }] : [{ kind: 'unknown', from: null, to: null, label: tx('burials.draw.oldOpen', { name }) }];
    }),
    ...(r.until ? [[{ kind: 'rest', from: r.from, to: r.until, label: tx('burials.draw.new', { day: restUntil }) } satisfies Bar]] : []),
  ];
  const axis = graveAxis([...over, ...under.flat()].flatMap((x) => [x.from, x.to]), today);
  // A short gap has no room for its words; the heading above says them in any case.
  const last = over.at(-1);
  if (gap && last?.from && last.to && at(last.to, axis) - at(last.from, axis) > 25) last.label = tx('burials.draw.gap', { span: span(gap) });
  const extension = plan.lines?.find((l) => l.purpose === 'extension');
  const steps = right.extension?.steps ?? [];
  return (
    <>
      <section className="until">
        <h2>{head}{big && <> <span>{big}</span></>}</h2>
        <p>{text}</p>
        <Section axis={axis} over={over} under={under} years label={tx('burials.draw.label', { grave: b.grave?.number ?? '', right: right.endsOn ? tx('burials.draw.right', { day: f.day(right.endsOn) }) : right.action === 'first' ? tx('burials.draw.newRight', { day: f.day(right.newEnd) }) : tx('burials.draw.noRight'), rest, restUntil })} />
      </section>
      {right.extension && (
        <div className="section">
          <Reckoning
            title={tx('burials.reckon.title')}
            lines={steps.flatMap((s) => {
              if (s.kind === 'gap') return [{ label: tx('burials.reckon.gap'), value: span(s) }];
              if (s.kind === 'counting_day') return [{ label: tx('burials.reckon.countingDay'), value: tx('burials.reckon.countingDayValue') }];
              if (s.kind === 'round') return [{ label: tx(`burials.reckon.round.${s.round}`), value: s.months % 12 ? tx('burials.reckon.months', { n: s.months }) : years(s.months / 12) }];
              if (s.kind === 'end') return [{ label: tx(`burials.reckon.end.${s.rule}`, { rest }), value: f.day(s.newEnd) }];
              return [];
            })}
            total={extension && (extension.amountCents !== null ? { label: factors(extension), value: f.money(extension.amountCents) } : { label: tx('burials.purpose.extension'), value: tx('burials.reckon.noTariff') })}
          />
        </div>
      )}
      {r.years !== null && <p className="reckon-hint">{tx('burials.reckon.source', { rest, years: years(r.years), source: r.source ?? '' })}</p>}
    </>
  );
}
