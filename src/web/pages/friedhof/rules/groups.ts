import { ANNOUNCE_BY, BINDING, EXTENSION_ENDS, EXTENSION_ROUNDS, FEE_ARISES_ON, REST_END_RULES, TIME_FROM } from '../../../../shared/friedhof/common.ts';
import { NEEDED_RULES, type StatuteRules } from '../../../../shared/friedhof/law.ts';
import type { TextKey } from '../../../lang/index.ts';

type Rule = Exclude<keyof StatuteRules, 'checklist'>;
export type Unit = 'hours' | 'days' | 'weeks' | 'months' | 'years';
/** One input: a number with its unit, a choice, or a tick. `label` only where a row has several inputs. */
export type Input = { key: Rule; label?: TextKey } & (
  | { as: 'number'; min: number; max: number; unit?: Unit }
  | { as: 'choice'; options: readonly string[]; words: string }
  | { as: 'tick'; words: TextKey }
);
/** One line of the statute; several inputs belong to one line when they only make sense together. */
export interface RuleRow { id: string; needed: boolean; hint?: TextKey; inputs: Input[] }

const number = (key: Rule, unit: Unit, min: number, max: number): RuleRow => row(key, [{ key, as: 'number', unit, min, max }]);
const choice = (key: Rule, options: readonly string[]): RuleRow => row(key, [{ key, as: 'choice', options, words: `graves.rules.o.${key}.` }]);
const HINTS = ['restEndRule', 'extensionEnd', 'extensionRound', 'noticeMonths', 'clearingMonths', 'successorMonths', 'restrictMonths', 'latest', 'ashes', 'assessYears'];
function row(id: string, inputs: Input[]): RuleRow {
  return { id, inputs, needed: (NEEDED_RULES as readonly string[]).includes(id), ...(HINTS.includes(id) && { hint: `graves.rules.h.${id}` as TextKey }) };
}
const from = (key: Rule): Input => ({ key, as: 'choice', options: TIME_FROM, words: 'graves.rules.o.from.', label: 'graves.rules.f.from' });
const kind = (key: Rule): Input => ({ key, as: 'choice', options: BINDING, words: 'graves.rules.o.binding.', label: 'graves.rules.f.kind' });
const unit = (key: Rule, options: readonly Unit[]): Input => ({ key, as: 'choice', options, words: 'graves.rules.n.', label: 'graves.rules.f.unit' });

export const GROUPS: { id: 'clocks' | 'end' | 'before' | 'fees'; rows: RuleRow[] }[] = [
  { id: 'clocks', rows: [
    choice('restEndRule', REST_END_RULES), choice('extensionEnd', EXTENSION_ENDS), choice('extensionRound', EXTENSION_ROUNDS),
    row('extensionYears', [{ key: 'extensionMinYears', as: 'number', min: 1, max: 99, label: 'graves.rules.f.min' }, { key: 'extensionMaxYears', as: 'number', min: 1, max: 99, label: 'graves.rules.f.max' }]),
  ] },
  { id: 'end', rows: [number('noticeMonths', 'months', 0, 60), choice('announceBy', ANNOUNCE_BY), number('clearingMonths', 'months', 0, 60), number('successorMonths', 'months', 1, 120), number('restrictMonths', 'months', 0, 120)] },
  { id: 'before', rows: [
    row('wait', [{ key: 'waitHours', as: 'number', unit: 'hours', min: 0, max: 240, label: 'graves.rules.n.hours' }, from('waitFrom')]),
    row('latest', [{ key: 'latestValue', as: 'number', min: 1, max: 400, label: 'graves.rules.f.value' }, unit('latestUnit', ['hours', 'days']), from('latestFrom'), kind('latestKind'), { key: 'latestSkipsWeekend', as: 'tick', words: 'graves.rules.o.skips' }]),
    row('ashes', [{ key: 'ashesValue', as: 'number', min: 1, max: 60, label: 'graves.rules.f.value' }, unit('ashesUnit', ['weeks', 'months']), kind('ashesKind')]),
  ] },
  { id: 'fees', rows: [choice('feeArisesOn', FEE_ARISES_ON), number('paymentDays', 'days', 0, 365), number('assessYears', 'years', 1, 30), number('collectYears', 'years', 1, 30), number('noticeKeepYears', 'years', 1, 99)] },
];
