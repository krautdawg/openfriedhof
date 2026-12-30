## ADDED Requirements

### Requirement: Berechnete Fristenliste
Das System MUSS (SHALL) alle Fristen aus den Daten berechnen und je Frist Grab, Tag, Grund und nächsten Schritt zeigen. Eine Frist DARF sich NICHT wegklicken lassen; sie verschwindet erst, wenn ihr Anlass erledigt ist.

#### Scenario: Beispielliste am 28.12.2026
- **WHEN** die Beispieldatei eingelesen ist
- **THEN** stehen A/01/02 als Lücke, A/01/04 als überfällig seit 11.10.2026 und A/01/03 bis 30.12.2026 in der Liste

#### Scenario: Beisetzung nicht eingetragen
- **WHEN** der geplante Tag eines Entwurfs mit Grab erreicht ist
- **THEN** steht „Beisetzung eintragen“ in der Liste, bis der Entwurf eingetragen, verschoben oder gelöscht ist

#### Scenario: Vormerkung läuft aus
- **WHEN** der letzte Tag einer Vormerkung erreicht ist
- **THEN** steht „verlängern oder freigeben“ in der Liste, und das Grab bleibt vorgemerkt, bis eine Person entscheidet

### Requirement: Schreiben mit eigenen Texten
Das System MUSS (SHALL) Schreiben nur aus Texten erzeugen, die der Träger übernommen hat, und jedes Schreiben als Schritt mit Datum und PDF am Grab ablegen.

#### Scenario: Beispieltext
- **WHEN** ein Text noch als Beispiel gekennzeichnet ist
- **THEN** lässt sich nur ein Entwurf ansehen

### Requirement: Räumung nur nach beiden Uhren
Das System MUSS (SHALL) eine Räumung ablehnen, solange eine Ruhezeit oder ein Recht läuft, ein Datum oder die Belegung unklar ist, dauernde Ruhe gilt, die Wartezeit läuft, kein Hinweis in der von der Satzung verlangten Form festgehalten ist oder seit dem Hinweis die Hinweisfrist noch nicht vergangen ist. Hat die Inhaberin das Recht zurückgegeben, ist kein Hinweis nötig. Räumungen und Nachweise DÜRFEN NICHT im Voraus eingetragen werden. Es MUSS alle Gründe und den frühesten Tag nennen. Ein gesperrtes Grab DARF NICHT geräumt werden.

#### Scenario: Letzter Tag der Ruhezeit
- **WHEN** jemand am letzten Tag der Ruhezeit räumen will
- **THEN** lehnt das System ab

#### Scenario: Wartezeit
- **WHEN** das Recht am 30.09.2026 endete und die Wartezeit drei Monate beträgt
- **THEN** endet die Wartezeit mit dem 31.12.2026, und die Räumung ist frühestens am 01.01.2027 möglich

#### Scenario: Hinweis erst gestern
- **WHEN** beide Uhren längst abgelaufen sind, die Hinweisfrist sechs Monate beträgt und das Schild am 28.12.2026 aufgestellt wurde
- **THEN** ist die Räumung frühestens am 29.06.2027 möglich

#### Scenario: Nur ein Brief
- **WHEN** die Satzung Schild oder öffentliche Bekanntmachung verlangt und nur ein Brief festgehalten ist
- **THEN** bleibt die Räumung gesperrt, und das System nennt die fehlende Form

#### Scenario: Hinweis vor einer Verlängerung
- **WHEN** das Recht nach dem Hinweis um zehn Jahre verlängert wurde
- **THEN** gilt der alte Hinweis nicht für das neue Ende

#### Scenario: Brief kam zurück
- **WHEN** die Anschrift nach dem Brief als unbekannt markiert wird
- **THEN** zählt dieser Brief nicht als Hinweis, auch nicht, wenn später eine neue Anschrift bekannt ist

#### Scenario: Hinweis auf ein anderes Ende
- **WHEN** der Hinweis ein anderes Ende nannte als das heute geltende
- **THEN** gilt er nicht, gleich ob das Ende früher oder später liegt

#### Scenario: Gesperrtes Grab
- **WHEN** ein Grab mit einem Sperrgrund geräumt werden soll
- **THEN** lehnt das System ab, bis jemand die Sperre des Grabes aufhebt

### Requirement: Räumung bestätigt eine Person
Das System MUSS (SHALL) für die Räumung eine angemeldete Person mit frischer Bestätigung verlangen, nie einen Agenten oder API-Schlüssel, und die Registereinträge behalten.

#### Scenario: Agent will räumen
- **WHEN** ein Agent die Räumung aufruft
- **THEN** antwortet das System mit 403 `person-required`

### Requirement: Wochenmail ohne Namen
Das System MUSS (SHALL) höchstens einmal je Woche eine Mail mit anstehenden Fristen schicken, im Markenrahmen, als HTML und Text, in der Sprache der Person, mit Grabnummern und ohne Namen. Ohne Anlass DARF KEINE Mail gehen.

#### Scenario: Nichts steht an
- **WHEN** in 30 Tagen nichts fällig ist
- **THEN** wird keine Mail verschickt

#### Scenario: Läuft die Mail überhaupt
- **WHEN** jemand die Einstellung der Wochenmail öffnet
- **THEN** steht dort, wann zuletzt eine Mail des Trägers verschickt wurde, oder „Noch nie verschickt“

### Requirement: Sperren nach dem Ende
Das System MUSS (SHALL) nach Ablauf der eingestellten Frist vorschlagen, beendete Einträge zu sperren. Erst eine Bestätigung durch die Leitung sperrt; danach sehen nur Zugänge mit Leitungsrechten die Namen.

#### Scenario: Gesperrter Eintrag
- **WHEN** jemand aus der Friedhofsverwaltung ein gesperrtes Grab öffnet
- **THEN** stehen dort Zeitraum und Registernummer, aber keine Namen

#### Scenario: Grab der EKBO bleibt stehen
- **WHEN** im Rahmen EKBO Ruhezeit und Recht enden, das Grab aber nicht geräumt wird
- **THEN** zählt die Frist zum Sperren ab diesem Ende

#### Scenario: Papiere des gesperrten Eintrags
- **WHEN** jemand ohne Leitungsrechte Schritte, Briefe, Bescheide oder eingelesene Zeilen eines gesperrten Grabes öffnet
- **THEN** fehlen dort Namen, Texte und Dateien
