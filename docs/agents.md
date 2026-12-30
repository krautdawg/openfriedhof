# Agenten verbinden (MCP) · Connecting agents (MCP)

[Deutsch](#deutsch) · [English](#english) · [Für Entwickler:innen](#für-entwicklerinnen)

## Deutsch

Die App hat einen MCP-Server unter `https://<deine-instanz>/mcp`. Ein KI-Assistent wie Claude arbeitet darüber mit Deinem Zugang: Er sieht und darf genau das, was Du siehst und darfst, auf Wunsch weniger. Jeder Aufruf steht unter **Einstellungen → Agenten**.

**Der Zugriff auf Gräber und Personen ist aus**, bis die Leitung ihn unter **Einstellungen → Agenten** einschaltet. Von da an geht das, was der Agent liest, an seinen Anbieter, auch Namen von Verstorbenen und Angehörigen.

Was ein Agent kann: Fristen, Gräber, Rechte, Beisetzungen und offene Gebühren lesen, eine Beisetzung und einen Bescheid als Entwurf vorbereiten. Entwürfe sind in der App als „Agent“ gekennzeichnet.

Was er nicht kann: ins Register eintragen, ein Recht verlängern, übertragen oder beenden, räumen, einen Bescheid festsetzen, Beträge ändern, Zahlungen, Satzung, Gebühren oder Texte ändern, Listen einlesen. Religion und Infektionshinweis bekommt er nie zu sehen. Auch nicht: Zugänge, Rollen, API-Schlüssel oder Agenten-Tokens verwalten, wichtige Aktionen ausführen, die Du frisch bestätigen musst, die Auskunft nach Art. 15, den Gesamtexport oder den Inhalt gespeicherter Dateien holen. Was ein Agent anlegt oder ändert, trägt Deinen Namen mit dem Zusatz „Agent: …“, auch im Änderungsprotokoll.

### Claude Code

```sh
claude mcp add --transport http openfriedhof https://<deine-instanz>/mcp
```

Beim ersten Aufruf öffnet sich der Browser: Melde Dich an, wähle „Nur lesen“ oder „Lesen und ändern“ und die Gültigkeit, dann **Erlauben**. Bequemer geht es mit dem [Plugin](../plugins/openfriedhof/README.md).

### Claude Desktop und claude.ai

Einstellungen → Konnektoren → **Eigenen Konnektor hinzufügen**. URL: `https://<deine-instanz>/mcp`. Danach **Verbinden**, anmelden, erlauben.

### Skripte und Programme ohne OAuth

Unter **Einstellungen → Agenten → Token für Skripte** erstellst Du ein Token (`ov_pat_…`). Es wird nur einmal angezeigt. Schick es als Kopfzeile `Authorization: Bearer <Token>` an `/mcp` oder an die API (`/api/v1`, Beschreibung unter `/api/docs`). Du kannst es auf „Nur lesen“ und auf bestimmte Bereiche beschränken. Alle Werkzeuge: [tools.md](tools.md). Ein neues Passwort beendet alle Deine Tokens und Verbindungen.

### Trennen

**Einstellungen → Agenten → Trennen** beim jeweiligen Agenten. Das wirkt sofort: Der nächste Aufruf bekommt 401. Ein gesperrter Zugang nimmt alle seine Agenten mit.

### Öffentliche Demo

In der Demo unter `https://openfriedhof.saas-killer.de` ist der Zugriff eingeschaltet. Du kannst mit einem der beiden Demo-Zugänge (Admin oder Mitarbeit) einen Agenten verbinden. Der Zugang gehört allen Besuchern: Jeder sieht die Agenten der anderen und kann sie trennen. Ab dem elften Token fällt das älteste weg, und mit jedem Zurücksetzen der Demo sind alle Tokens weg. Gib keine echten Daten ein.

## English

The app has an MCP server at `https://<your-instance>/mcp`. An AI assistant such as Claude works through it with your account: it sees and may do exactly what you see and may do, or less if you choose. Every call is listed under **Settings → Agents**.

**Access to graves and persons is off** until an admin switches it on under **Settings → Agents**. From then on, what the agent reads goes to its provider, including names of the dead and their families.

What an agent can do: read deadlines, graves, rights, burials and open fees, prepare a burial and a fee notice as a draft. Drafts are marked "Agent" in the app.

What it cannot do: enter a burial in the register, extend, transfer or end a right, clear a grave, issue a notice, change amounts, payments, statutes, fees or texts, read in lists. It never sees religion or infection notes. Nor can it manage accounts, roles, API keys or agent tokens, take critical actions that you must confirm afresh, or fetch the Art. 15 access report, the full export or the content of stored files. What an agent creates or changes carries your name with the note "Agent: …", in the audit log as well.

### Claude Code

```sh
claude mcp add --transport http openfriedhof https://<your-instance>/mcp
```

On first use your browser opens: sign in, choose "Read only" or "Read and change" and how long it is valid, then **Allow**. The [plugin](../plugins/openfriedhof/README.md#english) does this in one step.

### Claude Desktop and claude.ai

Settings → Connectors → **Add custom connector**. URL: `https://<your-instance>/mcp`. Then **Connect**, sign in, allow.

### Scripts and programs without OAuth

Under **Settings → Agents → Token for scripts** you create a token (`ov_pat_…`). It is shown only once. Send it as the header `Authorization: Bearer <token>` to `/mcp` or to the API (`/api/v1`, described at `/api/docs`). You can limit it to read only and to certain areas. All tools: [tools.md](tools.md). A new password ends all your tokens and connections.

### Disconnecting

**Settings → Agents → Disconnect** next to the agent. It takes effect at once: the next call gets 401. A locked account takes all its agents with it.

### Public demo

In the demo at `https://openfriedhof.saas-killer.com` access is switched on. You can connect an agent with one of the two demo accounts (Admin or Staff). The account belongs to every visitor: everyone sees the others' agents and can disconnect them. From the eleventh token on the oldest one goes, and every reset of the demo removes all tokens. Do not enter real data.

## Für Entwickler:innen

- `src/server/agents/index.ts`: `registerAgentHooks` (vor dem Actor-Hook: Token auflösen, Rate-Limit, Aufrufprotokoll) und `registerAgentEndpoints` (MCP und OAuth); `app.ts` ruft beide.
- `src/server/agents/mcp.ts`: Werkzeuge aus dem OpenAPI-Dokument, eines je `operationId`; über 60 sichtbaren Operationen drei Meta-Werkzeuge (`search_operations`, `describe_operation`, `call_operation`). Jeder Aufruf läuft als interne Anfrage derselben Route mit dem Token, also mit Rechten, Validierung, Idempotenz und Audit.
- `src/server/agents/oauth.ts`: OAuth 2.1 (Metadaten, dynamische Registrierung, PKCE S256, Zustimmung unter `/app/verbinden`, Token nur für `/mcp`).
- `src/server/agents/tokens.ts`: persönliche Tokens `ov_pat_`, OAuth-Tokens `ov_oat_`, höchstens 10 aktive je Zugang, nur der Hash gespeichert, Aufrufe 90 Tage.
- Produktteil in `src/server/policy.ts`: `TAG_MODULES` (API-Tags, die kein Modul sind), `AGENT_HIDDEN_PATHS` (Pfade, die nie Werkzeug werden) und `AGENT_WRITES` (die vier Entwurfs-Operationen). Den Schalter prüft `src/server/friedhof/agentGate.ts` vor jeder Route.
- Tests: `tests/agents/`, E2E `e2e/81-agents.spec.ts`.
