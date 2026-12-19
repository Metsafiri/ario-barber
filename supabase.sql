-- Ario Barber database. Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- Safe to run again: it keeps existing bookings.
--
-- Nobody writes to the tables directly. Every change goes through the functions below,
-- which check who is asking and refuse two bookings for the same time.

-- ---------- tables ----------

-- Keep id, minutes and vip the same as SERVICES in config.js.
create table if not exists public.services (
  id      text primary key,
  minutes int not null check (minutes between 30 and 720 and minutes % 30 = 0),
  vip     boolean not null default false
);
insert into public.services (id, minutes, vip) values
  ('vip',    120, true),
  ('groom',  180, true),
  ('home',   120, false),
  ('full',    90, false),
  ('facial',  60, false),
  ('hair',    60, false),
  ('style',   30, false),
  ('kids',    30, false)
on conflict (id) do update set minutes = excluded.minutes, vip = excluded.vip;

-- Who may use the barber panel (see README.md for adding yourself).
create table if not exists public.barbers (
  user_id uuid primary key references auth.users on delete cascade
);

create table if not exists public.bookings (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users on delete set null,
  name        text not null check (char_length(name) between 2 and 80),
  phone       text not null, -- checked below
  service     text not null,
  minutes     int  not null,
  vip         boolean not null,
  date        date not null,
  time        time not null,
  orig_date   date not null,
  orig_time   time not null,
  address     text not null default '' check (char_length(address) <= 500),
  addr_note   text not null default '' check (char_length(addr_note) <= 200),
  drinks      text[] not null default '{}' check (cardinality(drinks) <= 20),
  drink_other text not null default '' check (char_length(drink_other) <= 200),
  note        text not null default '' check (char_length(note) <= 1000),
  status      text not null default 'pending'
              check (status in ('pending','approved','moved','rejected','cancelled','done')),
  barber_note text not null default '',
  created_at  timestamptz not null default now()
);
-- Bookings the barber adds for customers who phone or walk in: no account, and the phone may be empty.
alter table public.bookings add column if not exists by_barber boolean not null default false;
alter table public.bookings drop constraint if exists bookings_phone_check;
alter table public.bookings add constraint bookings_phone_check
  check (phone ~ '^\+?[0-9]{10,14}$' or (by_barber and phone = ''));
create index if not exists bookings_user on public.bookings (user_id, created_at);
create index if not exists bookings_date on public.bookings (date);

-- One row per half hour a booking occupies. Holds no personal details, so customers may read it.
-- The primary key is the double-booking guard: a half hour fits one normal booking, plus at most
-- one VIP request waiting for the barber to move the normal one.
create table if not exists public.claims (
  slot       text not null,
  vip        boolean not null,
  date       date not null,
  booking_id uuid not null references public.bookings on delete cascade,
  confirmed  boolean not null default false,
  primary key (slot, vip)
);
-- Two confirmed bookings can never share a half hour, VIP or not.
create unique index if not exists claims_one_confirmed on public.claims (slot) where confirmed;
create index if not exists claims_booking on public.claims (booking_id);
create index if not exists claims_date on public.claims (date);

-- Half hours the barber closed.
create table if not exists public.blocks (
  slot text primary key check (slot ~ '^\d{4}-\d{2}-\d{2}_\d{4}$'),
  date date not null
);
create index if not exists blocks_date on public.blocks (date);

-- ---------- who can read what ----------

create or replace function public.is_barber() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.barbers where user_id = auth.uid());
$$;

alter table public.services enable row level security;
alter table public.barbers  enable row level security;
alter table public.bookings enable row level security;
alter table public.claims   enable row level security;
alter table public.blocks   enable row level security;

revoke all on public.services, public.barbers, public.bookings, public.claims, public.blocks
  from public, anon, authenticated;
grant select on public.bookings, public.claims, public.blocks to authenticated;

drop policy if exists "own bookings or barber" on public.bookings;
create policy "own bookings or barber" on public.bookings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_barber()));
drop policy if exists "signed in" on public.claims;
create policy "signed in" on public.claims for select to authenticated using (true);
drop policy if exists "signed in" on public.blocks;
create policy "signed in" on public.blocks for select to authenticated using (true);

-- ---------- internal helpers (not callable from the apps) ----------

-- Changes to the calendar wait for each other, so every check sees the latest bookings.
create or replace function public.ario_lock() returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(727466);
$$;

create or replace function public.ario_slots(p_date date, p_time time, p_minutes int) returns setof text
language sql stable set search_path = '' as $$
  select to_char(p_date + p_time + i * interval '30 minutes', 'YYYY-MM-DD_HH24MI')
  from generate_series(0, p_minutes / 30 - 1) i;
$$;

create or replace function public.ario_check_time(p_date date, p_time time, p_minutes int) returns void
language plpgsql stable set search_path = '' as $$
begin
  -- one day of slack each way, so phones in other time zones are not refused
  if p_date is null or p_time is null
     or p_date not between current_date - 1 and current_date + 8
     or extract(epoch from p_time)::int % 1800 <> 0
     or extract(epoch from p_time)::int / 60 + p_minutes > 1440 then
    raise exception 'bad_time';
  end if;
end $$;

-- Put a booking at a time as a confirmed one. Any clash raises slot_taken and undoes everything.
create or replace function public.ario_confirm(
  p_id uuid, p_date date, p_time time, p_status text, p_note text, p_must_be_free boolean
) returns void
language plpgsql set search_path = '' as $$
declare b public.bookings;
begin
  select * into strict b from public.bookings where id = p_id;
  delete from public.claims where booking_id = p_id;
  if p_must_be_free then
    perform public.ario_check_time(p_date, p_time, b.minutes);
    if exists (select 1 from public.claims where slot in (select public.ario_slots(p_date, p_time, b.minutes)))
       or exists (select 1 from public.blocks where slot in (select public.ario_slots(p_date, p_time, b.minutes))) then
      raise exception 'slot_taken';
    end if;
  end if;
  insert into public.claims (slot, vip, date, booking_id, confirmed)
    select s, b.vip, p_date, p_id, true from public.ario_slots(p_date, p_time, b.minutes) s;
  update public.bookings set date = p_date, time = p_time, status = p_status,
    barber_note = left(coalesce(p_note, ''), 500) where id = p_id;
exception when unique_violation then
  raise exception 'slot_taken';
end $$;

-- ---------- customer actions ----------

create or replace function public.book(
  p_service text, p_minutes int, p_date date, p_time time, p_name text, p_phone text,
  p_address text default '', p_addr_note text default '', p_drinks text[] default '{}',
  p_drink_other text default '', p_note text default ''
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  s  public.services;
  v_id uuid;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into s from public.services where id = p_service;
  if not found or s.minutes is distinct from p_minutes then raise exception 'service_mismatch'; end if;
  if char_length(array_to_string(p_drinks, ',')) > 500 then raise exception 'bad_input'; end if;
  if p_phone is null or p_phone !~ '^\+?[0-9]{10,14}$' then raise exception 'bad_input'; end if;
  perform public.ario_check_time(p_date, p_time, s.minutes);
  perform public.ario_lock();

  if (select count(*) from public.bookings where user_id = me and date >= current_date
      and status in ('pending','approved','moved')) >= 5 then
    raise exception 'too_many';
  end if;
  -- a VIP request may sit on top of a normal booking; nothing else may overlap
  if exists (select 1 from public.blocks where slot in (select public.ario_slots(p_date, p_time, s.minutes)))
     or exists (select 1 from public.claims where slot in (select public.ario_slots(p_date, p_time, s.minutes))
                and (vip or not s.vip)) then
    raise exception 'slot_taken';
  end if;

  insert into public.bookings (user_id, name, phone, service, minutes, vip, date, time, orig_date, orig_time,
                               address, addr_note, drinks, drink_other, note)
  values (me, trim(p_name), p_phone, s.id, s.minutes, s.vip, p_date, p_time, p_date, p_time,
          coalesce(p_address, ''), coalesce(p_addr_note, ''), coalesce(p_drinks, '{}'),
          coalesce(p_drink_other, ''), coalesce(p_note, ''))
  returning id into v_id;
  insert into public.claims (slot, vip, date, booking_id)
    select x, s.vip, p_date, v_id from public.ario_slots(p_date, p_time, s.minutes) x;
  return v_id;
exception when unique_violation then
  raise exception 'slot_taken';
end $$;

create or replace function public.cancel_booking(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.ario_lock();
  update public.bookings set status = 'cancelled'
    where id = p_id and user_id = auth.uid() and status in ('pending','approved','moved');
  if not found then raise exception 'changed'; end if;
  delete from public.claims where booking_id = p_id;
end $$;

-- ---------- barber actions ----------

-- p_moves: [{"id": "...", "date": "2026-01-31", "time": "14:00"}] - confirmed bookings a VIP pushes aside.
create or replace function public.barber_approve(
  p_id uuid, p_note text default '', p_moves jsonb default '[]', p_move_note text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bookings; m record;
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  perform public.ario_lock();
  select * into b from public.bookings where id = p_id and status = 'pending';
  if not found then raise exception 'changed'; end if;
  for m in select * from jsonb_to_recordset(coalesce(p_moves, '[]')) as x(id uuid, date date, time time) loop
    if not b.vip or not exists (select 1 from public.bookings
        where id = m.id and status in ('approved','moved') and not vip) then
      raise exception 'changed';
    end if;
    perform public.ario_confirm(m.id, m.date, m.time, 'moved', p_move_note, true);
  end loop;
  perform public.ario_confirm(p_id, b.date, b.time, 'approved', p_note, false);
end $$;

-- A booking the barber makes for a customer who phoned or walked in. Confirmed at once; the time must be free.
create or replace function public.barber_book(
  p_service text, p_minutes int, p_date date, p_time time, p_name text,
  p_phone text default '', p_address text default '', p_note text default ''
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.services; v_id uuid;
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  select * into s from public.services where id = p_service;
  if not found or s.minutes is distinct from p_minutes then raise exception 'service_mismatch'; end if;
  perform public.ario_check_time(p_date, p_time, s.minutes);
  perform public.ario_lock();
  insert into public.bookings (by_barber, name, phone, service, minutes, vip, date, time, orig_date, orig_time, address, note)
  values (true, trim(p_name), coalesce(p_phone, ''), s.id, s.minutes, s.vip, p_date, p_time, p_date, p_time,
          coalesce(p_address, ''), coalesce(p_note, ''))
  returning id into v_id;
  perform public.ario_confirm(v_id, p_date, p_time, 'approved', '', true);
  return v_id;
end $$;

create or replace function public.barber_move(p_id uuid, p_date date, p_time time, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  perform public.ario_lock();
  if not exists (select 1 from public.bookings where id = p_id and status in ('pending','approved','moved')) then
    raise exception 'changed';
  end if;
  perform public.ario_confirm(p_id, p_date, p_time, 'moved', p_note, true);
end $$;

create or replace function public.barber_reject(p_id uuid, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  perform public.ario_lock();
  update public.bookings set status = 'rejected', barber_note = left(coalesce(p_note, ''), 500)
    where id = p_id and status in ('pending','approved','moved');
  if not found then raise exception 'changed'; end if;
  delete from public.claims where booking_id = p_id;
end $$;

create or replace function public.barber_done(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  perform public.ario_lock();
  update public.bookings set status = 'done' where id = p_id and status in ('approved','moved');
  if not found then raise exception 'changed'; end if;
end $$;

-- Close or reopen half hours. Booked ones are left alone.
create or replace function public.barber_block(p_slots text[], p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  perform public.ario_lock();
  if p_on then
    insert into public.blocks (slot, date)
      select x, left(x, 10)::date from unnest(p_slots) x
      where not exists (select 1 from public.claims c where c.slot = x)
    on conflict do nothing;
  else
    delete from public.blocks where slot = any (p_slots);
  end if;
end $$;

-- ---------- who can call what ----------

revoke execute on function
  public.is_barber(), public.ario_lock(), public.ario_slots(date, time, int),
  public.ario_check_time(date, time, int), public.ario_confirm(uuid, date, time, text, text, boolean),
  public.book(text, int, date, time, text, text, text, text, text[], text, text),
  public.cancel_booking(uuid), public.barber_approve(uuid, text, jsonb, text),
  public.barber_book(text, int, date, time, text, text, text, text),
  public.barber_move(uuid, date, time, text), public.barber_reject(uuid, text),
  public.barber_done(uuid), public.barber_block(text[], boolean)
from public, anon, authenticated;
grant execute on function
  public.is_barber(),
  public.book(text, int, date, time, text, text, text, text, text[], text, text),
  public.cancel_booking(uuid), public.barber_approve(uuid, text, jsonb, text),
  public.barber_book(text, int, date, time, text, text, text, text),
  public.barber_move(uuid, date, time, text), public.barber_reject(uuid, text),
  public.barber_done(uuid), public.barber_block(text[], boolean)
to authenticated;

-- ---------- live updates, and closing the old test table ----------

do $$
declare t text;
begin
  foreach t in array array['bookings','claims','blocks'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
  -- The first version kept everything in "docs", open to anyone. Lock it; its data is kept.
  if to_regclass('public.docs') is not null then
    drop policy if exists "mvp read" on public.docs;
    drop policy if exists "mvp write" on public.docs;
    revoke all on public.docs from public, anon, authenticated;
  end if;
end $$;
