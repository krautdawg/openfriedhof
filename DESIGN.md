---
name: OpenFriedhof
description: Gräber, Fristen und Bescheide eines kleinen Friedhofs
colors:
  granite: "#eeedf1"
  sheet: "#fcfbfd"
  sunk: "#e1dfe5"
  earth: "#38281f"
  earth-raised: "#533e32"
  earth-ink: "#f5eee9"
  earth-ink-muted: "#d3c3b8"
  ink: "#221b1d"
  ink-secondary: "#4a4044"
  ink-meta: "#62565b"
  hairline: "#d2ced6"
  control-border: "#82767c"
  heather: "#84295f"
  heather-hover: "#651c48"
  heather-soft: "#f3e0eb"
  rest-brown: "#624a3c"
  rest-on-earth: "#dcbca2"
  ok-green: "#2a6340"
  gap-amber: "#8a4200"
  error-red: "#a61d1d"
  demo-lichen: "#e6d673"
  dark-ground: "#161214"
  dark-sheet: "#211b1e"
  dark-sunk: "#30282c"
  dark-earth: "#2c2019"
  dark-earth-raised: "#493629"
  dark-ink: "#f2ecee"
  dark-ink-secondary: "#cdc1c6"
  dark-ink-meta: "#b0a3a9"
  dark-heather: "#eba9cb"
  dark-heather-ink: "#3a0c27"
  dark-rest: "#cdae96"
  dark-ok-green: "#90d1a5"
  dark-gap-amber: "#f5b471"
  dark-error-red: "#ff9a8c"
typography:
  poster:
    fontFamily: "Piazzolla Variable, Piazzolla, Georgia, serif"
    fontSize: "clamp(2.5rem, 8vw, 7rem)"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.02em"
  display:
    fontFamily: "Piazzolla Variable, Piazzolla, Georgia, serif"
    fontSize: "clamp(2rem, 1.5rem + 1.7vw, 2.75rem)"
    fontWeight: 600
    lineHeight: 1.12
  date:
    fontFamily: "Piazzolla Variable, Piazzolla, Georgia, serif"
    fontSize: "clamp(2rem, 1.3rem + 2.4vw, 3.25rem)"
    fontWeight: 600
    lineHeight: 1.05
  headline:
    fontFamily: "Piazzolla Variable, Piazzolla, Georgia, serif"
    fontSize: "1.625rem"
    fontWeight: 600
    lineHeight: 1.12
  body:
    fontFamily: "Hanken Grotesk Variable, Hanken Grotesk, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Hanken Grotesk Variable, Hanken Grotesk, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.3
rounded:
  base: "2px"
spacing:
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "24px"
  s-6: "32px"
  s-7: "48px"
  s-8: "64px"
components:
  button:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    height: "48px"
    padding: "8px 24px"
  button-primary:
    backgroundColor: "{colors.heather}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.base}"
    height: "48px"
  button-primary-hover:
    backgroundColor: "{colors.heather-hover}"
  right-of-use-bar:
    backgroundColor: "{colors.heather}"
    textColor: "{colors.sheet}"
    height: "40px"
  rest-bar:
    backgroundColor: "{colors.rest-brown}"
    textColor: "{colors.sheet}"
    height: "40px"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    height: "48px"
---

# Design System: OpenFriedhof

## Overview

**Creative North Star: "Die Erdlinie" (the ground line)**

A grave has two clocks. The right of use belongs to the living and to the whole grave. The rest period belongs to each person buried there. The grave is protected until the later of the two ends. OpenFriedhof draws that as a section through the ground: **above the line the right, below the line the rest, time from left to right.** Every bar is a date the operator entered or set, never decoration.

The field shows bare dates and coloured plans. Here the date comes with its reason and its shape. The look follows from the section: pale granite above, dark earth below, heather for what the living can act on.

**Key characteristics**
- One drawing that works from 12 px in a table row to the full width of the landing page.
- The last protected day is the largest thing on a grave's page.
- Two colours with fixed meanings, heather and earth. No green, no photographs.
- 18 px text, 48 px controls, state as shape plus icon plus word.
- Respect through plain words: names, dates, reasons.

## Colors

### Above the line
- **Granite** (#eeedf1): the page, cool on purpose, not cream. **Sheet** (#fcfbfd): inputs, buttons, boxes. **Sunk** (#e1dfe5): hover, skeletons.
- **Heather** (#84295f): the right of use **and** every action (primary button, link, focus). The two belong together: extending, transferring and ending a right is what a person can do here. 7.3:1 on granite, 8.2:1 under its own text.

### Below the line
- **Earth** (#38281f): the app rail and the landing fields below the line. Text on it (#f5eee9) 12.2:1, muted text (#d3c3b8) 8.2:1. **Earth raised** (#533e32): current rail entry, 8.6:1.
- **Rest brown** (#624a3c): rest bars on granite, 7.0:1; text in them 7.9:1. On the earth field they turn light (#dcbca2, 7.8:1).

### Ink
- **Ink** (#221b1d) 14.5:1 on granite. **Secondary** (#4a4044) 8.5:1. **Meta** (#62565b) 6.0:1. **Hairline** (#d2ced6) between rows, **control border** (#82767c) 3.7:1.

### State
- **Amber** (#8a4200, 6.3:1): a gap, an unclear date, an expired right not yet dealt with. **Red** (#a61d1d, 6.4:1): an error in the app or an entry, and the outline of a step that cannot be undone. **Green** (#2a6340, 6.0:1): saved, paid; never "free". **Lichen** (#e6d673): the demo banner and nothing else.

### Dark theme
Its own palette, not an inversion. Ground #161214, sheet #211b1e, earth #2c2019. The bars turn light: heather #eba9cb (9.7:1 on ground), rest #cdae96 (8.9:1), each with dark text (8.7:1 and 7.5:1). The ground line becomes light, so the section still reads. Ink 15.9:1, secondary 10.6:1, meta 7.6:1, amber 10.3:1, red 9.0:1, green 10.4:1. Paper previews, QR codes and the signature field stay a white plate.

All figures come from `node contrast.mjs` (rounded down). It checks the pairs of the chassis `tokens.test.ts` plus this product's own. All pass in both themes; the lowest text pair is 5.2:1 (meta on sunk, light).

**How it switches.** Each colour is `light-dark(light, dark)`. The system decides, `data-theme="light|dark"` on `<html>` overrides. Print and PDF are always light; e-mails follow the reader's mail program.

**The two-colour rule.** Heather never marks a rest period, earth never marks an action.

## Typography

- **Piazzolla** (variable, 600; 700 in the wordmark): titles, section heads, grave numbers on the overview, the last protected day, final amounts. Its strokes are angular, as if cut, and its figures are clear at large sizes. No serif was found in the core field.
- **Hanken Grotesk** (variable, 400 and 600): everything else. Tabular figures for dates and amounts in columns.

Both are SIL Open Font License 1.1, self-hosted through `@fontsource-variable/piazzolla` 6.0.1 and `@fontsource-variable/hanken-grotesk` 6.0.1. No external requests.

**Spacing.** Piazzolla's word space is narrow at display size: heads get `word-spacing: 0.04em`, large dates 0.08em. Never track it tighter than -0.02em.

**Scale:** page title 32 to 44 px, last day 32 to 52, section head 26, item head 20, body 18, second lines and table heads 16, axis years and tab bar 15. Prose up to 62ch.

## The ground line

| State | Above the line | Below the line | Word beside it |
|---|---|---|---|
| Covered | heather bar at least as long as the last rest | earth bars | läuft |
| Gap | heather bar, then dashed amber up to the last rest | earth bar reaching further | Lücke |
| Ending | bar ends within the notice period | | endet 2027 |
| Expired | bars end before "heute" | | abgelaufen, nicht frei |
| Unclear | dashed over the whole width | dashed over the whole width | unklar, nicht frei |
| Free | nothing | nothing | frei |

- **Rules.** One axis per list, so bars compare. One bar per burial, in order of burial. A grave without a right of use (Reihengrab, Gemeinschaftsgrab) has nothing above the line, and that is not a gap. An unknown date is never drawn as an end. A permanent grave (GräbG) has a bar that runs out of the axis, with the word "dauernd" (not in the prototypes yet).
- **"Heute"** is one vertical mark. In a table it runs through all rows.
- **Text.** The bars are hidden from screen readers. The dates always stand beside them as text, and large drawings carry a label with both end dates.
- **Sizes.** Bars 40 px in the app, 56 px on the landing page, 12 px in rows, 32 px on paper, 16 px in mails. Line 3 px, 2 px in rows. Up to 900 px width the labels leave the bars and stand between them.
- **Extension.** On paper the added time is an outlined heather bar with a soft fill, so it also survives a black and white printer.
- **Motion.** Only the landing hero moves: the bars run out from the left once, 700 ms. Off with reduced motion.
- **Source.** `docs/design/prototypes/erdlinie.css` holds the drawing, `section()` in `docs/design/prototypes/build.mjs` the markup. Positions are per cent values computed by the server from dates.

**Logo.** An O cut by the ground line: open above, filled below. `docs/design/logo.svg` follows the system theme, `docs/design/favicon.svg` sits on earth, `docs/design/prototypes/logo-mail.png` is the 108 px version with a transparent ground.

## Layout

8 px grid with a 4 px half step. Pages up to 1240 px beside a 256 px rail, landing container 1360 px. **The rail needs 1081 px or more**; below that a top bar with the cemetery's name and a 64 px tab bar. At 760 px tables turn into blocks: grave and state, drawing, date.

The landing page is read downwards. The question stands above the first line; the notice section is a field of earth; the footer lies below the last line.

## Elevation & Depth

Flat. Depth exists only at the ground line. Shadows only for things that float (sheets, menus).

## Shapes

2 px corners on controls and boxes, 0 on bars. A 3 px ink rule opens a list or table, hairlines part the rows. No pills, no coloured side stripes, no cards in rows.

## Components

Shown in `docs/design/prototypes/`; states in `docs/design/prototypes/app-zustaende.html`.

- **Urgent list** (`.urgent`): grave, what is wrong, why, drawing, one button. Only the first row has the filled button.
- **Grave field** (`.graves`): all graves on one axis.
- **Last day** (`.until`): "Geschützt bis" and the date at display size, then the sentence that gives the reason, then the drawing.
- **Reason line** (`.calc`): burial date plus rest period, source in the statute, result.
- **Reckoning** (`.reckon`): missing time, rounding rule, new end, fee; one line each, total last.
- **Steps** (`.steps`): five named steps, each a question the clerk would ask.
- **Choice** (`.seg`): radio buttons as joined fields.
- **State word** (`.state`): Lucide icon plus word.
- **Fields:** label above, help below, 48 px. An error says what is wrong and what to enter instead.
- **Empty, loading, error, confirm:** a heading that says what is the case, one action. An error says first whether something was saved. What cannot be undone gets a red outline and the exact verb, never the filled button.

## PDF

A4, always light, 10.5 pt, address in the DIN 5008 form B window. The operator's name stands at the top, the product's name nowhere. Written in "Sie". Order of the fee notice: what happened, the drawing, the rounding rule, the table with years, places and rate, amount and date, legal basis, the operator's own text on remedies, name. The sample is `docs/design/prototypes/bescheid-beispiel.pdf`, headed "Muster mit erfundenen Angaben". It is a layout, not a checked legal text.

The drawing appears on the notice, on letters about an ending right, and in the grave file print. Not on the sign placed on a grave, and not in the burial register.

## E-Mails

One frame for every mail the app or the hosted edition sends: sign-in, invitation, password, reminders, trial, invoice, feedback. The sample is `docs/design/prototypes/mail-frist.{de,en}.html` with `.txt`.

- **Frame.** Earth bar with logo and name, subject as title, white sheet, at most 600 px wide, 8 px margin at 360 px. Tables only, colours inline, dark values in one media query. Only the logo is an image, and the mail works without it.
- **Type.** Hanken Grotesk and Piazzolla are named first, but mail programs will mostly show Arial and Georgia. The layout must hold with those. Text 17 px, notes 15 px.
- **Order.** What it is about (in the subject: grave and date), why, what to do, one button, the same address as text, why the person gets this mail.
- **Drawing.** Only in reminders about a grave: right above, rest below, each with its date as text. Two table rows of 16 px, no image. All other mails go without.
- **No names.** A mail names the grave, never the buried person, the holder, an address or a debt.
- **Tone.** "Du" and first name for staff. The app sends no mail to relatives; they get paper.
- **Both parts say the same.** The plain-text part carries every date and the link. German and English are both complete; the reader's language decides.
- **Dark.** Set for programs that support `prefers-color-scheme`. Others may recolour the mail themselves, so no meaning hangs on colour.

## For the builder

- `docs/design/tokens.css` replaces `src/web/styles/tokens.css`: every chassis name is there and the chassis `tokens.test.ts` passes (84 checks). New names: `--recht`, `--recht-ink`, `--ruhe`, `--ruhe-ink`, `--ruhe-on-rail`, `--ruhe-on-rail-ink`, `--focus-on-rail`, `--text-date`, `--line-w`, `--bar-h`, `--bar-h-sm`. Set `BRAND.themeColor` to `#38281f` and `themeColorDark` to `#2c2019`.
- The rail is dark in both themes, as the chassis expects, but focus rings on it need `--focus-on-rail`.
- `mailHtml` builds mails from plain text and has no place for the drawing: it needs one optional block, two dates in and table rows out, tested like the rest. Its colour table and font lines change as the chassis guide says.
- The landing prototype shows the contact variant of the hosted offer. Wire both slots (`interest`, `signup`), the footer placeholders and the English page in the build.
- `docs/design/prototypes/build.mjs` checks its dates against the worked example (`openspec/changes/openfriedhof-core/design.md`, section 8) and can seed the demo.
- The PDF sample is printed by Chrome. The server's own PDF code has to redraw the bars and needs font files it can embed.

## Do's and Don'ts

- Do write the reason next to every calculated date.
- Do show "unklar" as a full state, as wide as the axis.
- Do write dates as 14.05.2031 in tables and "14. Mai 2046" when large.
- Do say Nutzungsrecht, Nutzungsberechtigte, Ruhezeit (or Ruhefrist, if the operator chose that word).
- Don't draw a bar for anything that is not a period.
- Don't call a grave "frei" because its right has expired.
- Don't use crosses, candles, angels, leaves, gravestones or photographs of graves.
- Don't use counters, rings or greetings.
- Don't write "rechtssicher", "satzungskonform", "standsicher" or "Grab kaufen".
- Don't hard-code a colour or font outside `tokens.css` (mail and PDF mirrors in the server are the exception).
