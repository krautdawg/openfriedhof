## ADDED Requirements

### Requirement: Rundgang mit Nachweis
Das System MUSS (SHALL) je Grabmal Tag, prüfende Person, Verfahren, Ergebnis, Mangel, Maßnahme und Frist festhalten, auf dem Telefon in Gehreihenfolge und als Liste zum Ausdrucken. Eine Prüfung DARF nachträglich NICHT geändert werden.

#### Scenario: Mangel gefunden
- **WHEN** jemand „Mangel“ mit Frist einträgt
- **THEN** erscheint die Frist in der Fristenliste, bis eine spätere Prüfung ohne Mangel vorliegt

### Requirement: Kein Urteil der App
Das System MUSS (SHALL) Ergebnisse als Angabe der prüfenden Person zeigen und DARF ein Grabmal NICHT selbst als sicher bezeichnen.

#### Scenario: Prüfung ohne Mangel
- **WHEN** eine Prüfung ohne Mangel endet
- **THEN** steht dort „kein Mangel festgestellt“ mit Name, Verfahren und Tag

### Requirement: Zustimmung und Herkunft
Das System MUSS (SHALL) Zustimmung und Herkunftsnachweis eines Grabmals festhalten können.

#### Scenario: Nachweis eingetragen
- **WHEN** ein Herkunftsnachweis vorliegt
- **THEN** steht er am Grabmal
