import { useQuery } from '@tanstack/react-query';
import { Ban, Bookmark, CalendarClock, Check, CircleDashed, CircleQuestionMark, Clock, Infinity as Endless, Lock, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { GraveRow } from '../../../../shared/friedhof/graves.ts';
import type { FriedhofSettings } from '../../../../shared/friedhof/settings.ts';
import type { GraveState, GraveStatus } from '../../../../shared/friedhof/status.ts';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';

const ICON: Record<GraveState, LucideIcon> = {
  blocked: Ban, permanent: Endless, unclear: CircleQuestionMark, gap: TriangleAlert, expired: TriangleAlert, ending: Clock, running: Check, reserved: Bookmark, closed: Lock, free: CircleDashed,
};

/** The state of a grave as icon plus word, never colour alone. */
export function StateWord({ status }: { status: Pick<GraveStatus, 'state' | 'over'> }) {
  const tx = useText();
  const Icon = ICON[status.state];
  return <span className={`state state--${status.state}`}><Icon size={22} aria-hidden />{tx(`fh.state.${status.state}`, { year: status.over?.slice(0, 4) ?? '' })}</span>;
}

/** A draft names this grave: said beside its state, so nobody offers it. */
export function Planned({ grave: { plannedBurial: p } }: { grave: Pick<GraveRow, 'plannedBurial'> }) {
  const tx = useText();
  const f = useFormat();
  return p && <span className="state state--planned"><CalendarClock size={22} aria-hidden />{p.on ? tx('fh.planned', { day: f.day(p.on) }) : tx('fh.planned.noDay')}</span>;
}

export const SETTINGS_KEY = ['friedhof-settings'];
export const useFriedhofSettings = () => useQuery({ queryKey: SETTINGS_KEY, queryFn: () => api<FriedhofSettings>('/friedhof/settings'), staleTime: 60_000 }).data;

/** "Ruhezeit" or "Ruhefrist", as the statute of the operator says; fills `{rest}` in the texts. */
export function useRestWord() {
  const tx = useText();
  return tx(`fh.rest.${useFriedhofSettings()?.restWord ?? 'Ruhezeit'}`);
}

/** "Geschützt bis" of a grave as text: the last protected day, or the word for why there is none. */
export function useProtectedUntil() {
  const tx = useText();
  const f = useFormat();
  return (s: GraveStatus) => (s.state === 'unclear' ? tx('fh.until.unknown') : s.permanentRest ? tx('fh.until.permanent') : s.over ? f.day(s.over) : tx(s.reason === 'person_only' ? 'fh.until.open' : 'fh.until.none'));
}

/** Why the grave is in this state, as one or two sentences. */
export function useStatusReason() {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  return (s: GraveStatus): string => {
    const vars = { rest, note: s.note ?? '', right: f.day(s.rightUntil), restUntil: f.day(s.restUntil), over: f.day(s.over) };
    const why = s.reason === 'rest' || s.reason === 'right'
      ? tx(s.rightUntil && s.restUntil ? 'fh.reason.both' : s.restUntil ? 'fh.reason.rest' : 'fh.reason.right', vars)
      : tx(`fh.reason.${s.reason}`, vars);
    if (s.state !== 'expired') return why;
    return `${why} ${s.clearableFrom ? tx('fh.clearableFrom', { day: f.day(s.clearableFrom) }) : tx(s.announcedOn ? 'fh.clearableUnknown' : 'fh.notAnnounced')}`;
  };
}
