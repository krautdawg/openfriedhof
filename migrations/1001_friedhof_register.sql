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
