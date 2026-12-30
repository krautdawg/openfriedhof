## MODIFIED Requirements

### Requirement: Gruppierte Navigation mit Zahlen offener Arbeit
Das System MUSS (SHALL) in der Leiste Übersicht und Aufgaben zeigen, dann die Gruppe „Friedhof“ (Gräber, Beisetzungen, Fristen, Bescheide, Standsicherheit, Personen, Kommunikation, Dokumente) und Einstellungen am Fuß. Einträge mit offener Arbeit MÜSSEN die Zahl am rechten Rand zeigen, bei Fristen und Bescheiden aus den berechneten Listen. Die Zahlen MÜSSEN aus einem Endpunkt kommen, `GET /api/v1/overview/counts`, der für Module ohne Leserecht `null` liefert.

#### Scenario: Zahlen folgen den Rechten
- **WHEN** ein Zugang ohne Recht auf Personen die Zahlen lädt
- **THEN** sind die Personen-Zahlen `null`, und der Eintrag Personen fehlt in der Leiste

#### Scenario: Friedhofsarbeit
- **WHEN** eine Person mit der Rolle Friedhofsarbeit die App öffnet
- **THEN** fehlen Bescheide, Personen, Kommunikation und Dokumente

### Requirement: Untere Leiste auf Telefonen
Das System MUSS (SHALL) auf schmalen Bildschirmen statt der Seitenleiste eine untere Leiste mit Übersicht, Gräber, Fristen und Mehr zeigen, für die Rolle Friedhofsarbeit mit Gräber, Standsicherheit und Mehr; Mehr öffnet ein Panel mit allen übrigen Einträgen, sodass jede Route der Leiste erreichbar bleibt. Die Breite legt `DESIGN.md` fest.

#### Scenario: Dokumente auf dem Telefon
- **WHEN** eine Person auf einem 390 px breiten Bildschirm „Mehr“ tippt
- **THEN** listet ein Panel unter anderem Aufgaben, Beisetzungen, Dokumente und Einstellungen

### Requirement: Übersicht als Liste offener Arbeit
Das System MUSS (SHALL) die Übersicht mit „Jetzt dran“ beginnen: zuerst Gräber, deren Recht vor der Ruhezeit endet, dann überfällige und bald fällige Fristen, dann eigene Aufgaben und verbleibende Einrichtungsschritte, je Zeile mit dem Grund und einem Link dorthin, wo es erledigt wird. Danach MUSS sie alle Gräber auf einer gemeinsamen Zeitachse zeigen. Wartet nichts, MUSS die Liste das sagen.

#### Scenario: Einrichtung offen
- **WHEN** der erste Admin direkt nach der Ersteinrichtung die Übersicht öffnet
- **THEN** zeigt sie die offenen Einrichtungsschritte, darunter die Satzung und den empfohlenen zweiten Faktor

#### Scenario: Drei Gräber zuerst
- **WHEN** die Beispieldatei eingelesen ist
- **THEN** stehen A/01/02, A/01/04 und B/02/01 oben
