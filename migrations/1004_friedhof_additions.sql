-- Additions of 28.12.2026 (openspec/changes/openfriedhof-core/design.md §3.8). Nothing in 1000 to 1003 changes.
alter table grave add column reserved_until date;
-- A reservation always has a last day; on that day a person extends or releases it.
alter table grave add constraint reservation_end check ((reserved_note is null) = (reserved_until is null));
alter table grave add column former_numbers text[] not null default '{}';

-- Foreign keys without an index: every deleted row searched the whole table, taking back 20,000 rows took minutes (tests/friedhof/import/large.test.ts).
create index import_row_grave_idx on import_row (grave_id) where grave_id is not null;
create index usage_right_grave_idx on usage_right (grave_id);
create index usage_right_event_burial_idx on usage_right_event (burial_id) where burial_id is not null;
create index usage_right_event_old_holder_idx on usage_right_event (old_holder_id) where old_holder_id is not null;
create index usage_right_event_new_holder_idx on usage_right_event (new_holder_id) where new_holder_id is not null;
create index burial_client_idx on burial (client_person_id) where client_person_id is not null;
create index burial_undertaker_idx on burial (undertaker_person_id) where undertaker_person_id is not null;
create index burial_holder_idx on burial (holder_person_id) where holder_person_id is not null;
