import type { BurialKind, TariffPurpose, TariffUnit } from './common.ts';

/** Fees in whole cents (design §3.3). The database checks the same formula (`fee_amount`). */

/** Places and months an item is charged for: a price per piece or year knows no places, a price without years no months. */
export const chargedFor = (unit: TariffUnit, places: number, months: number) => ({ places: unit === 'once' || unit === 'year' ? 1 : places, months: unit === 'once' || unit === 'place' ? 12 : months });

export const lineAmount = (l: { cents: number; places: number; months: number }) => Math.round((l.cents * l.places * l.months) / 12);

export interface TariffItemFact { id: string; name: string; purpose: TariffPurpose; grave_type_id: string | null; burial_kind: BurialKind | null; unit: TariffUnit; cents: number; public_fee: boolean; sort: number }
export interface TariffFact { id: string; valid_from: string; items: TariffItemFact[] }
export interface FeeStep { cents: number; unit: TariffUnit; places: number; months: number; amount: number }
export interface ProposedLine { purpose: TariffPurpose; tariffItemId: string | null; text: string | null; places: number; months: number; unitCents: number | null; amountCents: number | null; publicFee: boolean; step: FeeStep | null }

/** The version in force on the day the claim arose. */
export const tariffOn = <T extends { valid_from: string }>(tariffs: T[], aroseOn: string): T | null =>
  tariffs.filter((t) => t.valid_from <= aroseOn).reduce<T | null>((best, t) => (best && best.valid_from >= t.valid_from ? best : t), null);

export interface FeeNeed { purpose: 'grant' | 'extension' | 'burial'; months: number }
/** Claims of a plan; items for `use` (chapel, bearers) are added by hand. Every item that fits is charged; none gives a line without amount ("Tarif fehlt"), never zero. */
export function proposeLines(plan: { graveTypeId: string; places: number; burialKind: BurialKind | null; permanent?: boolean; needs: FeeNeed[] }, tariff: TariffFact | null): ProposedLine[] {
  if (plan.permanent) return [];
  return plan.needs.flatMap((need): ProposedLine[] => {
    if (need.purpose !== 'burial' && need.months === 0) return [];
    const items = (tariff?.items ?? []).filter((i) => i.purpose === need.purpose && (i.grave_type_id ?? plan.graveTypeId) === plan.graveTypeId && (i.burial_kind === null || i.burial_kind === plan.burialKind))
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
    if (!items.length) return [{ purpose: need.purpose, tariffItemId: null, text: null, places: plan.places, months: need.months, unitCents: null, amountCents: null, publicFee: true, step: null }];
    return items.map((i) => {
      const c = chargedFor(i.unit, plan.places, need.months);
      const amount = lineAmount({ cents: i.cents, ...c });
      return { purpose: need.purpose, tariffItemId: i.id, text: i.name, ...c, unitCents: i.cents, amountCents: amount, publicFee: i.public_fee, step: { cents: i.cents, unit: i.unit, ...c, amount } };
    });
  });
}

/** Last day to assess a claim: the end of the year in which it arose, plus the years of the statute. */
export const lastDayToAssess = (aroseOn: string, assessYears: number) => `${Number(aroseOn.slice(0, 4)) + assessYears}-12-31`;
/** Last day to collect: the end of the year in which the notice fell due, plus the years of the statute. */
export const lastDayToCollect = (dueOn: string, collectYears: number) => `${Number(dueOn.slice(0, 4)) + collectYears}-12-31`;
