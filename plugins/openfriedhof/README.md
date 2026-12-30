<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/banner-compact-dark.png">
  <source media="(max-width: 600px)" srcset="assets/banner-compact-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png">
  <img src="assets/banner-light.png" alt="OpenFriedhof: Wie lange ist dieses Grab geschützt? Eine Linie, darüber das Nutzungsrecht bis 14.05.2031 und eine Lücke von 14 Jahren, darunter die Ruhezeit einer Urne bis 10. März 2046. Erfundene Angaben.">
</picture>

# OpenFriedhof für Claude Code: Fristen prüfen, Bescheid entwerfen

Das Plugin verbindet Claude Code mit Deiner Installation von OpenFriedhof, der quelloffenen Friedhofsverwaltung für Kirchengemeinden und kleine Kommunen. Claude liest Gräber und Fristen und entwirft Beisetzungen und Bescheide. Eintragen, festsetzen und räumen bleibt bei Dir.

[Demo](https://openfriedhof.saas-killer.de/app/anmelden) · [Anleitung](../../docs/anleitung.md) · [Quellcode](https://github.com/krautdawg/openfriedhof) · [Datenschutz](#datenschutz) · [English](#english)

## So sieht das aus

Nachgestellt mit erfundenen Angaben:

```text
> /openfriedhof:fristen-pruefen

Grab A/01/02 braucht Dich zuerst.
  Nutzungsrecht bis   28.02.2027
  Letzte Ruhezeit bis 20.06.2032
  Grund: Das Recht reicht nicht aus. Es muss verlängert werden.

Verlängern machst Du selbst, am Grab unter „Verlängern oder ändern“.
```

## Installieren

Vorher einschalten: Gräber und Personen sind für Assistenten gesperrt, bis die Leitung den Zugriff unter **Einstellungen → Agenten** einschaltet. In der Demo ist er an.

**Claude Code**

```text
/plugin install openfriedhof --marketplace krautdawg/openfriedhof
```

In älteren Versionen mit zwei Befehlen im Terminal:

```sh
claude plugin marketplace add krautdawg/openfriedhof
claude plugin install openfriedhof@openfriedhof
```

Claude Code fragt nach der Adresse Deiner Installation (ohne `/mcp`). Zum Ausprobieren nimmst Du die Demo `https://openfriedhof.saas-killer.de`. Beim ersten Aufruf öffnet sich der Browser: anmelden, auswählen, was der Assistent darf, erlauben.

**Codex** (nur die Werkzeuge, ohne die drei Aufgaben)

```sh
codex mcp add openfriedhof --url https://<deine-instanz>/mcp
```

**Claude Desktop, claude.ai und andere MCP-Clients:** Adresse `https://<deine-instanz>/mcp`, Schritte in [docs/agents.md](../../docs/agents.md).

## Drei Aufgaben

| Aufgabe | Was passiert |
|---|---|
| `/openfriedhof:fristen-pruefen` | Nennt höchstens fünf Gräber, die jetzt etwas brauchen, jedes mit Grund und nächstem Schritt |
| `/openfriedhof:beisetzung-vorbereiten` | Legt eine Beisetzung als Entwurf an und erklärt Ruhezeit, Verlängerung und Gebühr |
| `/openfriedhof:bescheid-entwerfen` | Sammelt offene Gebühren eines Grabes in einem Entwurf und sagt, was noch fehlt |

## Werkzeuge des MCP-Servers

Der Assistent bekommt die Operationen, die Dein Zugang erlaubt, einzeln als Werkzeuge. Schreiben kann er mit vier davon:

| Werkzeug | Was es tut |
|---|---|
| `postBurials`, `patchBurialsId` | Eine Beisetzung als Entwurf anlegen und ändern |
| `postFeeNotices`, `patchFeeNoticesId` | Einen Bescheid als Entwurf anlegen und ändern |

Alle Werkzeuge: [docs/tools.md](../../docs/tools.md)

## So arbeitet es

- **Nur Entwürfe.** Sie sind in der App als Arbeit eines Agenten gekennzeichnet und zählen erst, wenn Du handelst.
- **Unklar heißt nie frei.** Fehlt an einem Grab ein Datum, bietet der Assistent es nicht an und schätzt nichts.
- **Es darf höchstens, was Du darfst.** Auf Wunsch weniger: Beim Verbinden wählst Du „Nur lesen“ oder „Lesen und ändern“.
- **Manches sieht es nie:** Religion, Infektionshinweise und den Inhalt gespeicherter Dateien.
- **Kein Token in einer Datei des Plugins.** Du meldest Dich im Browser an.
- **Jeder Aufruf steht im Protokoll** unter Einstellungen → Agenten. Dort trennst Du die Verbindung.

## Datenschutz

Das Plugin selbst schickt nichts an andere und sammelt nichts. Claude Code spricht mit der Installation, die Du nennst. Was der Assistent dort liest, geht an seinen Anbieter, auch Namen von Verstorbenen und Angehörigen. Klär vorher mit Eurer Datenschutzstelle, ob Ihr das dürft.

## Fragen

**Brauche ich eine eigene Installation?** Für echte Daten ja. [So richtest Du sie ein.](../../README.md#selbst-betreiben) Eine gehostete Ausgabe ist geplant und noch nicht buchbar.

**Kann Claude meine Excel-Liste einlesen?** Nein. Listen liest Du in der App unter **Gräber → Liste einlesen** ein.

**Sagt Claude mir, ob ein Bescheid rechtmäßig ist?** Das soll es nicht. Frag die Aufsicht Eures Trägers.

**Was kostet das Plugin?** Nichts. Du brauchst ein eigenes Konto für Claude oder einen anderen Assistenten.

## Entwickeln

```sh
claude plugin validate --strict plugins/openfriedhof
npx vitest run tests/plugin.test.ts
```

Einrichtung und Regeln: [README](../../README.md#entwickeln), [AGENTS.md](../../AGENTS.md)

## English

The plugin connects Claude Code to your installation of OpenFriedhof, the open-source cemetery administration for parishes and small municipalities in Germany. Claude reads graves and deadlines and drafts burials and fee notices. Entering, issuing and clearing stay with you.

[Demo](https://openfriedhof.saas-killer.com/app/anmelden) · [User guide](../../docs/guide.md) · [Connecting agents](../../docs/agents.md#english) · [Privacy](#privacy)

| Task | What happens |
|---|---|
| `/openfriedhof:fristen-pruefen` | Check deadlines: names at most five graves that need something now, each with the reason and the next step |
| `/openfriedhof:beisetzung-vorbereiten` | Prepare a burial: creates a draft and explains the rest period, the extension and the fee |
| `/openfriedhof:bescheid-entwerfen` | Draft a fee notice: collects the open fees of a grave and says what is still missing |

**Install** with the commands above. Claude Code asks for the address of your installation (without `/mcp`); to try it, use the demo `https://openfriedhof.saas-killer.com`. On the first call your browser opens: sign in, choose what the assistant may do, allow.

**Switch it on first:** graves and persons are closed to assistants until an admin switches access on under **Settings → Agents**. In the demo it is on.

**Limits:** the assistant writes drafts only. Entering a burial in the register, extending a right, issuing a notice and clearing a grave work only in the app, by you. It cannot read in lists. It never offers a grave with a missing date, and it does not judge whether a notice is lawful.

### Privacy

The plugin itself sends nothing to anyone else and collects nothing. Claude Code talks to the installation you name. What the assistant reads there goes to its provider, including names of the dead and their families. It never sees religion or infection notes. Every call is listed under Settings → Agents, where you disconnect it.

## Über das Projekt · About

OpenFriedhof ist ein Projekt von SaaS Killer, einer Marke von KI Katapult. Kein Angebot einer Kirche oder Behörde und nicht mit Anthropic oder OpenAI verbunden. OpenFriedhof is a project of SaaS Killer, a brand of KI Katapult. It is not run by a church or an authority and not affiliated with Anthropic or OpenAI. Claude, Claude Code and Codex are names of their owners.

[AGPL-3.0-only](../../LICENSE) · [Impressum · Legal notice](https://saas-killer.com/de/impressum) · [Sicherheitslücke melden · Report a vulnerability](../../SECURITY.md)
