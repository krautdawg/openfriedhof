# User guide

[Deutsch](anleitung.md)

For everyone who looks after a small cemetery in Germany. Words in bold are written exactly like this in the app. You can try everything in the [demo](https://openfriedhof.saas-killer.com/app/anmelden) first; do not enter real data there. Reading lists and uploading files is switched off in the demo. How to install OpenFriedhof on a server is in [operations.md](operations.md) (German).

OpenFriedhof works with the rules you enter. It does not review a statute and does not replace legal advice. When in doubt, ask your supervisory body. Papers for families and the register are printed in German.

## How to read a grave

Every grave has a line. Above it is the family's right of use, below it the rest period of each burial. The grave is protected until both have ended, the last day included.

- **gap**: the rest period lasts longer than the right. The right has to be extended.
- **unclear, not free**: a date is missing. The app offers the grave to nobody until you add it.
- **expired, not free**: both periods are over. The grave becomes free only when you have recorded the clearing.

## 1. Setting up

Have the cemetery statute and the scale of fees at hand.

1. **Settings → Statute**: choose state and church. For Brandenburg, North Rhine-Westphalia, Bavaria, Saxony, Lower Saxony, Baden-Württemberg, Saarland, Schleswig-Holstein, Saxony-Anhalt, Thuringia and Rhineland-Palatinate, and for the regional churches EKBO and EKM, the app fills in minimum values with their source. Enter your rest periods and grave types, compare everything with the statute and choose **Confirm rules**. If a value is below the law, the app asks for the source that allows it. Without the confirmation nothing goes into the register and no notice goes out.
2. **Settings → Fees**: enter each item with its number from the scale of fees. When the scale changes, add a **New version** with its first day. If you enter it late, the app shows which open fees still follow the old rate.
3. **Settings → Texts**: write the text on legal remedies, the introduction and the letters in your own words and choose **Adopt text**. The examples do not count until you have replaced them. Your bank details belong in the introduction.
4. **Graves → Cemeteries and plans**: add the cemetery and its sections. Attach your paper plan there as a file.

Set up a second factor under **Settings → Security**. It is not required but strongly recommended, and a passkey is the easiest way. Without it you confirm important actions with your password. Keep the recovery codes away from your phone.

## 2. Getting the graves in

From a spreadsheet: **Graves → Read a list**, CSV, XLSX or ODS. Say whether a row stands for a grave or for a burial and choose **Show the preview**. You see what becomes of every row and what is unclear. Check the columns, then import. If something went wrong, choose **Take the import back**. That works as long as nobody has worked on with it.

From index cards: **Graves → Copy a card**. Grave number, type, who rests here, how long the right runs. **Save, next card** opens the next one straight away. Leave open what you cannot read.

After reading a list, many old graves are unclear. That is as it should be. Go through them bit by bit and confirm at the grave that every burial has been entered.

## 3. A burial

1. **Prepare a burial**: grave, place, who is buried, when. The app says what is missing and works out by how many years the right of use has to grow and what that costs.
2. After the burial choose **Enter into the register**. One step creates the number in the register, the new rest period, the extended right and the claim for the fee.
3. An entry is never deleted. You correct a mistake; the old version stays visible. If the burial was at the wrong grave, the app shows which right and which fees stay behind there.

## 4. The fee notice

1. **Fee notices → Draft notice**: the open fees of a grave are already there. If your scale of fees has no item for one, it stands there without an amount until you calculate it or drop it with a reason.
2. Look at the preview. It shows years, places, rate and amount.
3. **Issue notice** gives it the next number and today's date. From then on it does not change. Print it, sign it, post it and enter the day.
4. When money arrives, choose **Record payment**. A wrong notice is cancelled and, if you like, replaced by a new draft.

If you keep your books elsewhere, enter the amounts there yourself. OpenFriedhof is not an accounting system and sends no reminders.

## 5. Twice a month

Open the **Overview**. At the top is what needs you now, the most urgent first, each with its reason and one button. Under **Settings → Cemetery** you can switch on **An e-mail on Mondays with the deadlines of the next 30 days**. The mail contains no names.

## 6. When a right ends

1. Announce the end in good time: letter, sign at the grave or public notice. Which way and how long is in your rules. A letter that comes back does not count.
2. **Record a step** keeps the day and the proof, a photo of the sign too.
3. If the family wants to keep the grave, choose **Extend or change** at the grave, then **Extend**. If somebody else takes over, choose **Transfer** or **Name a successor**.
4. **Record the clearing** works only when both periods are over and the steps your rules ask for are there.

## 7. Once a year

- **Stability checks → Print the check list**, walk the cemetery with it, then enter the result for each stone. A defect gets a deadline and shows up in the overview.
- **Burials → Print the register**: print the **Burial register** and the **Grave directory** as PDF and file them. Then you have them without the app too.
- Look at the statute and the scale of fees: has anything changed?

## 8. When somebody asks for their data

If somebody asks what you hold about them, open the person and create the **Access report (Art. 15)** as a PDF there. For a single grave choose **Print this grave** at the grave.

## 9. With an AI assistant

Access is off. An admin switches it on under **Settings → Agents**; from then on, what the assistant reads goes to its provider. It reads deadlines and writes drafts, nothing more. How to connect it: [agents.md](agents.md#english).

## 10. Taking your data with you

Under **Settings → Full export** you download all data and files of your organisation as a ZIP.

## 11. When the app says no

| Message | What it means | What to do |
|---|---|---|
| "This is not a list we can read." | The file is a PDF, for example, or has no row of headings. | Save the spreadsheet as XLSX, ODS or CSV, with headings. |
| "This file cannot be opened." | It has a password or the old XLS format. | Save it without a password as XLSX, ODS or CSV. |
| "The list is too large." | More than 10 MB, 20,000 rows or 200 columns. | Split it into several files. |
| "Some rows still have errors." | A grave number is missing, for example, or a year has only two digits. | Correct the rows in the preview, or leave them out. |
| "People have already worked with this list." | One of the graves has later entries. The app names them. | The import stays. Correct things at the grave. |
| "We cannot read this file." | The app checks the content, not the name. | Use one of the formats named in the message. |
| "The file is larger than 20 MB." | That is the limit for every uploaded file. | Save it smaller. |
| "This picture is too large." | A PNG has more than 50 megapixels. | Save it smaller or as a JPEG. |
| "The statute is not confirmed yet." | Without confirmed rules the app works out nothing binding. | **Settings → Statute**, check, **Confirm rules**. |
| "This text is still an example." | It begins with "Beispiel" or has gaps in square brackets. | Write your own text. |
| "This claim has no amount yet." | The item is missing in the scale of fees. | Add it under **Settings → Fees**, then **Calculate open claims again**. |
| "The last day to assess this claim has passed." | By your rules the claim may have lapsed. | Ask your supervisory body. If you issue it anyway, the app asks for a reason. |
| "Something about this grave is still unclear." | A date is missing, or the occupancy is not confirmed. | Add it at the grave. |
| "The end has not been announced the way the statute asks." | A step from your rules is missing. | Announce it and choose **Record a step**. |
| "The notice period since the announcement is not over yet." | The period in your statute is still running. | Wait until the day the app names. |
| "Someone has changed this in the meantime." | Two people were at the same entry. | Reload and make your change again. |
| "This is locked in the demo." | Uploads, accounts and keys are off in the demo. | You need your own installation for this. |

After five wrong passwords, sign-in is locked briefly: one minute at first, then twice as long each time, one hour at most.

## 12. The words of the app

| Word | Meaning | German in the app and on paper | Name in API and MCP |
|---|---|---|---|
| **Right of use** | The family may use the grave until a certain day. It is not bought. | Nutzungsrecht | `rights` |
| **rest period** | For this long a buried person stays undisturbed | Ruhezeit or Ruhefrist | `restUntil` |
| **Protected until** | The later of the two last days | Geschützt bis | |
| **gap** | The rest period lasts longer than the right | Lücke | `gap` |
| **unclear, not free** | Something is missing | unklar, nicht frei | `unclear` |
| **Burial** | A coffin or an urn goes into the grave | Beisetzung | `burials` |
| Move | Somebody is moved to another grave | Umbettung | |
| **Statute** | Your rules: rest periods, grave types, notice periods | Satzung | `statutes` |
| Scale of fees, **Version** | Your fees as they stand from a certain day | Gebührenordnung, Tarif, Fassung | `tariffs` |
| Claim | A fee that has arisen and is on no notice yet | Anspruch | `fee-lines` |
| **Issue notice** | It gets its number and date and then stays as it is | Bescheid festsetzen | `fee-notices` |
| **Clearing** | Stone and plants are gone, the grave becomes free | Räumung | |
| **Stability checks** | The yearly check whether the stones stand firmly | Standsicherheit | `markers` |

## 13. What OpenFriedhof does not do

- It shows no clickable map. You attach your plan as a file.
- It keeps no books, sends no reminders, collects nothing and has no connection to a bank.
- It takes no data directly from other cemetery programs, only from spreadsheets.
- It writes no letters to several graves at once.
- It has no public search for names and no access for undertakers or families.
- It does not say whether a stone is safe. It records what the person who checked it found.
- It does not review a statute and gives no legal advice.

## Something missing or unclear?

Open an [issue](https://github.com/krautdawg/openfriedhof/issues/new/choose), without names of the dead or their families.
