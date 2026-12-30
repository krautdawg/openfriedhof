## MODIFIED Requirements

### Requirement: Modulberechtigungen und eingebaute Rollen
Das System MUSS (SHALL) je Modul `none`, `read` oder `write` vergeben (Gräber, Gebühren, Prüfungen, Personen, Kommunikation, Dokumente, Einstellungen, Audit, Exporte, API) und die eingebauten Rollen Leitung, Friedhofsverwaltung, Friedhofsarbeit und Lesezugriff mitliefern, die nicht bearbeitet, nur kopiert werden können; es gibt keine Platzbegrenzung. Friedhofsarbeit MUSS Gräber lesen und Prüfungen schreiben können und DARF weder Nutzungsberechtigte noch Gebühren sehen.

#### Scenario: Eingebaute Rolle unveränderlich
- **WHEN** ein Admin die eingebaute Rolle Friedhofsverwaltung bearbeitet
- **THEN** lehnt das System ab und bietet an, sie in eine eigene Rolle zu kopieren

#### Scenario: Friedhofsarbeit öffnet ein Grab
- **WHEN** eine Person mit der Rolle Friedhofsarbeit ein Grab öffnet
- **THEN** sieht sie Lage, Zustand und Verstorbene, aber keine Nutzungsberechtigten und keine Beträge

#### Scenario: Rolle beim Einladen verstehen
- **WHEN** jemand beim Einladen eine eingebaute Rolle wählt
- **THEN** sagt ein Satz darunter, was sie sehen und ändern darf

### Requirement: Einschränkungen auf Feldebene
Das System MUSS (SHALL) die Felder Notizen, Geburtsdatum, E-Mail, Telefon, Religion und Infektionshinweis sowie sensible eigene Felder je Rolle einschränken, und eingeschränkte Felder MÜSSEN in Oberfläche, API-Antworten, Exporten, E-Mail-Platzhaltern, Suchergebnissen und Audit-Diffs fehlen. Religion MUSS ab Werk ausgeschaltet sein; der Infektionshinweis DARF nur mit einer Satzung für Bayern bestehen.

#### Scenario: Lesezugriff sieht keine Notizen
- **WHEN** eine Benutzer:in mit der Rolle Lesezugriff eine Person öffnet
- **THEN** fehlen Notizen und Geburtsdatum in Oberfläche und API-Antwort

#### Scenario: Infektionshinweis außerhalb Bayerns
- **WHEN** ein Träger mit einer Satzung für Brandenburg den Infektionshinweis speichert
- **THEN** lehnt das System das Feld ab

#### Scenario: Rolle über den Umweg
- **WHEN** jemand Geburtsdaten bei Personen sieht, aber nicht bei Gräbern, und eine Rolle anlegt, die sie bei Gräbern zeigt
- **THEN** lehnt das System mit 403 ab

#### Scenario: Agent liest eine eingelesene Liste
- **WHEN** die Liste eine Spalte enthält, die niemand zugeordnet hat
- **THEN** fehlt diese Spalte, denn sie kann Religion oder Infektionen enthalten

#### Scenario: Gebühren ohne Personen
- **WHEN** eine Rolle Gebühren lesen darf, Personen aber nicht
- **THEN** fehlen in Bescheiden Name, Anschrift und PDF
