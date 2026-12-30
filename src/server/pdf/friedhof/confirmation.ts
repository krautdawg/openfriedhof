import type { Selectable } from 'kysely';
import { formatDate } from '../../../shared/dates.ts';
import { registerNumber } from '../../../shared/friedhof/burials.ts';
import type { BurialTable } from '../../friedhof/tables.ts';
import { renderLetter } from '../letter.ts';

export interface Confirmation {
  org: { name: string; street: string | null; postal_code: string | null; city: string | null; email: string | null };
  date: string;
  recipientLines: string[];
  burial: Selectable<BurialTable>;
  /** Whether the day of birth may be printed. */
  birth: boolean;
  place: { number: string; type: string; anonymous: boolean; cemetery: string; city: string | null };
  demo?: boolean;
}

/** Who was interred where and when, as the register says it. The place in an anonymous grave is never told (design §1.2). */
export function confirmationText({ org, burial: b, birth, place }: Confirmation): string {
  const on = (day: string | null, asWritten: string | null, where: string | null) => [day ? formatDate(day) : asWritten, where].filter(Boolean).join(' in ');
  const lines: [string, string | null][] = [
    ['Name', [[b.first_names, b.last_name].filter(Boolean).join(' '), b.birth_name && `geb. ${b.birth_name}`].filter(Boolean).join(', ')],
    ['Geboren', birth ? on(b.birth_date, b.birth_text, b.birth_place) : null],
    ['Verstorben', on(b.died_on, b.died_text, b.death_place)],
    ['Beigesetzt', [b.buried_on ? formatDate(b.buried_on) : b.buried_text, b.buried_time && `${b.buried_time.slice(0, 5)} Uhr`, b.kind && (b.kind === 'urn' ? 'Urne' : 'Sarg')].filter(Boolean).join(', ')],
    ['Friedhof', [place.cemetery, place.city].filter(Boolean).join(', ')],
    ['Grab', place.anonymous ? `${place.type}. Die genaue Lage teilen wir bei dieser Grabart nicht mit.` : [place.number, b.place_no && `Stelle ${b.place_no}`, place.type].filter(Boolean).join(', ')],
    ['Eintrag im Register', registerNumber(b.register_year, b.register_no) ?? b.legacy_no],
    // Without the new place: it may be an anonymous one.
    ['Umgebettet', formatDate(b.removed_on)],
  ];
  return ['Wir bestätigen die folgende Beisetzung, wie sie in unserem Register steht.', lines.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n'), `Mit freundlichen Grüßen\n\n${org.name}`].join('\n\n');
}

export const renderConfirmation = (c: Confirmation) => renderLetter({
  org: { name: c.org.name, street: c.org.street, postalCode: c.org.postal_code, city: c.org.city, email: c.org.email },
  recipientLines: c.recipientLines, date: c.date, subject: 'Bestätigung der Beisetzung', body: confirmationText(c), demo: c.demo,
});
