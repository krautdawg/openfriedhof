import { LandPlot, UserRound } from 'lucide-react';
import type { GraveRow } from '../../shared/friedhof/graves.ts';
import { displayName, type Person } from '../../shared/persons.ts';
import { api } from './api.ts';
import { searchProviders } from './commands.ts';

// Persons in the command palette: type a name, e-mail or town and jump to the record.
searchProviders.push(async (q, go) => {
  const res = await api<{ items: Person[] }>(`/persons?q=${encodeURIComponent(q)}&limit=6&status=all`);
  return res.items.map((p) => ({ id: `person-${p.id}`, label: displayName(p), hint: p.city ?? undefined, icon: UserRound, run: () => go(`/personen/${p.id}`) }));
});

// Graves by number, former number or a name; whoever may not see them gets no hits.
searchProviders.push(async (q, go) => {
  const { items } = await api<{ items: GraveRow[] }>(`/graves?${new URLSearchParams({ q, limit: '5' })}`);
  return items.map((g) => ({ id: `grave-${g.id}`, label: g.number, hint: [g.deceased[0], g.cemeteryName].filter(Boolean).join(', '), icon: LandPlot, run: () => go(`/graeber/${g.id}`) }));
});
