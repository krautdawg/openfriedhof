-- Findings of the law and security reviews of 28.12.2026. Nothing in 1000 to 1004 changes.

-- ---- Protection, announcement, clearing

-- A letter that came back told nobody anything, also not after someone found the new address.
alter table holder_info add column reachable_since date;
create function fh_reachable_again() returns trigger language plpgsql as $$
begin
  if old.address_unknown_since is not null and new.address_unknown_since is null then new.reachable_since := fh_today(new.organization_id); end if;
  return new;
end $$;
create trigger holder_info_reachable before update on holder_info for each row execute function fh_reachable_again();

-- Changes to the view of 1001: an open right with an end protects the grave whatever its type says now; an announcement
-- counts only for the end it named (one day apart is the other way of counting); a letter counts only if it can have arrived.
create or replace view grave_facts as
select g.id as grave_id, g.organization_id, g.cemetery_id, g.statute_id, t.has_right, g.permanent_rest, g.blocked_reason, g.reserved_note, g.occupancy_known,
  coalesce(x.closed_on, c.closed_on) as closed_on,
  coalesce(b.resting, 0)::integer as resting, b.rest_until, coalesce(b.rest_unknown, false) as rest_unknown,
  r.id as right_id, r.starts_on, r.ends_on, r.holder_person_id, r.successor_person_id, h.address_unknown_since, h.died_on as holder_died_on,
  l.closed_on as last_right_closed_on, l.closed_reason as last_right_closed_reason, o.over_on, a.announced_on,
  a.announced_kinds, r.restricted_at is not null as right_restricted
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
cross join lateral (select greatest(b.rest_until, case when r.id is null then l.closed_on else r.ends_on end) as over_on) o
left join lateral (
  select case s.announce_by
      when 'any' then least(letter, sign, public)
      when 'public_or_sign' then least(sign, public)
      when 'public_and_sign' then case when num_nulls(sign, public) = 0 then greatest(sign, public) end
      when 'letter_and_sign' then case when sign is not null then greatest(sign, least(letter, public)) end   -- a public notice stands in for a letter that cannot be sent
    end as announced_on,
    array_remove(array[case when letter is not null then 'letter' end, case when sign is not null then 'sign' end, case when public is not null then 'public_notice' end], null) as announced_kinds
  from (select min(e.done_on) filter (where e.kind = 'letter' and (i.person_id is null
        or (i.address_unknown_since is null and e.done_on >= coalesce(i.reachable_since, '-infinity') and e.done_on < coalesce(i.died_on, 'infinity')))) as letter,
      min(e.done_on) filter (where e.kind = 'sign') as sign, min(e.done_on) filter (where e.kind = 'public_notice') as public
    from grave_step e left join holder_info i on i.person_id = e.person_id
    where e.grave_id = g.id and e.done_on > coalesce(k.cleared_on, '-infinity') and abs(e.about_end - o.over_on) <= 1) z) a on true;

-- As in 1001, and a blocked grave stays as it is until someone lifts the block.
create or replace function fh_grave_step() returns trigger language plpgsql as $$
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
    when f.blocked_reason is not null then 'grave_blocked'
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

-- With an open right a grave does not change between types with and without a right of use: the right would vanish from sight.
create function fh_grave_type_right() returns trigger language plpgsql as $$
begin
  if (select has_right from grave_type where id = old.grave_type_id) <> (select has_right from grave_type where id = new.grave_type_id)
    and exists (select from usage_right where grave_id = new.id and closed_on is null) then
    raise exception 'an open right belongs to the grave type' using errcode = 'check_violation', constraint = 'grave_type_right_open';
  end if;
  return new;
end $$;
create trigger grave_type_right before update of grave_type_id on grave for each row execute function fh_grave_type_right();

-- A fee nobody could calculate, because the tariff has no item for it, is still a claim: it waits without an amount until
-- someone adds the item and has it calculated, or drops it. It never gets onto a notice like that.
alter table fee_line alter column tariff_item_id drop not null, alter column unit_cents drop not null, alter column amount_cents drop not null,
  add column purpose text check (purpose in ('grant', 'extension', 'burial')),
  add constraint fee_unpriced check (num_nulls(tariff_item_id, unit_cents, amount_cents) = 0
    or (num_nulls(tariff_item_id, unit_cents, amount_cents) = 3 and purpose is not null and notice_id is null));

-- Why a notice was issued although the statute no longer allows to assess one of its claims.
alter table fee_notice add column late_reason text check (length(late_reason) between 3 and 500);

-- The source a statute names for a rest period or waiting time below the minimum of the act.
alter table statute add column minimum_source text check (length(minimum_source) between 3 and 300);
