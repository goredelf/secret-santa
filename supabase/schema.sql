-- Secret Santa database. Paste all of this into Supabase: SQL Editor > New query > Run.
-- Safe to run again. It never deletes guests.
--
-- THE BIG IDEA
-- The browser holds a public key that anyone can read in the page source.
-- So we lock both tables completely (Row Level Security with no policies),
-- and expose only small functions that do exactly one job each.
-- The page can call a function. It can never read a table.

create extension if not exists pgcrypto with schema extensions;

-- TABLES -------------------------------------------------------------------

create table if not exists public.event (
  id         int primary key default 1 check (id = 1),   -- exactly one row
  title      text not null default 'secret santa',
  budget     text,
  admin_hash text not null,                               -- hashed organizer code
  drawn      boolean not null default false,
  joining_open boolean not null default true,              -- organizer can close joining before the draw
  admin_fails  int not null default 0,                     -- wrong organizer codes in a row
  admin_locked_until timestamptz                           -- organizer functions locked until then
);

-- Upgrading an older database? These add the newer columns safely:
alter table public.event add column if not exists joining_open boolean not null default true;
alter table public.event add column if not exists admin_fails int not null default 0;
alter table public.event add column if not exists admin_locked_until timestamptz;

create table if not exists public.guests (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (char_length(name) between 1 and 40),
  wishlist        text check (char_length(wishlist) <= 500),
  pin_hash        text not null,                          -- hashed, never the pin itself
  giving_to       uuid references public.guests(id),      -- who this guest buys for
  failed_attempts int not null default 0,
  viewed_at       timestamptz,                            -- set when they reveal their match
  created_at      timestamptz not null default now()
);

create unique index if not exists guests_name_unique on public.guests (lower(name));

-- Pairs who must not draw each other (couples). Names are lowercase, either order works.
-- Add one with:  insert into public.exclusions values ('brie', 'dakota');
create table if not exists public.exclusions (
  name_a text not null,
  name_b text not null,
  primary key (name_a, name_b)
);

-- LOCK THE TABLES ----------------------------------------------------------

alter table public.event  enable row level security;
alter table public.guests enable row level security;
alter table public.exclusions enable row level security;
revoke all on public.event, public.guests, public.exclusions from anon, authenticated;
-- No policies on purpose. With RLS on and no policy, nobody using the public key
-- can select, insert, update or delete. Open the Table Editor in the dashboard
-- to see your data: the dashboard uses a different, powerful role.

-- HELPER (not callable from the page) ---------------------------------------

-- LESSON: raising an exception rolls the whole transaction back, which would also undo the
-- failed-attempt counter. So check_admin RETURNS an error message (or null when the code is
-- right) and each organizer function returns {"error": "..."} instead of raising.
-- 10 wrong codes lock the organizer functions for 15 minutes.
drop function if exists public.check_admin(text);
create function public.check_admin(p_admin text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare e event%rowtype;
begin
  select * into e from event where id = 1;
  if not found then return 'event is not set up yet'; end if;
  if e.admin_locked_until is not null and e.admin_locked_until > now() then
    return 'organizer page is locked, try again in '
      || greatest(1, ceil(extract(epoch from (e.admin_locked_until - now())) / 60)::int) || ' minutes';
  end if;
  if e.admin_hash = crypt(coalesce(p_admin, ''), e.admin_hash) then
    if e.admin_fails > 0 then
      update event set admin_fails = 0, admin_locked_until = null where id = 1;
    end if;
    return null;
  end if;
  perform pg_sleep(1);                                    -- slows down guessing
  if e.admin_fails + 1 >= 10 then
    update event set admin_fails = 0, admin_locked_until = now() + interval '15 minutes' where id = 1;
  else
    update event set admin_fails = admin_fails + 1 where id = 1;
  end if;
  return 'wrong organizer code';
end $$;

-- FUNCTIONS THE PAGE CAN CALL -------------------------------------------------

create or replace function public.event_status()
returns json language sql security definer set search_path = public as $$
  select json_build_object(
    'title', e.title, 'budget', e.budget, 'drawn', e.drawn, 'joining_open', e.joining_open,
    'count', (select count(*) from guests)
  ) from event e;
$$;

create or replace function public.join_event(p_name text, p_wishlist text, p_pin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_wish text := nullif(btrim(coalesce(p_wishlist, '')), '');
begin
  if not exists (select 1 from event) then raise exception 'event is not set up yet'; end if;
  if (select drawn from event) then raise exception 'names are already drawn'; end if;
  if not (select joining_open from event) then raise exception 'joining is closed'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then raise exception 'name needs 1 to 40 characters'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then raise exception 'pin must be 4 to 8 digits'; end if;
  if char_length(coalesce(v_wish, '')) > 500 then raise exception 'wish list is too long'; end if;
  if exists (select 1 from guests where lower(name) = lower(v_name)) then
    raise exception 'that name is taken, add a last initial';
  end if;

  insert into guests (name, wishlist, pin_hash)
  values (v_name, v_wish, crypt(p_pin, gen_salt('bf')));

  return json_build_object('count', (select count(*) from guests));
end $$;

-- LESSON: a function that raises an exception rolls back everything it did.
-- reveal_match must remember failed pin tries, so it RETURNS an error instead of raising one.
create or replace function public.reveal_match(p_name text, p_pin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare
  g guests%rowtype;
  t guests%rowtype;
begin
  if not coalesce((select drawn from event), false) then
    return json_build_object('ok', false, 'error', 'names are not drawn yet');
  end if;

  select * into g from guests where lower(name) = lower(btrim(coalesce(p_name, '')));
  if not found then
    perform pg_sleep(1);
    return json_build_object('ok', false, 'error', 'wrong name or pin');
  end if;

  if g.failed_attempts >= 5 then
    return json_build_object('ok', false, 'error', 'too many tries, ask the organizer to unlock you');
  end if;

  if g.pin_hash <> crypt(coalesce(p_pin, ''), g.pin_hash) then
    update guests set failed_attempts = failed_attempts + 1 where id = g.id;
    perform pg_sleep(1);
    return json_build_object('ok', false, 'error', 'wrong name or pin');
  end if;

  update guests set failed_attempts = 0, viewed_at = coalesce(viewed_at, now()) where id = g.id;
  select * into t from guests where id = g.giving_to;
  return json_build_object('ok', true, 'person', t.name, 'wishlist', t.wishlist);
end $$;

-- ORGANIZER FUNCTIONS (all need the organizer code) -----------------------------

create or replace function public.host_report(p_admin text, p_show_pairs boolean default false)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_err text := public.check_admin(p_admin);
begin
  if v_err is not null then return json_build_object('error', v_err); end if;
  return json_build_object(
    'drawn', (select drawn from event),
    'joining_open', (select joining_open from event),
    'guests', coalesce((
      select json_agg(json_build_object(
        'name', g.name,
        'wishlist', g.wishlist,
        'joined', g.created_at,
        'viewed', g.viewed_at is not null,
        'locked', g.failed_attempts >= 5,
        'gives_to', case when p_show_pairs then t.name end   -- hidden unless you ask
      ) order by g.created_at)
      from guests g left join guests t on t.id = g.giving_to
    ), '[]'::json)
  );
end $$;

create or replace function public.set_joining(p_admin text, p_open boolean)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_err text := public.check_admin(p_admin);
begin
  if v_err is not null then return json_build_object('error', v_err); end if;
  update event set joining_open = coalesce(p_open, true) where id = 1;
  return json_build_object('joining_open', coalesce(p_open, true));
end $$;

-- Shuffle everyone into one big circle: each person gives to the next one.
-- Nobody gets themselves and no two people swap. Needs at least 3 guests.
-- If two neighbours in the circle are an excluded pair, shuffle again (up to 500 tries).
create or replace function public.draw_names(p_admin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare
  v_err text := public.check_admin(p_admin);
  v_ids uuid[];
  n int;
  i int;
  tries int := 0;
  ok boolean;
begin
  if v_err is not null then return json_build_object('error', v_err); end if;
  if (select drawn from event) then raise exception 'already drawn, start over first'; end if;
  if (select count(*) from guests) < 3 then raise exception 'need at least 3 guests'; end if;

  loop
    tries := tries + 1;
    select array_agg(id order by random()) into v_ids from guests;
    n := array_length(v_ids, 1);
    ok := true;
    for i in 1..n loop
      if exists (
        select 1 from exclusions e
        join guests a on a.id = v_ids[i]
        join guests b on b.id = v_ids[(i % n) + 1]
        where (lower(a.name) = e.name_a and lower(b.name) = e.name_b)
           or (lower(a.name) = e.name_b and lower(b.name) = e.name_a)
      ) then
        ok := false;
        exit;
      end if;
    end loop;
    exit when ok;
    if tries >= 500 then raise exception 'could not find a draw that respects the exclusions'; end if;
  end loop;

  for i in 1..n loop
    update guests set giving_to = v_ids[(i % n) + 1] where id = v_ids[i];
  end loop;
  update event set drawn = true where id = 1;

  return json_build_object('drawn', true, 'count', n);
end $$;

create or replace function public.reset_draw(p_admin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_err text := public.check_admin(p_admin);
begin
  if v_err is not null then return json_build_object('error', v_err); end if;
  update guests set giving_to = null, viewed_at = null, failed_attempts = 0 where id is not null;
  update event set drawn = false where id = 1;
  return json_build_object('drawn', false);
end $$;

create or replace function public.unlock_guest(p_admin text, p_name text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_err text := public.check_admin(p_admin);
begin
  if v_err is not null then return json_build_object('error', v_err); end if;
  update guests set failed_attempts = 0 where lower(name) = lower(btrim(coalesce(p_name, '')));
  return json_build_object('ok', true);
end $$;

create or replace function public.remove_guest(p_admin text, p_name text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_err text := public.check_admin(p_admin);
begin
  if v_err is not null then return json_build_object('error', v_err); end if;
  if (select drawn from event) then raise exception 'start over before removing guests'; end if;
  delete from guests where lower(name) = lower(btrim(coalesce(p_name, '')));
  return json_build_object('ok', true);
end $$;

-- PERMISSIONS ----------------------------------------------------------------
-- Functions are public by default. Close them all, then open only what the page needs.

revoke execute on function public.check_admin(text) from public, anon, authenticated;
revoke execute on function public.event_status() from public;
revoke execute on function public.join_event(text, text, text) from public;
revoke execute on function public.reveal_match(text, text) from public;
revoke execute on function public.host_report(text, boolean) from public;
revoke execute on function public.set_joining(text, boolean) from public;
revoke execute on function public.draw_names(text) from public;
revoke execute on function public.reset_draw(text) from public;
revoke execute on function public.unlock_guest(text, text) from public;
revoke execute on function public.remove_guest(text, text) from public;

grant execute on function public.event_status() to anon;
grant execute on function public.join_event(text, text, text) to anon;
grant execute on function public.reveal_match(text, text) to anon;
grant execute on function public.host_report(text, boolean) to anon;
grant execute on function public.set_joining(text, boolean) to anon;
grant execute on function public.draw_names(text) to anon;
grant execute on function public.reset_draw(text) to anon;
grant execute on function public.unlock_guest(text, text) to anon;
grant execute on function public.remove_guest(text, text) to anon;

insert into public.exclusions (name_a, name_b) values
  ('brie', 'dakota'),
  ('tyler', 'lydia porter'),
  ('hannah', 'jeremy')
on conflict do nothing;

alter table public.event add column if not exists joining_open boolean not null default true;

notify pgrst, 'reload schema';
