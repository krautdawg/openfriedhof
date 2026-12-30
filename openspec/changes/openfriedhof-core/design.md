# Design: openfriedhof-core

## Context

The app is a fork of the suite chassis (`ddf2f41`): accounts, roles, persons, documents, tasks, mail, audit, GDPR, jobs, demo, MCP and
landing page exist. This change adds the cemetery domain. Looks come from `DESIGN.md`, `PRODUCT.md`, the tokens and the prototypes in
`docs/design/`; where a prototype and this file disagree about data or rules, this file wins.

Users: a parish secretary or a clerk who does this a few hours a week, a volunteer on the cemetery with a phone, and now and then an auditor.

## Goals / Non-Goals

**Goals:** the two clocks are right and explain themselves; unclear never looks free; a burial goes from the phone call to the notice in one
path; every step before a clearing leaves proof; a first useful result from an Excel file in one sitting.

**Non-Goals:** everything under "Nicht in dieser Änderung" in the proposal. The app never states that a notice, period or fee is lawful.

## Decisions

- **D1 Organisation = operator** (Friedhofsträger). It has several cemeteries. No rights per cemetery in version 1.
- **D2 Local law is data.** All rules hang on a `statute` row. Columns have no legal defaults; a preset fills them and records the source.
  A person confirms the statute (`confirmed_at`). Until then the app calculates and shows, but refuses to register a burial, issue a notice
  or clear a grave (409 `rules-open`).
- **D3 Status is computed, never typed** (section 3.5), from the view `grave_facts` and the statute, always with a reason.
- **D4 The last day is still protected.** A period of N years ends on the same calendar day N years later when the day of the event is not
  counted (BGB § 187 (1), § 188 (2)), and one day earlier when the period starts with the day itself (§ 187 (2))
  ([§ 187](https://www.gesetze-im-internet.de/bgb/__187.html), [§ 188](https://www.gesetze-im-internet.de/bgb/__188.html)). Rest periods
  follow `rest_end_rule`; a right granted from a day on ends the day before. If the last month has no such day, the period ends with the
  month (§ 188 (3)) and nothing more is subtracted: 29.02.2028 + 25 years ends on 28.02.2053 either way of counting.
- **D5 Rest years are frozen at registration** in the burial row. A later change of the statute never moves an existing date.
- **D6 The database holds the dangerous rules** (register numbers, occupied places, coverage of the rest period, clearing, issued notices).
  The routes check first and explain; the triggers are the net below (what was run: section 8).
- **D7 Imported facts are kept as they are.** Origin `import` may violate the rules (a right that ends too early is a finding, not an error).
  Rows recorded in the app may not.
- **D8 Corrections, not edits.** A registered burial changes only through `/correct`; the trigger writes the old and the new value.
  An issued notice changes only by cancelling and replacing.
- **D9 Public fees only on notices.** A tariff item marked as a private price is listed and claimed, but the app writes no invoice.
  `tax_text` is free text of the operator, printed as is; amounts are always what is to be paid.
- **D10 A binding deadline warns and asks for a decision; it never makes the register lie.** If a burial already took place without an
  exception on record, a person can register it with `withoutDecision`; the entry says so.
- **D14 An announcement counts for the end it announced.** The trigger writes that end into the step (`about_end`). A later extension or burial
  moves the end, so the old letter or sign no longer opens the way to a clearing. What counts (letter, sign, public notice) is the statute's
  `announce_by`: under EKBO and EKM § 25 (1) a letter alone does not.
- **D11 Agents are off by default** and write drafts only (section 5).
- **D12 No timer deletes or restricts anything.** The app proposes, an admin confirms. Deleting register entries is not in version 1.
- **D13 Citizen papers** use "Sie", the operator's letterhead and the operator's own texts; no product name on them. The app says "Du".

## 1. Database schema

These four files are the tested wording (what was run: section 8); L0 copies them unchanged. `ov_`, `ov.scrub`, `number_sequence`, `pg_trgm` come from the chassis.
Two settings are read by triggers: `fh.reason` with `fh.user` (set local by `/correct` and `/move`) and `fh.undo_import`
(set local by the import undo).

### 1.1 `migrations/1000_friedhof_access.sql`

```sql
-- Organisation settings, a fourth built-in role, the three product modules.
create table friedhof_settings (
  organization_id uuid primary key references organization(id),
  regime text not null default 'open' check (regime in ('open', 'gdpr', 'dsg_ekd', 'kdg')),
  authority text check (length(authority) <= 300),          -- supervisory authority printed in the privacy notice
  rest_word text not null default 'Ruhezeit' check (rest_word in ('Ruhezeit', 'Ruhefrist')),
  religion_enabled boolean not null default false,
  digest_mail boolean not null default true,
  agents_enabled_at timestamptz,                            -- null = no agent token and no API key reaches any data
  agents_enabled_by uuid references app_user(id),
  updated_at timestamptz not null default now()
);
create trigger zz_bump_updated_at before update on friedhof_settings for each row execute function ov_bump_updated_at();

create table digest_sent (                                  -- one digest per person and week
  organization_id uuid not null references organization(id),
  user_id uuid not null references app_user(id) on delete cascade,
  week_of date not null,                                    -- Monday
  sent_at timestamptz not null default now(),
  primary key (user_id, week_of)
);

create or replace function ov_seed_builtin_roles(org uuid) returns void language sql as $$
  insert into role (organization_id, builtin_key, name, permissions, restricted_fields) values
  (org, 'admin', 'Leitung',
    '{"graves":"write","fees":"write","checks":"write","persons":"write","communication":"write","documents":"write","settings":"write","audit":"read","exports":"write","api":"write"}', '{}'),
  (org, 'staff', 'Friedhofsverwaltung',
    '{"graves":"write","fees":"write","checks":"write","persons":"write","communication":"write","documents":"write","settings":"read","audit":"none","exports":"none","api":"none"}', '{}'),
  (org, 'reader', 'Lesezugriff',
    '{"graves":"read","fees":"none","checks":"read","persons":"read","communication":"none","documents":"read","settings":"none","audit":"none","exports":"none","api":"none"}', '{note,birth_date,religion,infectious}'),
  (org, 'ground', 'Friedhofsarbeit',
    '{"graves":"read","fees":"none","checks":"write","persons":"none","communication":"none","documents":"none","settings":"none","audit":"none","exports":"none","api":"none"}', '{note,birth_date,religion,infectious}')
  on conflict (organization_id, builtin_key) do nothing;
$$;
alter table role disable trigger role_builtin_immutable;
update role set name = 'Leitung', permissions = permissions || '{"graves":"write","fees":"write","checks":"write"}' where builtin_key = 'admin';
update role set name = 'Friedhofsverwaltung', permissions = permissions || '{"graves":"write","fees":"write","checks":"write","settings":"read"}' where builtin_key = 'staff';
update role set permissions = permissions || '{"graves":"read","fees":"none","checks":"read"}', restricted_fields = '{note,birth_date,religion,infectious}' where builtin_key = 'reader';
alter table role enable trigger role_builtin_immutable;
select ov_seed_builtin_roles(id) from organization;
```

### 1.2 `migrations/1001_friedhof_register.sql`

```sql
-- The operator's own rules. No column has a default that pretends to be law: presets fill them in the app and say so in `sources`.
create table statute (
  id uuid primary key default uuidv7(),
  organization_id uuid not null references organization(id),
  name text not null check (length(name) between 2 and 160),
  land text not null check (land in ('BW','BY','BE','BB','HB','HH','HE','MV','NI','NW','RP','SL','SN','ST','SH','TH')),
  frame text not null default 'none' check (frame in ('none', 'ekbo', 'ekm')),
  -- the two clocks
  rest_end_rule text check (rest_end_rule in ('same_day', 'day_before')),           -- 15.05.2001 + 25 years: 15.05. or 14.05.2026
  extension_end text check (extension_end in ('rest_end', 'full_years')),            -- where a forced extension ends
  extension_round text check (extension_round in ('up', 'half_year', 'months')),     -- how its fee counts the time
  extension_min_years smallint check (extension_min_years between 1 and 99),
  extension_max_years smallint check (extension_max_years between 1 and 99),
  notice_months smallint check (notice_months between 0 and 60),                     -- announce the end this long before, and never clear sooner after it
  announce_by text check (announce_by in ('any', 'public_or_sign', 'letter_and_sign', 'public_and_sign')),   -- what counts as the announcement
  clearing_months smallint check (clearing_months between 0 and 60),                 -- wait this long after the end
  successor_months smallint check (successor_months between 1 and 120),
  restrict_months smallint check (restrict_months between 0 and 120),                -- data restricted this long after both clocks ended
  -- before a burial; null = the operator found no rule
  wait_hours smallint check (wait_hours between 0 and 240),
  wait_from text check (wait_from in ('death', 'established')),                      -- Saxony counts from the hour the death was established
  latest_value smallint check (latest_value between 1 and 400),
  latest_unit text check (latest_unit in ('hours', 'days')),
  latest_from text check (latest_from in ('death', 'established')),
  latest_kind text check (latest_kind in ('binding', 'target')),
  latest_skips_weekend boolean not null default false,
  ashes_value smallint check (ashes_value between 1 and 60),
  ashes_unit text check (ashes_unit in ('weeks', 'months')),
  ashes_kind text check (ashes_kind in ('binding', 'target')),
  -- fees
  fee_arises_on text check (fee_arises_on in ('application', 'burial')),
  payment_days smallint check (payment_days between 0 and 365),
  assess_years smallint check (assess_years between 1 and 30),
  collect_years smallint check (collect_years between 1 and 30),
  notice_keep_years smallint check (notice_keep_years between 1 and 99),
  checklist text[] not null default '{}' check (cardinality(checklist) <= 40),
  sources jsonb not null default '{}',                      -- column -> { origin: 'preset'|'own', cite, url, readOn }
  confirmed_at timestamptz,                                 -- a person read the rules and confirmed them
  confirmed_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, name),
  constraint statute_incomplete check (confirmed_at is null or num_nulls(rest_end_rule, extension_end, extension_round, notice_months, announce_by, clearing_months, successor_months, restrict_months, fee_arises_on, payment_days, assess_years, collect_years, notice_keep_years) = 0),
  check (extension_max_years >= extension_min_years),
  constraint statute_months_rest_end check (extension_round <> 'months' or extension_end = 'rest_end'),   -- monthly fee: the right ends with the rest period
  check (num_nulls(wait_hours, wait_from) in (0, 2)),
  check (num_nulls(latest_value, latest_unit, latest_from, latest_kind) in (0, 4)),
  check (num_nulls(ashes_value, ashes_unit, ashes_kind) in (0, 3))
);
create trigger zz_bump_updated_at before update on statute for each row execute function ov_bump_updated_at();

create table cemetery (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  statute_id uuid not null,
  name text not null check (length(name) between 2 and 160),
  street text, postal_code text, city text,
  register_yearly boolean not null default false,           -- 1, 2, 3 … or 2026/1, 2026/2 …
  register_first integer not null default 1 check (register_first >= 1),   -- continues the paper register
  closed_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (statute_id, organization_id) references statute (id, organization_id),
  unique (id, organization_id), unique (id, statute_id), unique (organization_id, name)
);
create trigger zz_bump_updated_at before update on cemetery for each row execute function ov_bump_updated_at();

create table section (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  cemetery_id uuid not null,
  name text not null check (length(name) between 1 and 80),
  closed_on date,                                           -- no new rights from this day on
  created_at timestamptz not null default now(),
  foreign key (cemetery_id, organization_id) references cemetery (id, organization_id),
  unique (id, cemetery_id), unique (cemetery_id, name)
);

create table grave_type (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  statute_id uuid not null,
  name text not null check (length(name) between 2 and 120),
  has_right boolean not null,                               -- Wahlgrab: a right with its own end. Else the grave ends with the rest period
  extendable boolean not null,
  right_years smallint check (right_years between 1 and 99),-- first term; null = as long as the rest period
  places smallint not null default 1 check (places between 1 and 40),
  coffins_per_place smallint not null check (coffins_per_place between 0 and 4),
  urns_per_place smallint not null check (urns_per_place between 0 and 500),
  anonymous boolean not null default false,                 -- the position is never told to anyone outside the office
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (statute_id, organization_id) references statute (id, organization_id),
  unique (id, statute_id), unique (statute_id, name),
  check (extendable <= has_right), check (coffins_per_place + urns_per_place > 0)
);
create trigger zz_bump_updated_at before update on grave_type for each row execute function ov_bump_updated_at();

create table rest_rule (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  statute_id uuid not null,
  grave_type_id uuid,                                       -- null = every type
  kind text not null check (kind in ('coffin', 'urn')),
  age_below smallint check (age_below between 1 and 18),    -- null = every age; stillborn counts as 0
  years smallint not null check (years between 0 and 99),
  valid_from date,                                          -- null = since ever; the rule in force on the day of burial counts
  source text not null check (length(source) between 3 and 300),
  created_at timestamptz not null default now(),
  foreign key (statute_id, organization_id) references statute (id, organization_id),
  foreign key (grave_type_id, statute_id) references grave_type (id, statute_id),
  unique nulls not distinct (statute_id, grave_type_id, kind, age_below, valid_from)
);

create table holder_info (                                  -- what the office knows about reaching a holder; the person row holds name and address
  person_id uuid primary key references person(id),
  organization_id uuid not null references organization(id),
  address_unknown_since date,
  died_on date,
  note text check (length(note) <= 1000),
  updated_at timestamptz not null default now()
);
create trigger zz_bump_updated_at before update on holder_info for each row execute function ov_bump_updated_at();

create table import_run (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  cemetery_id uuid not null,
  layout text not null check (layout in ('graves', 'burials')),   -- one row per grave, or one row per burial
  file_name text not null check (length(file_name) between 1 and 255),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'preview' check (status in ('preview', 'committed', 'undone')),
  mapping jsonb,
  counts jsonb,
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  committed_at timestamptz, undone_at timestamptz,
  foreign key (cemetery_id, organization_id) references cemetery (id, organization_id),
  unique (id, cemetery_id)
);
create trigger zz_bump_updated_at before update on import_run for each row execute function ov_bump_updated_at();

create table grave (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  cemetery_id uuid not null,
  statute_id uuid not null,                                 -- of the cemetery; ties the type to the same rules
  section_id uuid,
  number text not null check (number = btrim(number) and length(number) between 1 and 60),   -- text, never a date or a number
  grave_type_id uuid not null,
  places smallint not null check (places between 1 and 40),
  permanent_rest text check (permanent_rest in ('war_grave', 'religious', 'honorary')),       -- never expires, never cleared, no fee
  blocked_reason text check (length(blocked_reason) between 3 and 300),
  reserved_note text check (length(reserved_note) between 3 and 300),
  occupancy_known boolean not null default false,           -- every person lying here is recorded; false = unclear, never free
  note text check (length(note) <= 4000),
  import_run_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (cemetery_id, organization_id) references cemetery (id, organization_id),
  foreign key (cemetery_id, statute_id) references cemetery (id, statute_id),
  foreign key (grave_type_id, statute_id) references grave_type (id, statute_id),
  foreign key (section_id, cemetery_id) references section (id, cemetery_id),
  foreign key (import_run_id, cemetery_id) references import_run (id, cemetery_id),
  unique (id, organization_id), unique (id, cemetery_id)
);
create unique index grave_number_key on grave (cemetery_id, lower(number));
create trigger zz_bump_updated_at before update on grave for each row execute function ov_bump_updated_at();

create table burial (                                       -- one deceased, one interment: the entry of the register
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  cemetery_id uuid not null,
  grave_id uuid,
  place_no smallint check (place_no between 1 and 40),      -- null on imported rows: position unknown
  status text not null default 'draft' check (status in ('draft', 'registered')),
  origin text not null default 'app' check (origin in ('app', 'import')),
  register_year smallint, register_no integer,              -- given by the trigger, without gaps
  legacy_no text check (length(legacy_no) <= 40),           -- number in the old register
  registered_at timestamptz, registered_by uuid references app_user(id),
  -- the deceased
  last_name text check (length(last_name) between 1 and 120),
  first_names text check (length(first_names) <= 160),
  birth_name text check (length(birth_name) <= 120),
  sex text check (sex in ('female', 'male', 'diverse', 'none')),
  birth_date date, birth_text text check (length(birth_text) <= 40),       -- *_text: as written, when the date is incomplete
  birth_place text check (length(birth_place) <= 120),
  died_on date, died_text text check (length(died_text) <= 40),
  death_place text check (length(death_place) <= 120),
  last_address text check (length(last_address) <= 300),
  religion text check (length(religion) <= 80),             -- only while friedhof_settings.religion_enabled
  infectious boolean,                                       -- only under the Bavarian rules (§ 29 BestV)
  -- the burial
  kind text check (kind in ('coffin', 'urn')),
  death_at timestamptz, established_at timestamptz, cremated_on date,
  buried_on date, buried_text text check (length(buried_text) <= 40), buried_time time,
  first_buried_on date,                                     -- interred elsewhere before: the rest period counts from that day
  rest_years smallint check (rest_years between 0 and 99),
  rest_until date,                                          -- last protected day; null = unknown
  rest_source text check (length(rest_source) <= 300),
  -- the paper that was shown
  proof_kind text check (proof_kind in ('registered', 'deferred', 'permit', 'medical')),
  proof_shown_on date, proof_seen_by text check (length(proof_seen_by) <= 120),
  registry_office text check (length(registry_office) <= 160), registry_number text check (length(registry_number) <= 60),
  exceptions jsonb not null default '[]' check (jsonb_typeof(exceptions) = 'array'),   -- [{check, authority, decidedOn, reference, note}]
  -- the case
  client_person_id uuid references person(id),
  client_relation text check (length(client_relation) <= 80),
  undertaker_person_id uuid references person(id),
  holder_person_id uuid references person(id),              -- who holds the right from this burial on; null = as it is
  holder_consent_on date,                                   -- the holder agreed to a burial ordered by someone else
  announced_on date,
  checklist jsonb not null default '[]' check (jsonb_typeof(checklist) = 'array'),     -- [{text, doneOn}]
  note text check (length(note) <= 4000),
  via_agent boolean not null default false,
  -- what ends it
  moved_from_id uuid unique references burial(id),          -- moved here: the clock of the first burial goes on
  removed_on date, removed_to text check (length(removed_to) <= 300),
  removal_authority text check (length(removal_authority) <= 200), removal_reference text check (length(removal_reference) <= 100), removal_decided_on date,
  cleared_on date,                                          -- the grave was cleared; the entry stays
  restricted_at timestamptz,
  import_run_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (cemetery_id, organization_id) references cemetery (id, organization_id),
  foreign key (grave_id, cemetery_id) references grave (id, cemetery_id),
  foreign key (import_run_id, cemetery_id) references import_run (id, cemetery_id),
  unique (id, organization_id),
  constraint burial_incomplete check (status = 'draft' or (grave_id is not null and last_name is not null
    and (origin = 'import' or (num_nulls(place_no, kind, buried_on, register_no, registered_at) = 0
      -- a move takes over what the first entry knows, gaps included
      and (moved_from_id is not null or (num_nulls(rest_years, rest_until, rest_source, proof_kind, proof_shown_on, proof_seen_by, announced_on) = 0 and num_nonnulls(died_on, died_text) > 0)))))),
  constraint burial_dates check (buried_on >= died_on and died_on >= birth_date and first_buried_on between coalesce(died_on, first_buried_on) and buried_on
    and (moved_from_id is not null or rest_until >= coalesce(first_buried_on, buried_on) - 1)),
  constraint burial_removal check (num_nulls(removed_on, removed_to, removal_authority, removal_reference, removal_decided_on) in (0, 5)),
  check (moved_from_id <> id)
);
create unique index burial_register_key on burial (cemetery_id, register_year, register_no) where register_no is not null;
create index burial_grave_idx on burial (grave_id);
create index burial_org_idx on burial (organization_id, status);
create index burial_name_trgm on burial using gin (lower(coalesce(last_name, '') || ' ' || coalesce(first_names, '') || ' ' || coalesce(birth_name, '')) gin_trgm_ops);
create trigger zz_bump_updated_at before update on burial for each row execute function ov_bump_updated_at();

create table register_correction (                          -- written by the trigger only: what an entry said before, and why it changed
  id uuid primary key default uuidv7(),
  organization_id uuid not null references organization(id),
  burial_id uuid not null references burial(id),
  reason text not null check (length(reason) between 3 and 500),
  changed jsonb not null,                                   -- { column: [old, new] }
  created_by uuid references app_user(id),
  created_at timestamptz not null default now()
);
create index register_correction_idx on register_correction (burial_id, created_at);
create trigger register_correction_append_only before update or delete on register_correction for each row execute function ov_reject_change();

create table usage_right (                                  -- the right of use, or for a Reihengrab the person responsible
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  grave_id uuid not null,
  holder_person_id uuid references person(id),              -- null = unknown
  successor_person_id uuid references person(id),
  successor_agreed_on date,
  starts_on date,                                           -- first grant; never moved by an extension
  ends_on date, ends_text text check (length(ends_text) <= 40),   -- last day of the right; null = unknown, or none of its own (Reihengrab)
  closed_on date,
  closed_reason text check (closed_reason in ('cleared', 'waived', 'lapsed', 'vacated')),
  restricted_at timestamptz,
  import_run_id uuid references import_run(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (grave_id, organization_id) references grave (id, organization_id),
  unique (id, organization_id),
  check (ends_on >= starts_on), check ((closed_on is null) = (closed_reason is null)),
  check (successor_agreed_on is null or successor_person_id is not null)
);
create unique index usage_right_open on usage_right (grave_id) where closed_on is null;
create index usage_right_holder_idx on usage_right (holder_person_id);
create index usage_right_successor_idx on usage_right (successor_person_id);
create trigger zz_bump_updated_at before update on usage_right for each row execute function ov_bump_updated_at();

create table usage_right_event (                            -- history, only added to
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  right_id uuid not null,
  kind text not null check (kind in ('granted', 'taken_over', 'extended', 'transferred', 'corrected', 'closed')),
  happened_on date not null,
  old_ends_on date, new_ends_on date,
  old_holder_id uuid references person(id), new_holder_id uuid references person(id),
  burial_id uuid references burial(id),                     -- the burial that forced it
  calculation jsonb,                                        -- the steps shown to the person who confirmed it
  reason text check (length(reason) <= 500),
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  foreign key (right_id, organization_id) references usage_right (id, organization_id),
  check (kind not in ('corrected', 'closed') or reason is not null)
);
create index usage_right_event_idx on usage_right_event (right_id, id);

create table grave_step (                                   -- proof of what was done before and at the end, only added to
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  grave_id uuid not null,
  kind text not null check (kind in ('letter', 'sign', 'public_notice', 'successor_search', 'removal_request', 'removed_items', 'stored_items', 'cleared', 'other')),
  done_on date not null,
  text text check (length(text) <= 4000),
  person_id uuid references person(id),                     -- addressee of a letter
  about_end date,                                           -- letter, sign, public notice: the end it announced (from the trigger); a later extension makes it worthless
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  foreign key (grave_id, organization_id) references grave (id, organization_id),
  unique (id, organization_id)
);
create index grave_step_idx on grave_step (grave_id, done_on);

-- Files of a grave, a case or a cemetery: never served by /files, always by the routes that check the module.
alter table file add column cemetery_id uuid, add column grave_id uuid, add column burial_id uuid, add column grave_step_id uuid,
  add constraint file_cemetery_fk foreign key (cemetery_id, organization_id) references cemetery (id, organization_id),
  add constraint file_grave_fk foreign key (grave_id, organization_id) references grave (id, organization_id),
  add constraint file_burial_fk foreign key (burial_id, organization_id) references burial (id, organization_id),
  add constraint file_grave_step_fk foreign key (grave_step_id, organization_id) references grave_step (id, organization_id);
alter table file add constraint file_id_org_key unique (id, organization_id);
alter table file drop constraint file_purpose_check;
alter table file add constraint file_purpose_check check (purpose in ('document', 'export', 'signature', 'plan', 'grave', 'letter', 'notice', 'check'));
alter table file add constraint file_friedhof_purpose check ((purpose in ('plan', 'grave', 'letter', 'notice', 'check')) = (num_nonnulls(cemetery_id, grave_id) > 0));
create index file_grave_idx on file (grave_id) where grave_id is not null;

-- ---------- Rules the database holds ----------

-- Last day of a period of whole months that begins with the start of `first` (BGB § 187 (2), § 188 (2) and (3)).
create function fh_period_end(first date, months integer) returns date language sql immutable as $$
  select case when extract(day from x) < extract(day from first) then x else x - 1 end from (select (first + make_interval(months => months))::date) p(x);
$$;

create function fh_today(org uuid) returns date language sql stable as $$ select (now() at time zone time_zone)::date from organization where id = org $$;

-- Registered entries: the number comes from here, and a change is only possible with a reason and leaves a correction.
create function fh_burial_register() returns trigger language plpgsql as $$
declare y smallint; first integer; changed jsonb; why text := nullif(current_setting('fh.reason', true), ''); who text := nullif(current_setting('fh.user', true), '');
begin
  if tg_op = 'DELETE' then
    if old.status = 'registered' and old.origin = 'app' then
      raise exception 'a register entry stays' using errcode = 'check_violation', constraint = 'register_fixed';
    end if;
    return old;
  end if;
  if new.status = 'registered' and new.origin = 'app' and (tg_op = 'INSERT' or old.status = 'draft') then
    if new.buried_on > fh_today(new.organization_id) then
      raise exception 'the register holds burials that took place' using errcode = 'check_violation', constraint = 'future_day';
    end if;
    select case when register_yearly then coalesce(extract(year from new.buried_on), 0) else 0 end, register_first into y, first from cemetery where id = new.cemetery_id for update;
    -- The start number continues the paper register once; a yearly register starts at 1 from its second year on.
    insert into number_sequence (organization_id, kind, year, next_value)
      values (new.organization_id, 'register:' || new.cemetery_id, y, 1 + case when exists (select from number_sequence n where n.organization_id = new.organization_id and n.kind = 'register:' || new.cemetery_id) then 1 else first end)
      on conflict (organization_id, kind, year) do update set next_value = number_sequence.next_value + 1
      returning next_value - 1 into new.register_no;
    new.register_year := y;
    new.registered_at := now();
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.register_no := null; new.register_year := null;
    return new;
  end if;
  if old.status = 'draft' then
    new.register_no := null; new.register_year := null;
    return new;
  end if;
  if new.status <> 'registered' or (new.register_no, new.register_year, new.origin, new.cemetery_id) is distinct from (old.register_no, old.register_year, old.origin, old.cemetery_id) then
    raise exception 'number and state of a register entry stay' using errcode = 'check_violation', constraint = 'register_fixed';
  end if;
  select jsonb_object_agg(n.key, jsonb_build_array(o.value, n.value)) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
    where n.value is distinct from o.value and n.key not in ('updated_at', 'checklist', 'note', 'restricted_at', 'cleared_on', 'client_person_id', 'undertaker_person_id', 'client_relation', 'holder_person_id', 'holder_consent_on');
  if changed is not null then
    if why is null then
      raise exception 'a register entry changes only by a correction' using errcode = 'check_violation', constraint = 'register_fixed';
    end if;
    insert into register_correction (organization_id, burial_id, reason, changed, created_by) values (new.organization_id, new.id, why, changed, who::uuid);
  end if;
  if new.cleared_on is distinct from old.cleared_on and not exists (select from grave_step s where s.grave_id = new.grave_id and s.kind = 'cleared' and s.done_on = new.cleared_on) then
    raise exception 'only a clearing ends the rest of an entry' using errcode = 'check_violation', constraint = 'register_fixed';
  end if;
  return new;
end $$;
create trigger burial_register before insert or update or delete on burial for each row execute function fh_burial_register();

-- A position is not used again while someone rests there. Unknown dates count as resting, unknown positions as every position.
create function fh_burial_place() returns trigger language plpgsql as $$
declare g grave; t grave_type; here integer; everywhere integer; cap integer;
begin
  if new.status <> 'registered' or new.origin <> 'app' or new.removed_on is not null or new.cleared_on is not null then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'registered' and (old.grave_id, old.place_no, old.kind, old.buried_on) is not distinct from (new.grave_id, new.place_no, new.kind, new.buried_on) then return new; end if;
  select * into g from grave where id = new.grave_id for update;
  select * into t from grave_type where id = g.grave_type_id;
  if g.blocked_reason is not null then
    raise exception 'grave is blocked' using errcode = 'check_violation', constraint = 'grave_blocked';
  end if;
  if new.place_no > g.places then
    raise exception 'no such place' using errcode = 'check_violation', constraint = 'place_missing';
  end if;
  cap := case new.kind when 'coffin' then t.coffins_per_place else t.urns_per_place end;
  select count(*) filter (where b.place_no = new.place_no or b.place_no is null), count(*) into here, everywhere from burial b
    where b.grave_id = g.id and b.id <> new.id and b.status = 'registered' and b.removed_on is null and b.cleared_on is null
      and coalesce(b.kind, new.kind) = new.kind and (g.permanent_rest is not null or b.rest_until is null or b.rest_until >= new.buried_on);
  if (here >= cap or everywhere >= cap * g.places) and (cap = 0 or not new.exceptions @> '[{"check":"place_occupied"}]') then
    raise exception 'someone rests there' using errcode = 'check_violation', constraint = 'place_occupied';
  end if;
  return new;
end $$;
create trigger burial_place after insert or update on burial for each row execute function fh_burial_place();

-- A burial recorded here is covered by the right of use, checked at commit.
create function fh_right_covers() returns trigger language plpgsql as $$
declare gid uuid := new.grave_id; missing boolean;
begin
  if tg_table_name = 'usage_right' then
    if (select closed_on from usage_right where id = new.id) is not null then return null; end if;
  end if;
  select exists (
    select from burial b join grave g on g.id = b.grave_id join grave_type t on t.id = g.grave_type_id
    where b.grave_id = gid and t.has_right and g.permanent_rest is null and b.origin = 'app' and b.status = 'registered'
      and b.removed_on is null and b.cleared_on is null
      and (tg_table_name = 'usage_right' or b.id = new.id)
      and not exists (select from usage_right r where r.grave_id = gid and r.closed_on is null and (b.rest_until is null or r.ends_on >= b.rest_until))
  ) into missing;
  if missing then
    raise exception 'the right of use ends before the rest period' using errcode = 'check_violation', constraint = 'right_before_rest';
  end if;
  return null;
end $$;
create constraint trigger burial_covered after insert or update of status, grave_id, rest_until, removed_on on burial deferrable initially deferred for each row execute function fh_right_covers();
create constraint trigger right_covers after update of ends_on on usage_right deferrable initially deferred for each row execute function fh_right_covers();

-- Every state of a right is the last line of its history, checked at commit.
create function fh_right_history() returns trigger language plpgsql as $$
declare r usage_right; e usage_right_event;
begin
  select * into r from usage_right where id = new.id;
  if not found then return null; end if;
  select * into e from usage_right_event where right_id = r.id order by id desc limit 1;
  if r.closed_on > fh_today(r.organization_id) then
    raise exception 'a right is not closed in advance' using errcode = 'check_violation', constraint = 'future_day';
  end if;
  if e.id is null or (e.new_ends_on, e.new_holder_id) is distinct from (r.ends_on, r.holder_person_id) or (e.kind = 'closed') <> (r.closed_on is not null) then
    raise exception 'a right changes only together with its history' using errcode = 'check_violation', constraint = 'right_history';
  end if;
  return null;
end $$;
create constraint trigger right_history after insert or update of holder_person_id, ends_on, closed_on on usage_right deferrable initially deferred for each row execute function fh_right_history();

create function fh_append_only() returns trigger language plpgsql as $$
begin
  -- An erasure may empty free text; the undo of an import may take its own rows back.
  if current_setting('ov.scrub', true) = 'on' or (tg_op = 'DELETE' and current_setting('fh.undo_import', true) = 'on') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'check_violation', constraint = 'history_fixed';
end $$;
create trigger usage_right_event_append_only before update or delete on usage_right_event for each row execute function fh_append_only();
create trigger grave_step_append_only before update or delete on grave_step for each row execute function fh_append_only();

-- What the status engine reads, one row per grave (src/shared/friedhof/status.ts turns it into state, reason and dates).
-- `over_on` = the later end of the two clocks. `announced_on` = the day the announcement of that end, or of a later one, was complete.
create view grave_facts as
select g.id as grave_id, g.organization_id, g.cemetery_id, g.statute_id, t.has_right, g.permanent_rest, g.blocked_reason, g.reserved_note, g.occupancy_known,
  coalesce(x.closed_on, c.closed_on) as closed_on,
  coalesce(b.resting, 0)::integer as resting, b.rest_until, coalesce(b.rest_unknown, false) as rest_unknown,
  r.id as right_id, r.starts_on, r.ends_on, r.holder_person_id, r.successor_person_id, h.address_unknown_since, h.died_on as holder_died_on,
  l.closed_on as last_right_closed_on, l.closed_reason as last_right_closed_reason, o.over_on, a.announced_on
from grave g
join grave_type t on t.id = g.grave_type_id
join statute s on s.id = g.statute_id
join cemetery c on c.id = g.cemetery_id
left join section x on x.id = g.section_id
left join lateral (select count(*) as resting, max(rest_until) as rest_until, bool_or(rest_until is null) as rest_unknown from burial where grave_id = g.id and status = 'registered' and removed_on is null and cleared_on is null) b on true
left join usage_right r on r.grave_id = g.id and r.closed_on is null
left join holder_info h on h.person_id = r.holder_person_id
left join lateral (select max(done_on) as cleared_on from grave_step where grave_id = g.id and kind = 'cleared') k on true
-- only a right closed since the last clearing says anything about those who rest here now
left join lateral (select closed_on, closed_reason from usage_right where grave_id = g.id and closed_on > coalesce(k.cleared_on, '-infinity') order by closed_on desc limit 1) l on true
cross join lateral (select greatest(b.rest_until, case when r.id is null then l.closed_on when t.has_right then r.ends_on end) as over_on) o
left join lateral (
  select case s.announce_by
      when 'any' then least(letter, sign, public)
      when 'public_or_sign' then least(sign, public)
      when 'public_and_sign' then case when num_nulls(sign, public) = 0 then greatest(sign, public) end
      when 'letter_and_sign' then case when sign is not null then greatest(sign, least(letter, public)) end   -- a public notice stands in for a letter that cannot be sent
    end as announced_on
  from (select min(done_on) filter (where kind = 'letter') as letter, min(done_on) filter (where kind = 'sign') as sign, min(done_on) filter (where kind = 'public_notice') as public
    from grave_step where grave_id = g.id and done_on > coalesce(k.cleared_on, '-infinity') and about_end >= o.over_on) z) a on true;

-- Steps are proof of something done. Clearing: both clocks over, announced long enough ago, waiting period over, nothing unclear.
create function fh_grave_step() returns trigger language plpgsql as $$
declare f grave_facts; s statute; why text;
begin
  if new.done_on > fh_today(new.organization_id) then
    raise exception 'a step is recorded when it is done' using errcode = 'check_violation', constraint = 'future_day';
  end if;
  perform from grave where id = new.grave_id for update;
  select * into f from grave_facts where grave_id = new.grave_id;
  new.about_end := case when new.kind in ('letter', 'sign', 'public_notice') then f.over_on end;
  if new.kind <> 'cleared' then return new; end if;
  select * into s from statute where id = f.statute_id;
  why := case
    when f.permanent_rest is not null then 'grave_permanent'
    when s.confirmed_at is null then 'rules_open'
    when f.rest_unknown or not f.occupancy_known or (f.has_right and f.right_id is not null and f.ends_on is null)
      or (f.has_right and f.right_id is null and f.last_right_closed_on is null and f.resting > 0) then 'grave_unclear'
    when f.over_on is null then 'nothing_to_clear'
    when f.rest_until >= new.done_on then 'rest_running'
    when f.over_on >= new.done_on then 'right_running'
    when new.done_on <= fh_period_end(f.over_on + 1, s.clearing_months) then 'waiting_period'
    when f.right_id is null and f.last_right_closed_reason = 'waived' then null       -- the holder gave it back, nobody has to be told
    when f.announced_on is null then 'announcement_missing'
    when new.done_on <= (f.announced_on + make_interval(months => s.notice_months))::date then 'notice_period'
  end;
  if why is not null then
    raise exception 'grave cannot be cleared: %', why using errcode = 'check_violation', constraint = why;
  end if;
  return new;
end $$;
create trigger grave_step_rules before insert on grave_step for each row execute function fh_grave_step();

create trigger usage_right_holder_alive before insert or update of holder_person_id on usage_right for each row execute function ov_person_not_archived('holder_person_id');
```

### 1.3 `migrations/1002_friedhof_fees.sql`

```sql
create table tariff (                                       -- one version of the fee schedule
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  statute_id uuid not null,
  name text not null check (length(name) between 2 and 160),
  legal_basis text not null check (length(legal_basis) between 5 and 500),   -- printed in the notice
  valid_from date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (statute_id, organization_id) references statute (id, organization_id),
  unique (id, organization_id), unique (statute_id, valid_from)
);
create trigger zz_bump_updated_at before update on tariff for each row execute function ov_bump_updated_at();

create table tariff_item (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  tariff_id uuid not null,
  code text not null check (length(code) between 1 and 20),
  name text not null check (length(name) between 2 and 200),
  purpose text not null check (purpose in ('grant', 'extension', 'burial', 'use', 'marker', 'other')),
  grave_type_id uuid references grave_type(id),             -- null = every type
  burial_kind text check (burial_kind in ('coffin', 'urn')),
  unit text not null check (unit in ('once', 'place', 'year', 'place_year')),
  cents integer not null check (cents between 0 and 100000000),
  public_fee boolean not null default true,                 -- false = private price: listed, never on a notice
  tax_text text check (length(tax_text) <= 80),             -- as the operator's tax adviser decided, printed as is; null = not decided. Amounts are always what is to be paid
  sort integer not null default 0,
  foreign key (tariff_id, organization_id) references tariff (id, organization_id),
  unique (id, organization_id), unique (tariff_id, code)
);

create table text_template (                                -- the operator's own wording; ships as marked examples
  id uuid primary key default uuidv7(),
  organization_id uuid not null references organization(id),
  key text not null check (key in ('remedy', 'notice_intro', 'right_ending', 'removal_request', 'public_notice', 'right_certificate', 'extension_certificate')),
  body text not null check (length(body) between 3 and 6000),
  adopted_at timestamptz,                                   -- null = still the shipped example, blocks output
  adopted_by uuid references app_user(id),
  updated_at timestamptz not null default now(),
  unique (organization_id, key)
);
create trigger zz_bump_updated_at before update on text_template for each row execute function ov_bump_updated_at();

create table fee_notice (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  grave_id uuid not null,
  debtor_person_id uuid not null references person(id),
  status text not null default 'draft' check (status in ('draft', 'issued', 'cancelled')),
  year smallint, number integer,
  issued_on date, due_on date, posted_on date, posted_by text check (length(posted_by) <= 120),
  total_cents integer check (total_cents >= 0),
  snapshot jsonb,                                           -- everything printed: sender, debtor, lines, legal basis, remedy
  file_id uuid,
  replaces_id uuid,
  cancelled_on date, cancel_reason text check (length(cancel_reason) between 3 and 500),
  via_agent boolean not null default false,
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (grave_id, organization_id) references grave (id, organization_id),
  foreign key (file_id, organization_id) references file (id, organization_id),
  unique (id, organization_id),
  foreign key (replaces_id, organization_id) references fee_notice (id, organization_id),
  constraint notice_incomplete check (status = 'draft' or (num_nulls(year, number, issued_on, due_on, total_cents, snapshot) = 0
    and (file_id is not null or snapshot ? 'erased'))),       -- an erasure under ov.scrub leaves number, day and sum
  check ((status = 'cancelled') = (cancelled_on is not null)), check ((cancelled_on is null) = (cancel_reason is null)),
  check (posted_on >= issued_on), check (replaces_id <> id)
);
create unique index fee_notice_number_key on fee_notice (organization_id, year, number) where number is not null;
create index fee_notice_debtor_idx on fee_notice (debtor_person_id);
create trigger zz_bump_updated_at before update on fee_notice for each row execute function ov_bump_updated_at();

create table fee_line (                                     -- a claim; open until it is on an issued notice
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  grave_id uuid not null,
  burial_id uuid,
  right_event_id uuid references usage_right_event(id),
  notice_id uuid,
  tariff_item_id uuid not null,
  text text not null check (length(text) between 2 and 300),
  arose_on date not null,                                   -- picks the tariff and starts the time limit
  places smallint not null default 1 check (places between 1 and 40),
  months integer not null default 12 check (months between 0 and 1200),       -- 12 for items without years
  unit_cents integer not null check (unit_cents >= 0),
  amount_cents integer not null check (amount_cents >= 0),
  override_reason text check (length(override_reason) between 3 and 500),
  steps jsonb not null default '[]',                        -- the calculation as shown
  dropped_on date, drop_reason text check (length(drop_reason) between 3 and 500),
  created_at timestamptz not null default now(),
  foreign key (grave_id, organization_id) references grave (id, organization_id),
  foreign key (burial_id, organization_id) references burial (id, organization_id),
  foreign key (notice_id, organization_id) references fee_notice (id, organization_id),
  foreign key (tariff_item_id, organization_id) references tariff_item (id, organization_id),
  check ((dropped_on is null) = (drop_reason is null)),
  check (dropped_on is null or notice_id is null),
  constraint fee_amount check (override_reason is not null or amount_cents = round(unit_cents::numeric * places * months / 12))
);
create index fee_line_notice_idx on fee_line (notice_id);
create index fee_line_open_idx on fee_line (organization_id, arose_on) where notice_id is null and dropped_on is null;

create table payment (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  notice_id uuid not null,
  paid_on date not null,
  cents integer not null check (cents <> 0),                -- negative = paid back
  note text check (length(note) <= 300),
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  foreign key (notice_id, organization_id) references fee_notice (id, organization_id)
);
create index payment_notice_idx on payment (notice_id);

-- A notice gets its number when it is issued and never changes again, except for posting and cancelling.
create function fh_notice() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'an issued notice stays' using errcode = 'check_violation', constraint = 'notice_fixed'; end if;
    return old;
  end if;
  if new.status = 'issued' and (tg_op = 'INSERT' or old.status = 'draft') then
    if exists (select from fee_line l join tariff_item i on i.id = l.tariff_item_id where l.notice_id = new.id and not i.public_fee) then
      raise exception 'a private price is not a public fee' using errcode = 'check_violation', constraint = 'notice_private_price';
    end if;
    if new.total_cents is distinct from (select sum(amount_cents) from fee_line where notice_id = new.id) then
      raise exception 'total does not match the lines' using errcode = 'check_violation', constraint = 'notice_total';
    end if;
    if exists (select from grave where id = new.grave_id and permanent_rest is not null) then
      raise exception 'no fee on a permanent grave' using errcode = 'check_violation', constraint = 'grave_permanent';
    end if;
    new.year := extract(year from coalesce(new.issued_on, fh_today(new.organization_id)));   -- without a day the check below refuses it
    insert into number_sequence (organization_id, kind, year, next_value) values (new.organization_id, 'fee_notice', new.year, 2)
      on conflict (organization_id, kind, year) do update set next_value = number_sequence.next_value + 1 returning next_value - 1 into new.number;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'draft' and current_setting('ov.scrub', true) is distinct from 'on'
    and (old.status = 'cancelled' or new.status = 'draft'
      or to_jsonb(new) - '{status,posted_on,posted_by,cancelled_on,cancel_reason,updated_at}'::text[] is distinct from to_jsonb(old) - '{status,posted_on,posted_by,cancelled_on,cancel_reason,updated_at}'::text[]
      or (old.posted_on is not null and (new.posted_on, new.posted_by) is distinct from (old.posted_on, old.posted_by))) then
    raise exception 'an issued notice stays as it is' using errcode = 'check_violation', constraint = 'notice_fixed';
  end if;
  if tg_op = 'INSERT' or new.status = 'draft' then new.year := null; new.number := null; end if;
  return new;
end $$;
create trigger fee_notice_fixed before insert or update or delete on fee_notice for each row execute function fh_notice();

create function fh_fee_line() returns trigger language plpgsql as $$
declare st text;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.notice_id is not null then
    select status into st from fee_notice where id = old.notice_id;
    -- A cancelled notice lets its lines go, so that the replacing notice can take them.
    if st = 'issued' or (st = 'cancelled' and (tg_op = 'DELETE' or to_jsonb(new) - 'notice_id' is distinct from to_jsonb(old) - 'notice_id')) then
      raise exception 'line of an issued notice' using errcode = 'check_violation', constraint = 'notice_fixed';
    end if;
  end if;
  if tg_op <> 'DELETE' and new.notice_id is not null and (tg_op = 'INSERT' or new.notice_id is distinct from old.notice_id) then
    if (select status from fee_notice where id = new.notice_id) <> 'draft' then
      raise exception 'line of an issued notice' using errcode = 'check_violation', constraint = 'notice_fixed';
    end if;
    if new.grave_id <> (select grave_id from fee_notice where id = new.notice_id) then
      raise exception 'one notice, one grave' using errcode = 'check_violation', constraint = 'notice_one_grave';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger fee_line_fixed before insert or update or delete on fee_line for each row execute function fh_fee_line();

-- A tariff that a claim already used keeps its amounts.
create function fh_tariff_used() returns trigger language plpgsql as $$
begin
  if exists (select from fee_line where tariff_item_id = old.id) then
    raise exception 'tariff item is in use' using errcode = 'check_violation', constraint = 'tariff_in_use';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger tariff_item_used before update or delete on tariff_item for each row execute function fh_tariff_used();
```

### 1.4 `migrations/1003_friedhof_checks_import.sql`

```sql
create table marker (                                       -- the gravestone as far as safety and permits need it
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  grave_id uuid not null,
  description text not null check (length(description) between 2 and 300),
  height_cm smallint check (height_cm between 1 and 1000),
  permit_on date, permit_reference text check (length(permit_reference) <= 100),
  origin_proof text check (length(origin_proof) <= 300),    -- natural stone: proof of origin as received
  removed_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (grave_id, organization_id) references grave (id, organization_id),
  unique (id, organization_id)
);
create index marker_grave_idx on marker (grave_id);
create trigger zz_bump_updated_at before update on marker for each row execute function ov_bump_updated_at();

create table marker_check (                                 -- record of a stability check, only added to
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  marker_id uuid not null,
  checked_on date not null,
  tester text not null check (length(tester) between 2 and 120),
  method text not null check (length(method) between 2 and 200),
  result text not null check (result in ('ok', 'defect', 'danger')),
  finding text check (length(finding) <= 2000),
  action text check (length(action) <= 500),
  fix_until date,
  file_id uuid,
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  foreign key (marker_id, organization_id) references marker (id, organization_id),
  foreign key (file_id, organization_id) references file (id, organization_id),
  check (result = 'ok' or finding is not null), check (result <> 'danger' or action is not null)
);
create index marker_check_idx on marker_check (marker_id, checked_on desc);
create trigger marker_check_append_only before update or delete on marker_check for each row execute function fh_append_only();

create table import_row (                                   -- preview, thrown away 90 days after the commit
  id uuid primary key default uuidv7(),
  organization_id uuid not null references organization(id),
  run_id uuid not null references import_run(id) on delete cascade,
  row_no integer not null check (row_no > 0),
  raw jsonb not null,                                       -- without the columns the user or the bank-data check left out
  problems jsonb not null default '[]',                     -- [{level: 'error'|'warning', column, code, text}]
  skip boolean not null default false,
  grave_id uuid references grave(id) on delete set null,
  unique (run_id, row_no)
);

create table import_mapping (                               -- remembered by the header line
  organization_id uuid not null references organization(id),
  header_hash text not null check (header_hash ~ '^[0-9a-f]{64}$'),
  mapping jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, header_hash)
);
create trigger zz_bump_updated_at before update on import_mapping for each row execute function ov_bump_updated_at();
```

### 1.5 Named rules and their problems

`src/server/friedhof/refusals.ts` maps each constraint name to a problem type (underscore becomes hyphen), German and English text:

| Constraint | HTTP | Meaning for the user |
|---|---|---|
| `register_fixed` | 409 | An entry in the register stays; correct it with a reason |
| `place_occupied` | 409 | Someone rests there, or an old burial has no recorded position yet |
| `place_missing`, `grave_blocked` | 409 | No such place; grave is blocked |
| `right_before_rest` | 409 | The right of use must reach the end of the rest period |
| `right_history` | 500 | Programming error: right changed without event |
| `reservation_end` | 422 | A reservation has a reason and a last day |
| `usage_right_open`, `grave_number_key`, `burial_register_key` | 409 | Already exists |
| `burial_incomplete`, `burial_dates`, `burial_removal`, `statute_incomplete`, `statute_months_rest_end`, `future_day` | 422 | Field errors; `future_day`: a burial, step or closing is recorded when it has happened |
| `grave_permanent`, `grave_unclear`, `rest_running`, `right_running`, `announcement_missing`, `notice_period`, `waiting_period`, `nothing_to_clear`, `rules_open` | 409 | One reason why a grave cannot be cleared; `/clearing` lists all of them beforehand |
| `history_fixed`, `notice_fixed`, `tariff_in_use` | 409 | Proof, issued notice or used tariff stays |
| `notice_incomplete`, `notice_total`, `notice_private_price`, `notice_one_grave`, `fee_amount`, `file_friedhof_purpose` | 422 | Notice cannot be issued like this |

**Rules the database does not hold**, so the routes and their tests must: every person, tariff item type and correction user belongs to the
organisation; `religion` only while switched on and `infectious` only with a statute of `BY`; grave type and rest rule fit the burial kind;
the tariff in force on `arose_on` is used; `checklist` texts; templates adopted before output; new rights not in a closed cemetery or section;
a right is `waived` only when no rest period runs (409 `rest-running`), with frame `none` a person may confirm it (`restRunsOn: true`), because some
municipal statutes allow an early return and EKBO § 25 (2) does not. The rest period then still protects the grave.

### 1.6 Files and data protection wiring

- Files with purpose `plan`, `grave`, `letter`, `notice`, `check` are never served by `/files`; the chassis route stays on `document`.
  Images: type sniffed from the bytes, EXIF removed, as in `openbetreuung/src/server/betreuung/images.ts`.
- **Art. 15 export** (`ART15_TABLES`): `usage_right`, `usage_right_event`, `holder_info`, `burial` (as client, holder or undertaker: only the case, not
  other people's data), `grave_step`, `fee_notice` with lines and payments.
- **Anonymise is blocked** (`anonymiseBlockers`) by: an open right as holder or successor; a right closed less than `restrict_months` ago;
  a burial draft as client or holder; an issued notice unpaid or younger than `notice_keep_years`. Otherwise it removes `holder_info`, the snapshot
  (`{"erased": true}`) and PDF of old notices (the chassis sets `ov.scrub` only around the audit update; here it must be on for notices and steps too), `grave_step.text` of letters to the person, and `import_row.raw` of the organisation's finished runs.
  Replayed erasures run the same function.
- `import_row` of committed and undone runs is deleted after 90 days, previews after 14 (hourly housekeeping).
- **Errors in the log:** Postgres puts the refused row into `detail`, with names of the dead and of holders. `errorForLog` from openbetreuung's
  `http/problem.ts` keeps it out; L0 takes it over, also for jobs.
- The full export takes every new table by itself (all have `organization_id`); its memory limit is the one of the chassis.

## 2. API

All paths under `/api/v1`. Right = module and level. Marks: **P** person at the keyboard (no agent token, no API key), **S** fresh confirmation,
**H** hidden from agents (bytes), **A** an agent may write it, **I** idempotency key. Writes and their audit event share one transaction.
Conflicts use `updatedAt` as in the chassis. Lists page by cursor, 50 rows, at most 200. Problems: German and English.

**Organisation settings** (`src/server/routes/friedhof/settings.ts`, L0)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/friedhof/settings` | `getFriedhofSettings` | graves:read |  | → settings, `agentsEnabledAt` |
| PATCH `/friedhof/settings` | `patchFriedhofSettings` | settings:write | P | `regime, authority, restWord, religionEnabled, digestMail` → settings |
| PUT `/friedhof/agents` | `putFriedhofAgents` | admin | P S | `enabled, understood: true` → settings |

**Rules** (`src/server/routes/friedhof/statutes.ts`, L1)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/statute-presets` | `getStatutePresets` | graves:read |  | → the eleven Land presets and the two church frames with paragraph, URL, reading date |
| GET `/statutes` | `getStatutes` | graves:read |  | → list with `confirmedAt` |
| POST `/statutes` | `postStatutes` | settings:write | P I | `name, land, frame` → statute filled from preset and frame, every filled column in `sources`, unconfirmed |
| GET `/statutes/:id` | `getStatutesId` | graves:read |  | → statute, grave types, rest rules, `missing[]` |
| PATCH `/statutes/:id` | `patchStatutesId` | settings:write | P | any rule column → statute; resets `confirmedAt`, marks the column `own` |
| POST `/statutes/:id/confirm` | `postStatutesIdConfirm` | settings:write | P S | `minimumSource?` → statute (422 `statute-incomplete` names the empty columns, 422 `below-minimum` the values under the law of the Land while no source is named) |
| POST `/statutes/:id/grave-types` | `postStatutesIdGraveTypes` | settings:write | P I | grave type → type |
| PATCH `/grave-types/:id` | `patchGraveTypesId` | settings:write | P | grave type, `archived` → type |
| POST `/statutes/:id/rest-rules` | `postStatutesIdRestRules` | settings:write | P I | rest rule → rule |
| DELETE `/rest-rules/:id` | `deleteRestRulesId` | settings:write | P | 204; recorded burials keep their frozen years |

**Cemeteries** (`src/server/routes/friedhof/cemeteries.ts`, L1)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/cemeteries` | `getCemeteries` | graves:read |  | → list with number of graves per state |
| POST `/cemeteries` | `postCemeteries` | settings:write | P I | `name, address, statuteId, registerYearly, registerFirst` → cemetery; `assertCanAdd('cemetery')` |
| GET `/cemeteries/:id` | `getCemeteriesId` | graves:read |  | → cemetery with sections |
| PATCH `/cemeteries/:id` | `patchCemeteriesId` | settings:write | P | same fields, `closedOn`; statute and numbering only while no grave / no register number exists |
| POST `/cemeteries/:id/sections` | `postCemeteriesIdSections` | graves:write | P I | `name` → section |
| PATCH `/sections/:id` | `patchSectionsId` | graves:write | P | `name, closedOn` → section |
| PUT `/cemeteries/:id/plan` | `putCemeteriesIdPlan` | graves:write | P H | raw PDF, PNG or JPEG → file |
| GET `/cemeteries/:id/plan` | `getCemeteriesIdPlan` | graves:read | H | → bytes |

**Graves** (`src/server/routes/friedhof/graves.ts`, L1)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/graves` | `getGraves` | graves:read |  | `q, cemeteryId, sectionId, state, cursor` → graves with status, right end, rest end; `q` searches number, deceased and, with persons:read, holder |
| POST `/graves` | `postGraves` | graves:write | P I | `cemeteryId, number, typeId, places, sectionId, occupancyKnown` → grave |
| POST `/graves/cards` | `postGravesCards` | graves:write | P I | quick entry: `number, typeId, places, holderName, holderAddress, rightEndsOn` or `rightEndsText`, `burials[]` → grave with status |
| GET `/graves/:id` | `getGravesId` | graves:read |  | → grave, facts, status with reason, burials, holder (persons:read) |
| PATCH `/graves/:id` | `patchGravesId` | graves:write | P | number, type, places, section, block, reservation, `permanentRest`, `occupancyKnown`, note |
| DELETE `/graves/:id` | `deleteGravesId` | graves:write | P | 204; only without burial, right, step, claim and stone (409 `grave-in-use`) |

**Papers and photos of a grave** (`src/server/routes/friedhof/graveFiles.ts`, L1)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/graves/:id/files` | `getGravesIdFiles` | graves:read |  | → list, notices only with fees:read |
| POST `/graves/:id/files` | `postGravesIdFiles` | graves:write | P H | raw bytes, `?name&burialId&stepId` → file |
| GET `/graves/:id/files/:fileId` | `getGravesIdFilesFileId` | graves:read | H | → bytes; notices need fees:read |
| DELETE `/graves/:id/files/:fileId` | `deleteGravesIdFilesFileId` | graves:write | P | 204; purpose `grave` only |

**Burials** (`src/server/routes/friedhof/burials.ts`, L2)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/burials` | `getBurials` | graves:read |  | `cemeteryId, status, from, to, q, cursor` → list |
| POST `/burials` | `postBurials` | graves:write | A I | `cemeteryId`, any draft field → draft with the checklist of the statute |
| GET `/burials/:id` | `getBurialsId` | graves:read |  | → burial, corrections, `plan` (section 3.4) while it is a draft |
| PATCH `/burials/:id` | `patchBurialsId` | graves:write | A | draft fields; 409 `register-fixed` once registered |
| DELETE `/burials/:id` | `deleteBurialsId` | graves:write | P | 204, drafts only |
| POST `/burials/:id/register` | `postBurialsIdRegister` | graves:write | P | `expected` (hash of the plan), `occupancyConfirmed`, `withoutDecision` → burial, right, claims |
| POST `/burials/:id/correct` | `postBurialsIdCorrect` | graves:write | P | `reason, changes, openClaims?` (`keep`, `drop`) → burial with corrections; a changed rest end past the right's end is refused (`right-before-rest`); 422 `rest-needed` when kind, age or grave mean other years; 409 `grave-left-behind` with `left` when a right or claims stay at the old grave |
| POST `/burials/:id/move` | `postBurialsIdMove` | graves:write | P S | `removedOn, authority, reference, decidedOn` and `graveId, placeNo` or `destination` → old and new entry |
| PUT `/burials/:id/checklist` | `putBurialsIdChecklist` | graves:write | P | `items[{text, doneOn}]` → burial |
| GET `/burials/:id/confirmation.pdf` | `getBurialsIdConfirmationPdf` | graves:read | H | → one page: who was interred where and when |

**Registers** (`src/server/routes/friedhof/registers.ts`, L2)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/cemeteries/:id/register.pdf` | `getCemeteriesIdRegisterPdf` | graves:write | H | `from, to` → chronological register with corrections |
| GET `/cemeteries/:id/register.csv` | `getCemeteriesIdRegisterCsv` | graves:write | H | same content |
| GET `/cemeteries/:id/grave-directory.pdf` | `getCemeteriesIdGraveDirectoryPdf` | graves:write | H | → per grave: places, buried, right, holder, successor |
| GET `/cemeteries/:id/grave-directory.csv` | `getCemeteriesIdGraveDirectoryCsv` | graves:write | H | same content |

**Rights and holders** (`src/server/routes/friedhof/rights.ts`, L3)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/graves/:id/rights` | `getGravesIdRights` | graves:read |  | → rights with history; holder and successor only with persons:read |
| POST `/graves/:id/rights` | `postGravesIdRights` | graves:write | P I | `holderPersonId, startsOn` → right with first end, claim from the tariff |
| GET `/rights/:id/extension` | `getRightsIdExtension` | graves:read |  | `years` → calculation, fee, `expected` |
| POST `/rights/:id/extend` | `postRightsIdExtend` | graves:write | P I | `years, expected` → right, event, claim |
| POST `/rights/:id/transfer` | `postRightsIdTransfer` | graves:write | P | `personId, consentOn, reason` → right |
| PUT `/rights/:id/successor` | `putRightsIdSuccessor` | graves:write | P | `personId` or null, `agreedOn` → right |
| POST `/rights/:id/correct` | `postRightsIdCorrect` | graves:write | P | `reason, startsOn, endsOn, holderPersonId` → right |
| POST `/rights/:id/close` | `postRightsIdClose` | graves:write | P S | `closedOn, kind: waived, lapsed or vacated, reason, restRunsOn` → right |
| GET `/rights/:id/certificate.pdf` | `getRightsIdCertificatePdf` | persons:read | H | → certificate of the right, from the adopted template |
| PUT `/persons/:id/holder-info` | `putPersonsIdHolderInfo` | persons:write | P | `addressUnknownSince, diedOn, note` → holder info |

**Deadlines** (`src/server/routes/friedhof/deadlines.ts`, L3)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/deadlines` | `getDeadlines` | graves:read |  | `kind, cemeteryId, until` → computed list (section 3.6), fee kinds only with fees:read |

**End of a grave** (`src/server/routes/friedhof/steps.ts`, L3)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/graves/:id/steps` | `getGravesIdSteps` | graves:read |  | → steps with files |
| POST `/graves/:id/steps` | `postGravesIdSteps` | graves:write | P I | `kind` (not `cleared`), `doneOn, text, personId` → step with `aboutEnd` |
| POST `/graves/:id/letters` | `postGravesIdLetters` | graves:write | P I | `kind: right_ending, removal_request or public_notice`, `doneOn` → step with PDF |
| GET `/graves/:id/letters/preview.pdf` | `getGravesIdLettersPreviewPdf` | graves:read | H | `kind` → PDF marked "Entwurf" |
| GET `/graves/:id/clearing` | `getGravesIdClearing` | graves:read |  | → checks one by one, also an open burial draft for this grave (warning), earliest day, `expected` |
| POST `/graves/:id/clear` | `postGravesIdClear` | graves:write | P S | `doneOn, expected` → step; closes the right, marks the burials cleared |
| POST `/graves/:id/restrict` | `postGravesIdRestrict` | admin | P S | `{}` → grave; ended entries and rights readable by admins only |

**Tariffs** (`src/server/routes/friedhof/tariffs.ts`, L4)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/tariffs` | `getTariffs` | fees:read |  | → versions per statute |
| POST `/tariffs` | `postTariffs` | settings:write | P I | `statuteId, name, legalBasis, validFrom, copyOf` → tariff |
| GET `/tariffs/:id` | `getTariffsId` | fees:read |  | → tariff with items |
| PATCH `/tariffs/:id` | `patchTariffsId` | settings:write | P | `name, legalBasis`, `validFrom` while unused |
| POST `/tariffs/:id/recalculate` | `postTariffsIdRecalculate` | fees:write | P | → `changed, left`: open claims since its first day that were calculated with an older version |
| POST `/tariffs/:id/items` | `postTariffsIdItems` | settings:write | P I | item → item |
| PATCH `/tariff-items/:id` | `patchTariffItemsId` | settings:write | P | item (409 `tariff-in-use`) |
| DELETE `/tariff-items/:id` | `deleteTariffItemsId` | settings:write | P | 204 (409 `tariff-in-use`) |

**Claims, notices, payments** (`src/server/routes/friedhof/notices.ts`, L4)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/fee-lines` | `getFeeLines` | fees:read |  | `graveId, open` → claims with the last day to assess |
| POST `/fee-lines` | `postFeeLines` | fees:write | P I | `graveId, tariffItemId, aroseOn, places, months, burialId` → claim |
| POST `/fee-lines/:id/drop` | `postFeeLinesIdDrop` | fees:write | P | `reason` → claim |
| POST `/fee-lines/:id/recalculate` | `postFeeLinesIdRecalculate` | fees:write | P | → claim with the rate in force on the day it arose |
| GET `/fee-notices` | `getFeeNotices` | fees:read |  | `status, unpaid, graveId, cursor` → list with paid sum |
| POST `/fee-notices` | `postFeeNotices` | fees:write | A I | `graveId, debtorPersonId, lineIds[]` → draft |
| GET `/fee-notices/:id` | `getFeeNoticesId` | fees:read |  | → notice, lines with steps, payments, `missing[]` |
| PATCH `/fee-notices/:id` | `patchFeeNoticesId` | fees:write | A | draft: `debtorPersonId, lineIds[]`; a person also `overrides[{lineId, amountCents, reason}]` |
| DELETE `/fee-notices/:id` | `deleteFeeNoticesId` | fees:write | P | 204, drafts only; claims are open again |
| GET `/fee-notices/:id/preview.pdf` | `getFeeNoticesIdPreviewPdf` | fees:read | H | → PDF marked "Entwurf" |
| POST `/fee-notices/:id/issue` | `postFeeNoticesIdIssue` | fees:write | P | `expected, lateReason?` → notice of today with number and frozen PDF; 422 `assessment-late` without a reason once the last day to assess has passed |
| GET `/fee-notices/:id/notice.pdf` | `getFeeNoticesIdNoticePdf` | fees:read | H | → the frozen PDF |
| POST `/fee-notices/:id/post` | `postFeeNoticesIdPost` | fees:write | P | `postedOn, postedBy` → notice with "vierter Tag nach Aufgabe zur Post" |
| POST `/fee-notices/:id/cancel` | `postFeeNoticesIdCancel` | fees:write | P S | `reason, replace` → notice, with `replace` also the new draft |
| POST `/fee-notices/:id/payments` | `postFeeNoticesIdPayments` | fees:write | P I | `paidOn, cents, note` → notice |

**Texts** (`src/server/routes/friedhof/templates.ts`, L4)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/text-templates` | `getTextTemplates` | graves:read |  | → the seven texts, `adoptedAt`, placeholders |
| PUT `/text-templates/:key` | `putTextTemplatesKey` | settings:write | P | `body` → text, no longer adopted |
| POST `/text-templates/:key/adopt` | `postTextTemplatesKeyAdopt` | settings:write | P | `{}` → text |

**Import** (`src/server/routes/friedhof/imports.ts`, L5)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/imports` | `getImports` | graves:read |  | `cemeteryId` → runs |
| POST `/cemeteries/:id/imports` | `postCemeteriesIdImports` | graves:write | P H | raw CSV, XLSX or ODS, `?fileName&layout&sheet` → run, sheets, header, proposed mapping, dropped columns |
| GET `/imports/:id` | `getImportsId` | graves:read |  | → run with counts and problem groups |
| PUT `/imports/:id/mapping` | `putImportsIdMapping` | graves:write | P | `columns, typeMap, graveTypeDefault` → run, problems computed again |
| GET `/imports/:id/rows` | `getImportsIdRows` | graves:read |  | `level, cursor` → rows with problems and resulting status |
| PATCH `/imports/:id/rows/:rowNo` | `patchImportsIdRowsRowNo` | graves:write | P | `skip` or corrected cells → row |
| POST `/imports/:id/commit` | `postImportsIdCommit` | graves:write | P S | `expected` → run with counts |
| POST `/imports/:id/undo` | `postImportsIdUndo` | graves:write | P S | `{}` → run (409 `import-used` once a later record points at it) |

**Stones and stability checks** (`src/server/routes/friedhof/markers.ts`, L5)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| GET `/markers` | `getMarkers` | checks:read |  | `cemeteryId, due` → stones with last check, in walking order (section, number) |
| POST `/graves/:id/markers` | `postGravesIdMarkers` | checks:write | P I | `description, heightCm, permitOn, permitReference, originProof` → stone |
| PATCH `/markers/:id` | `patchMarkersId` | checks:write | P | same fields, `removedOn` → stone |
| GET `/markers/:id/checks` | `getMarkersIdChecks` | checks:read |  | → checks |
| POST `/markers/:id/photo` | `postMarkersIdPhoto` | checks:write | P H | raw JPEG, PNG or WebP → file |
| POST `/markers/:id/checks` | `postMarkersIdChecks` | checks:write | P I | `checkedOn, tester, method, result, finding, action, fixUntil, fileId` → check |
| GET `/marker-checks/:id/photo` | `getMarkerChecksIdPhoto` | checks:read | H | → bytes |
| GET `/cemeteries/:id/check-list.pdf` | `getCemeteriesIdCheckListPdf` | checks:read | H | → round list for paper |

Chassis routes changed: `GET /overview/counts` adds `deadlines` (due within 30 days or overdue, for graves:read) and `openClaims` (fees:read);
upload rule in `app.ts` for the four raw routes (`plan`, `files`, `imports`, `photo`), which are locked in the public demo as all uploads; `DEMO_LOCKED` adds
`friedhof/agents`; `IDEMPOTENT_ROUTES` gets every route marked I. `limits.ts`: `Countable` adds `cemetery`.

A holder's name and address appear only with `persons:read`, everywhere: grave, search, deadlines, letters, exports. Restricted entries
(`restricted_at`) appear without any name for everyone but admins.

## 3. Rules and engines

Pure functions in `src/shared/friedhof/`, used by server and web, dates as `YYYY-MM-DD` strings with `src/shared/dates.ts`.

### 3.1 Presets (`law.ts`)

Only values that were read, each with paragraph, URL and reading date 2026-12-28 from `legal.md` section 2 and 11. Empty = the operator enters it.

| Land | Wait, from | Latest day for coffin burial or cremation, from | Ashes, from cremation | Minimum rest coffin / urn / children |
|---|---|---|---|---|
| BB | 48 h, death (§ 22 (1) BbgBestG) | 10 days, established, binding (§ 19 (3)) | | 20 / 15 (§ 32 (1)) |
| NW | 24 h, death, coffin burials only (§ 13 (2) BestG NRW) | 10 days, binding (§ 13 (3)); the act names no starting point: preset `death`, the earlier one, and the note says so | 6 weeks, binding | |
| BY | 48 h, death (§ 18 BestV) | 8 days, established, without Sat, Sun, holidays, binding (§ 19 (1)) | 3 months, binding (§ 19 (4)) | |
| SN | 48 h, **established** (§ 19 (1) SächsBestG) | 8 days, established, without Sat, Sun, holidays, binding | 6 months, binding (§ 19 (2)) | 20 / 20 / under 2: 10 (§ 6 (2)) |
| NI | 48 h, death (§ 9 (1) BestattG) | 8 days, death, target (§ 9 (2)) | 1 month, target (§ 9 (2) sentence 4) | 20 / 20 (§ 14) |
| BW | | not prefilled; hint: 96 h only for bodies kept outside a mortuary (§ 37 (1) BestattG) | | 15 / 15 / under 2: 6, under 10: 10 (§ 6 (1)) |
| SL | 48 h, death (§ 29 BestattG) | 10 days, death, binding | 3 months, binding | 15 / 15 (§ 6 (2), (3)) |
| SH | 48 h, death (§ 16 (1) BestattG) | 9 days, death, target | 3 months, target (§ 16 (3)) | |
| ST | | 10 days, death, target (§ 17 (2) BestattG LSA) | 6 months, binding (§ 17 (4)) | 15 / 15 / under 10: 10 (§ 22 (2)) |
| TH | 48 h, death (§ 20 (1) ThürBestG) | 10 days, established, binding (§ 17 (3)) | 6 months, binding | 20 / 15 (§ 31 (1)) |
| RP | 48 h, death (§ 23 (1) BestG) | 14 days, established, binding | 6 months, binding | 15 / 5 (§ 6 (2)) |

BW, SL, SH, ST and TH were compared with the consolidated copies at aeternitas.de (as of 01.01.2024, 01.02.2024, 12.08.2026, 01.05.2026, 01.01.2025),
because the official portals did not answer; the preset names that copy as its source, and ST changed once more on 16.06.2026.
**An urn has no waiting time and no latest day for bodies**, only the ashes period from `cremated_on`; without that day the check is a warning.
Weekends are skipped; public holidays are not calculated, so the shown day can be too early, and the screen says so.

Frame **EKBO** ([act](https://friedhoefe.ekbo.de/fileadmin/sites/friedhoefe.ekbo.de/Kirchengesetz_vom_29.10.2016_mit_AEnderungen.pdf)): rest 20 years
for coffins and urns, `rest_end` (§ 24: exactly what the rest period needs), voluntary 1 to 10 full years, notice 6 months by sign or public notice, a
letter only on top (§ 25 (1), `announce_by = public_or_sign`), clearing 3 months after the end, successor 12 months, restriction 6 months (§ 11), fee arises
with the application (§ 46), assess 4 and collect 5 years (§ 47), and `months` as fee rounding
([model fee schedule 2017](https://friedhoefe.ekbo.de/fileadmin/sites/friedhoefe.ekbo.de/Mustergebuehrenordnung_-_2017.pdf), item 1.8: per full year,
the rest one twelfth per completed month). One place takes one coffin and up to two urns (§ 29). Frame **EKM**
([act](https://www.kirchenrecht-ekm.de/pdf/47243.pdf)): rest 20 (§ 21: as a rule), `rest_end`, notice 6 months, also `public_or_sign` (§ 25 (1)), successor 24 months, no clearing months found, assess 4 and collect 5 years (§ 47),
fee arises with the application (§ 46). The longer of Land and frame wins for the rest period; both sources are shown.

### 3.2 Clocks (`clocks.ts`)

```ts
restUntil(buriedOn, years, rule)         // same_day: addMonthsKeepDay(buriedOn, 12 * years); day_before: periodEnd(buriedOn, 12 * years)
periodEnd(first, months)                 // last day of a period beginning with the start of `first`: addMonthsKeepDay - 1 day, without the - 1 where the month is too short; same as fh_period_end
firstEnd(startsOn, years)                // periodEnd(startsOn, 12 * years)
clearableFrom(facts, statute)            // day after the later of periodEnd(over + 1 day, clearing_months) and announced_on + notice_months; null while not announced
latestDay(statute, burial)               // { day, kind, basis } or null when the needed time is unknown
forcedExtension(endsOn, restUntil, statute): null | { gap: { years, days }, months, newEnd, steps[] }
voluntaryExtension(endsOn, years, statute)   // whole years from the old end, also when applied for late
```

`forcedExtension`: null when `restUntil <= endsOn`. If the gap is **exactly one day**, `months = 0` and `newEnd = restUntil`: that day only comes
from the two ways of counting in D4 (right and rest both 25 years from the day of the burial) and must not cost a year. Otherwise, with `m` =
completed months in the gap and `y` = completed years, both counted with `periodEnd(endsOn + 1 day, …)`: `months` charges `m`; `half_year` charges `12 y`, or `12 (y + 1)` when more than six months
remain; `up` charges `12 (y + 1)` when anything remains. `rest_end` gives `newEnd = restUntil`; `full_years` gives `periodEnd(endsOn + 1 day, charged months)`, never earlier than `restUntil`. `steps` holds the sentences' values for screen and notice, not the sentences.

### 3.3 Fees (`fees.ts`)

`amount = round(cents * places * months / 12)`; `places = 1` for units `once` and `year`, `months = 12` for `once` and `place`. The forced extension
always counts all places of the grave. `proposeLines(plan, tariff)` picks items by purpose, grave type and burial kind; no match gives a line
"Tarif fehlt" without amount, never zero. Tariff = latest `valid_from <= arose_on`. `arose_on` = application or burial day by `fee_arises_on`.
Last day to assess: 31 December of the year of `arose_on` plus `assess_years`. No fees on a permanent grave.

### 3.4 Plan of a burial (`src/server/friedhof/plan.ts`)

`burialPlan(tx, burial)` returns: rest years with source, rest end, state of the place, extension or first right, claims, checks and a hash
`expected`. `POST /register` recomputes under lock on the grave; another hash is 409 `calculation-changed` with the new plan.

Checks, each `ok`, `warning`, `needs-decision` or `missing`: proof shown (kind, day, by whom; always required); waiting time; latest day; ashes
period; place occupied; old burials without position; occupancy not confirmed; grave type takes this kind; closed cemetery or section;
number of the registry office, place of birth or death, birth date (warnings: the registers of EKBO § 10 and BayBestV § 29 ask for them); another draft for the
same place (warning); holder: for a first right someone must be named (`missing`); holder other than the client and no `holder_consent_on` (warning); the deceased
has the holder's name (warning "Das Recht muss übergehen", asks for the new holder). `needs-decision` is satisfied by an entry in `exceptions` with authority, date and file number, or, for
time limits only, by `withoutDecision`. Rest rule: the most specific for grave type, kind and age that was in force on the burial day; none is `missing`.
The age needs birth and death date; if one is missing, the rule without age applies and a warning says so. The rest period starts on `first_buried_on` if the deceased
was interred elsewhere before; waiting time and latest day then do not apply.

Registration does in one transaction: burial (number by trigger), new right, or transfer to `holder_person_id` where it differs and then the extension, each
with its event, claims, audit. A first right starts on the burial day and ends on the later of `firstEnd` and the rest end. The notice draft is a separate, visible step.

A move (`/move`) sets removal data on the old entry through a correction and, inside the operator's cemeteries, creates a new entry with
`moved_from_id`, the same `rest_until` and its own number. The rest period never restarts.
The new entry copies what is known, gaps included: old and imported burials are moved too, and an unknown rest end stays unknown.

### 3.5 Status (`status.ts`)

`over` = later of rest end and right end; for a right closed since the last clearing its closing day; for grave types without a right the rest end
(`over_on` in `grave_facts`; `status.ts` calculates the same for the import preview, a test compares both). First match wins:

| State | When | Text |
|---|---|---|
| `blocked` | `blocked_reason` | gesperrt |
| `permanent` | `permanent_rest` | dauernde Ruhe |
| `unclear` | a rest end is unknown; or a type with right has burials but no right on record, neither open nor closed since the last clearing, or a right without end date; or nothing is recorded and `occupancy_known` is false | unklar, nicht frei |
| `gap` | open right ends more than one day before a rest period that still runs | Recht endet vor der Ruhezeit |
| `expired` | `over` < today and someone rests there or a right is open; adds "noch nicht angekündigt" or "räumbar ab" with the day | abgelaufen, nicht frei |
| `ending` | year of `over` is this or next year | endet JJJJ |
| `running` | otherwise, someone rests there or a right is open | läuft |
| `reserved` | `reserved_note` | vorgemerkt |
| `closed` | cemetery or section closed | geschlossen |
| `free` | nothing of the above | frei |

`occupancy_known = false` never blocks a state with dates, but it blocks `free` and the clearing. The list, map of colours and filters use these ten states only.

### 3.6 Deadlines (`src/server/friedhof/deadlines.ts`)

Computed on every read, no table, no dismiss button. Each has grave, kind, due day, reason, next action.

| Kind | Due | Disappears when |
|---|---|---|
| `gap` | now | right extended or corrected |
| `announce` | `over` minus `notice_months`, shown 60 days ahead | `announced_on` is set, that is, the kinds the statute asks for are recorded for the present end; the row names what is still missing; public notice proposed when the holder or the address is unknown |
| `clear` | `clearableFrom`, only once announced | cleared or extended |
| `unclear` | no date | dates and occupancy recorded |
| `address` | no date | address known again |
| `successor` | day of death plus `successor_months` | transferred or closed |
| `claim` | last day to assess, shown at once | on an issued notice or dropped |
| `payment` | `due_on`; also names 31 December of that year plus `collect_years` | paid sum reaches the total, or cancelled |
| `check` | 12 months after the last stability check, or now if none | check recorded |
| `defect` | `fix_until` | next check is `ok` |
| `letter` | the day the holder has to be written to (EKBO, EKM: a sign alone meets the statute, the frame also asks for a letter) | letter recorded for the present end |
| `refund` | the day a paid notice was cancelled or more was paid than it asks for | the money paid back is recorded as a payment with a minus sign |
| `restrict` | `restrict_months` after both clocks ended and the grave was cleared; EKBO: after both clocks ended | restricted by an admin |

Weekly mail: Monday from 07:00 in the organisation's time zone, to active accounts with `graves:write`, only if something is due within 30 days,
at most ten graves by number with kind and day, no names, brand frame, HTML and text, German or English. `digest_sent` prevents a second one.

### 3.7 Letters, notice, papers

`renderLetter` (DIN 5008 B) for letters, notice, certificate and confirmation; `src/server/pdf/table.ts` (from openbetreuung) for registers and lists.
Letters and notices need the adopted text (409 `text-not-adopted`). Shipped texts are own wording, start with "Beispiel" and are invalid until
adopted. Unknown address: the letter route offers `public_notice` instead.

A notice needs: sender and signatory, debtor with address, lines with kind and amount, legal basis from the tariff, due day, adopted `remedy` text
([AO § 157 (1)](https://www.gesetze-im-internet.de/ao_1977/__157.html)). `missing[]` names what lacks. Issue renders the PDF from the snapshot, stores
it and never renders it again. Number `2026/014`. After posting the app shows the fourth day as "vierter Tag nach Aufgabe zur Post" and calculates no
objection deadline.

### 3.8 Additions decided by the owner on 28.12.2026 (built by L6)

Decided while l1 to l5 were running, so they are not in the schema and tables above; where they differ, this section wins. L6 builds them after the
merge, in any lane's files. Letters to several graves at once stay out of version 1.

- **Schema:** `migrations/1004_friedhof_additions.sql`, nothing in 1000 to 1003 changes. `grave.reserved_until date` with the named rule
  `reservation_end`: `(reserved_note is null) = (reserved_until is null)`. `grave.former_numbers text[] not null default '{}'`.
- **Planned burial:** the grave list and the grave page carry `plannedBurial` (`{on}`, `on` may be null) when a draft names the grave; several drafts: the
  earliest day. The state stays one of the ten; `state=free` leaves these graves out. It shows no name.
- **Deadline kind `register`:** a draft with grave and `buried_on`, due on that day, next action opens the draft. Gone when registered, deleted or moved to
  a later day. A draft without a day has no due day and stays visible at the grave.
- **Deadline kind `reserved`:** due on `reserved_until`, next action "verlängern oder freigeben". The state stays `reserved` until a person decides.
  The reservation note may hold a name: it goes neither into the weekly mail nor into the deadline row.
- **Former numbers:** `PATCH /graves/:id` appends the old number when `number` changes, once. `q` searches them; hits and grave page show "früher A/12".
- **Print of one grave:** optional `graveId` on `GET /cemeteries/:id/grave-directory.pdf`, a grave of another cemetery is 404. Same rights as the directory.
- **Weekly mail:** the settings show the latest `digest_sent.sent_at` of the organisation. It is the last mail, not the last run: the text says "verschickt".
- **Import preview:** a warning for an equal name with another address, within the file and against stored persons. Never merged. Against stored
  persons only with persons:read.
- **Roles:** one sentence per built-in role below the select field of the invitation, German and English, true to the seeded permissions.

## 4. Import (L5)

1. **Read:** CSV (UTF-8 or Windows-1252, separator guessed), XLSX, ODS; limits 10 MB, 20,000 rows, zip-bomb guard as in
   `openbetreuung/src/server/betreuung/import/`. The user picks the sheet: `readXlsx` of the chassis reads only the first, so the
   reader is taken from openbetreuung and gets a `sheet` parameter. The file itself is not stored.
2. **Drop:** columns whose header or content is a bank account are left out before anything is stored; the preview says so.
3. **Map:** layout `graves` (one row per grave, repeated burial columns) or `burials` (one row per burial, graves are created). Header guess
   for the samples in `tests/friedhof/samples/`; the mapping is remembered by header line.
4. **Dates:** `dd.mm.yyyy` and Excel dates. Only a year, "?", an impossible day or the filler 1900-01-01 is kept as text, the date stays empty.
   Nothing is guessed. A two-digit year is an error.
5. **Empty grave:** only a row without burial whose status or remark cell is exactly "frei", "leer" or "unbelegt" sets `occupancy_known`.
6. **Grave with a rest end but no name:** one entry with the name "(nicht übernommen)".
7. **Persons:** a holder is matched only by equal name and address, otherwise created.
8. **Preview:** every row with problems and the status it will get. Errors must be skipped or fixed; warnings go through.
9. **Commit** in one transaction (`origin = import`, old number in `legacy_no`, right event `taken_over`). **Undo** as long as no later
   record points at a row of the run; persons created by it and not used elsewhere are removed.

No worker job: 20,000 rows in one transaction, measured in L5; above 30 seconds the lane reports it in its hand-off.

## 5. Agents (MCP)

- **Switch:** `friedhof_settings.agents_enabled_at`, off for every new organisation, on in the demo. Off: every route that reaches domain data or
  persons answers agent tokens and API keys with 403 `agents-disabled`, through one hook before every route (`agentGate.ts`, taken from openbetreuung).
  The admin sees in plain words which data an agent gets and that it reaches the agent's provider.
- **Allowed writes** (`AGENT_WRITES`): `postBurials`, `patchBurialsId`, `postFeeNotices`, `patchFeeNoticesId`. The result is a draft with
  `via_agent` and a label in the app. An agent cannot override an amount.
- **Everything else needs the person** (403 `person-required`): register, correct, move, grant, extend, transfer, close, clear, restrict, issue, post,
  cancel, payments, imports, statutes, tariffs, texts, checks, the switch itself.
- **Never a tool:** routes marked H. `religion` and `infectious` are never in an answer to an agent, whatever the role.
- Text from imports, notes and remarks is data, not instruction; `agents.mcp.productGuide` says so and gives the order: deadlines, grave, plan, draft.
- More than 60 operations: the server shows the three meta tools of the chassis.

Plugin (L6) with three skills: `fristen-pruefen` (what needs a person this week), `beisetzung-vorbereiten` (draft and plan),
`bescheid-entwerfen` (draft from open claims).

## 6. Start, demo, language, navigation

- **Setup** (after the chassis steps): Land and frame, regime, confirm the statute, first cemetery, then "Liste einlesen" or "Karte abschreiben".
- **Navigation:** top Übersicht, Aufgaben; main "Friedhof": Gräber, Beisetzungen, Fristen, Bescheide, Standsicherheit, Personen, Kommunikation,
  Dokumente; foot Einstellungen. Rails and breakpoints from `DESIGN.md`. Phone bar: Übersicht, Gräber, Fristen, Mehr; for `ground`: Gräber, Standsicherheit, Mehr.
- **Overview:** "Jetzt dran" with the most urgent graves (order: `gap`, overdue, by day), then all graves on one time line.
- **Demo:** invented parish in "Beispielhausen" with Brandenburg and EKBO values, dates relative to the day of the reset, so that all ten states
  occur; the eight graves of the sample file, an import preview, the urn draft of section 8, one issued notice, one check with a defect. Postal code 00000.
- **Languages:** German and English complete; citizen papers German only. English glossary: Ruhezeit = rest period, Nutzungsrecht = right of use,
  Bescheid = fee notice, Räumung = clearing.
- **Words never used** in app, landing page and mails: rechtssicher, DSGVO-konform, amtlich, zertifiziert, standsicher as a promise, "Grab kaufen".
  Product name only in `src/shared/brand.ts`, `package.json`, `plugins/`, landing page: it will probably change.

## 7. Lanes

L0 runs alone first, l1 to l5 in parallel in their own worktrees, L6 alone at the end.

| Lane | Owns (nobody else edits these) | Web routes under /app |
|---|---|---|
| **l1 Rules, cemeteries, graves** | `src/server/routes/friedhof/{statutes,cemeteries,graves,graveFiles}.ts`, `src/server/friedhof/search.ts`, `src/shared/friedhof/{law,graves}.ts`, `src/web/pages/friedhof/{rules,cemeteries,graves}/**`, `src/web/lang/catalog/friedhof/graves.ts`, `src/server/lang/catalog/friedhof/graves.ts`, `tests/friedhof/graves/**`, `e2e/30-graves.spec.ts` | `/graeber`, `/graeber/neu`, `/graeber/:id`, `/friedhoefe`, `/einstellungen/satzung` |
| **l2 Burials and registers** | `src/server/routes/friedhof/{burials,registers}.ts`, `src/server/pdf/friedhof/{register,confirmation}.ts`, `src/shared/friedhof/burials.ts`, `src/web/pages/friedhof/{burials,registers}/**`, `src/web/lang/catalog/friedhof/burials.ts`, `src/server/lang/catalog/friedhof/burials.ts`, `tests/friedhof/burials/**`, `e2e/31-burial.spec.ts` | `/beisetzungen`, `/beisetzungen/:id`, `/register` |
| **l3 Rights, deadlines, clearing** | `src/server/routes/friedhof/{rights,deadlines,steps}.ts`, `src/server/friedhof/{deadlines,digest}.ts`, `src/server/pdf/friedhof/letters.ts`, `src/shared/friedhof/{rights,deadlines}.ts`, `src/web/pages/friedhof/{rights,deadlines}/**`, `src/web/lang/catalog/friedhof/rights.ts`, `src/server/lang/catalog/friedhof/rights.ts`, `tests/friedhof/rights/**`, `e2e/32-deadlines.spec.ts` | `/fristen`, `/graeber/:id/recht`, `/graeber/:id/raeumung` |
| **l4 Tariffs, notices, texts** | `src/server/routes/friedhof/{tariffs,notices,templates}.ts`, `src/server/pdf/friedhof/notice.ts`, `src/shared/friedhof/{notices,texts}.ts`, `src/web/pages/friedhof/{tariffs,notices,texts}/**`, `src/web/lang/catalog/friedhof/fees.ts`, `src/server/lang/catalog/friedhof/fees.ts`, `tests/friedhof/fees/**`, `e2e/33-notice.spec.ts` | `/bescheide`, `/bescheide/:id`, `/einstellungen/gebuehren`, `/einstellungen/texte` |
| **l5 Import and stability checks** | `src/server/routes/friedhof/{imports,markers}.ts`, `src/server/friedhof/import/**`, `src/server/pdf/friedhof/checkList.ts`, `src/shared/friedhof/{imports,markers}.ts`, `src/web/pages/friedhof/{import,markers}/**`, `src/web/lang/catalog/friedhof/import.ts`, `src/server/lang/catalog/friedhof/import.ts`, `tests/friedhof/{import,samples}/**`, `e2e/{34-import,35-checks}.spec.ts` | `/einlesen`, `/einlesen/:id`, `/standsicherheit` |

A script expanded all owned paths and compared them pairwise: no overlap. L0 repeats this in its last task.

**L0 Foundation** owns everything else during its run, chassis files included. Checked against the code: the chassis has no `AGENT_WRITES`, `PRODUCT_TAGS`,
`agentGate.ts`, `images.ts`, `pdf/table.ts`, `acceptRawBytes`, `laneTexts` or `errorForLog`; they come from `openbetreuung` and are adapted (its `agentGate`
asks `guardianship`, its `import/sheet.ts` is written for bank files). Besides the files below, that app had to change `src/shared/{auth,xlsx,privacy}.ts`
(`OverviewCounts`, sections), `src/server/lang/index.ts`, `src/server/lang/catalog/{problems,server}.ts`, `src/web/lang/index.ts`, `src/web/lang/catalog/shell.ts`,
`src/server/http/{problem,upload}.ts`, `src/server/jobs/worker.ts`, `src/server/routes/persons.ts`, `src/web/pages/Overview.tsx`,
`src/web/pages/settings/SettingsLayout.tsx`, `src/server/mail/html.ts` (colours, fonts, the two-bar block) and 25 chassis test files. L0 plans for the same ones.
Webhook topics stay as they are: grave data goes out through no webhook in version 1.

The files L0 fills: migrations, `src/server/db.ts`, `policy.ts`, `src/shared/access.ts`, `app.ts`, `index.ts`, `limits.ts`,
`http/idempotency.ts`, `agents/mcp.ts`, `gdpr/**`, `routes/{privacy,access,system,organization}.ts`, `routes/friedhof/{index,settings}.ts`, `src/server/pdf/table.ts`,
`src/server/friedhof/{access,agentGate,refusals,facts,plan,rightsWrite,files}.ts`, `src/shared/friedhof/{clocks,fees,status,common}.ts`, `App.tsx`, `nav.ts`, `waiting.ts`,
`Shell.tsx`, `src/web/pages/friedhof/shared/**` (time line, status label, calculation), brand, tokens, base styles, CI, every chassis test the new roles and
navigation break, `tests/friedhof/{fixtures,foundation.test,clocks.test,status.test,plan.test}.ts`. It creates **every file and one `index.tsx` per web folder of the
table** as a stub: routes answer 501 `not-built` with final schemas, functions have final signatures, pages show their title. A lane fills its own files and registers nothing.
`tests/english-server.test.ts` demands an English text for every German problem in the sources: each lane writes the pairs into the `problems` list of its own
`src/server/lang/catalog/friedhof/<lane>.ts`, which L0 spreads into `PROBLEM_TEXTS` (pattern: `laneTexts` in openbetreuung).

**L6 Integration** owns `src/landing/**`, `plugins/**`, `.claude-plugin/**`, `src/server/demo/**`, `README.md`, `docs/**`, `src/server/lang/catalog/agents.ts`,
`e2e/{20-a11y,60-demo-start,61-landing-lang,80-landing}.spec.ts`, `tests/{demo,landing,plugin}.test.ts`, `tests/friedhof/acceptance.test.ts`, `e2e/39-whole-job.spec.ts`, and applies the
`HANDOFF-*.md` files. The landing page shows the hosted offer only when `HOSTED_SIGNUP_URL` is set, and names Catholic parishes as "auf Anfrage".

**Read-only for l1 to l5:** all files of L0 and L6 and the chassis. A needed change goes to `HANDOFF-<lane>.md`.

**Calls between lanes** only through signatures fixed by L0: `burialPlan`, `writeRight` (right and event together), `factsOf`, `storeFile` (all built by L0);
`deadlinesOf` (l3) returns an empty list until built. The grave page (l1) shows parts of other lanes as components with props fixed by L0: `BurialsPart` (l2),
`RightPart` and `StepsPart` (l3), `ClaimsPart` (l4), `MarkersPart` (l5). Lane tests write rows through `tests/friedhof/fixtures.ts`, never through routes of another lane.

## 8. Tests

**Worked example, by hand.** Statute: coffin 25, urn 20 years, `same_day`, `half_year`, `full_years`, notice 6 months, `public_or_sign`, clearing 3 months. Import
`excel-grab-pro-zeile.csv`, today 28 December 2026:

| Grave | Right until | Rest until | State | Deadline |
|---|---|---|---|---|
| A/01/01 | 14.05.2031 | 15.05.2026 | running | |
| A/01/02 | 28.02.2027 | 20.06.2032 | gap | now |
| A/01/03 | 30.06.2027 | 02.07.2022 | ending 2027 | announce by 30.12.2026 |
| A/01/04 | none | 11.04.2027 | ending 2027 | announce, overdue since 11.10.2026 |
| B/02/01 | 30.09.2026 | 01.10.2024 | expired | announce, overdue since 30.03.2026; public notice, address unknown |
| B/02/03 | unknown | unknown | unclear | |
| B/02/04 | none | 03.08.2030 | running | |
| C/01/01 | none | none | free | |

An urn is buried in A/01/01 on 10.03.2026, 30.00 euros per place and year (invented fee), two places:

1. Rest: 10.03.2026 + 20 years = 10.03.2046. Right: 14.05.2031. So the right is too short.
2. Gap: 14.05.2031 + 14 years = 14.05.2045; from there to 10.03.2046 are 17 (May) + 30 + 31 + 31 + 30 + 31 + 30 + 31 + 31 + 28 + 10 = 300 days.
3. `half_year`: 14.05.2045 + 6 months = 14.11.2045, earlier than 10.03.2046, so 15 years. 15 × 2 × 30.00 = **900.00 euros**, new end 14.05.2046.
4. `months` with `rest_end` (EKBO): 14 years and 9 completed months (until 14.02.2046) = 177 months. 177 / 12 × 2 × 30.00 = **885.00 euros**, new end 10.03.2046.
5. B/02/01: the waiting period runs from 01.10.2026 to 31.12.2026, so 01.01.2027 is the first day after it. Nothing is announced yet. A public notice on
   28.12.2026 opens the clearing after 28.06.2027, so the first possible day is **29.06.2027**. A letter alone changes nothing.
6. Claim arose 2026, assess until 31.12.2030. Posted 28.12.2026: fourth day 01.01.2027.

More cases for `clocks.test.ts`: gap of one day costs nothing; exactly ten years stay ten; 14 years and 79 days with `half_year` = 14 years but the right
ends on the rest end; burial on 29.02.2028 + 25 years = 28.02.2053, also as `day_before` and as a right from that day; a right ending 28.02.2031 plus one year ends
29.02.2032; a right ending 30.08.2026 with 3 months waiting is clearable from 01.12.2026.

- **Foundation:** each named rule of 1.5 is provoked once. The review ran the present wording on PostgreSQL 18.6: load after the chassis migrations, the worked
  example through the tables, all reasons of the clearing rule, moves, unusual burials, a burial order and both registers as queries, and two connections at once
  (same place: one refused; rolled-back entry: no gap in the numbers; two notices: two numbers). `burial_register_key` fires only with triggers off, it is a net.
  Every other named rule was provoked once more after the change, and the undo of an import and an erasure under `ov.scrub` went through.
- **Dangerous paths:** unclear never `free` (property test over random facts); two people register in the same place at once; two notices issued at once get
  two numbers; a changed tariff between plan and register gives `calculation-changed`; clearing on the last protected day refused, one day after a letter refused, with an announcement from before an extension refused; undo after a later burial refused.
- **Rights:** the attack suite of the chassis covers all new routes for each role, foreign organisation, agent off, agent on. `ground` never sees a holder.
- **Import:** the four samples give `erwartung.csv`; the FriedaWeb sample needs the sheet choice.
- **Papers:** text of each PDF checked, no product name, no "Du", total equals lines.
- **UI:** one e2e per lane at 390 and 1280 px, axe on every page in both themes, `e2e/39-whole-job.spec.ts` walks import, three urgent graves, urn burial, notice.

## Risks / Trade-offs

- **A wrong date clears a grave too early.** Unclear beats free, clearing checks in the database, a person confirms.
- **One announcement rule per statute.** The EKM model statute asks for sign and public notice on Reihengräber and for one of them elsewhere; the operator
  has to choose the stricter one for all.
- **EKBO § 22 (4): a right arises only when its fee is paid.** The app grants it at registration and shows the open claim; it does not hold the right back.
  § 24 (4) (no claim to an extension after 40 years) is a hint on the extension screen, not a rule.
- **Prototypes are older than the rules in two places:** they offer a letter as the next step for A/01/03 (under `public_or_sign` sign or public notice come first),
  and the clearing dialog for B/02/01 stands before any announcement. `DESIGN.md` draws six states; `blocked`, `reserved`, `closed` and `permanent` need icon and word in L0.
- **Statutes differ more than these settings.** Five real statutes should be entered before the launch; not done yet.
- **Rounding `half_year` and `full_years` are read from one model fee statute** (Nordkirche, `product.md`); an operator must confirm theirs.
- **Presets age.** Each shows its reading date; nothing updates them by itself.
- **Grave directory and full export are built in memory** (chassis limit); fine for some ten thousand graves, not measured.
- **No encryption of files at rest** beyond the chassis; the operator's disk and backup protection counts. Same as other chassis apps.
- **Agent reads include names of relatives** once switched on. The switch says so.

## Migration Plan

New app, no data. `1000` updates roles seeded by the chassis. Rollback = restore the backup.

## Open Questions

1. Product name: "openFriedhof" belongs to another open-source project with the .de domain. Decide before anything is public.
2. Hosted for Catholic parishes: only with a signed contract, therefore "auf Anfrage" for now.
3. `withoutDecision` (D10): is it right to let the register record a late burial without an authority's decision? Assumed yes, visibly marked.
4. `notice_keep_years` has no source; the operator must enter it.
5. Real export files of PC-FRIEDHOF, HADES and efi21 are missing; import is built on invented samples.

## Reviews of 28.12.2026

`migrations/1005_friedhof_review.sql` holds what the law and the security review changed in the database; 1000 to 1004 stay as they are.

- **Protection:** an open right with an end protects the grave whatever its type says; the type cannot change between with and without right while one is open.
- **Announcement:** counts for the end it named, one day of tolerance for the two ways of counting. A letter to an address marked unknown since, or to
  someone already dead, does not count (`holder_info.reachable_since`).
- **Claims:** `amount_cents` is null when the schedule has no item. Such a claim is open, stands in the deadlines and never goes on a notice.
  A schedule entered late marks older open claims (`tariffChanged`), and a person recalculates them.
- **Notice:** always of today. After the last day to assess it needs a reason, kept in `fee_notice.late_reason`.
- **Statute:** `belowMinimumOf` compares waiting time and rest periods with the start values of the Land and the frame. `statute.minimum_source` keeps what the person named.
- **Restriction:** up to the last day of a restricted entry, steps, files, notices and import rows show no names (`sealedUntil`).
- **Erasure:** reasons at the rights of the person, reasons in the log about them, and lists still being read that name them go too. Reservations are free text
  that may mean someone else, so `GET /persons/:id/privacy` returns `hints` and a person decides.
- **Demo:** the shared accounts cannot set up a factor or sign others out, and wrong passwords there never lock the account; the limit per address stays.
