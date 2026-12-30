import { z } from 'zod';
import { TEXT_KEYS, type TextKey } from './common.ts';

export const textTemplate = z.object({ key: z.enum(TEXT_KEYS), body: z.string(), example: z.string(), adoptedAt: z.string().nullable(), placeholders: z.array(z.string()), updatedAt: z.string().nullable() });
export type TextTemplate = z.infer<typeof textTemplate>;
export const textInput = z.object({ body: z.string().trim().min(3).max(6000) }).strict();

/** What `{name}` in a text stands for: filled by fillText() when a paper is made. */
export const PLACEHOLDERS: Record<TextKey, readonly string[]> = {
  remedy: ['traeger'],
  notice_intro: ['name', 'grab', 'friedhof', 'traeger', 'bescheid', 'summe', 'faellig', 'posten'],
  right_ending: ['name', 'grab', 'friedhof', 'traeger', 'ende'],
  removal_request: ['name', 'grab', 'friedhof', 'traeger', 'ende'],
  public_notice: ['grab', 'friedhof', 'traeger', 'ende'],
  right_certificate: ['name', 'grab', 'friedhof', 'traeger', 'beginn', 'ende'],
  extension_certificate: ['name', 'grab', 'friedhof', 'traeger', 'bisher', 'ende'],
};
/** Calculation and items stand here in the notice: what comes before is the introduction, what comes after is printed below the amount. */
export const ITEMS_MARK = '{posten}';

/**
 * Examples in our own words, not checked legal texts. They start with "Beispiel" and carry gaps in square brackets, so none
 * can be adopted as it is (isExample).
 */
export const EXAMPLES: Record<TextKey, string> = {
  remedy: 'Beispiel: Wenn Sie mit diesem Bescheid nicht einverstanden sind, können Sie innerhalb von [Frist] Widerspruch einlegen. Richten Sie ihn [Form] an [Stelle mit Anschrift].',
  notice_intro: 'Beispiel: Guten Tag {name},\n\nfür das Grab {grab} auf dem {friedhof} setzen wir die folgende Gebühr fest.\n\n{posten}\n\nUnser Konto: [IBAN und Bank]. Geben Sie bitte {bescheid} als Verwendungszweck an. Wenn Sie den Betrag nicht auf einmal zahlen können, melden Sie sich bitte bei uns.',
  right_ending: 'Beispiel: Guten Tag {name},\n\ndas Nutzungsrecht am Grab {grab} auf dem {friedhof} endet am {ende}. Bitte sagen Sie uns bis [Tag], ob Sie es verlängern oder das Grab zurückgeben möchten.\n\nSie erreichen uns unter [Telefon und Sprechzeiten].',
  removal_request: 'Beispiel: Guten Tag {name},\n\ndas Grab {grab} auf dem {friedhof} war bis zum {ende} geschützt. Bitte nehmen Sie Grabmal und Bepflanzung bis [Tag] ab. Danach lassen wir das Grab räumen. Was mit den Sachen geschieht, regelt [Paragraf der Satzung].',
  public_notice: 'Beispiel: Das Grab {grab} auf dem {friedhof} war bis zum {ende} geschützt. Wer dort berechtigt ist, melde sich bitte bis [Tag] bei [Stelle mit Anschrift]. Danach wird das Grab geräumt.\n\n{traeger}',
  right_certificate: 'Beispiel: {traeger} bestätigt: {name} hat das Nutzungsrecht am Grab {grab} auf dem {friedhof}. Es begann am {beginn} und endet am {ende}. Es gilt [Name und Fassung der Satzung].',
  extension_certificate: 'Beispiel: {traeger} bestätigt: Das Nutzungsrecht von {name} am Grab {grab} auf dem {friedhof} wurde verlängert. Es endete bisher am {bisher} und endet jetzt am {ende}. Es gilt [Name und Fassung der Satzung].',
};

/** Still our example, or a gap in square brackets is left: such a text goes on no paper. */
export const isExample = (body: string) => /^\s*Beispiel\b/i.test(body) || /\[[^\]]+\]/.test(body);

/** Placeholders of a text that its key does not know. */
export const unknownPlaceholders = (key: TextKey, body: string) => [...new Set([...body.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!))].filter((p) => !PLACEHOLDERS[key].includes(p));

/** Fills `{name}` once; a value that itself holds braces stays as it is. */
export const fillText = (body: string, values: Record<string, string>) => body.replace(/\{(\w+)\}/g, (all, k: string) => (Object.hasOwn(values, k) ? values[k]! : all));
