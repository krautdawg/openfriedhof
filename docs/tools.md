# Werkzeuge des MCP-Servers · Tools of the MCP server

58 Operationen kann ein KI-Assistent höchstens aufrufen, jede mit den Rechten der Person, die ihn verbunden hat. Was ein Mensch frisch bestätigen muss, lehnt der Server trotzdem ab (`person-required`, `step-up-required`). Bei mehr als 60 sichtbaren Operationen bekommt er stattdessen `search_operations`, `describe_operation` und `call_operation`. Ein- und Ausgaben im Einzelnen: `/api/docs` jeder Installation. Einrichten: [agents.md](agents.md).

An AI assistant can call at most these 58 operations, each with the rights of the person who connected it. Actions a person must confirm afresh are still refused. The descriptions are in German, as the server sends them. Setup: [agents.md](agents.md#english).

Erzeugt mit `npm run docs`, nicht von Hand ändern. Generated, do not edit.

## auth

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getAuthMe` | Das angemeldete Konto mit seinen effektiven Rechten (GET /auth/me) |  |
| `getSettingsOidc` | Einstellungen der Anmeldung über das Organisations-Konto (ohne Geheimnis) (GET /settings/oidc) |  |

## organization

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getOrganization` | Stammdaten der Organisation (ETag für If-Match); braucht settings:read (GET /organization) |  |

## persons

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getPersons` | Personen suchen und auflisten (Name, E-Mail, Ort) (GET /persons) |  |
| `getPersonsId` | Eine Person (ETag für If-Match) (GET /persons/{id}) |  |
| `getCustomFields` | Eigene Felder (sensible nur mit Schreibrecht auf Personen) (GET /custom-fields) |  |
| `getPersonViews` | Gespeicherte Ansichten der Personenliste (eigene und mit Deiner Rolle geteilte) (GET /person-views) |  |

## access

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getRoles` | Rollen (eingebaute und eigene) (GET /roles) |  |
| `getUsers` | Zugänge zur Verwaltung (GET /users) |  |
| `getUsersIdPermissions` | Effektive Rechte eines Zugangs prüfen (GET /users/{id}/permissions) |  |
| `getApiTokens` | API-Schlüssel (GET /api-tokens) |  |
| `getAuditEvents` | Änderungsprotokoll (neueste zuerst) (GET /audit-events) |  |

## system

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getOverviewCounts` | Wartende Arbeit für Übersicht und Navigation; null, wo der Zugang das Modul nicht lesen darf (GET /overview/counts) |  |
| `getJobs` | Eigene Hintergrundaufgaben: laufende und die der letzten 24 Stunden (GET /jobs) |  |
| `getJobsId` | Eine Hintergrundaufgabe (GET /jobs/{id}) |  |
| `getWebhooks` | Webhooks mit Zustellstatistik (GET /webhooks) |  |
| `getWebhooksIdDeliveries` | Letzte 50 Zustellungen eines Webhooks (GET /webhooks/{id}/deliveries) |  |

## communication

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getMessages` | Versendete E-Mails (GET /messages) |  |
| `getMailTemplates` | Vorlagen: eigene und System-Texte (Einladung, Passwort zurücksetzen) (GET /mail-templates) |  |
| `getMessagesStatus` | Ob der Versand gerade pausiert ist (und warum) (GET /messages/status) |  |
| `getMessagesId` | Nachricht mit Zustellprotokoll (GET /messages/{id}) |  |
| `getPersonsIdDeliveries` | E-Mails an eine Person (GET /persons/{id}/deliveries) |  |

## documents

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getFolders` | Alle Ordner (GET /folders) |  |

## privacy

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getPersonsIdPrivacy` | Datenschutz einer Person: Einwilligungen, Löschsperre, was eine Anonymisierung verhindert (GET /persons/{id}/privacy) |  |
| `getPrivacyReview` | Archivierte Personen, deren letzte Änderung länger als die Löschfrist zurückliegt (zur Prüfung, nichts wird ohne Klick gelöscht) (GET /privacy/review) |  |

## tasks

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getTasks` | Aufgaben: offen (Standard), meine oder erledigt (GET /tasks) |  |
| `getTasksAssignees` | Wem eine Aufgabe gegeben werden kann (aktive Zugänge) (GET /tasks/assignees) |  |

## graves

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getFriedhofSettings` | Einstellungen des Friedhofs (GET /friedhof/settings) |  |
| `getStatutePresets` | Vorgaben der Länder und Kirchen mit Fundstelle (GET /statute-presets) |  |
| `getStatutes` | Satzungen (GET /statutes) |  |
| `getStatutesId` | Eine Satzung mit Regeln, Grabarten und Ruhezeiten (GET /statutes/{id}) |  |
| `getCemeteries` | Friedhöfe mit Zahl der Gräber je Zustand (GET /cemeteries) |  |
| `getCemeteriesId` | Ein Friedhof mit Feldern (GET /cemeteries/{id}) |  |
| `getGraves` | Gräber suchen und filtern (GET /graves) |  |
| `getGravesId` | Ein Grab mit Zustand, Beisetzungen und Recht (GET /graves/{id}) |  |
| `getGravesIdFiles` | Dateien und Fotos am Grab (GET /graves/{id}/files) |  |
| `getBurials` | Beisetzungen (GET /burials) |  |
| `postBurials` | Beisetzung vorbereiten (Entwurf) (POST /burials) | ja · yes |
| `getBurialsId` | Eine Beisetzung; ein Entwurf mit seinem Plan (GET /burials/{id}) |  |
| `patchBurialsId` | Entwurf ändern (If-Match) (PATCH /burials/{id}) | ja · yes |
| `getGravesIdRights` | Nutzungsrechte eines Grabes mit Verlauf (GET /graves/{id}/rights) |  |
| `getRightsIdExtension` | Verlängerung berechnen (GET /rights/{id}/extension) |  |
| `getDeadlines` | Was als Nächstes zu tun ist (GET /deadlines) |  |
| `getGravesIdSteps` | Schritte am Grab (GET /graves/{id}/steps) |  |
| `getGravesIdClearing` | Prüfungen vor der Räumung (GET /graves/{id}/clearing) |  |
| `getTextTemplates` | Eigene Texte und Beispiele (GET /text-templates) |  |
| `getImports` | Eingelesene Listen (GET /imports) |  |
| `getImportsId` | Ein Lauf mit Zuordnung und Hinweisen (GET /imports/{id}) |  |
| `getImportsIdRows` | Zeilen mit Hinweisen und dem Zustand, der daraus wird (GET /imports/{id}/rows) |  |

## fees

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getTariffs` | Tarife, alle Fassungen (GET /tariffs) |  |
| `getTariffsId` | Ein Tarif mit Posten (GET /tariffs/{id}) |  |
| `getFeeLines` | Ansprüche mit dem letzten Tag der Festsetzung (GET /fee-lines) |  |
| `getFeeNotices` | Bescheide (GET /fee-notices) |  |
| `postFeeNotices` | Bescheid entwerfen (POST /fee-notices) | ja · yes |
| `getFeeNoticesId` | Ein Bescheid mit Posten und Zahlungen (GET /fee-notices/{id}) |  |
| `patchFeeNoticesId` | Entwurf ändern (If-Match); abweichende Beträge nur durch eine Person (PATCH /fee-notices/{id}) | ja · yes |

## checks

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getMarkers` | Grabmale in der Reihenfolge des Rundgangs (GET /markers) |  |
| `getMarkersIdChecks` | Prüfungen eines Grabmals (GET /markers/{id}/checks) |  |
