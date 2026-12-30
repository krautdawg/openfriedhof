# Anleitung

[English](guide.md)

Für alle, die einen kleinen Friedhof verwalten. Fett gedruckte Wörter stehen genau so in der App. Alles hier kannst Du vorher in der [Demo](https://openfriedhof.saas-killer.de/app/anmelden) ausprobieren; trag dort keine echten Daten ein. Listen und Dateien hochladen geht in der Demo nicht. Wie man OpenFriedhof auf einem Server installiert, steht in [operations.md](operations.md).

OpenFriedhof rechnet mit den Regeln, die Du einträgst. Es prüft keine Satzung und ersetzt keine Rechtsberatung. Im Zweifel fragst Du Eure Aufsicht.

## So liest Du ein Grab

Jedes Grab hat eine Linie. Darüber steht das Nutzungsrecht der Angehörigen, darunter die Ruhezeit jeder Beisetzung. Das Grab ist geschützt, bis beides vorbei ist, der letzte Tag zählt mit.

- **Lücke**: Die Ruhezeit reicht weiter als das Recht. Das Recht muss verlängert werden.
- **unklar, nicht frei**: Ein Datum fehlt. Die App bietet das Grab niemandem an, bis Du die Angabe ergänzt.
- **abgelaufen, nicht frei**: Beide Fristen sind vorbei. Frei wird das Grab erst, wenn Du die Räumung eingetragen hast.

## 1. Einrichten

Leg Friedhofssatzung und Gebührenordnung bereit.

1. **Einstellungen → Satzung**: Wähle Bundesland und Kirche. Für Brandenburg, Nordrhein-Westfalen, Bayern, Sachsen, Niedersachsen, Baden-Württemberg, Saarland, Schleswig-Holstein, Sachsen-Anhalt, Thüringen und Rheinland-Pfalz, dazu für die Landeskirchen EKBO und EKM, füllt die App Mindestwerte mit Fundstelle vor. Trag Eure Ruhezeiten und Grabarten ein, vergleich alles mit der Satzung und wähle **Regeln bestätigen**. Liegt ein Wert unter dem Gesetz, fragt die App nach der Fundstelle, die das erlaubt. Ohne Bestätigung geht nichts ins Register und kein Bescheid raus.
2. **Einstellungen → Gebühren**: Trag jeden Posten mit seiner Nummer aus der Gebührenordnung ein. Ändert sich die Ordnung, legst Du eine **Neue Fassung** mit ihrem ersten Tag an. Trägst Du sie erst später ein, zeigt die App, welche offenen Gebühren noch nach dem alten Satz berechnet sind.
3. **Einstellungen → Texte**: Schreib Rechtsbehelfsbelehrung, Einleitung und Briefe in Euren Worten und wähle **Text übernehmen**. Die mitgelieferten Beispiele gelten nicht, bis Du sie ersetzt hast. In die Einleitung gehört auch Eure Bankverbindung.
4. **Gräber → Friedhöfe und Pläne**: Leg den Friedhof und seine Felder an. Euren Papierplan hängst Du dort als Datei an.

Richte unter **Einstellungen → Sicherheit** einen zweiten Faktor ein. Er ist keine Pflicht, aber sehr empfohlen, am einfachsten mit einem Passkey. Ohne ihn bestätigst Du wichtige Aktionen mit Deinem Passwort. Bewahr die Wiederherstellungscodes getrennt vom Handy auf.

## 2. Gräber hineinbringen

Aus einer Tabelle: **Gräber → Liste einlesen**, CSV, XLSX oder ODS. Sag, ob eine Zeile für ein Grab oder für eine Bestattung steht, und wähle **Vorschau ansehen**. Du siehst zu jeder Zeile, was daraus wird und was unklar ist. Prüf die Zuordnung der Spalten, dann übernimm. Hast Du Dich vertan, nimmst Du alles mit **Übernahme zurücknehmen** zurück, solange noch niemand damit weitergearbeitet hat.

Von Karteikarten: **Gräber → Karte abschreiben**. Grabnummer, Art, wer hier ruht, bis wann das Recht läuft. **Speichern, nächste Karte** öffnet gleich die nächste. Was auf der Karte nicht lesbar ist, lässt Du offen.

Nach dem Einlesen sind viele alte Gräber unklar. Das ist richtig so. Geh sie nach und nach durch und bestätige am Grab, dass alle Beisetzungen eingetragen sind.

## 3. Eine Beisetzung

1. **Beisetzung vorbereiten**: Grab, Stelle, wer beigesetzt wird, wann. Die App nennt, was noch fehlt, und rechnet vor, um wie viele Jahre das Nutzungsrecht länger werden muss und was das kostet.
2. Wenn die Beisetzung war, wählst Du **Ins Register eintragen**. In einem Schritt entstehen die Nummer im Register, die neue Ruhezeit, das verlängerte Recht und der Anspruch auf die Gebühr.
3. Ein Eintrag wird nie gelöscht. Einen Fehler berichtigst Du; der alte Stand bleibt sichtbar. Stand die Beisetzung am falschen Grab, zeigt die App, welches Recht und welche Gebühren dort zurückbleiben.

## 4. Der Bescheid

1. **Bescheide → Bescheid entwerfen**: Die offenen Gebühren eines Grabes stehen schon da. Fehlt in der Gebührenordnung ein Posten, steht die Gebühr ohne Betrag da, bis Du sie berechnest oder mit einem Grund fallen lässt.
2. Sieh Dir die Vorschau an. Sie zeigt Jahre, Stellen, Satz und Betrag.
3. **Bescheid festsetzen** gibt ihm die nächste Nummer und das heutige Datum. Ab dann ändert er sich nicht mehr. Drucken, unterschreiben, zur Post geben und dort den Tag eintragen.
4. Geht Geld ein, wählst Du **Zahlung eintragen**. Ein falscher Bescheid wird aufgehoben und auf Wunsch durch einen neuen Entwurf ersetzt.

Bucht Ihr woanders, trägst Du die Beträge dort selbst ein. OpenFriedhof ist keine Buchhaltung und mahnt nicht.

## 5. Zweimal im Monat

Öffne die **Übersicht**. Oben steht, was Dich jetzt braucht, das Dringendste zuerst, jedes mit seinem Grund und einem Knopf. Unter **Einstellungen → Friedhof** schaltest Du **Montags eine E-Mail mit den Fristen der nächsten 30 Tage** ein. Die Mail nennt keine Namen.

## 6. Wenn ein Recht endet

1. Kündige das Ende rechtzeitig an: Brief, Schild am Grab oder Bekanntmachung. Welcher Weg und welche Zeit gilt, steht in Euren Regeln. Ein Brief, der zurückkommt, zählt nicht.
2. **Schritt festhalten** bewahrt Tag und Nachweis, auch ein Foto des Schilds.
3. Will die Familie das Grab behalten, wähle am Grab **Verlängern oder ändern**, dann **Verlängern**. Übernimmt jemand anderes, **Übertragen** oder **Nachfolge eintragen**.
4. **Räumung eintragen** geht erst, wenn beide Fristen vorbei sind und die Schritte aus Euren Regeln da sind.

## 7. Einmal im Jahr

- **Standsicherheit → Prüfliste drucken**, mit der Liste über den Friedhof gehen, danach das Ergebnis je Grabmal eintragen. Ein Mangel bekommt eine Frist und steht in der Übersicht.
- **Beisetzungen → Register drucken**: **Beisetzungsregister** und **Gräberverzeichnis** als PDF drucken und ablegen. Dann habt Ihr sie auch ohne die App.
- Schau in die Satzung und die Gebührenordnung, ob sich etwas geändert hat.

## 8. Wenn jemand Unterlagen sehen will

Verlangt jemand Auskunft über die eigenen Daten, öffne die Person und erstell dort die **Auskunft (Art. 15)** als PDF. Für ein einzelnes Grab wählst Du am Grab **Grabblatt drucken**.

## 9. Mit einem KI-Assistenten

Der Zugriff ist aus. Die Leitung schaltet ihn unter **Einstellungen → Agenten** ein, dann geht das, was der Assistent liest, an seinen Anbieter. Er liest Fristen und schreibt Entwürfe, mehr nicht. Wie man ihn verbindet: [agents.md](agents.md).

## 10. Deine Daten mitnehmen

Unter **Einstellungen → Gesamtexport** lädst Du alle Daten und Dateien Deiner Organisation als ZIP herunter.

## 11. Wenn die App etwas ablehnt

| Meldung | Was sie bedeutet | Was Du tust |
|---|---|---|
| „Das ist keine Liste, die wir lesen können.“ | Die Datei ist zum Beispiel ein PDF, oder ihr fehlt die Zeile mit Überschriften. | Speichere die Tabelle als XLSX, ODS oder CSV, mit Überschriften. |
| „Diese Datei lässt sich nicht öffnen.“ | Sie hat ein Passwort oder das alte Format XLS. | Speichere sie ohne Passwort als XLSX, ODS oder CSV. |
| „Die Liste ist zu groß.“ | Mehr als 10 MB, 20.000 Zeilen oder 200 Spalten. | Teil sie in mehrere Dateien. |
| „Einige Zeilen haben noch Fehler.“ | Zum Beispiel fehlt eine Grabnummer, oder ein Jahr hat nur zwei Ziffern. | Berichtige die Zeilen in der Vorschau, oder lass sie aus. |
| „An dieser Liste wurde schon weitergearbeitet.“ | An einem der Gräber gibt es spätere Einträge. Die App nennt sie. | Die Übernahme bleibt. Berichtige am Grab. |
| „Diese Datei können wir nicht lesen.“ | Die App prüft den Inhalt, nicht den Namen. | Nimm eines der Formate, die in der Meldung stehen. |
| „Die Datei ist größer als 20 MB.“ | Das ist die Grenze für jede hochgeladene Datei. | Speichere sie kleiner. |
| „Dieses Bild ist zu groß.“ | Ein PNG hat mehr als 50 Megapixel. | Speichere es kleiner oder als JPEG. |
| „Die Satzung ist noch nicht bestätigt.“ | Ohne bestätigte Regeln rechnet die App nichts Verbindliches. | **Einstellungen → Satzung**, prüfen, **Regeln bestätigen**. |
| „Dieser Text ist noch ein Beispiel.“ | Er beginnt mit „Beispiel“ oder hat Lücken in eckigen Klammern. | Schreib Euren eigenen Text. |
| „Dieser Anspruch hat noch keinen Betrag.“ | In der Gebührenordnung fehlt der Posten. | Leg ihn unter **Einstellungen → Gebühren** an, dann **Offene Ansprüche neu berechnen**. |
| „Der letzte Tag der Festsetzung ist vorbei.“ | Nach Euren Regeln kann der Anspruch erloschen sein. | Frag Eure Aufsicht. Setzt Du trotzdem fest, verlangt die App einen Grund. |
| „Bei diesem Grab ist noch etwas unklar.“ | Ein Datum fehlt, oder die Belegung ist nicht bestätigt. | Ergänz es am Grab. |
| „Das Ende ist noch nicht so angekündigt, wie es die Satzung verlangt.“ | Ein Schritt aus Euren Regeln fehlt. | Kündige an und wähle **Schritt festhalten**. |
| „Seit der Ankündigung ist die Hinweisfrist noch nicht vergangen.“ | Die Frist aus der Satzung läuft noch. | Warte bis zum Tag, den die App nennt. |
| „Jemand hat das inzwischen geändert.“ | Zwei Personen waren am selben Eintrag. | Lade neu und mach Deine Änderung noch einmal. |
| „In der Demo ist das gesperrt.“ | Hochladen, Zugänge und Schlüssel sind in der Demo aus. | Dafür brauchst Du eine eigene Installation. |

Nach fünf falschen Passwörtern ist die Anmeldung kurz gesperrt, zuerst eine Minute, dann jedes Mal doppelt so lang, höchstens eine Stunde.

## 12. Die Wörter der App

| Wort | Bedeutung | Englisch in der App | Name in API und MCP |
|---|---|---|---|
| **Nutzungsrecht** | Die Angehörigen dürfen das Grab bis zu einem Tag nutzen. Gekauft ist es nicht. | Right of use | `rights` |
| **Ruhezeit** | So lange bleibt eine Verstorbene oder ein Verstorbener ungestört. In manchen Satzungen heißt sie **Ruhefrist**. | rest period | `restUntil` |
| **Geschützt bis** | Der spätere der beiden letzten Tage | Protected until | |
| **Lücke** | Die Ruhezeit reicht weiter als das Recht | gap | `gap` |
| **unklar, nicht frei** | Eine Angabe fehlt | unclear, not free | `unclear` |
| **Beisetzung** | Sarg oder Urne kommt ins Grab | Burial | `burials` |
| Umbettung | Jemand wird in ein anderes Grab verlegt | move | |
| **Satzung** | Eure Regeln: Ruhezeiten, Grabarten, Fristen | Statute | `statutes` |
| Tarif, **Fassung** | Die Gebührenordnung, wie sie ab einem Tag gilt | fee schedule, Version | `tariffs` |
| Anspruch | Eine Gebühr, die entstanden ist und noch auf keinem Bescheid steht | claim | `fee-lines` |
| **Bescheid festsetzen** | Er bekommt Nummer und Datum und bleibt dann, wie er ist | Issue notice | `fee-notices` |
| **Räumung** | Grabmal und Bepflanzung sind weg, das Grab wird frei | Clearing | |
| **Standsicherheit** | Die jährliche Prüfung, ob Grabmale fest stehen | Stability checks | `markers` |

## 13. Was OpenFriedhof nicht macht

- Es zeigt keinen Lageplan zum Anklicken. Euren Plan hängst Du als Datei an.
- Es führt keine Buchhaltung, mahnt nicht, zieht nichts ein und hat keine Verbindung zur Bank.
- Es holt keine Daten direkt aus anderen Friedhofsprogrammen, nur aus Tabellen.
- Es schreibt keine Briefe an mehrere Gräber auf einmal.
- Es hat keine öffentliche Namenssuche und keinen Zugang für Bestatter oder Angehörige.
- Es sagt nicht, ob ein Grabmal sicher steht. Es hält fest, was die prüfende Person gefunden hat.
- Es prüft keine Satzung und berät nicht rechtlich.

## Etwas fehlt oder ist unklar?

Schreib uns ein [Issue](https://github.com/krautdawg/openfriedhof/issues/new/choose), ohne Namen von Verstorbenen oder Angehörigen.
