## ADDED Requirements

### Requirement: Agenten ab Werk aus
Das System MUSS (SHALL) Agenten und API-Schlüsseln den Zugriff auf Friedhofs- und Personendaten verweigern, bis die Leitung ihn nach einem Hinweis in klaren Worten einschaltet.

#### Scenario: Neue Organisation
- **WHEN** ein Agent bei einer neuen Organisation Gräber lesen will
- **THEN** antwortet das System mit 403 `agents-disabled`

### Requirement: Agenten schreiben nur Entwürfe
Das System MUSS (SHALL) Agenten nur das Anlegen und Ändern von Entwürfen für Beisetzungen und Bescheide erlauben, diese kennzeichnen und alles andere mit 403 `person-required` ablehnen.

#### Scenario: Bescheid festsetzen
- **WHEN** ein Agent einen Bescheid festsetzen will
- **THEN** lehnt das System ab, und der Entwurf bleibt

#### Scenario: Betrag ändern
- **WHEN** ein Agent einen abweichenden Betrag in den Entwurf schreibt
- **THEN** lehnt das System ab

### Requirement: Was Agenten nie sehen
Das System MUSS (SHALL) Dateien, PDF und CSV nicht als Werkzeuge anbieten und Religion und Infektionshinweis nie an Agenten ausgeben.

#### Scenario: Beisetzung lesen
- **WHEN** ein Agent eine Beisetzung mit Religionsangabe liest
- **THEN** fehlt das Feld in der Antwort
