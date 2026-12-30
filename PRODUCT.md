# Product

<!-- impeccable:product-schema 1 -->

Facts come from the research notes (competitors, law, product), which are not part of this repository; the rules that follow from them are in `openspec/changes/openfriedhof-core/`. No interview was possible in this run. Inferred points are marked.

## Platform

web

## Users

- **Parish secretary or volunteer administrator** (primary): runs one small cemetery beside other work, often a handful of burials a year. Older on average (inferred), not technical, opens the app about twice a month. The trigger is a phone call from an undertaker or a deadline.
- **Clerk in a small municipality:** the same work across several cemeteries, with cover during holidays.
- **Groundskeeper:** finds the grave and records the stability check, on a phone, outdoors.
- **Church council or treasurer:** totals, open fees, handover.
- **Relatives** never sign in. They receive letters and fee notices, sometimes shortly after a death.

## Product Purpose

OpenFriedhof keeps the graves, burials, rights of use, fees and deadlines of a cemetery. Success: for every grave it is clear who lies there, who is responsible and until when. No right ends unnoticed, and no grave is offered as free while a rest period runs or a date is unclear.

## Positioning

Open source (AGPL-3.0-only), self-hostable, German and English, for cemeteries that parishes and small municipalities run themselves. Fair claim: "We found no licensed German open-source cemetery app that a layperson can install today." Not fair: "There is none."

## Operating Context

- An office computer with paper beside it: card index, grave book, hand-drawn plan, or an Excel list. A phone at the grave.
- Weeks between visits. Every screen says where things stand and why, without memory of last time.
- Output is paper: register, notice, letter, sign for the grave.

## Capabilities and Constraints

- Built on the suite chassis (Fastify, React, Vite, plain CSS with tokens). Brand lives in `tokens.css` and `brand.ts`.
- Rest periods, rounding, notice periods and fees are settings of the operator, never code. The app says where a value comes from.
- An incomplete date stays as written and makes the grave unclear, never free.
- An issued notice cannot be edited, only replaced. No notice without the operator's own text on legal remedies.
- Clearing a grave and issuing a notice need a person's confirmation, also through MCP.
- Second factor optional and strongly encouraged. Demo mode with invented data. Hosted edition in a private fork.
- Version 1 has no clickable plan, no public grave search and no dunning.
- Fonts self-hosted, no external requests. Light and dark theme; print and PDF always light.

## Brand Commitments

- Own identity: not the KI Katapult house style, not OpenHACCP, not OpenBetreuung.
- Signature: the ground line, right of use above, rest periods below.
- "Du" for staff, "Sie" for relatives.
- No church seal, coat of arms or logo of a Landeskirche. No "rechtssicher", "konform", "amtlich", "zertifiziert". Never "Grab kaufen" or "Grabbesitzer".

## Evidence on Hand

None: no customers, quotes, figures or endorsements. Do not invent any. All graves, names, amounts and paragraphs in the prototypes are invented and say so.

## Product Principles

1. The last protected day comes first, with its reason.
2. Unclear beats free.
3. Say what to do next, one filled button per screen.
4. The app calculates from the operator's rules; it never judges what is lawful.
5. Paper is a full citizen: whatever the screen knows, the letter can show.
6. The dead have names, not case numbers. Names stay in the app and on papers, never in a mail.

## Accessibility & Inclusion

WCAG 2.1 AA as the floor. Body text 18 px, controls 48 px, state as icon plus word plus shape, reduced motion respected, short plain German.
