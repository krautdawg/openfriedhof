## ADDED Requirements

### Requirement: Neues Passwort beendet alle Zugänge
Das System MUSS (SHALL) beim Zurücksetzen und beim Ändern eines Passworts in derselben Transaktion alle Agenten-Tokens und noch nicht eingelösten OAuth-Zustimmungen der Person widerrufen, das Zurücksetzen außerdem alle Anmeldungen, das Ändern alle anderen. Jeder Widerruf steht im Audit-Protokoll.

#### Scenario: Passwort war bekannt
- **WHEN** jemand mit dem alten Passwort ein Agenten-Token erstellt hat und die Person ihr Passwort zurücksetzt
- **THEN** antwortet jeder Aufruf mit diesem Token mit 401
