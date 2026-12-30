## ADDED Requirements

### Requirement: Höchstens ein offenes Recht
Das System MUSS (SHALL) je Grab höchstens ein offenes Recht mit Inhaber:in, Beginn und Ende führen; bei Reihengräbern steht dort die verantwortliche Person ohne eigenes Ende.

#### Scenario: Reihengrab
- **WHEN** ein Reihengrab eine verantwortliche Person hat
- **THEN** richtet sich das Ende allein nach der Ruhezeit

#### Scenario: Grabart ohne Recht
- **WHEN** ein Grab mit offenem Recht eine Grabart ohne Nutzungsrecht bekommen soll
- **THEN** lehnt das System mit 409 `grave-type-right-open` ab

### Requirement: Verlängerung mit Rechenweg
Das System MUSS (SHALL) bei jeder Verlängerung Lücke, Rundung, Stellen, Gebühr und neues Ende zeigen, bevor jemand bestätigt. Das neue Ende DARF NICHT vor dem Ende einer in der App eingetragenen Ruhezeit liegen.

#### Scenario: Abrechnung nach Monaten
- **WHEN** die Satzung angefangene Jahre nach vollen Monaten abrechnet
- **THEN** kosten 14 Jahre und 300 Tage bei 30,00 € und zwei Stellen 885,00 €, und das Recht endet am 10.03.2046

#### Scenario: Ein Tag Unterschied
- **WHEN** Recht und Ruhezeit gleich lang sind und nur die Zählweise einen Tag Unterschied ergibt
- **THEN** reicht das Recht bis zum Ende der Ruhezeit, ohne dass eine Gebühr entsteht

### Requirement: Rückgabe
Das System MUSS (SHALL) die Rückgabe eines Rechts ablehnen, solange eine Ruhezeit läuft. Ohne kirchlichen Rahmen DARF eine Person sie ausdrücklich bestätigen; die Ruhezeit MUSS das Grab dann weiter schützen.

#### Scenario: Rückgabe während der Ruhezeit
- **WHEN** ein Träger mit dem Rahmen EKBO die Rückgabe eines Rechts einträgt und die Ruhezeit noch zwei Jahre läuft
- **THEN** antwortet das System mit 409 `rest-running` und nennt den letzten Tag der Ruhezeit

### Requirement: Übertragung und Nachfolge
Das System MUSS (SHALL) eine benannte Nachfolge mit Datum der Zustimmung und jede Übertragung festhalten.

#### Scenario: Inhaber verstorben
- **WHEN** der Tod der Inhaberin eingetragen wird
- **THEN** erscheint die Frist für die Nachfolge nach der Satzung

### Requirement: Verlauf bleibt
Das System MUSS (SHALL) jede Änderung eines Rechts als eigenen Eintrag mit altem und neuem Stand behalten.

#### Scenario: Falsches Ende berichtigt
- **WHEN** jemand das Ende eines Rechts berichtigt
- **THEN** nennt der Verlauf altes Ende, neues Ende, Grund und Person

### Requirement: Anschrift unbekannt
Das System MUSS (SHALL) festhalten, seit wann eine Anschrift unbekannt ist, und dann statt eines Briefs die öffentliche Bekanntmachung vorschlagen.

#### Scenario: Brief kam zurück
- **WHEN** die Anschrift als unbekannt markiert ist und das Recht abläuft
- **THEN** schlägt die Fristenliste die Bekanntmachung vor
