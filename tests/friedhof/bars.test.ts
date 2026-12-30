import { describe, expect, it } from 'vitest';
import type { GraveStatus } from '../../src/shared/friedhof/status.ts';
import { at, graveAxis, listAxis, statusBars, ticks } from '../../src/web/pages/friedhof/shared/bars.ts';
import { EXAMPLE_DAY } from './fixtures.ts';

const status = (s: Partial<GraveStatus>): GraveStatus => ({ state: 'running', reason: 'rest', over: null, rightUntil: null, restUntil: null, permanentRest: null, note: null, announcedOn: null, clearableFrom: null, ...s });

describe('the ground line', () => {
  it('puts days on the axis in per cent and keeps them inside', () => {
    const axis = listAxis(EXAMPLE_DAY);
    expect(axis).toEqual(['2022-01-01', '2036-01-01']);
    expect(at('2022-01-01', axis)).toBe(0);
    expect(at('2029-01-01', axis)).toBeCloseTo(50, 1);
    expect(at('1997-07-02', axis)).toBe(0);
    expect(at('2050-01-01', axis)).toBe(100);
  });

  it('writes no year where today stands', () => {
    expect(ticks(listAxis(EXAMPLE_DAY), EXAMPLE_DAY).map((t) => t.year)).toEqual([2024, 2030, 2032, 2034]);
    const axis = graveAxis(['2001-05-15', '2046-05-14', null], EXAMPLE_DAY);
    expect(axis).toEqual(['2000-01-01', '2050-01-01']);
    expect(ticks(axis, EXAMPLE_DAY).map((t) => t.year)).toEqual([2000, 2010, 2020, 2040]);
  });

  it('draws the gap up to the last rest period', () => {
    const bars = statusBars(status({ state: 'gap', rightUntil: '2027-02-28', restUntil: '2032-06-20' }), { rest: '2012-06-20' });
    expect(bars.over).toEqual([{ kind: 'right', from: null, to: '2027-02-28' }, { kind: 'gap', from: '2027-02-28', to: '2032-06-20' }]);
    expect(bars.under).toEqual([{ kind: 'rest', from: '2012-06-20', to: '2032-06-20' }]);
  });

  it('never draws an unknown date as an end, whatever else is known', () => {
    const whole = [{ kind: 'unknown', from: null, to: null }];
    expect(statusBars(status({ state: 'unclear', rightUntil: '2031-05-14', restUntil: '2026-05-15' }))).toEqual({ over: whole, under: whole });
  });

  it('lets permanent rest run out of the axis and leaves a free grave empty', () => {
    expect(statusBars(status({ state: 'permanent', permanentRest: 'war_grave' })).under).toEqual([{ kind: 'rest', from: null, to: null }]);
    expect(statusBars(status({ state: 'free' }))).toEqual({ over: [], under: [] });
  });
});
