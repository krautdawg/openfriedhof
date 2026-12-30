import { describe, expect, it } from 'vitest';
import { gravesTexts } from '../../../src/server/lang/catalog/friedhof/graves.ts';
import { NOTE_KEYS, PRESETS, startValues, statutePreset, statuteRules } from '../../../src/shared/friedhof/law.ts';

const sourced = { origin: 'preset', cite: expect.stringMatching(/^(§ \d+|Nr\. \d)/), url: expect.stringMatching(/^https:\/\//), readOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) };

describe('presets of the Länder and churches', () => {
  it('offers exactly the ones that were read', () => {
    expect(PRESETS.map((p) => p.key).sort()).toEqual(['BB', 'BW', 'BY', 'NI', 'NW', 'RP', 'SH', 'SL', 'SN', 'ST', 'TH', 'ekbo', 'ekm']);
  });

  it.each(PRESETS.map((p) => [p.key, p] as const))('%s has a source for every value, and no source without a value', (_key, p) => {
    statutePreset.parse(p);
    statuteRules.partial().parse(p.rules);
    expect(Object.keys(p.sources).sort()).toEqual(Object.keys(p.rules).sort());
    for (const s of [...Object.values(p.sources), ...p.rest.map((r) => r.source)]) expect(s).toEqual(sourced);
  });

  it('names the copy where the official portal did not answer', () => {
    for (const p of PRESETS) {
      const all = [...Object.values(p.sources), ...p.rest.map((r) => r.source)];
      const copied = ['BW', 'SL', 'SH', 'ST', 'TH'].includes(p.key);
      expect(all.every((s) => s.cite!.includes('Abdruck bei aeternitas.de, Stand ') === copied && s.url!.startsWith('https://www.aeternitas.de/') === copied), p.key).toBe(true);
      expect(p.notes.includes('copy'), p.key).toBe(copied);
    }
  });

  it('has the words of every remark', () => {
    for (const k of NOTE_KEYS) expect(gravesTexts.de).toHaveProperty([`graves.note.${k}`]);
    expect(new Set(PRESETS.flatMap((p) => p.notes))).toEqual(new Set(NOTE_KEYS));
  });
});

describe('start values', () => {
  it('stay empty for a Land without preset', () => {
    expect(startValues('HE', 'none')).toEqual({ rules: {}, sources: {}, rest: [] });
  });

  it('count the 48 hours from the death in Brandenburg and from its establishment in Saxony', () => {
    expect(startValues('BB', 'none').rules).toMatchObject({ waitHours: 48, waitFrom: 'death' });
    expect(startValues('SN', 'none').rules).toMatchObject({ waitHours: 48, waitFrom: 'established' });
  });

  it('take the longer rest period of Land and church and name both', () => {
    const urn = startValues('BB', 'ekbo').rest.find((r) => r.kind === 'urn')!;
    expect(urn).toMatchObject({ ageBelow: null, years: 20 });
    expect(urn.source).toBe('§ 32 Abs. 1 BbgBestG: 15 Jahre; § 21 Abs. 3 Friedhofsgesetz ev. der EKBO: 20 Jahre');
  });

  it('drop the shorter period for children where the church asks for twenty years', () => {
    expect(startValues('ST', 'none').rest).toHaveLength(4);
    expect(startValues('ST', 'ekm').rest.map((r) => [r.kind, r.ageBelow, r.years])).toEqual([['coffin', null, 20], ['urn', null, 20]]);
  });

  it('never fill in what no source says', () => {
    for (const p of PRESETS) for (const k of ['restEndRule', 'paymentDays', 'noticeKeepYears']) expect(p.rules, p.key).not.toHaveProperty(k);
  });
});
