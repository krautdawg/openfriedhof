Lanes follow design.md §7. L0 runs alone and leaves the suite green; l1 to l5 run in parallel, each in its own git worktree with its own database, and
edit only the files their lane owns; L6 runs alone last. Before hand-off every lane runs `npm run typecheck`, `npm run lint`, its vitest folder with
`--maxWorkers=2` and its own e2e specs, one after another. A change needed outside the lane's files goes into `HANDOFF-<lane>.md` for L6.
Appearance comes from `DESIGN.md`. Small commits, no push.

## 1. L0 Foundation (alone, first)

- [x] 1.1 Databases `openfriedhof_test`, `openfriedhof_e2e` in `tests/`, `e2e/`, `playwright.config.ts` and CI; package name, `src/shared/brand.ts`, plugin folder; tokens, fonts, logo and favicon from `docs/design/` into the base styles
- [x] 1.2 Migrations `1000` to `1003` exactly as design.md §1, Kysely types; `foundation.test.ts` provokes every named rule of §1.5 once and runs the import undo
- [x] 1.3 `policy.ts`: three modules, fourth role, restrictable fields `religion` and `infectious`, `AGENT_WRITES`, `AGENT_HIDDEN_PATHS`; labels in both languages; chassis tests adjusted to the new roles
- [x] 1.4 `clocks.ts`, `fees.ts` with every case of design §8 (900.00 and 885.00 euros, gap of one day, exact years, leap day, month ends, `day_before`, `clearableFrom`); test: `periodEnd` equals `fh_period_end`
- [x] 1.5 `status.ts` and `facts.ts` with the ten states, the table of the worked example, `over` equal to `grave_facts.over_on`, and the property test "unclear is never free"
- [x] 1.6 `plan.ts` (checks, holder and consent, transfer, extension, first right, claims, hash) and `rightsWrite.ts` (right and event together); `plan.test.ts` with each check in each result
- [x] 1.7 `errorForLog`, `acceptRawBytes`, `laneTexts` and `images.ts` taken over from openbetreuung; `access.ts`, `agentGate.ts`, `refusals.ts`, `files.ts`, `routes/friedhof/settings.ts`; tests for switch off and on, foreign organisation, `ground` without holder names
- [x] 1.8 Every file and folder of the lane table as a stub with final schemas (501 `not-built`), registered; raw upload rule, `DEMO_LOCKED`, `IDEMPOTENT_ROUTES`, `Countable`; test: operation IDs equal the tables of design §2
- [x] 1.9 Shell: navigation, phone bar, overview frame, shared time line, status label and calculation block with keyboard and screen-reader text
- [x] 1.10 GDPR: Art. 15 tables, blockers, anonymise with snapshots, replay; housekeeping for `import_row`; hook for the weekly mail
- [x] 1.11 `tests/friedhof/fixtures.ts` (statute, the eight graves, users per role, agent token); attack suite green; owned paths checked for overlap by script; full vitest and e2e suite, `openspec validate --all --strict`

## 2. l1 Rules, cemeteries, graves

- [x] 2.1 `law.ts` with the presets of design §3.1 and the two frames, each value with paragraph, URL and reading date, BW, SL, SH, ST and TH with the copy they were read in; test: no value without source
- [x] 2.2 Statute, grave types, rest rules, confirmation; PATCH resets the confirmation; screens with source per value and the list of what is missing
- [x] 2.3 Cemeteries, sections, plan file, plan limit; numbering locked once used
- [x] 2.4 Grave list with search and state filter, grave page with the parts of the other lanes, edit, block, reserve, delete an unused grave
- [x] 2.5 Quick entry from a card: four fields are enough, next number proposed, unknown dates stay unknown
- [x] 2.6 Files and photos of a grave; e2e `30-graves`

## 3. l2 Burials and registers

- [x] 3.1 Draft with holder and consent, plan, checks, exceptions, `withoutDecision`; the five steps on phone and desktop
- [x] 3.2 Register with `expected`; tests: two people, same place; changed tariff; register numbers without gaps, yearly and running
- [x] 3.3 Correction with visible history; move inside and out of the cemetery, also of old and imported burials, rest period unchanged; burial of someone interred elsewhere before
- [x] 3.4 Checklist, confirmation of interment, register and grave directory as PDF and CSV (formula injection guarded)
- [x] 3.5 e2e `31-burial`: urn in A/01/01 up to the registered entry and the claim

## 4. l3 Rights, deadlines, clearing

- [x] 4.1 Grant, extend with preview, transfer with consent, successor, correction, close; history on the grave page; certificate
- [x] 4.2 `deadlinesOf` with every kind of design §3.6 and the table of the worked example; list, filters, "Jetzt dran" part of the overview
- [x] 4.3 Steps with files, what the statute's announcement still lacks, letters from adopted texts, public notice when the address is unknown
- [x] 4.4 Waiver only after the rest period or, outside EKBO and EKM, with confirmation; clearing: checks one by one, earliest day, confirmation, close of right and burials; restriction by an admin
- [x] 4.5 Weekly mail in the brand frame, both languages, once per week, without names; e2e `32-deadlines`

## 5. l4 Tariffs, notices, texts

- [x] 5.1 Tariff versions, copy, items, lock once used
- [x] 5.2 Claims: proposal, manual, dropped with reason, last day to assess
- [x] 5.3 Notice: draft, `missing[]`, issue with frozen snapshot and PDF, posting day, cancel and replace; tests: two at once, line text and total on the PDF
- [x] 5.4 Payments, part payment, paid back; open amounts
- [x] 5.5 Texts with examples, adoption, placeholders; e2e `33-notice` with 900.00 euros

## 6. l5 Import and stability checks

- [x] 6.1 Reader for CSV, XLSX, ODS with sheet choice and limits; bank columns dropped before storage
- [x] 6.2 Mapping, dates, empty graves, persons, preview with resulting state; four samples against `erwartung.csv`
- [x] 6.3 Commit, undo, re-import warning by hash, 20,000 rows measured
- [x] 6.4 Stones, round on the phone in walking order with photo, defect with deadline, paper list; e2e `34-import`, `35-checks`

## 7. L6 Integration (alone, last)

- [x] 7.1 Merge l1 to l5, apply the `HANDOFF-*.md` files, remove stubs; test: no route answers 501
- [x] 7.1a Migration 1004, planned burial at the grave, deadline kinds `register` and `reserved`, reservation end (design §3.8); tests: filter "frei" leaves out a planned grave, a due draft and a due reservation reach the overview and the weekly mail without a name, worked example of §8 unchanged
- [x] 7.1b Former grave numbers in PATCH, search and grave page; print of one grave (design §3.8); tests: old number found although another grave carries it, print holds one grave only and is refused to `ground` and to a foreign organisation
- [x] 7.1c Last weekly mail in the settings, import warning for equal name with another address, one sentence per built-in role (design §3.8)
- [x] 7.2 `acceptance.test.ts`: the whole worked example of design §8 through the API; `39-whole-job.spec.ts` in the browser
- [x] 7.3 Demo with all ten states and dates relative to the reset
- [x] 7.4 Landing page in German and English with own drawings, hosted offer behind `HOSTED_SIGNUP_URL`, no forbidden words (test)
- [x] 7.5 Plugin with three skills, agent guide, README, guide for operators (import, backup, volunteer hosting)
- [x] 7.6 Full vitest and e2e suite, axe in both themes, attack suite, image build, `openspec validate --all --strict`
