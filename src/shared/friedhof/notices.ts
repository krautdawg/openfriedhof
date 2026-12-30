import { z } from 'zod';
import { BURIAL_KINDS, cents, cursorPage, graveRef, NOTICE_STATUSES, personRef, TARIFF_PURPOSES, TARIFF_UNITS } from './common.ts';
import { feeStep } from './plan.ts';
import { date } from '../persons.ts';

const reason = z.string().trim().min(3).max(500);

// ---- Tariffs
const itemFields = {
  code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(200), purpose: z.enum(TARIFF_PURPOSES), graveTypeId: z.uuid().nullable(), burialKind: z.enum(BURIAL_KINDS).nullable(), unit: z.enum(TARIFF_UNITS), cents,
  publicFee: z.boolean(), taxText: z.string().trim().max(80).transform((v) => v || null).nullable(), sort: z.number().int().min(0).max(10_000),
};
export const tariffItemInput = z.object({ ...itemFields, graveTypeId: itemFields.graveTypeId.default(null), burialKind: itemFields.burialKind.default(null), publicFee: z.boolean().default(true), taxText: itemFields.taxText.default(null), sort: itemFields.sort.default(0) }).strict();
export const tariffItemPatch = z.object(itemFields).partial().strict();
export const tariffItem = z.object({ id: z.uuid(), ...itemFields, taxText: z.string().nullable(), used: z.boolean() });
export type TariffItem = z.infer<typeof tariffItem>;
const tariffFields = { name: z.string().trim().min(2).max(160), legalBasis: z.string().trim().min(5).max(500), validFrom: date };
export const tariffInput = z.object({ ...tariffFields, statuteId: z.uuid(), copyOf: z.uuid().nullable().default(null) }).strict();
export const tariffPatch = z.object(tariffFields).partial().strict();
export const tariffRow = z.object({ id: z.uuid(), ...tariffFields, statuteId: z.uuid(), statuteName: z.string(), items: z.number(), used: z.boolean(), updatedAt: z.string(),
  /** Open claims that this version should price but does not yet: calculated with another one, or without an amount. */
  claims: z.number() });
export const recalculated = z.object({ changed: z.number(), left: z.number() });
export const tariffDetail = tariffRow.extend({ items: z.array(tariffItem) });
export type TariffDetail = z.infer<typeof tariffDetail>;

// ---- Claims
export const feeLine = z.object({
  id: z.uuid(), grave: graveRef, burialId: z.uuid().nullable(), noticeId: z.uuid().nullable(), text: z.string(), aroseOn: z.string(), places: z.number(), months: z.number(), unitCents: z.number(), amountCents: z.number(), overrideReason: z.string().nullable(),
  publicFee: z.boolean(), steps: z.array(feeStep), droppedOn: z.string().nullable(), dropReason: z.string().nullable(), lastDayToAssess: z.string().nullable(),
  /** The tariff in force on the day it arose is another one than the claim was calculated with. Absent on an issued notice. */
  tariffChanged: z.boolean().optional(),
});
export type FeeLine = z.infer<typeof feeLine>;
/** A claim outside a notice. Without an amount: the tariff had no item for it, it is calculated once there is one. */
export const claim = feeLine.extend({ unitCents: z.number().nullable(), amountCents: z.number().nullable(), purpose: z.enum(['grant', 'extension', 'burial']).nullable() });
export type Claim = z.infer<typeof claim>;
export const feeLineQuery = z.object({ graveId: z.uuid().optional(), open: z.stringbool().optional() });
export const feeLineInput = z.object({ graveId: z.uuid(), tariffItemId: z.uuid(), aroseOn: date, places: z.number().int().min(1).max(40).default(1), months: z.number().int().min(0).max(1200).default(12), burialId: z.uuid().nullable().default(null) }).strict();
export const dropInput = z.object({ reason }).strict();

// ---- Notices
/** What a notice still lacks before it can be issued. */
export const NOTICE_MISSING = ['sender', 'signatory', 'debtor_address', 'debtor_died', 'lines', 'private_price', 'tariff_changed', 'remedy', 'notice_intro', 'rules'] as const;
export const noticeQuery = cursorPage.extend({ status: z.enum(NOTICE_STATUSES).optional(), unpaid: z.stringbool().optional(), graveId: z.uuid().optional() });
export const noticeRow = z.object({
  id: z.uuid(), number: z.string().nullable(), status: z.enum(NOTICE_STATUSES), grave: graveRef, debtor: personRef.nullable(), totalCents: z.number(), paidCents: z.number(), issuedOn: z.string().nullable(), dueOn: z.string().nullable(), postedOn: z.string().nullable(), viaAgent: z.boolean(),
  /** Last day to collect what is still open, by the statute; null when nothing is open. */
  lastDayToCollect: z.string().nullable(),
});
export type NoticeRow = z.infer<typeof noticeRow>;
export const noticeList = z.object({ items: z.array(noticeRow), nextCursor: z.string().nullable() });
export const payment = z.object({ id: z.uuid(), paidOn: z.string(), cents: z.number(), note: z.string().nullable() });
export const noticeDetail = noticeRow.extend({
  lines: z.array(feeLine), payments: z.array(payment), missing: z.array(z.enum(NOTICE_MISSING)), postedBy: z.string().nullable(), fourthDayAfterPosting: z.string().nullable(), cancelledOn: z.string().nullable(), cancelReason: z.string().nullable(), replacesId: z.uuid().nullable(), replacedById: z.uuid().nullable(),
  /** Why it was issued after the last day to assess. */
  lateReason: z.string().nullable(),
  /** What is still paid on the cancelled notice this one replaces; that money is not counted here. */
  replacedPaidCents: z.number(),
  expected: z.string(), updatedAt: z.string(),
});
export type NoticeDetail = z.infer<typeof noticeDetail>;
export type NoticeMissing = (typeof NOTICE_MISSING)[number];
const lineIds = z.array(z.uuid()).min(1).max(100);
export const noticeInput = z.object({ graveId: z.uuid(), debtorPersonId: z.uuid(), lineIds }).strict();
/** Another amount needs a reason and a person: the route refuses `overrides` from an agent. */
export const noticePatch = z.object({ debtorPersonId: z.uuid(), lineIds, overrides: z.array(z.object({ lineId: z.uuid(), amountCents: cents, reason })).max(100) }).partial().strict();
/** The day is always today: a day in the past would let the time to pay run before the notice is posted. `lateReason` is asked for once the last day to assess has passed. */
export const issueInput = z.object({ lateReason: reason.optional(), expected: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export const postInput = z.object({ postedOn: date, postedBy: z.string().trim().min(2).max(120) }).strict();
export const cancelInput = z.object({ reason, replace: z.boolean().default(false) }).strict();
export const cancelResult = z.object({ notice: noticeDetail, replacement: noticeDetail.nullable() });
/** Negative = paid back. */
export const paymentInput = z.object({ paidOn: date, cents: z.number().int().min(-100_000_000).max(100_000_000).refine((c) => c !== 0, 'Bitte einen Betrag angeben.'), note: z.string().trim().max(300).transform((v) => v || null).nullable().default(null) }).strict();
