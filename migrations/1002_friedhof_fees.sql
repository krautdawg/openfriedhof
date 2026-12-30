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
