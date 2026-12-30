## ADDED Requirements

### Requirement: Tabellen mit Vorschau einlesen
Das System MUSS (SHALL) CSV, XLSX und ODS lesen, das Tabellenblatt wählen lassen, Spalten zuordnen und vor der Übernahme je Zeile Probleme und den künftigen Zustand zeigen.

#### Scenario: Mehrere Blätter
- **WHEN** eine Datei die Blätter „Gräber“ und „Verstorbene“ hat
- **THEN** wählt die Person das Blatt

#### Scenario: Beispieldatei
- **WHEN** die Beispieldatei mit acht Gräbern eingelesen wird
- **THEN** zeigt die Vorschau genau die Zustände des durchgerechneten Beispiels

#### Scenario: Gleicher Name, andere Anschrift
- **WHEN** zwei Zeilen oder eine Zeile und der Bestand denselben Namen mit verschiedener Anschrift nennen
- **THEN** warnt die Vorschau und nennt die Stellen; das System führt nichts zusammen, und die Übernahme bleibt möglich

### Requirement: Nichts raten
Das System MUSS (SHALL) unvollständige oder unmögliche Daten als Text behalten und das Datum leer lassen. Der Platzhalter 01.01.1900 MUSS als unbekannt gelten.

#### Scenario: Nur ein Jahr
- **WHEN** als Beisetzung „1989“ steht
- **THEN** bleibt „1989“ sichtbar, und das Grab ist unklar

#### Scenario: Ruhezeit für mehrere Personen
- **WHEN** eine Zeile mehrere Personen und nur ein Ende der Ruhezeit nennt und nicht für alle ein Ende berechenbar ist
- **THEN** warnt die Vorschau, das Grab bleibt unklar, und der Tag steht als Notiz bei der Person ohne Ende

### Requirement: Leer nur mit ausdrücklichem Vermerk
Das System MUSS (SHALL) ein Grab ohne Bestattung nur dann als frei übernehmen, wenn die Tabelle es ausdrücklich so nennt.

#### Scenario: Leere Zeile
- **WHEN** eine Zeile weder Bestattung noch den Vermerk „frei“ hat
- **THEN** wird das Grab unklar

#### Scenario: Zwei Aussagen
- **WHEN** die Spalte zur Belegung „belegt“ oder „2 Särge“ sagt und in der Bemerkung „frei“ steht
- **THEN** wird das Grab unklar, beide Texte bleiben als Notiz, und die Vorschau warnt

### Requirement: Bankdaten bleiben draußen
Das System MUSS (SHALL) Spalten mit Bankverbindungen vor dem Speichern verwerfen und das in der Vorschau sagen.

#### Scenario: Spalte IBAN
- **WHEN** die Datei eine Spalte IBAN enthält
- **THEN** steht kein Wert daraus in der Datenbank

### Requirement: Übernehmen und zurücknehmen
Das System MUSS (SHALL) eine Übernahme ganz oder gar nicht ausführen und sie zurücknehmen können, solange kein späterer Eintrag darauf aufbaut.

#### Scenario: Später gearbeitet
- **WHEN** nach der Übernahme eine Beisetzung in ein übernommenes Grab eingetragen wurde
- **THEN** lehnt das System die Rücknahme ab und nennt das Grab
