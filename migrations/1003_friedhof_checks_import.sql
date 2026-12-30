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
