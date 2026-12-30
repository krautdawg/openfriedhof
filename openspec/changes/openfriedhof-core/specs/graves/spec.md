## ADDED Requirements

### Requirement: Friedhöfe, Felder und freie Grabnummern
Das System MUSS (SHALL) mehrere Friedhöfe je Träger führen und Grabnummern als Text unverändert speichern, eindeutig je Friedhof ohne Unterschied von Groß- und Kleinschreibung.

#### Scenario: Nummer wie ein Datum
- **WHEN** jemand die Grabnummer „1-2“ einträgt
- **THEN** bleibt sie überall „1-2“

### Requirement: Status wird berechnet und begründet
Das System MUSS (SHALL) für jedes Grab genau einen von zehn Zuständen aus Bestattungen, Recht und Satzung berechnen und den Grund nennen. Niemand DARF den Zustand eintippen können.

#### Scenario: Recht endet vor der Ruhezeit
- **WHEN** das Recht am 28.02.2027 und die Ruhezeit am 20.06.2032 endet
- **THEN** zeigt das Grab „Recht endet vor der Ruhezeit“

#### Scenario: Letzter geschützter Tag
- **WHEN** das spätere der beiden Enden heute ist
- **THEN** gilt das Grab noch nicht als abgelaufen

### Requirement: Unklar ist niemals frei
Das System MUSS (SHALL) ein Grab als „unklar, nicht frei“ zeigen, solange ein nötiges Datum fehlt oder seine Belegung nicht bestätigt ist und nichts Genaueres bekannt ist. Es DARF ein solches Grab NICHT als frei anbieten.

#### Scenario: Unleserliche Karte
- **WHEN** bei einer Bestattung nur das Jahr 1989 bekannt ist
- **THEN** bleibt das Grab unklar und fehlt in der Liste freier Gräber

#### Scenario: Recht beendet, Ruhezeit läuft
- **WHEN** das Recht zurückgegeben ist und die Ruhezeit noch läuft
- **THEN** gilt das Grab als laufend bis zum Ende der Ruhezeit, nicht als unklar und nicht als frei

### Requirement: Dauernde Ruhe
Das System MUSS (SHALL) Gräber mit dauernder Ruhe (Kriegsgrab, religiöse Gründe, Ehrengrab) von Ablauf, Räumung und Gebühren ausnehmen.

#### Scenario: Kriegsgrab
- **WHEN** die Ruhezeit eines Kriegsgrabs rechnerisch seit Jahrzehnten vorbei ist
- **THEN** erscheint es in keiner Frist und lässt sich nicht räumen

### Requirement: Schnellerfassung von Karten
Das System MUSS (SHALL) ein Grab aus Nummer, Grabart, Name und Ende des Rechts anlegen können und unleserliche Angaben als Text festhalten.

#### Scenario: Vier Felder
- **WHEN** jemand eine Karte mit vier Feldern abschreibt
- **THEN** ist das Grab gespeichert, und das Formular steht für die nächste Karte bereit

### Requirement: Eine Suche
Das System MUSS (SHALL) Gräber über Nummer, Verstorbene und Nutzungsberechtigte finden; nach Nutzungsberechtigten nur mit Leserecht auf Personen.

#### Scenario: Friedhofsarbeit sucht einen Namen
- **WHEN** eine Person mit der Rolle Friedhofsarbeit den Namen einer Nutzungsberechtigten sucht
- **THEN** bleibt die Liste leer und verrät nichts über den Treffer

#### Scenario: Alte Grabnummer
- **WHEN** ein Grab von „A/12“ in „A/14“ umbenannt wurde und jemand „A/12“ sucht
- **THEN** erscheint es mit dem Hinweis „früher A/12“, auch wenn inzwischen ein anderes Grab „A/12“ heißt

### Requirement: Vormerkung mit Ende
Das System MUSS (SHALL) zu jeder Vormerkung eines Grabes einen letzten Tag verlangen.

#### Scenario: Ohne Tag
- **WHEN** jemand ein Grab ohne letzten Tag vormerkt
- **THEN** lehnt das System ab und nennt das fehlende Feld

### Requirement: Grabblatt drucken
Das System MUSS (SHALL) ein einzelnes Grab als PDF ausgeben, mit denselben Rechten und Angaben wie das Gräberverzeichnis und mit der Zeichnung der Erdlinie, ohne Daten anderer Gräber.

#### Scenario: Auskunft am Schalter
- **WHEN** eine berechtigte Person auf der Grabseite „Drucken“ wählt
- **THEN** enthält das PDF nur dieses Grab

### Requirement: Papiere und Fotos am Grab
Das System MUSS (SHALL) PDF und Bilder am Grab speichern, Ortsangaben aus Bildern entfernen und Dateien nur mit dem Recht des jeweiligen Moduls ausliefern.

#### Scenario: Bescheid ohne Gebührenrecht
- **WHEN** jemand ohne Leserecht auf Gebühren die Dateien eines Grabs lädt
- **THEN** fehlt der Bescheid in der Liste und beim direkten Abruf
