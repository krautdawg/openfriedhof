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
