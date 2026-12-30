import { useQuery } from '@tanstack/react-query';
import { Navigate, Route, Routes } from 'react-router';
import { BRAND } from '../shared/brand.ts';
import { Shell } from './components/Shell.tsx';
import { api } from './lib/api.ts';
import { useInstanceConfig, useMe } from './lib/session.tsx';
import './lib/search.ts';
import { AcceptInvite } from './pages/AcceptInvite.tsx';
import { Communication } from './pages/Communication.tsx';
import { Documents } from './pages/Documents.tsx';
import { Login } from './pages/Login.tsx';
import { Overview } from './pages/Overview.tsx';
import { Persons } from './pages/Persons.tsx';
import { ResetPassword } from './pages/ResetPassword.tsx';
import { Setup } from './pages/Setup.tsx';
import { Tasks } from './pages/Tasks.tsx';
import { Unsubscribe } from './pages/Unsubscribe.tsx';
import { ApiTokens } from './pages/settings/ApiTokens.tsx';
import { AuditLog } from './pages/settings/AuditLog.tsx';
import { CustomFieldSettings } from './pages/settings/CustomFieldSettings.tsx';
import { FullExport } from './pages/settings/FullExport.tsx';
import { MailSettings } from './pages/settings/MailSettings.tsx';
import { OrganizationSettings } from './pages/settings/OrganizationSettings.tsx';
import { PrivacySettings } from './pages/settings/PrivacySettings.tsx';
import { Roles } from './pages/settings/Roles.tsx';
import { SecuritySettings } from './pages/settings/SecuritySettings.tsx';
import { SettingsLayout } from './pages/settings/SettingsLayout.tsx';
import { Users } from './pages/settings/Users.tsx';
import { Webhooks } from './pages/settings/Webhooks.tsx';
import { UiLangProvider } from './lang/index.ts';
import { Agents } from './pages/settings/Agents.tsx';
import { Connect } from './pages/agents/Connect.tsx';
import { BurialList, BurialPage } from './pages/friedhof/burials/index.tsx';
import { Cemeteries } from './pages/friedhof/cemeteries/index.tsx';
import { Deadlines } from './pages/friedhof/deadlines/index.tsx';
import { GraveList, GraveNew, GravePage } from './pages/friedhof/graves/index.tsx';
import { ImportList, ImportPage } from './pages/friedhof/import/index.tsx';
import { Markers } from './pages/friedhof/markers/index.tsx';
import { NoticeList, NoticePage } from './pages/friedhof/notices/index.tsx';
import { Registers } from './pages/friedhof/registers/index.tsx';
import { ClearingPage, RightPage } from './pages/friedhof/rights/index.tsx';
import { Rules } from './pages/friedhof/rules/index.tsx';
import { Tariffs } from './pages/friedhof/tariffs/index.tsx';
import { Texts } from './pages/friedhof/texts/index.tsx';
import { FriedhofSettingsPage } from './pages/settings/FriedhofSettings.tsx';
import { webExtension } from './extensions.ts';

export function App() {
  const me = useMe();
  const cfg = useInstanceConfig();
  // Interface language (decision D15): the account's choice, else the server's answer for this visitor.
  return (
    <UiLangProvider initial={me.data?.uiLanguage ?? cfg.data?.language}>
      <AdminApp />
    </UiLangProvider>
  );
}

function AdminApp() {
  const setup = useQuery({ queryKey: ['setup'], queryFn: () => api<{ needsSetup: boolean }>('/setup') });
  const me = useMe();
  const cfg = useInstanceConfig();

  if (setup.isPending || me.isPending) return null;
  if (setup.isError || me.isError) {
    return (
      <main className="page" role="alert">
        <h1>{BRAND.name} ist gerade nicht erreichbar.</h1>
        <p className="muted" style={{ margin: 'var(--s-3) 0 var(--s-5)' }}>Der Server antwortet nicht. Versuche es gleich noch einmal.</p>
        <button className="btn btn-primary" onClick={() => { void setup.refetch(); void me.refetch(); }}>Erneut versuchen</button>
      </main>
    );
  }
  if (setup.data?.needsSetup) {
    return (
      <Routes>
        <Route path="*" element={<Setup />} />
      </Routes>
    );
  }
  if (!me.data) {
    return (
      <Routes>
        <Route path="/" element={<Navigate to="/anmelden" replace />} />
        <Route path="/anmelden" element={<Login />} />
        <Route path="/einladung" element={<AcceptInvite />} />
        <Route path="/passwort-neu" element={<ResetPassword />} />
        <Route path="/abmelden" element={<Unsubscribe />} />
        <Route path="/verbinden" element={<Connect me={null} />} />
        <Route path="*" element={<Navigate to="/anmelden" replace />} />
      </Routes>
    );
  }
  const user = me.data;
  return (
    <Routes>
      <Route element={<Shell me={me.data} demo={!!cfg.data?.demo || me.data.organization.isDemo} feedback={!!cfg.data?.feedback} />}>
        <Route index element={<Overview me={me.data} />} />
        <Route path="/verbinden" element={<Connect me={me.data} />} />
        <Route path="/aufgaben" element={<Tasks me={me.data} />} />
        <Route path="/graeber" element={<GraveList me={me.data} />} />
        <Route path="/graeber/neu" element={<GraveNew me={me.data} />} />
        <Route path="/graeber/:id" element={<GravePage me={me.data} />} />
        <Route path="/graeber/:id/recht" element={<RightPage me={me.data} />} />
        <Route path="/graeber/:id/raeumung" element={<ClearingPage me={me.data} />} />
        <Route path="/friedhoefe" element={<Cemeteries me={me.data} />} />
        <Route path="/beisetzungen" element={<BurialList me={me.data} />} />
        <Route path="/beisetzungen/:id" element={<BurialPage me={me.data} />} />
        <Route path="/register" element={<Registers me={me.data} />} />
        <Route path="/fristen" element={<Deadlines me={me.data} />} />
        <Route path="/bescheide" element={<NoticeList me={me.data} />} />
        <Route path="/bescheide/:id" element={<NoticePage me={me.data} />} />
        <Route path="/einlesen" element={<ImportList me={me.data} />} />
        <Route path="/einlesen/:id" element={<ImportPage me={me.data} />} />
        <Route path="/standsicherheit" element={<Markers me={me.data} />} />
        {/* One route per list page: opening or closing a sheet must not remount the list (search text, selection). */}
        <Route path="/personen/:id?" element={<Persons me={me.data} />} />
        <Route path="/kommunikation/:id?" element={<Communication me={me.data} />} />
        <Route path="/dokumente/:id?" element={<Documents me={me.data} />} />
        {/* A fork's pages (extensions.ts); none upstream. */}
        {webExtension.routes.map((r) => <Route key={r.path} path={r.path} element={<r.component me={user} />} />)}
        <Route path="/einstellungen" element={<SettingsLayout me={me.data} />}>
          <Route index element={<OrganizationSettings me={me.data} />} />
          <Route path="friedhof" element={<FriedhofSettingsPage me={me.data} />} />
          <Route path="satzung" element={<Rules me={me.data} />} />
          <Route path="gebuehren" element={<Tariffs me={me.data} />} />
          <Route path="texte" element={<Texts me={me.data} />} />
          <Route path="email" element={<MailSettings me={me.data} />} />
          <Route path="datenschutz" element={<PrivacySettings me={me.data} />} />
          <Route path="export" element={<FullExport />} />
          <Route path="webhooks" element={<Webhooks me={me.data} />} />
          <Route path="felder" element={<CustomFieldSettings me={me.data} />} />
          <Route path="sicherheit" element={<SecuritySettings me={me.data} />} />
          <Route path="zugaenge" element={<Users me={me.data} />} />
          <Route path="rollen" element={<Roles me={me.data} />} />
          <Route path="api" element={<ApiTokens me={me.data} />} />
          <Route path="agenten" element={<Agents me={me.data} />} />
          <Route path="protokoll" element={<AuditLog />} />
        </Route>
        {/* Right after signing in the app is still on /anmelden: go on to the overview. */}
        <Route path="/anmelden" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
