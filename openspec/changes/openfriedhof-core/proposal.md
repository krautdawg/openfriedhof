## Why

Kirchengemeinden und kleine Kommunen führen ihre Friedhöfe in Karteikarten, Excel-Listen oder alten Fachprogrammen. Zwei Uhren laufen dort nebeneinander: die Ruhezeit jeder einzelnen Bestattung und das Nutzungsrecht am ganzen Grab. Wer sie von Hand vergleicht, übersieht Rechte, die vor der Ruhezeit enden, lässt Fristen für Hinweise verstreichen oder hält ein Grab für frei, das es nicht ist.

Version 1 gibt ein prüfbares Versprechen: Für jedes Grab ist zu sehen, wer dort ruht, wer zuständig ist und bis wann. Kein Recht endet unbemerkt, und kein Grab gilt als frei, solange eine Ruhezeit läuft oder ein Datum unklar ist.

Grundlagen: `research/openfriedhof/legal.md` (zehn Regeln), `product.md` (Version 1), `competition/feature-matrix.md` im Suite-Ordner. Der Name OpenFriedhof ist entschieden (28.12.2026); ein anderes Projekt nutzt ihn auch.

## What Changes

- **Satzung als Einstellung:** Ruhezeiten, Nutzungsdauer, Rundung, Fristen, Gebührenentstehung. Vorlagen nur für die elf Länder, deren Gesetz gelesen wurde, und für zwei kirchliche Rahmen, je Wert mit Paragraf, Adresse und Lesedatum.
- **Friedhöfe und Gräber:** mehrere Friedhöfe je Träger, freie Grabnummern, Stellen, Status mit Begründung, Schnellerfassung von Karteikarten, Fotos und Papiere am Grab, der vorhandene Plan als Datei.
- **Bestattungsregister:** geführte Beisetzung vom Anruf bis zum Bescheid, lückenlose Nummern, sichtbare Berichtigungen, Umbettung, Ausgabe als PDF und CSV.
- **Nutzungsrechte:** Verleihung, Verlängerung mit Rechenweg, Übertragung, Nachfolge, Verlauf.
- **Fristen und Räumung:** berechnete Liste, Schreiben, Nachweise je Schritt, Räumung nur durch eine Person und nur, wenn beide Uhren abgelaufen sind.
- **Gebühren:** Tarife mit Stichtag, Ansprüche, festgesetzte und danach unveränderliche Bescheide, Zahlungen.
- **Standsicherheitsprüfung:** Rundgang auf dem Telefon oder auf Papier, Ergebnis und Frist je Grabmal.
- **Übernahme aus Tabellen:** CSV, XLSX und ODS mit Vorschau und Rücknahme; unklare Angaben bleiben sichtbar unklar.
- **Agenten:** MCP-Zugriff ab Werk aus; eingeschaltet lesen Agenten und schreiben nur Entwürfe.
- **BREAKING:** eingebaute Rollen erhalten neue Modulrechte und Namen; eine vierte Rolle „Friedhofsarbeit“ kommt dazu. Navigation und Übersicht des Chassis werden ersetzt.

### Nicht in dieser Änderung

Planbild mit Stecknadeln, Jahreslauf für Unterhaltungsgebühren, Antragsverfahren für Grabmale, Zahlungsausgabe an die Kasse, Kalenderabo, Statistik, Rechnungen für private Entgelte, Erstattung, Mahnung und Vollstreckung, Kriegsgräberliste, öffentliche Grabsuche, Karten, Offline-Betrieb, Löschen von Registereinträgen nach Ablauf der Aufbewahrung, Rechte je Friedhof, Vorlagen für Berlin, Bremen, Hamburg, Hessen und Mecklenburg-Vorpommern, Berechnung von Feiertagen.

## Capabilities

### New Capabilities

- `cemetery-rules`: Satzung, Vorlagen mit Quelle, Grabarten, Ruhezeiten, Bestätigung durch eine Person
- `graves`: Friedhöfe, Felder, Gräber, Status mit Begründung, Schnellerfassung, Suche, Dateien
- `burial-register`: geführte Beisetzung, Register, Berichtigung, Umbettung, Ausgabe
- `usage-rights`: Verleihung, Verlängerung, Übertragung, Nachfolge, Verlauf
- `deadlines-clearing`: Fristenliste, Schreiben, Nachweise, Räumung, Wochenmail
- `fees-notices`: Tarife, Ansprüche, Bescheide, Zahlungen, Texte des Trägers
- `marker-checks`: Grabmale und Standsicherheitsprüfung
- `grave-import`: Übernahme aus Tabellen
- `friedhof-agents`: Grenzen für Agenten und API-Schlüssel
- `public-site`: Landingpage, Demo, Sprache und Wortwahl

### Modified Capabilities

- `platform`: Navigation, untere Leiste, Übersicht
- `roles-and-audit`: Module `graves`, `fees`, `checks`, vierte Rolle, Felder Religion und Infektionshinweis
- `gdpr`: Sperrgründe der Anonymisierung

## Impact

- **Modulrechte:** `graves`, `fees`, `checks` neu. Namen und Anschriften der Nutzungsberechtigten brauchen zusätzlich `persons`. Räumen, Umbetten, Recht beenden, Bescheid aufheben, Einlesen übernehmen und zurücknehmen verlangen eine frische Bestätigung.
- **Audit-Ereignisse:** `statute.*`, `cemetery.*`, `grave.*`, `burial.*`, `right.*`, `holder.updated`, `step.added`, `letter.created`, `tariff.*`, `claim.*`, `notice.*`, `payment.added`, `text.*`, `import.*`, `marker.*`, `check.added`, `agents.switched`. Namen Verstorbener stehen nicht im Diff, sondern nur die geänderten Felder.
- **DSGVO:** Neue personenbezogene Daten: Nutzungsberechtigte, Nachfolger, Antragsteller, Gebührenschuldner und Verstorbene. Die Auskunft nach Art. 15 umfasst jede Tabelle mit Personenbezug. Anonymisieren ist gesperrt, solange ein offenes Recht, ein unbezahlter oder aufzubewahrender Bescheid oder ein laufender Fall besteht. Religion ist ab Werk aus, der Infektionshinweis existiert nur mit der Vorlage Bayern. Registereinträge werden gesperrt, nicht gelöscht.
- **Code:** Migrationen ab `1000`, `src/server/friedhof`, `src/server/routes/friedhof`, `src/shared/friedhof`, `src/web/pages/friedhof`, Landingpage, Demo, Plugin.
- **Abhängigkeiten:** keine neuen.
