<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="plugins/openfriedhof/assets/banner-compact-dark.png">
  <source media="(max-width: 600px)" srcset="plugins/openfriedhof/assets/banner-compact-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="plugins/openfriedhof/assets/banner-dark.png">
  <img src="plugins/openfriedhof/assets/banner-light.png" alt="OpenFriedhof: Wie lange ist dieses Grab geschützt? Eine Linie, darüber das Nutzungsrecht bis 14.05.2031 und eine Lücke von 14 Jahren, darunter die Ruhezeit einer Urne bis 10. März 2046. Erfundene Angaben.">
</picture>

# OpenFriedhof: Friedhofsverwaltung für kleine Träger

Quelloffene Friedhofsverwaltung für Kirchengemeinden und kleine Kommunen in Deutschland. Sie weiß, wie lange jedes Grab geschützt ist, sagt, was als Nächstes zu tun ist, und schreibt den Gebührenbescheid mit Rechenweg. [English summary](#english)

![Übersicht der App: Gräber mit offenen Fristen, jedes mit Begründung, einer Zeichnung aus Nutzungsrecht und Ruhezeit und dem nächsten Schritt. Alle Angaben erfunden.](src/landing/img/uebersicht-de.webp)

**[Demo öffnen](https://openfriedhof.saas-killer.de/app/anmelden)**: ein Friedhof mit 35 erfundenen Gräbern, ohne Registrierung. Bitte keine echten Daten eintragen. **[Beispiel eines Gebührenbescheids (PDF)](src/landing/beispiel-bescheid.pdf)**

**[Anleitung](docs/anleitung.md)** · **[Betrieb](docs/operations.md)** · **[Neu in v0.1.0](docs/releases/v0.1.0.md)** · **[Mitmachen, Fehler melden](CONTRIBUTING.md)**

## Was die App macht

- **Zwei Fristen je Grab.** Nutzungsrecht und Ruhezeit laufen getrennt. Reicht die Ruhezeit weiter als das Recht, steht die Lücke da, mit Jahren und Tagen.
- **Unklar heißt nie frei.** Fehlt ein Datum, bietet die App das Grab nicht an.
- **Beisetzung in einem Schritt.** Register, Ruhezeit, Verlängerung und Gebühr entstehen zusammen. Registereinträge werden berichtigt, nie gelöscht.
- **Bescheid mit Rechenweg.** Entwurf, Festsetzung mit fortlaufender Nummer, Zahlung, Aufhebung. Rechtsgrundlage und Rechtsbehelfsbelehrung schreibt der Träger selbst.
- **Ankündigen und räumen** mit Brief, Schild, Bekanntmachung, Fristen und Nachweis zu jedem Schritt.
- **Jährliche Prüfung der Grabmale** mit Prüfliste, Ergebnis und Frist für Mängel.
- **Excel-Liste oder Karteikarte** als Anfang, mit Vorschau und Rücknahme.
- **Regeln aus der eigenen Satzung.** Mindestwerte mit Fundstelle sind für elf Länder, EKBO und EKM vorbereitet (gelesen am 28.12.2026), die übrigen trägst Du ein.

Neu und noch wenig erprobt: Eingelesen wurden bisher nur nachgebaute Listen, kein echter Export eines anderen Programms.

Nicht dabei: ein anklickbarer Lageplan, Buchhaltung und Mahnlauf, ein direkter Import aus anderen Friedhofsprogrammen, eine öffentliche Namenssuche, Briefe an mehrere Gräber auf einmal.

> OpenFriedhof rechnet mit den Regeln, die Du einträgst. Es prüft keine Satzung und ersetzt keine Rechtsberatung.

## KI-Assistenten (MCP-Server)

Unter `/mcp` liegt ein MCP-Server. Der Zugriff auf Gräber und Personen ist aus, bis die Leitung ihn einschaltet. Ein Assistent liest dann mit den Rechten der Person, die ihn verbunden hat, und schreibt Entwürfe für Beisetzungen und Bescheide. Eintragen, festsetzen und räumen kann nur ein Mensch. Was der Assistent liest, geht an seinen Anbieter. Anleitung: [docs/agents.md](docs/agents.md)

Zum Ausprobieren mit der Demo:

```sh
claude mcp add --transport http openfriedhof https://openfriedhof.saas-killer.de/mcp
```

Für Claude Code gibt es ein Plugin mit drei Aufgaben (Fristen prüfen, Beisetzung vorbereiten, Bescheid entwerfen): [plugins/openfriedhof/README.md](plugins/openfriedhof/README.md). Alle Werkzeuge: [docs/tools.md](docs/tools.md). Anleitung für einen Chat mit einer KI: [llms.txt](llms.txt)

## Selbst betreiben

```sh
git clone https://github.com/krautdawg/openfriedhof && cd openfriedhof
install -m 600 /dev/null deploy/.env
# in deploy/.env eintragen: DOMAIN, POSTGRES_PASSWORD, DATA_KEY (openssl rand -base64 32), SMTP_URL, MAIL_FROM
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build
# https://<DOMAIN>/app/ öffnen und die Organisation anlegen
```

Bewahre `DATA_KEY` getrennt von der Datensicherung auf. Betrieb, Sicherung, Übernahme einer alten Liste und was Du klären solltest, wenn Du den Server ehrenamtlich für Deine Gemeinde betreibst: [docs/operations.md](docs/operations.md). Eine gehostete Ausgabe ist geplant und noch nicht buchbar.

## Entwickeln

Node 24 führt TypeScript direkt aus, Fastify 5 + zod, Kysely + pg auf PostgreSQL 18, React 19 + Vite, CSS mit Tokens, vitest, Playwright, ein Docker-Image.

### Lokal starten

```sh
cp .env.example .env              # Werte prüfen; Geheimnisse nie committen
npm ci
npm run dev                       # startet Postgres und Mailpit (docker compose), migriert, API + Vite
```

App: http://localhost:5173/app/. Landingpage: http://localhost:3400/ (nach `npm run build`). API-Doku: http://localhost:3400/api/docs. Demo-Daten: `DEMO_MODE=true npm run seed:demo` (nur in eine leere Datenbank, Zugänge stehen auf der Anmeldeseite).

### Prüfen

```sh
npm run typecheck
npm run lint
npm run docs -- --check           # docs/tools.md passt zur API
npm test                          # vitest, braucht Postgres (TEST_DATABASE_URL), Mailpit und pdftotext (poppler)
npm run test:e2e                  # Playwright, baut und startet die App auf 3401
npm run build && docker build -t openfriedhof .
npx @fission-ai/openspec validate --all --strict
```

Starte immer nur eine Testsuite auf einmal. Regeln im Code: [AGENTS.md](AGENTS.md). Fachlicher Entwurf: `openspec/changes/openfriedhof-core/`. Gestaltung: [DESIGN.md](DESIGN.md).

## English

OpenFriedhof is an open-source web app for parishes and small municipalities in Germany that run a cemetery. It knows how long each grave is protected (right of use and rest period run separately), says what needs doing next and writes the fee notice with its working. An unclear date never makes a grave free. App, landing page, mails and the guide for agents are in German and English; papers for families and the register are in German. [Open the demo](https://openfriedhof.saas-killer.com/app/anmelden) (invented data, no registration). It gives no legal advice: it works with the rules you enter. Lists come in as CSV, XLSX or ODS, so far tested only with rebuilt files. [User guide](docs/guide.md) · [Connecting agents](docs/agents.md#english) · [Plugin for Claude Code](plugins/openfriedhof/README.md#english) · [Release notes](docs/releases/v0.1.0.md#english)

## Lizenz

[AGPL-3.0-only](LICENSE), Herkunft und Schriften in [NOTICE](NOTICE). Aufgebaut auf dem OpenApps-Chassis, abgeleitet aus [OpenVerein](https://github.com/KI-Klub-Werder-e-V/openverein) (`a90c228`, `MODULES.md`).
