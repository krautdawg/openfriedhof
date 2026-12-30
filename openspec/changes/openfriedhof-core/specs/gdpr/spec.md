## MODIFIED Requirements

### Requirement: Anonymisierung
Das System MUSS (SHALL) eine Person anonymisieren, indem Name, Anschrift, Kontaktdaten, Notizen, eigene Felder, Einwilligungen, Aufgaben und löschbare Dateien gelöscht oder ersetzt werden; der Personendatensatz behält eine opake ID, und Dateien innerhalb ihrer Aufbewahrungsfrist bleiben bis zu deren Ende. Unter Löschsperre MUSS die Anonymisierung gesperrt sein, ebenso solange die Person ein offenes Recht hält oder als Nachfolge benannt ist, ihr beendetes Recht noch in der Frist der Satzung liegt, sie eine offene Beisetzung beauftragt hat oder dort als künftige Inhaberin steht oder ein Bescheid an sie unbezahlt oder aufzubewahren ist. Einträge Verstorbener im Register MÜSSEN davon unberührt bleiben.

#### Scenario: Durch Löschsperre blockiert
- **WHEN** ein Admin eine Person unter Löschsperre anonymisiert
- **THEN** lehnt das System ab und nennt die Sperre

#### Scenario: Offenes Nutzungsrecht
- **WHEN** ein Admin eine Nutzungsberechtigte mit offenem Recht anonymisiert
- **THEN** lehnt das System ab und nennt das Grab

#### Scenario: Anonymisierte Person
- **WHEN** eine Person ohne Sperre anonymisiert wird
- **THEN** zeigt ihr Datensatz keine personenbezogenen Daten mehr, und das Audit-Protokoll enthält das Ereignis ohne ihren Namen

#### Scenario: Name in freien Texten
- **WHEN** die Person in Gründen am Recht, in einer noch nicht übernommenen Liste oder in einer Vormerkung vorkommt
- **THEN** sind Gründe und Liste danach entfernt, und auf eine Vormerkung mit diesem Namen weist das System vorher hin
