## ADDED Requirements

### Requirement: Landingpage und App
Das System MUSS (SHALL) unter `/` eine Landingpage und unter `/app` die App ausliefern, beide vollständig auf Deutsch und Englisch, hell und dunkel.

#### Scenario: Englische Besucherin
- **WHEN** eine Besucherin Englisch wählt
- **THEN** sind Landingpage und App vollständig englisch

### Requirement: Ehrliche Aussagen
Das System MUSS (SHALL) auf Landingpage, in Mails und in der App auf erfundene Zahlen, Kundenstimmen und Zusagen zur Rechtssicherheit verzichten. Das Angebot zum gehosteten Betrieb DARF nur mit `HOSTED_SIGNUP_URL` erscheinen.

#### Scenario: Selbst betrieben
- **WHEN** `HOSTED_SIGNUP_URL` fehlt
- **THEN** zeigt die Landingpage kein Angebot und keinen Preis

### Requirement: Demo zeigt jeden Zustand
Das System MUSS (SHALL) in der Demo eine erfundene Kirchengemeinde mit allen zehn Zuständen, einer Einlese-Vorschau und einer offenen Beisetzung zeigen, mit Daten relativ zum Tag des Zurücksetzens.

#### Scenario: Demo ein Jahr später
- **WHEN** die Demo ein Jahr später zurückgesetzt wird
- **THEN** sind weiterhin alle zehn Zustände zu sehen

### Requirement: Papiere für Bürger
Das System MUSS (SHALL) Schreiben und Bescheide in der Sie-Form, mit dem Briefkopf des Trägers und ohne Produktnamen erzeugen.

#### Scenario: Bescheid drucken
- **WHEN** ein Bescheid gedruckt wird
- **THEN** steht der Name der App nirgends darauf
