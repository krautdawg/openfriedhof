## ADDED Requirements

### Requirement: Satzung statt fester Regeln
Das System MUSS (SHALL) Ruhezeiten, Nutzungsdauer, Verlängerung, Rundung, Fristen, Form des Hinweises, Gebührenentstehung und Festsetzungsfrist je Satzung des Trägers speichern. Es MUSS leere Werte als fehlend zeigen und DARF sie NICHT mit einer Annahme füllen.

#### Scenario: Wert fehlt
- **WHEN** eine Satzung ohne Hinweisfrist bestätigt wird
- **THEN** lehnt das System ab und nennt die Hinweisfrist

### Requirement: Vorlagen mit Quelle
Das System MUSS (SHALL) Vorlagen nur für die Länder BB, NW, BY, SN, NI, BW, SL, SH, ST, TH und RP sowie für die kirchlichen Rahmen EKBO und EKM anbieten. Jeder Wert aus einer Vorlage MUSS Paragraf, Adresse und Lesedatum zeigen; ein geänderter Wert MUSS als eigener Wert gelten.

#### Scenario: Land ohne Vorlage
- **WHEN** ein Träger Hessen wählt
- **THEN** sagt das System, dass es keine Vorlage gibt, und alle Werte bleiben leer

#### Scenario: Land und Kirche
- **WHEN** ein Träger Brandenburg mit dem Rahmen EKBO wählt
- **THEN** schlägt das System für Urnen 20 Jahre vor und nennt beide Quellen

#### Scenario: Beginn der Wartezeit
- **WHEN** ein Träger Sachsen wählt
- **THEN** zählen die 48 Stunden ab der Feststellung des Todes, in Brandenburg ab dem Tod

### Requirement: Bestätigung durch eine Person
Das System MUSS (SHALL) Beisetzungen, Bescheide und Räumungen erst zulassen, wenn eine Person die Satzung bestätigt hat. Jede Änderung einer Regel MUSS eine neue Bestätigung verlangen.

#### Scenario: Unbestätigte Satzung
- **WHEN** jemand mit unbestätigter Satzung einen Bescheid festsetzt
- **THEN** antwortet das System mit 409 `rules-open`

#### Scenario: Kürzer als das Gesetz
- **WHEN** eine Ruhezeit oder die Wartezeit unter dem Mindestwert der Vorlage liegt und die Satzung bestätigt wird
- **THEN** antwortet das System mit 422 `below-minimum`, nennt Wert, Mindestwert und Paragraf und bestätigt erst, wenn die Person eine Fundstelle nennt

### Requirement: Ruhezeit je Grabart, Art und Alter
Das System MUSS (SHALL) die Ruhezeit nach Grabart, Sarg oder Urne, Alter und Gültigkeitsdatum bestimmen und bei mehreren passenden Regeln die genaueste nehmen.

#### Scenario: Neue Regel
- **WHEN** die Ruhezeit am 01.01.2027 von 25 auf 20 Jahre sinkt
- **THEN** behalten Beisetzungen von 2026 ihre 25 Jahre
