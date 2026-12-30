## ADDED Requirements

### Requirement: Geführte Beisetzung
Das System MUSS (SHALL) in fünf Schritten von Grab über Frist, Angaben und Gebühr bis zur Prüfung führen und Beisetzung, Recht und Ansprüche in einem Vorgang eintragen. Hat sich die Berechnung seit der Anzeige geändert, MUSS es ablehnen und die neue zeigen.

#### Scenario: Urne im Wahlgrab
- **WHEN** am 10.03.2026 eine Urne mit 20 Jahren Ruhezeit in ein Grab mit zwei Stellen und Recht bis 14.05.2031 kommt
- **THEN** zeigt das System 14 Jahre und 300 Tage Lücke, 15 Jahre Verlängerung, 900,00 € bei 30,00 € je Stelle und Jahr und das neue Ende 14.05.2046

#### Scenario: Tarif inzwischen geändert
- **WHEN** der Tarif zwischen Anzeige und Eintragen geändert wurde
- **THEN** antwortet das System mit 409 `calculation-changed`

### Requirement: Nachweis vor der Beisetzung
Das System MUSS (SHALL) Art des vorgelegten Nachweises, Tag und Person festhalten und ohne diese Angaben nicht eintragen.

#### Scenario: Kein Nachweis
- **WHEN** der Nachweis fehlt
- **THEN** nennt die Prüfung ihn als fehlend, und Eintragen ist nicht möglich

### Requirement: Wer das Recht hält
Das System MUSS (SHALL) bei der ersten Beisetzung in einem Grab mit Nutzungsrecht die künftige Inhaber:in verlangen. Es MUSS warnen, wenn eine andere Person als die Inhaber:in beauftragt und keine Zustimmung festgehalten ist oder wenn die verstorbene Person die Inhaber:in zu sein scheint. Ein Wechsel MUSS als eigener Eintrag im Verlauf stehen.

#### Scenario: Inhaber wird selbst beigesetzt
- **WHEN** der Verstorbene das Recht am Grab hielt und die Tochter als neue Inhaberin eingetragen ist
- **THEN** stehen nach dem Eintragen Übertragung und Verlängerung nacheinander im Verlauf

### Requirement: Nur erfolgte Beisetzungen
Das System MUSS (SHALL) das Eintragen ablehnen, solange der Tag der Beisetzung in der Zukunft liegt. Ist der Todestag nur ungefähr bekannt, MUSS der Wortlaut genügen.

#### Scenario: Termin nächste Woche
- **WHEN** jemand eine Beisetzung einträgt, die erst in einer Woche stattfindet
- **THEN** bleibt sie ein Entwurf, und das System nennt den Grund

### Requirement: Geplante Beisetzung bleibt sichtbar
Das System MUSS (SHALL) an einem Grab mit einem Beisetzungsentwurf „Beisetzung geplant“ und, wenn bekannt, den Tag neben dem Zustand zeigen, in der Grabliste und auf der Grabseite. Der berechnete Zustand ändert sich dadurch nicht, aber der Filter „frei“ DARF solche Gräber NICHT zeigen.

#### Scenario: Grab ist schon zugesagt
- **WHEN** für ein freies Grab ein Entwurf besteht und eine Kollegin nach „frei“ filtert
- **THEN** fehlt das Grab in der Liste, und seine Grabseite zeigt „Beisetzung geplant am“ mit dem Tag

### Requirement: Wartezeit und Bestattungsfrist
Das System MUSS (SHALL) Wartezeit und spätesten Tag aus der Satzung prüfen. Eine Soll-Frist MUSS warnen; eine bindende Frist MUSS eine Ausnahme mit Behörde, Datum und Aktenzeichen oder den ausdrücklichen Vermerk „ohne Entscheidung“ verlangen. Für Urnen MUSS es nur die Frist für die Asche prüfen. Das System MUSS sagen, dass Feiertage nicht berücksichtigt sind.

#### Scenario: Bindende Frist überschritten
- **WHEN** in Brandenburg eine Erdbestattung am elften Tag nach Feststellung des Todes eingetragen wird
- **THEN** verlangt das System eine Entscheidung und zeigt sie am Eintrag

#### Scenario: Tage, die nicht sein können
- **WHEN** ein Todeszeitpunkt an einem anderen Tag als dem Sterbetag, eine Einäscherung vor dem Tod oder ein Nachweis aus dem Jahr 2062 eingegeben wird
- **THEN** antwortet das System mit 422 `burial-dates` und nennt jedes betroffene Feld, im Entwurf, beim Eintragen und beim Berichtigen

### Requirement: Belegte Stelle
Das System MUSS (SHALL) eine Stelle sperren, solange dort eine Ruhezeit läuft oder unbekannt ist, außer eine Ausnahme nennt die Behörde. Eine frühere Bestattung ohne bekannte Stelle MUSS als Belegung jeder Stelle gelten.

#### Scenario: Zwei Personen gleichzeitig
- **WHEN** zwei Personen gleichzeitig die letzte freie Stelle belegen
- **THEN** gelingt genau ein Eintrag

### Requirement: Lückenlose Registernummern
Das System MUSS (SHALL) je Friedhof fortlaufende Nummern ohne Lücke vergeben, wahlweise je Jahr, und eine Nummer niemals zweimal verwenden. Die erste Nummer MUSS das Papierregister fortsetzen können.

#### Scenario: Fortsetzung
- **WHEN** das Papierregister bei 411 endet
- **THEN** erhält die erste Beisetzung in der App die Nummer 412

### Requirement: Berichtigen statt ändern
Das System MUSS (SHALL) eingetragene Beisetzungen nur mit Grund berichtigen und alten Wert, neuen Wert, Zeitpunkt und Person dauerhaft zeigen. Ein Eintrag DARF NICHT gelöscht werden.

#### Scenario: Schreibfehler
- **WHEN** ein Nachname berichtigt wird
- **THEN** stehen in der App und im gedruckten Register beide Schreibweisen mit Grund

#### Scenario: Alter oder Grab ändert die Ruhezeit
- **WHEN** Geburtstag, Sterbetag oder Grab so berichtigt werden, dass die Satzung andere Jahre vorsieht
- **THEN** verlangt das System die Jahre der Ruhezeit ausdrücklich

#### Scenario: Am falschen Grab eingetragen
- **WHEN** eine Beisetzung an ein anderes Grab berichtigt wird und am alten Grab ein Recht oder Gebühren zurückbleiben
- **THEN** nennt das System beides mit 409 `grave-left-behind` und fragt, ob offene Gebühren fallen; das Recht berichtigt eine Person am alten Grab

### Requirement: Umbettung
Das System MUSS (SHALL) bei einer Umbettung Behörde, Entscheidung und Ziel festhalten, den alten Eintrag behalten und die ursprüngliche Ruhezeit fortführen, auch wenn sie schon vorbei oder unbekannt ist. War die verstorbene Person vorher anderswo beigesetzt, MUSS die Ruhezeit ab der ersten Beisetzung zählen.

#### Scenario: Umbettung auf demselben Friedhof
- **WHEN** eine Urne nach fünf Jahren in ein anderes Grab kommt
- **THEN** endet die Ruhezeit am selben Tag wie zuvor

#### Scenario: Umbettung nach Ablauf
- **WHEN** ein übernommener Eintrag, dessen Ruhezeit 2015 endete, in ein anderes Grab kommt
- **THEN** wird die Umbettung eingetragen, und die Ruhezeit bleibt beendet

### Requirement: Register ausgeben
Das System MUSS (SHALL) das chronologische Register und das Grabstättenverzeichnis jederzeit als PDF und CSV ausgeben, mit Berichtigungen und ohne Felder, die der Rolle fehlen.

#### Scenario: Tabelle mit Formelzeichen
- **WHEN** ein Name mit „=“ beginnt
- **THEN** führt die CSV-Datei in einer Tabellenkalkulation keine Formel aus
