import { Problem } from '../http/problem.ts';

/**
 * Refusals of the triggers in the migrations 1001 to 1003 as problem documents; the error handler asks here for every
 * named constraint. Routes check first and explain better, this is the net below. Type = constraint with hyphens.
 */
type Refusal = readonly [status: number, title: string, detail?: string];
export const REFUSALS = {
  register_fixed: [409, 'Ein Eintrag im Register bleibt.', 'Berichtige ihn mit einem Grund, dann stehen alter und neuer Stand nebeneinander.'],
  place_occupied: [409, 'Diese Stelle ist belegt.', 'Dort ruht noch jemand, oder bei einer früheren Bestattung ist die Stelle nicht bekannt.'],
  place_missing: [409, 'Diese Stelle gibt es an dem Grab nicht.'],
  grave_blocked: [409, 'Dieses Grab ist gesperrt.'],
  grave_type_right_open: [409, 'An diesem Grab ist noch ein Recht offen.', 'Beende es zuerst. Dann kannst Du zwischen Grabarten mit und ohne Nutzungsrecht wechseln.'],
  right_before_rest: [409, 'Das Nutzungsrecht muss bis zum Ende der Ruhezeit reichen.'],
  right_history: [500, 'Da ist etwas schiefgegangen.'],
  usage_right_open: [409, 'Für dieses Grab gibt es schon ein offenes Recht.'],
  reservation_end: [422, 'Zu einer Vormerkung gehören ein Grund und ein letzter Tag.'],
  grave_number_key: [409, 'Diese Grabnummer gibt es auf dem Friedhof schon.'],
  burial_register_key: [409, 'Diese Registernummer gibt es schon.'],
  burial_incomplete: [422, 'Für den Eintrag im Register fehlen Angaben.'],
  burial_dates: [422, 'Die Tage passen nicht zusammen.', 'Geburt, Tod, Beisetzung und Ruhezeit müssen in dieser Reihenfolge liegen.'],
  burial_removal: [422, 'Zu einer Umbettung gehören Tag, Ziel, Behörde, Aktenzeichen und Datum der Entscheidung.'],
  statute_incomplete: [422, 'In der Satzung fehlen noch Angaben.'],
  statute_months_rest_end: [422, 'Bei Abrechnung nach Monaten endet das Recht mit der Ruhezeit.'],
  future_day: [422, 'Dieser Tag liegt in der Zukunft.', 'Trag Beisetzungen, Schritte und das Ende eines Rechts ein, wenn sie geschehen sind.'],
  grave_permanent: [409, 'Dieses Grab hat dauernde Ruhe.', 'Es läuft nicht ab, wird nicht geräumt und kostet keine Gebühr.'],
  grave_unclear: [409, 'Bei diesem Grab ist noch etwas unklar.', 'Es fehlt ein Datum, oder die Belegung ist nicht bestätigt.'],
  rest_running: [409, 'Die Ruhezeit läuft noch.'],
  right_running: [409, 'Das Nutzungsrecht läuft noch.'],
  announcement_missing: [409, 'Das Ende ist noch nicht so angekündigt, wie es die Satzung verlangt.'],
  notice_period: [409, 'Seit der Ankündigung ist die Hinweisfrist noch nicht vergangen.'],
  waiting_period: [409, 'Die Wartezeit nach dem Ende läuft noch.'],
  nothing_to_clear: [409, 'An diesem Grab gibt es nichts zu räumen.'],
  rules_open: [409, 'Die Satzung ist noch nicht bestätigt.', 'Lies die Regeln durch und bestätige sie unter Einstellungen → Satzung.'],
  history_fixed: [409, 'Dieser Nachweis bleibt, wie er ist.'],
  notice_fixed: [409, 'Ein festgesetzter Bescheid bleibt, wie er ist.', 'Heb ihn auf und setz einen neuen fest.'],
  tariff_in_use: [409, 'Dieser Posten wurde schon berechnet.', 'Leg eine neue Fassung des Tarifs an.'],
  notice_incomplete: [422, 'Dem Bescheid fehlen Angaben.'],
  notice_total: [422, 'Die Summe passt nicht zu den Posten.'],
  notice_private_price: [422, 'Ein privates Entgelt gehört nicht auf einen Gebührenbescheid.'],
  notice_one_grave: [422, 'Ein Bescheid gilt für ein Grab.'],
  fee_amount: [422, 'Der Betrag passt nicht zur Berechnung.', 'Ein abweichender Betrag braucht einen Grund.'],
  file_friedhof_purpose: [422, 'Diese Datei gehört an ein Grab oder einen Friedhof.'],
} as const satisfies Record<string, Refusal>;
export type RefusalKey = keyof typeof REFUSALS;

/** A route throws the same problem itself where it can name more: `refusal('rest_running', 'Letzter Tag: …')`. */
export function refusal(key: RefusalKey, detail?: string, extra?: Record<string, unknown>) {
  const [status, title, standard] = REFUSALS[key] as Refusal;
  return new Problem(status, key.replaceAll('_', '-'), title, detail ?? standard, extra);
}

/** The problem for a named constraint, or null when it is none of ours. */
export const refusalOf = (constraint: string | undefined): Problem | null => (constraint && Object.hasOwn(REFUSALS, constraint) ? refusal(constraint as RefusalKey) : null);

/** The plan on the screen is no longer the plan of the data: the answer carries the new one. */
export const calculationChanged = (extra?: Record<string, unknown>) => new Problem(409, 'calculation-changed', 'Die Berechnung hat sich geändert.', 'Sieh sie noch einmal an und bestätige dann.', extra);
