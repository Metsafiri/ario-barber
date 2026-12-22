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
-- Prices (toman). These are only the starting values: the barber changes prices in the panel, and running
-- this file again keeps the barber's prices.
alter table public.services add column if not exists price int check (price between 0 and 1000000000);
update public.services s set price = v.p from (values
  ('vip', 2500000), ('groom', 4500000), ('home', 1800000), ('full', 900000),
  ('facial', 750000), ('hair', 500000), ('style', 250000), ('kids', 300000)
) v(id, p) where s.id = v.id and s.price is null;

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
-- The price when it was booked, so later price changes leave past bookings alone.
alter table public.bookings add column if not exists price int;
-- Reminders already sent: to the customer (1 hour before), to the barber (30 minutes before).
alter table public.bookings add column if not exists remind_c boolean not null default false;
alter table public.bookings add column if not exists remind_b boolean not null default false;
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

-- Working hours the barber set for a day, in minutes from midnight (0 to 1440). Both null: closed that day.
-- A day without a row uses the usual hours in config.js.
create table if not exists public.work_hours (
  date      date primary key,
  open_min  int,
  close_min int,
  check ((open_min is null and close_min is null)
         or (open_min between 0 and 1410 and close_min between 30 and 1440 and open_min < close_min
             and open_min % 30 = 0 and close_min % 30 = 0))
);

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
alter table public.work_hours enable row level security;

revoke all on public.services, public.barbers, public.bookings, public.claims, public.blocks, public.work_hours
  from public, anon, authenticated;
grant select on public.bookings, public.claims, public.blocks, public.services, public.work_hours to authenticated;

drop policy if exists "own bookings or barber" on public.bookings;
create policy "own bookings or barber" on public.bookings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_barber()));
drop policy if exists "signed in" on public.claims;
create policy "signed in" on public.claims for select to authenticated using (true);
drop policy if exists "signed in" on public.blocks;
create policy "signed in" on public.blocks for select to authenticated using (true);
drop policy if exists "signed in" on public.services;
create policy "signed in" on public.services for select to authenticated using (true);
drop policy if exists "signed in" on public.work_hours;
create policy "signed in" on public.work_hours for select to authenticated using (true);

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
    barber_note = left(coalesce(p_note, ''), 500),
    remind_c = remind_c and (date, time) = (p_date, p_time), remind_b = remind_b and (date, time) = (p_date, p_time)
    where id = p_id;
exception when unique_violation then
  raise exception 'slot_taken';
end $$;

-- ---------- customers and the customers' club ----------
-- One row per customer. App customers sign up once (name and mobile) and every booking is linked to them.
-- The barber also adds customers who phone or walk in, and puts customers in the club for promotions.
-- A phone number belongs to one customer: signing up with a number the barber already added joins that row.

create or replace function public.ario_phone(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p is null or trim(p) = '' then null
    when trim(p) ~ '^\+98[0-9]{10}$' then '0' || substr(trim(p), 4)
    when trim(p) ~ '^0098[0-9]{10}$' then '0' || substr(trim(p), 5)
    when trim(p) ~ '^9[0-9]{9}$' then '0' || trim(p)
    else trim(p) end;
$$;

do $$
declare fresh boolean := to_regclass('public.customers') is null;
begin
  create table if not exists public.customers (
    id         uuid primary key default gen_random_uuid(),
    user_id    uuid unique references auth.users on delete set null,
    name       text not null check (char_length(name) between 2 and 80),
    phone      text unique check (phone ~ '^\+?[0-9]{10,14}$'),
    club       boolean not null default false,
    club_since timestamptz,
    created_at timestamptz not null default now()
  );
  alter table public.bookings add column if not exists customer_id uuid references public.customers on delete set null;
  if fresh then
    -- customers from the bookings made so far: the latest name and number of each app user, then the barber's callers
    insert into public.customers (user_id, name, phone)
      select distinct on (user_id) user_id, trim(name), public.ario_phone(phone) from public.bookings
      where user_id is not null and not by_barber order by user_id, created_at desc
    on conflict do nothing;
    insert into public.customers (name, phone)
      select distinct on (public.ario_phone(phone)) trim(name), public.ario_phone(phone) from public.bookings
      where by_barber and phone <> '' order by public.ario_phone(phone), created_at desc
    on conflict do nothing;
    update public.bookings b set customer_id = c.id from public.customers c
      where b.customer_id is null
        and (c.user_id = b.user_id or (b.by_barber and c.phone = public.ario_phone(b.phone)));
  end if;
end $$;
create index if not exists bookings_customer on public.bookings (customer_id);

alter table public.customers enable row level security;
revoke all on public.customers from public, anon, authenticated;
grant select on public.customers to authenticated;
drop policy if exists "own row or barber" on public.customers;
create policy "own row or barber" on public.customers for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_barber()));

-- The customer row of an app user, made or updated from the name and number they gave.
-- If another row already has the number (the barber added them, or they used another phone before), that row becomes theirs.
create or replace function public.ario_customer_for(p_user uuid, p_name text, p_phone text) returns uuid
language plpgsql set search_path = '' as $$
declare v_phone text := public.ario_phone(p_phone); mine public.customers; other public.customers;
begin
  if char_length(trim(coalesce(p_name, ''))) not between 2 and 80 or v_phone is null or v_phone !~ '^\+?[0-9]{10,14}$' then
    raise exception 'bad_input';
  end if;
  perform public.ario_lock();
  select * into mine from public.customers where user_id = p_user;
  select * into other from public.customers where phone = v_phone and id is distinct from mine.id;
  if other.id is not null then
    if mine.id is not null then
      update public.bookings set customer_id = other.id where customer_id = mine.id;
      delete from public.customers where id = mine.id;
      update public.customers set club = club or mine.club, club_since = least(club_since, mine.club_since) where id = other.id;
    end if;
    update public.customers set user_id = p_user, name = trim(p_name) where id = other.id;
    return other.id;
  elsif mine.id is not null then
    update public.customers set name = trim(p_name), phone = v_phone where id = mine.id;
    return mine.id;
  end if;
  insert into public.customers (user_id, name, phone) values (p_user, trim(p_name), v_phone) returning id into mine.id;
  return mine.id;
end $$;

-- Sign up once, or change the name or number later.
create or replace function public.customer_profile(p_name text, p_phone text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if public.ario_phone(p_phone) !~ '^09[0-9]{9}$' then raise exception 'bad_input'; end if;
  return public.ario_customer_for(auth.uid(), p_name, p_phone);
end $$;

-- Add or change a customer. p_id null: a new one. Their number may stay empty.
create or replace function public.barber_save_customer(p_id uuid, p_name text, p_phone text default '', p_club boolean default false)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.ario_phone(p_phone); v_id uuid;
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 2 and 80 or (v_phone is not null and v_phone !~ '^\+?[0-9]{10,14}$') then
    raise exception 'bad_input';
  end if;
  perform public.ario_lock();
  if exists (select 1 from public.customers where phone = v_phone and id is distinct from p_id) then raise exception 'phone_taken'; end if;
  if p_id is null then
    insert into public.customers (name, phone, club, club_since)
      values (trim(p_name), v_phone, coalesce(p_club, false), case when p_club then now() end) returning id into v_id;
    return v_id;
  end if;
  update public.customers set name = trim(p_name), phone = v_phone, club = coalesce(p_club, false),
    club_since = case when not coalesce(p_club, false) then null else coalesce(club_since, now()) end
    where id = p_id returning id into v_id;
  if v_id is null then raise exception 'changed'; end if;
  return v_id;
end $$;

create or replace function public.barber_club(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  update public.customers set club = p_on, club_since = case when p_on then coalesce(club_since, now()) end where id = p_id;
  if not found then raise exception 'changed'; end if;
end $$;

-- Removes the customer from the list. Their bookings stay.
create or replace function public.barber_delete_customer(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  delete from public.customers where id = p_id;
end $$;

-- Adds many customers at once, from the phone's contacts or a file: p_rows is [{"name":..,"phone":..}, ...].
-- A number already in the list is left as it is (with p_club it joins the club). Unreadable rows are skipped.
create or replace function public.barber_import_customers(p_rows jsonb, p_club boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_name text; v_phone text; n_add int := 0; n_old int := 0; n_bad int := 0; n_club int := 0;
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'bad_input'; end if;
  perform public.ario_lock();
  for r in select * from jsonb_array_elements(p_rows) loop
    v_name := left(trim(regexp_replace(coalesce(r->>'name', ''), '\s+', ' ', 'g')), 80);
    v_phone := public.ario_phone(regexp_replace(translate(coalesce(r->>'phone', ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'), '[\s().-]', '', 'g'));
    if char_length(v_name) < 2 or v_phone is null or v_phone !~ '^\+?[0-9]{10,14}$' then n_bad := n_bad + 1; continue; end if;
    insert into public.customers (name, phone, club, club_since)
      values (v_name, v_phone, coalesce(p_club, false), case when p_club then now() end)
      on conflict (phone) do nothing;
    if found then n_add := n_add + 1;
    else
      n_old := n_old + 1;
      if p_club then
        update public.customers set club = true, club_since = now() where phone = v_phone and not club;
        if found then n_club := n_club + 1; end if;
      end if;
    end if;
  end loop;
  return jsonb_build_object('added', n_add, 'existing', n_old, 'bad', n_bad, 'joined', n_club);
end $$;

-- ---------- ratings and customer scores ----------
-- The customer rates a finished service (1 to 5 stars, a short comment).
alter table public.bookings add column if not exists rating smallint check (rating between 1 and 5);
alter table public.bookings add column if not exists rating_note text not null default '' check (char_length(rating_note) <= 300);
alter table public.bookings add column if not exists rated_at timestamptz;
-- The barber's own stars for a customer. Kept apart from customers, so the customer never sees them.
create table if not exists public.customer_scores (
  customer_id uuid primary key references public.customers on delete cascade,
  stars       smallint not null check (stars between 1 and 5),
  updated_at  timestamptz not null default now()
);
alter table public.customer_scores enable row level security;
revoke all on public.customer_scores from public, anon, authenticated;

-- Per customer: visits (done, or confirmed and in the past), the last one, own cancellations,
-- the stars they gave the shop, and the barber's stars for them. The apps work out the score from these.
drop function if exists public.barber_customer_stats();
create or replace function public.barber_customer_stats()
returns table (customer_id uuid, visits int, last_visit date, cancels int, rated int, stars numeric, barber_stars smallint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  return query
    with b as (
      select b.customer_id,
        count(*) filter (where b.status = 'done' or (b.status in ('approved','moved') and b.date < current_date))::int v,
        max(b.date) filter (where b.status = 'done' or (b.status in ('approved','moved') and b.date < current_date)) l,
        count(*) filter (where b.status = 'cancelled')::int c,
        count(b.rating)::int r, round(avg(b.rating), 1) a
      from public.bookings b where b.customer_id is not null group by b.customer_id)
    select coalesce(b.customer_id, s.customer_id), coalesce(b.v, 0), b.l, coalesce(b.c, 0), coalesce(b.r, 0), b.a, s.stars
    from b full join public.customer_scores s on s.customer_id = b.customer_id;
end $$;

-- The barber's stars for a customer; null clears them.
create or replace function public.barber_rate_customer(p_id uuid, p_stars int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  if p_stars is not null and p_stars not between 1 and 5 then raise exception 'bad_input'; end if;
  if not exists (select 1 from public.customers where id = p_id) then raise exception 'changed'; end if;
  if p_stars is null then delete from public.customer_scores where customer_id = p_id;
  else insert into public.customer_scores values (p_id, p_stars, now())
    on conflict (customer_id) do update set stars = excluded.stars, updated_at = now();
  end if;
end $$;

-- The latest ratings customers gave, for the barber.
create or replace function public.barber_reviews(p_limit int default 30)
returns table (booking_id uuid, customer_id uuid, name text, service text, date date, rating smallint, note text, rated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  return query select b.id, b.customer_id, b.name, b.service, b.date, b.rating, b.rating_note, b.rated_at
    from public.bookings b where b.rating is not null order by b.rated_at desc limit least(greatest(p_limit, 1), 200);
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
  v_cust uuid;
  h  public.work_hours;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into s from public.services where id = p_service;
  if not found or s.minutes is distinct from p_minutes then raise exception 'service_mismatch'; end if;
  if char_length(array_to_string(p_drinks, ',')) > 500 then raise exception 'bad_input'; end if;
  if p_phone is null or p_phone !~ '^\+?[0-9]{10,14}$' then raise exception 'bad_input'; end if;
  perform public.ario_check_time(p_date, p_time, s.minutes);
  perform public.ario_lock();
  -- the barber's hours for that day, if set
  select * into h from public.work_hours where date = p_date;
  if found and (h.open_min is null or extract(epoch from p_time)::int / 60 < h.open_min
                or extract(epoch from p_time)::int / 60 + s.minutes > h.close_min) then
    raise exception 'closed';
  end if;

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
  v_cust := public.ario_customer_for(me, p_name, p_phone);

  insert into public.bookings (user_id, customer_id, name, phone, service, minutes, vip, price, date, time, orig_date, orig_time,
                               address, addr_note, drinks, drink_other, note)
  values (me, v_cust, trim(p_name), p_phone, s.id, s.minutes, s.vip, s.price, p_date, p_time, p_date, p_time,
          coalesce(p_address, ''), coalesce(p_addr_note, ''), coalesce(p_drinks, '{}'),
          coalesce(p_drink_other, ''), coalesce(p_note, ''))
  returning id into v_id;
  insert into public.claims (slot, vip, date, booking_id)
    select x, s.vip, p_date, v_id from public.ario_slots(p_date, p_time, s.minutes) x;
  return v_id;
exception when unique_violation then
  raise exception 'slot_taken';
end $$;

-- A request may be withdrawn at any time. A confirmed booking only until 2 hours before it starts (shop time).
create or replace function public.cancel_booking(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bookings;
begin
  perform public.ario_lock();
  select * into b from public.bookings where id = p_id and user_id = auth.uid() and status in ('pending','approved','moved');
  if not found then raise exception 'changed'; end if;
  if b.status <> 'pending' and (b.date + b.time) at time zone 'Asia/Tehran' < now() + interval '2 hours' then
    raise exception 'too_late';
  end if;
  update public.bookings set status = 'cancelled' where id = p_id;
  delete from public.claims where booking_id = p_id;
end $$;

-- Stars for a finished service, by the customer who booked it. May be changed for 30 days.
create or replace function public.rate_booking(p_id uuid, p_stars int, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_stars is null or p_stars not between 1 and 5 or char_length(coalesce(p_note, '')) > 300 then raise exception 'bad_input'; end if;
  update public.bookings set rating = p_stars, rating_note = trim(coalesce(p_note, '')), rated_at = now()
    where id = p_id and user_id = auth.uid() and status = 'done' and date >= current_date - 30;
  if not found then raise exception 'changed'; end if;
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
-- p_customer: a customer from the list. Without one, a number that is new adds the caller to the list.
drop function if exists public.barber_book(text, int, date, time, text, text, text, text);
create or replace function public.barber_book(
  p_service text, p_minutes int, p_date date, p_time time, p_name text,
  p_phone text default '', p_address text default '', p_note text default '', p_customer uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.services; c public.customers; v_id uuid; v_phone text := public.ario_phone(p_phone);
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  select * into s from public.services where id = p_service;
  if not found or s.minutes is distinct from p_minutes then raise exception 'service_mismatch'; end if;
  perform public.ario_check_time(p_date, p_time, s.minutes);
  perform public.ario_lock();
  if p_customer is not null then
    select * into c from public.customers where id = p_customer;
    if not found then raise exception 'changed'; end if;
  elsif v_phone is not null then
    if v_phone !~ '^\+?[0-9]{10,14}$' then raise exception 'bad_input'; end if;
    select * into c from public.customers where phone = v_phone;
    if not found then
      insert into public.customers (name, phone) values (trim(p_name), v_phone) returning * into c;
    end if;
  end if;
  insert into public.bookings (by_barber, customer_id, name, phone, service, minutes, vip, price, date, time, orig_date, orig_time, address, note)
  values (true, c.id, coalesce(c.name, trim(p_name)), coalesce(c.phone, v_phone, ''), s.id, s.minutes, s.vip, s.price,
          p_date, p_time, p_date, p_time, coalesce(p_address, ''), coalesce(p_note, ''))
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

-- Working hours for one day. p_closed: closed all day. p_open null (and not closed): back to the usual hours.
-- Bookings already made are left alone; the panel shows any that fall outside the new hours.
create or replace function public.barber_set_hours(p_date date, p_open int, p_close int, p_closed boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  if p_date is null or p_date not between current_date - 1 and current_date + 60 then raise exception 'bad_input'; end if;
  delete from public.work_hours where date < current_date - 7;
  if coalesce(p_closed, false) then
    insert into public.work_hours values (p_date, null, null) on conflict (date) do update set open_min = null, close_min = null;
  elsif p_open is null then
    delete from public.work_hours where date = p_date;
  else
    insert into public.work_hours values (p_date, p_open, p_close)
      on conflict (date) do update set open_min = excluded.open_min, close_min = excluded.close_min;
  end if;
exception when check_violation then raise exception 'bad_input';
end $$;

-- A new price for a service. Bookings already made keep the price they were made at.
create or replace function public.barber_set_price(p_service text, p_price int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  if p_price is null or p_price not between 0 and 1000000000 then raise exception 'bad_input'; end if;
  update public.services set price = p_price where id = p_service;
  if not found then raise exception 'changed'; end if;
end $$;

-- ---------- who can call what ----------

revoke execute on function
  public.is_barber(), public.ario_lock(), public.ario_slots(date, time, int),
  public.ario_check_time(date, time, int), public.ario_confirm(uuid, date, time, text, text, boolean),
  public.book(text, int, date, time, text, text, text, text, text[], text, text),
  public.cancel_booking(uuid), public.barber_approve(uuid, text, jsonb, text),
  public.barber_book(text, int, date, time, text, text, text, text, uuid),
  public.barber_move(uuid, date, time, text), public.barber_reject(uuid, text),
  public.barber_done(uuid), public.barber_block(text[], boolean),
  public.ario_phone(text), public.ario_customer_for(uuid, text, text), public.customer_profile(text, text),
  public.barber_save_customer(uuid, text, text, boolean), public.barber_club(uuid, boolean),
  public.barber_delete_customer(uuid), public.barber_customer_stats(), public.barber_import_customers(jsonb, boolean),
  public.rate_booking(uuid, int, text), public.barber_rate_customer(uuid, int), public.barber_reviews(int),
  public.barber_set_hours(date, int, int, boolean), public.barber_set_price(text, int)
from public, anon, authenticated;
grant execute on function
  public.is_barber(),
  public.book(text, int, date, time, text, text, text, text, text[], text, text),
  public.cancel_booking(uuid), public.barber_approve(uuid, text, jsonb, text),
  public.barber_book(text, int, date, time, text, text, text, text, uuid),
  public.barber_move(uuid, date, time, text), public.barber_reject(uuid, text),
  public.barber_done(uuid), public.barber_block(text[], boolean),
  public.customer_profile(text, text), public.barber_save_customer(uuid, text, text, boolean),
  public.barber_club(uuid, boolean), public.barber_delete_customer(uuid), public.barber_customer_stats(),
  public.barber_import_customers(jsonb, boolean),
  public.rate_booking(uuid, int, text), public.barber_rate_customer(uuid, int), public.barber_reviews(int),
  public.barber_set_hours(date, int, int, boolean), public.barber_set_price(text, int)
to authenticated;

-- ---------- notifications ----------
-- The barber's phones hear of new bookings and customer cancellations. A customer's phones hear when the barber
-- confirms, moves, declines or cancels their booking, and when it is done (to rate it).
-- Each event is put in push_queue, then the "notify" Edge Function (supabase/functions/notify/index.ts)
-- is woken to send it. If sending fails, the booking itself is unaffected.

do $$ begin
  if to_regnamespace('net') is null then create extension pg_net with schema extensions; end if;
end $$;

-- One row. The function makes the keys itself the first time it runs.
create table if not exists public.push_config (
  one         boolean primary key default true check (one),
  url         text not null,
  api_key     text not null,
  public_key  text,
  private_key jsonb
);
-- The same project address and public key as in store.js.
insert into public.push_config (url, api_key) values
  ('https://obeoctekbpmudkuzrwvy.supabase.co/functions/v1/notify', 'sb_publishable_O2OLvJCpVLYoqYAJAJ3MhQ_wFxrzoAs')
on conflict (one) do update set url = excluded.url, api_key = excluded.api_key;

-- Phones that asked for notifications.
create table if not exists public.push_subs (
  endpoint   text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 2000),
  user_id    uuid not null references public.barbers on delete cascade,
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);

-- booking_id: tell every phone. endpoint only: a test for that phone.
create table if not exists public.push_queue (
  id         bigint generated always as identity primary key,
  booking_id uuid references public.bookings on delete cascade,
  endpoint   text references public.push_subs on delete cascade,
  created_at timestamptz not null default now(),
  taken_at   timestamptz,
  check (num_nonnulls(booking_id, endpoint) = 1)
);
-- new, cancel, soon (to the barber); approved, moved, declined, rejected, done, remind (to the customer)
alter table public.push_queue add column if not exists kind text not null default 'new';
create index if not exists push_queue_booking on public.push_queue (booking_id);

-- Customers' phones that asked for notifications. The same phone may also be the barber's.
create table if not exists public.customer_push (
  endpoint   text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 2000),
  user_id    uuid not null references auth.users on delete cascade,
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index if not exists customer_push_user on public.customer_push (user_id);
alter table public.customer_push enable row level security;
revoke all on public.customer_push from public, anon, authenticated;
create index if not exists push_queue_endpoint on public.push_queue (endpoint);

alter table public.push_config enable row level security;
alter table public.push_subs   enable row level security;
alter table public.push_queue  enable row level security;
revoke all on public.push_config, public.push_subs, public.push_queue from public, anon, authenticated;

-- Wake the function. The request carries no booking details, and leaves only after the booking is saved.
create or replace function public.ario_push_wake() returns void
language plpgsql security definer set search_path = '' as $$
declare c public.push_config;
begin
  select * into c from public.push_config;
  perform net.http_post(url := c.url, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', c.api_key),
    timeout_milliseconds := 20000);
end $$;

create or replace function public.ario_push_booking() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.push_subs) then
    insert into public.push_queue (booking_id) values (new.id);
    perform public.ario_push_wake();
  end if;
  return null;
exception when others then
  raise warning 'ario push: %', sqlerrm; -- never lose a booking over a notification
  return null;
end $$;
drop trigger if exists ario_push_booking on public.bookings;
create trigger ario_push_booking after insert on public.bookings
  for each row when (not new.by_barber) execute function public.ario_push_booking();

create or replace function public.ario_push_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    -- cancelled before the barber even heard of it: say nothing at all
    delete from public.push_queue where booking_id = new.id and kind = 'new' and taken_at is null;
    if not found and exists (select 1 from public.push_subs) then k := 'cancel'; end if;
  elsif new.user_id is not null and not new.by_barber and new.status in ('approved','moved','rejected','done')
        and (new.status <> old.status or (new.status = 'moved' and (new.date, new.time) is distinct from (old.date, old.time)))
        and exists (select 1 from public.customer_push where user_id = new.user_id) then
    k := case when new.status = 'rejected' and old.status = 'pending' then 'declined' else new.status end;
  end if;
  if k is not null then
    insert into public.push_queue (booking_id, kind) values (new.id, k);
    perform public.ario_push_wake();
  end if;
  return null;
exception when others then
  raise warning 'ario push: %', sqlerrm;
  return null;
end $$;
drop trigger if exists ario_push_change on public.bookings;
create trigger ario_push_change after update of status, date, time on public.bookings
  for each row execute function public.ario_push_change();

-- Reminders: the customer 1 hour before a confirmed booking, the barber 30 minutes before.
-- Run every minute by pg_cron (set up below). Each booking is reminded once; moving it reminds again.
create or replace function public.ario_remind() returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; m int := 0;
begin
  with c as (
    update public.bookings set remind_c = true
    where not remind_c and status in ('approved','moved') and user_id is not null and not by_barber
      and (date + time) at time zone 'Asia/Tehran' between now() + interval '5 minutes' and now() + interval '60 minutes'
    returning id, user_id)
  insert into public.push_queue (booking_id, kind)
    select c.id, 'remind' from c where exists (select 1 from public.customer_push p where p.user_id = c.user_id);
  get diagnostics n = row_count;
  with b as (
    update public.bookings set remind_b = true
    where not remind_b and status in ('approved','moved')
      and (date + time) at time zone 'Asia/Tehran' between now() + interval '2 minutes' and now() + interval '30 minutes'
    returning id)
  insert into public.push_queue (booking_id, kind)
    select b.id, 'soon' from b where exists (select 1 from public.push_subs);
  get diagnostics m = row_count;
  if n + m > 0 then perform public.ario_push_wake(); end if;
  return n + m;
end $$;

do $$
begin
  begin
    create extension if not exists pg_cron with schema pg_catalog;
  exception when others then
    raise notice 'reminders need pg_cron, which is not available here: %', sqlerrm;
  end;
  if to_regnamespace('cron') is not null then
    perform cron.schedule('ario-reminders', '* * * * *', 'select public.ario_remind()');
  end if;
end $$;

-- The public key phones need to subscribe. Null the first time: the function is making it, ask again.
create or replace function public.barber_push_key() returns text
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  select public_key into k from public.push_config;
  if k is null then perform public.ario_push_wake(); end if;
  return k;
end $$;

create or replace function public.barber_push_on(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  insert into public.push_subs (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  delete from public.push_subs where endpoint in (
    select s.endpoint from public.push_subs s where s.user_id = auth.uid() order by s.created_at desc offset 10);
end $$;

create or replace function public.barber_push_off(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  delete from public.push_subs where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- The same key for customers' phones.
create or replace function public.push_key() returns text
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select public_key into k from public.push_config;
  if k is null then perform public.ario_push_wake(); end if;
  return k;
end $$;

create or replace function public.customer_push_on(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  insert into public.customer_push (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  delete from public.customer_push where endpoint in (
    select c.endpoint from public.customer_push c where c.user_id = auth.uid() order by c.created_at desc offset 5);
end $$;

create or replace function public.customer_push_off(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.customer_push where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- Is this phone getting this customer's notifications?
create or replace function public.customer_push_has(p_endpoint text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.customer_push where endpoint = p_endpoint and user_id = auth.uid());
$$;

create or replace function public.barber_push_test(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_barber() then raise exception 'not_barber'; end if;
  insert into public.push_queue (endpoint)
    select endpoint from public.push_subs where endpoint = p_endpoint and user_id = auth.uid();
  if not found then raise exception 'changed'; end if;
  perform public.ario_push_wake();
end $$;

-- The three below are for the function only.
create or replace function public.ario_push_keys(p_public text, p_private jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.push_config set public_key = p_public, private_key = p_private where public_key is null;
$$;

-- What to send now. Work that was taken but not finished is offered again after a minute, for up to a day.
-- p_v 1: the first version of the function (new bookings and tests only). 2: every kind, with who to send it to.
drop function if exists public.ario_push_take();
create or replace function public.ario_push_take(p_v int default 1) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ids bigint[];
  barber_subs jsonb := (select coalesce(jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)), '[]') from public.push_subs);
begin
  delete from public.push_queue where created_at < now() - interval '1 day';
  with q as (
    select id from public.push_queue where (taken_at is null or taken_at < now() - interval '1 minute')
      and (p_v >= 2 or endpoint is not null or kind = 'new')
    order by id limit 50 for update skip locked
  ), t as (
    update public.push_queue p set taken_at = now() from q where p.id = q.id returning p.id
  ) select array_agg(id) into v_ids from t;
  if p_v < 2 then
    return jsonb_build_object(
      'public', (select public_key from public.push_config),
      'private', (select private_key from public.push_config),
      'subs', barber_subs,
      'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'endpoint', q.endpoint, 'booking',
          case when b.id is not null then jsonb_build_object('id', b.id, 'name', b.name, 'service', b.service,
            'date', b.date, 'time', to_char(b.time, 'HH24:MI')) end) order by q.id), '[]')
        from public.push_queue q left join public.bookings b on b.id = q.booking_id
        where q.id = any (v_ids) and (b.id is null or b.status = 'pending')));
  end if;
  return jsonb_build_object(
    'public', (select public_key from public.push_config),
    'private', (select private_key from public.push_config),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id,
        'to', case when q.endpoint is not null then (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(barber_subs) x where x->>'endpoint' = q.endpoint)
                   when q.kind in ('new','cancel','soon') then barber_subs
                   else (select coalesce(jsonb_agg(jsonb_build_object('endpoint', c.endpoint, 'p256dh', c.p256dh, 'auth', c.auth)), '[]')
                         from public.customer_push c where c.user_id = b.user_id) end,
        'data', case when q.endpoint is not null then '{"test": true}'::jsonb
                     else jsonb_build_object('kind', q.kind, 'for', case when q.kind in ('new','cancel','soon') then 'barber' else 'customer' end,
                       'booking', jsonb_build_object('id', b.id, 'name', b.name, 'service', b.service, 'date', b.date,
                         'time', to_char(b.time, 'HH24:MI'), 'note', left(b.barber_note, 200))) end) order by q.id), '[]')
      from public.push_queue q left join public.bookings b on b.id = q.booking_id
      where q.id = any (v_ids) and (q.endpoint is not null or
        (q.kind in ('remind','soon') and b.status in ('approved','moved')) or b.status =
        case q.kind when 'new' then 'pending' when 'cancel' then 'cancelled' when 'declined' then 'rejected' else q.kind end)));
end $$;

create or replace function public.ario_push_finish(p_ids bigint[], p_gone text[]) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_queue where id = any (p_ids);
  delete from public.push_subs where endpoint = any (p_gone);
  delete from public.customer_push where endpoint = any (p_gone);
$$;

revoke execute on function
  public.ario_push_wake(), public.ario_push_booking(), public.ario_push_change(), public.ario_remind(), public.barber_push_key(),
  public.barber_push_on(text, text, text), public.barber_push_off(text), public.barber_push_test(text),
  public.push_key(), public.customer_push_on(text, text, text), public.customer_push_off(text), public.customer_push_has(text),
  public.ario_push_keys(text, jsonb), public.ario_push_take(int), public.ario_push_finish(bigint[], text[])
from public, anon, authenticated;
grant execute on function
  public.barber_push_key(), public.barber_push_on(text, text, text), public.barber_push_off(text), public.barber_push_test(text),
  public.push_key(), public.customer_push_on(text, text, text), public.customer_push_off(text), public.customer_push_has(text)
to authenticated;
grant execute on function
  public.ario_push_keys(text, jsonb), public.ario_push_take(int), public.ario_push_finish(bigint[], text[])
to service_role;

-- ---------- live updates, and closing the old test table ----------

do $$
declare t text;
begin
  foreach t in array array['bookings','claims','blocks','customers','work_hours','services'] loop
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
