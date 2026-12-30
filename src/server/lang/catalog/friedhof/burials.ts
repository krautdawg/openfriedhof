import { laneTexts } from './lane.ts';

/**
 * Server texts of lane l2: burials and registers. `de` and `en` hold the same keys, all starting with `burials.` (mails, files; read with msg()).
 * `problems` pairs every German title, detail and field message of the lane's routes with its English.
 */
export const burialsTexts = laneTexts({
  de: {},
  en: {},
  problems: [
    ['Diese Beisetzung steht noch nicht im Register.', 'This burial is not in the register yet.'],
    ['Dieser Eintrag ist gesperrt.', 'This entry is restricted.'],
    ['Nur die Leitung sieht ihn vollständig und kann ihn ändern.', 'Only the management sees it in full and can change it.'],
    ['Religion wird hier nicht erfasst.', 'Religion is not recorded here.'],
    ['Die Leitung kann das Feld unter Einstellungen → Friedhofsverwaltung einschalten.', 'The management can switch the field on under Settings → Cemetery office.'],
    ['Diesen Hinweis gibt es nur mit einer Satzung für Bayern.', 'This note exists only with a statute for Bavaria.'],
    ['Hier fehlt die Entscheidung einer Behörde.', 'The decision of an authority is missing here.'],
    ['Trag Behörde, Tag und Aktenzeichen ein. Bei einer überschrittenen Frist geht es auch ausdrücklich ohne.', 'Enter authority, day and file number. For a missed time limit you can also state that there was none.'],
    ['Das steht schon genau so im Register.', 'The register already says exactly this.'],
    ['Mit der Art der Beisetzung kann sich die Ruhezeit ändern.', 'Another kind of burial can mean another rest period.'],
    ['Gib die Jahre der Ruhezeit mit an, auch wenn sie gleich bleiben.', 'State the years of the rest period too, even if they stay the same.'],
    ['Mit dieser Angabe ändert sich die Ruhezeit nach der Satzung.', 'With this change the statute gives another rest period.'],
    ['An dem alten Grab bleibt etwas zurück.', 'Something stays behind at the old grave.'],
    ['Durch diese Beisetzung kamen dort ein Recht oder Gebühren dazu. Sag, was mit den offenen Gebühren geschieht, und berichtige das Recht danach am alten Grab.', 'This burial added a right or fees there. Say what happens to the open fees, then correct the right at the old grave.'],
    ['Sieh die markierten Tage noch einmal an.', 'Look at the marked days again.'],
    ['Der Tod liegt vor der Geburt.', 'The death is before the birth.'],
    ['Das passt nicht zum Sterbetag.', 'This does not match the day of death.'],
    ['Der Tod kann nicht festgestellt sein, bevor er eingetreten ist.', 'A death cannot be certified before it happened.'],
    ['Die Einäscherung liegt vor dem Tod.', 'The cremation is before the death.'],
    ['Der Nachweis kann nicht älter sein als der Tod.', 'The proof cannot be older than the death.'],
    ['Die Beisetzung liegt vor einem Tag, der ihr vorausgeht.', 'The burial is before a day that has to come first.'],
    ['Die erste Beisetzung liegt vor dem Tod.', 'The first burial is before the death.'],
    ['Bitte die Jahre der Ruhezeit angeben.', 'Please enter the years of the rest period.'],
    ['Dieses Grab wurde schon geräumt.', 'This grave has already been cleared.'],
    ['Zuerst entscheidet die Behörde, dann wird umgebettet, und erst danach steht es im Register.', 'First the authority decides, then the move takes place, and only then it goes into the register.'],
    ['Bei diesem Eintrag fehlt, ob es ein Sarg oder eine Urne ist.', 'This entry does not say whether it is a coffin or an urn.'],
    ['Berichtige ihn zuerst, dann kannst Du die Umbettung eintragen.', 'Correct it first, then you can record the move.'],
    ['Vergib oder verlängere zuerst das Recht am neuen Grab, dann trag die Umbettung ein.', 'First grant or extend the right to the new grave, then record the move.'],
  ],
});
