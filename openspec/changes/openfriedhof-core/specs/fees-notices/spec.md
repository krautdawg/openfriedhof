## ADDED Requirements

### Requirement: Tarife mit Stichtag
Das System MUSS (SHALL) Tarife mit Gültigkeitsdatum führen und den Tarif anwenden, der galt, als der Anspruch entstand. Ein benutzter Tarifposten DARF NICHT geändert werden. Ändert ein später eingetragener Tarif den Satz offener Ansprüche, MUSS es sie als überholt kennzeichnen.

#### Scenario: Neuer Tarif
- **WHEN** ab 01.01.2027 ein neuer Tarif gilt und der Anspruch 2026 entstand
- **THEN** rechnet das System mit dem alten Tarif

#### Scenario: Tarif zu spät eingetragen
- **WHEN** ein Tarif erst nach seinem ersten Tag eingetragen wird und offene Ansprüche seitdem nach dem alten Satz berechnet sind
- **THEN** nennt das System ihre Zahl, berechnet sie auf Wunsch neu und setzt keinen Bescheid mit dem alten Satz fest

### Requirement: Ansprüche gehen nicht verloren
Das System MUSS (SHALL) aus Beisetzung und Verlängerung Ansprüche vorschlagen und sie offen zeigen, bis sie festgesetzt oder mit Grund fallen gelassen sind, mit dem letzten Tag der Festsetzung nach der Satzung.

#### Scenario: Kein passender Tarif
- **WHEN** für die Grabart kein Tarifposten besteht
- **THEN** zeigt das System „Tarif fehlt“ und keine Null

#### Scenario: Posten fehlt beim Eintragen
- **WHEN** eine Beisetzung eingetragen wird, für die der Tarif keinen Posten hat
- **THEN** steht ein Anspruch ohne Betrag offen, bis er berechnet oder mit Grund fallen gelassen ist, und er kommt auf keinen Bescheid

### Requirement: Bescheid mit allen Pflichtangaben
Das System MUSS (SHALL) einen Bescheid erst festsetzen, wenn Absender, Schuldner mit Anschrift, Posten nach Art und Betrag, Rechtsgrundlage, Zahlungsziel und eine vom Träger übernommene Rechtsbehelfsbelehrung vorliegen, und sonst die fehlenden Angaben nennen. Es DARF NICHT behaupten, der Bescheid sei rechtmäßig.

#### Scenario: Belehrung fehlt
- **WHEN** die Rechtsbehelfsbelehrung noch der Beispieltext ist
- **THEN** ist Festsetzen nicht möglich, und das System nennt den Text

#### Scenario: Schuldner verstorben
- **WHEN** für die Person auf dem Entwurf ein Sterbetag eingetragen ist
- **THEN** ist Festsetzen nicht möglich, und das System nennt den Grund

#### Scenario: Tag der Festsetzung
- **WHEN** jemand einen Bescheid festsetzt
- **THEN** trägt er das heutige Datum; ein anderer Tag lässt sich nicht angeben

#### Scenario: Letzter Tag der Festsetzung vorbei
- **WHEN** der letzte Tag für einen Posten verstrichen ist
- **THEN** verlangt das System eine Begründung, zeigt sie am Bescheid und setzt ohne sie nicht fest

### Requirement: Festgesetzt heißt unveränderlich
Das System MUSS (SHALL) Nummer, Inhalt und PDF eines festgesetzten Bescheids einfrieren. Eine Änderung MUSS über Aufhebung und neuen Bescheid laufen.

#### Scenario: Falscher Schuldner
- **WHEN** ein Bescheid aufgehoben und ersetzt wird
- **THEN** bleiben beide sichtbar, und die Ansprüche stehen im neuen Entwurf

#### Scenario: Aufgehobener Bescheid war bezahlt
- **WHEN** ein bezahlter Bescheid aufgehoben und ersetzt wird
- **THEN** steht die Rückzahlung in der Fristenliste, und der neue Entwurf nennt den schon gezahlten Betrag

### Requirement: Aufgabe zur Post
Das System MUSS (SHALL) Tag und Person der Aufgabe zur Post festhalten und den vierten Tag danach als bloßes Datum zeigen. Es DARF KEIN Ende der Widerspruchsfrist berechnen.

#### Scenario: Aufgabe am 28.12.2026
- **WHEN** der Bescheid am 28.12.2026 zur Post ging
- **THEN** zeigt das System den 01.01.2027 als vierten Tag

### Requirement: Private Entgelte
Das System MUSS (SHALL) Posten mit privatem Entgelt kennzeichnen und von Bescheiden ausschließen. Den Steuerhinweis eines Postens MUSS der Träger selbst eintragen; eine Vorgabe DARF es NICHT geben.

#### Scenario: Grabpflege auf dem Bescheid
- **WHEN** ein privates Entgelt auf einem Bescheid steht
- **THEN** lehnt das System die Festsetzung ab

### Requirement: Zahlungen
Das System MUSS (SHALL) Zahlungen und Rückzahlungen von Hand erfassen und offene Beträge mit dem letzten Tag der Zahlungsverjährung nach der Satzung zeigen.

#### Scenario: Teilzahlung
- **WHEN** 400,00 € auf einen Bescheid über 900,00 € eingehen
- **THEN** stehen 500,00 € offen
