import { CalendarClock, CalendarDays, ClipboardCheck, FileText, FolderOpen, House, Import, Landmark, ListChecks, type LucideIcon, Mail, NotebookText, Rows3, Settings, Users } from 'lucide-react';
import type { OverviewCounts } from '../../shared/auth.ts';
import type { TextKey } from '../lang/index.ts';
import { webExtension } from '../extensions.ts';

export interface NavItem {
  /** Catalog key of the label (shown in the interface language). */
  label: TextKey;
  path: string;
  icon: LucideIcon;
  /** Extra search words for the command palette, German and English (never shown). */
  keywords?: string;
  /** Module the user needs at least read access to; undefined = everyone. */
  module?: string;
  /** Rail section: top (no label), the labelled group, the rail foot, or only the command palette (reached from another page). */
  group: 'top' | 'main' | 'foot' | 'palette';
}

/** Label of the labelled rail group; a product names it after its domain (catalog key nav.group.main). */
export const NAV_GROUPS: Record<'main', TextKey> = { main: 'nav.group.main' };

/** Main navigation. Each module adds its entry here; the command palette reads the same list. */
export const nav: NavItem[] = [
  { label: 'nav.overview', path: '/', icon: House, keywords: 'start dashboard home now jetzt dran übersicht overview', group: 'top' },
  { label: 'nav.tasks', path: '/aufgaben', icon: ListChecks, keywords: 'todo tasks due assigned erledigen zuständig frist aufgaben', group: 'top' },
  { label: 'nav.graves', path: '/graeber', icon: Rows3, keywords: 'graves grave list search number name gräber grab grabnummer suche verstorbene', module: 'graves', group: 'main' },
  { label: 'nav.burials', path: '/beisetzungen', icon: CalendarDays, keywords: 'burials burial urn coffin interment beisetzungen beisetzung urne sarg bestattung', module: 'graves', group: 'main' },
  { label: 'nav.deadlines', path: '/fristen', icon: CalendarClock, keywords: 'deadlines due expired rights fristen fällig ablauf nutzungsrecht räumung', module: 'graves', group: 'main' },
  { label: 'nav.notices', path: '/bescheide', icon: FileText, keywords: 'fee notices fees payments bescheide gebühren zahlungen offen', module: 'fees', group: 'main' },
  { label: 'nav.markers', path: '/standsicherheit', icon: ClipboardCheck, keywords: 'stability check stones gravestones standsicherheit prüfung grabmal rundgang', module: 'checks', group: 'main' },
  { label: 'nav.persons', path: '/personen', icon: Users, keywords: 'persons contacts addresses list kontakte adressen liste personen', module: 'persons', group: 'main' },
  { label: 'nav.communication', path: '/kommunikation', icon: Mail, keywords: 'e-mail newsletter message mail rundschreiben nachricht kommunikation', module: 'communication', group: 'main' },
  { label: 'nav.documents', path: '/dokumente', icon: FolderOpen, keywords: 'documents files folders upload dateien ordner protokoll formulare dokumente', module: 'documents', group: 'main' },
  { label: 'nav.settings', path: '/einstellungen', icon: Settings, keywords: 'settings organisation accounts roles api audit stammdaten zugänge rollen protokoll einstellungen', group: 'foot' },
  { label: 'nav.register', path: '/register', icon: NotebookText, keywords: 'register burial register directory print export verzeichnis bestattungsregister drucken', module: 'graves', group: 'palette' },
  { label: 'nav.cemeteries', path: '/friedhoefe', icon: Landmark, keywords: 'cemeteries sections plan friedhöfe grabfelder plan', module: 'graves', group: 'palette' },
  { label: 'nav.import', path: '/einlesen', icon: Import, keywords: 'import excel csv list einlesen liste tabelle', module: 'graves', group: 'palette' },
  // A fork's entries (extensions.ts); none upstream.
  ...webExtension.nav,
];

/** The entries a user sees: modules with read access. */
export function navFor(permissions: Record<string, string>): NavItem[] {
  return nav.filter((n) => !n.module || (permissions[n.module] ?? 'none') !== 'none');
}

/** Phone bar: these paths get a tab, everything else sits behind "Mehr". Whoever works on the ground only (checks, no people) gets the round instead. */
export const tabPaths = (permissions: Record<string, string>) =>
  permissions.checks === 'write' && (permissions.persons ?? 'none') === 'none' ? ['/graeber', '/standsicherheit'] : ['/', '/graeber', '/fristen'];

/** Waiting work per rail entry: a plain number at its right edge (0 or unknown shows nothing). */
export function navCount(path: string, c: OverviewCounts | undefined): number {
  if (!c) return 0;
  return { '/aufgaben': c.myTasks, '/fristen': c.deadlines, '/bescheide': c.openClaims }[path] ?? 0;
}
