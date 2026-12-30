import { laneTexts } from './lane.ts';

/**
 * Server texts of lane l4: tariffs, notices, texts. `de` and `en` hold the same keys, all starting with `fees.` (mails, files; read with msg()).
 * `problems` pairs every German title, detail and field message of the lane's routes with its English.
 */
export const feesTexts = laneTexts({
  de: {},
  en: {},
  problems: [
    ['Diese Grabart gehört nicht zur Satzung des Tarifs.', 'This grave type does not belong to the statute of the fee schedule.'],
    ['Kopieren geht nur innerhalb einer Satzung.', 'Copying works only within one statute.'],
    ['Die Preise hängen an ihren Grabarten.', 'The prices belong to its grave types.'],
    ['Der Stichtag bleibt. Leg eine neue Fassung des Tarifs an.', 'The start date stays. Create a new version of the fee schedule.'],
    ['Diesen Platzhalter kennt der Text nicht.', 'This text does not know that placeholder.'],
    ['Unbekannt: {names}', 'Unknown: {names}'],
    ['Dieser Text ist noch ein Beispiel.', 'This text is still an example.'],
    ['Schreib Deinen eigenen Text: ohne das Wort „Beispiel“ am Anfang und ohne Lücken in eckigen Klammern.', 'Write your own text: without the word “Beispiel” at the start and without gaps in square brackets.'],
    ['Die Anschrift des Trägers fehlt.', 'The address of the operator is missing.'],
    ['Der Name der Person fehlt, die den Bescheid festsetzt.', 'The name of the person who issues the notice is missing.'],
    ['Die Anschrift der Person fehlt, die zahlen soll, oder sie stimmt nicht mehr.', 'The address of the person who has to pay is missing or no longer correct.'],
    ['Die Person, die zahlen soll, ist verstorben. Ein Bescheid an sie wirkt nicht. Wähl eine andere Person.', 'The person who has to pay has died. A notice to them has no effect. Choose another person.'],
    ['Ein Posten rechnet mit einem Tarif, der an diesem Tag nicht mehr galt. Lass ihn neu berechnen.', 'An item uses a fee schedule that no longer applied on that day. Have it calculated again.'],
    ['Dieser Anspruch hat noch keinen Betrag.', 'This claim has no amount yet.'],
    ['Leg den Posten im Tarif an und lass den Anspruch neu berechnen.', 'Add the item to the fee schedule and have the claim calculated again.'],
    ['Der Tarif, der an diesem Tag galt, hat dafür keinen Posten.', 'The fee schedule in force on that day has no item for this.'],
    ['Leg den Posten an oder lass den Anspruch fallen und trag ihn von Hand ein.', 'Add the item, or drop the claim and enter it by hand.'],
    ['Der letzte Tag der Festsetzung ist vorbei.', 'The last day to assess this claim has passed.'],
    ['Schreib auf, warum Du trotzdem festsetzt.', 'Write down why you issue it all the same.'],
    ['Der Bescheid hat noch keinen Posten.', 'The notice has no item yet.'],
    ['Die Rechtsbehelfsbelehrung ist noch nicht übernommen.', 'The text on legal remedies has not been adopted yet.'],
    ['Die Einleitung des Bescheids ist noch nicht übernommen.', 'The introduction of the notice has not been adopted yet.'],
    ['Dieser Anspruch ist nicht mehr offen.', 'This claim is no longer open.'],
    ['Er steht auf einem anderen Bescheid oder wurde fallen gelassen.', 'It is on another notice or has been dropped.'],
    ['Er steht auf einem Bescheid oder wurde schon fallen gelassen.', 'It is on a notice or has already been dropped.'],
    ['Dieser Posten steht nicht in dem Tarif, der an diesem Tag galt.', 'This item is not in the fee schedule in force on that day.'],
    ['Diese Beisetzung gehört zu einem anderen Grab.', 'This burial belongs to another grave.'],
    ['Dieser Posten passt nicht zu dem Grab oder der Beisetzung.', 'This item does not fit the grave or the burial.'],
    ['So viele Stellen hat das Grab nicht.', 'The grave does not have that many places.'],
    ['An diesem Tag gab es noch nicht alle Ansprüche.', 'Not all claims existed on that day.'],
    ['Dieser Bescheid ist nicht festgesetzt.', 'This notice is not issued.'],
    ['Nur ein festgesetzter Bescheid geht zur Post und lässt sich aufheben.', 'Only an issued notice can be posted or cancelled.'],
    ['Dieser Bescheid ist noch nicht festgesetzt.', 'This notice is not issued yet.'],
    ['Zahlungen gibt es erst danach.', 'Payments come after that.'],
    ['Der Tag der Aufgabe zur Post ist schon eingetragen.', 'The day of posting is already recorded.'],
    ['Der Bescheid wurde erst danach festgesetzt.', 'The notice was issued only after that day.'],
    ['So viel ist auf diesen Bescheid nicht eingegangen.', 'That much was never paid on this notice.'],
  ],
});
