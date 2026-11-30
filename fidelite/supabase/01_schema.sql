-- =====================================================================================================
-- Loyalty card template: database schema, security and functions.
-- Run this ONCE in a NEW Supabase project (SQL editor → paste → Run). Then run 02_settings.sql.
-- It is safe to run again: every object is created with "if not exists" / "create or replace".
--
-- Security model (deny by default):
--   * RLS is ON for every table and there is NO policy: the API roles (anon, authenticated) cannot read or write
--     any row directly. Table privileges are also revoked, as a second lock.
--   * The browser can only call the functions below. Each one is SECURITY DEFINER with an empty search_path.
--   * anon (publishable key, not signed in) may ONLY: register_customer() and get_card(token).
--   * Signed-in staff (a row in public.staff, active) may look up a card, add a stamp, redeem a reward.
--   * The owner (role 'owner') also gets the dashboard, the CSV export and staff management.
-- =====================================================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema private from anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------- tables

-- One row only. The SERVER rules (stamps needed, time between stamps, rate limits) live here.
-- config.js only displays them; 02_settings.sql (made by scripts/apply-config.mjs) keeps both in sync.
create table if not exists public.settings (
  id                 int primary key default 1 check (id = 1),
  business_name      text not null default 'Mon commerce',
  stamps_required    int  not null default 10  check (stamps_required between 1 and 50),
  cooldown_minutes   int  not null default 180 check (cooldown_minutes between 0 and 10080),
  reward_text_fr     text not null default '1 repas offert',
  reward_text_ar     text not null default 'وجبة مجانية',
  timezone           text not null default 'Africa/Casablanca',
  reg_per_ip_10min   int  not null default 3,
  reg_per_ip_day     int  not null default 10,
  reg_global_hour    int  not null default 150,
  retention_months   int  not null default 24 check (retention_months between 1 and 120)
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.staff (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  role         text not null default 'staff' check (role in ('owner', 'staff')),
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.customers (
  id                uuid primary key default gen_random_uuid(),
  phone             text not null unique check (phone ~ '^\+212[67][0-9]{8}$'),
  first_name        text not null check (char_length(first_name) between 1 and 50),
  email             text check (email is null or (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  consent_marketing boolean not null default false,
  consent_at        timestamptz,
  card_token        text not null unique check (card_token ~ '^[A-Za-z0-9_-]{43}$'),
  stamps            int  not null default 0 check (stamps >= 0),
  total_visits      int  not null default 0 check (total_visits >= 0),
  rewards_redeemed  int  not null default 0 check (rewards_redeemed >= 0),
  last_stamp_at     timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists customers_created_at_idx on public.customers (created_at);
create index if not exists customers_visits_idx on public.customers (total_visits desc);

create table if not exists public.activity_log (
  id           bigint generated always as identity primary key,
  customer_id  uuid not null references public.customers (id) on delete cascade,
  staff_id     uuid references public.staff (user_id) on delete set null,
  staff_name   text not null,
  action       text not null check (action in ('stamp', 'redeem')),
  stamps_after int  not null,
  created_at   timestamptz not null default now()
);
create index if not exists activity_log_created_at_idx on public.activity_log (created_at desc);
create index if not exists activity_log_customer_idx on public.activity_log (customer_id);
create index if not exists activity_log_staff_idx on public.activity_log (staff_id);

create table if not exists public.registration_attempts (
  id         bigint generated always as identity primary key,
  ip_hash    text not null,
  created_at timestamptz not null default now()
);
create index if not exists registration_attempts_ip_idx on public.registration_attempts (ip_hash, created_at);
create index if not exists registration_attempts_created_idx on public.registration_attempts (created_at);

-- Secret salt for hashing IP addresses (never leaves the database).
create table if not exists private.secrets (
  id      int primary key default 1 check (id = 1),
  ip_salt text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into private.secrets (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------- lock every table

alter table public.settings              enable row level security;
alter table public.staff                 enable row level security;
alter table public.customers             enable row level security;
alter table public.activity_log          enable row level security;
alter table public.registration_attempts enable row level security;
alter table private.secrets              enable row level security;
-- No policies on purpose: with RLS on and no policy, every row is hidden from the API roles.

revoke all on all tables    in schema public from public;
revoke all on all sequences in schema public from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables    in schema public from anon, authenticated';
    execute 'revoke all on all sequences in schema public from anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------- private helpers (not reachable from the API)

-- '06 12 34 56 78', '+212 612-345678', '00212612345678', '212612345678' → '+212612345678'. Anything else → null.
create or replace function private.normalize_phone(p text)
returns text language plpgsql immutable set search_path = '' as $$
declare d text;
begin
  if p is null then return null; end if;
  d := regexp_replace(p, '[\s\.\-\(\)/]', '', 'g');
  if d ~ '^00212' then d := '+212' || substr(d, 6);
  elsif d ~ '^212[0-9]{9}$' then d := '+' || d;
  elsif d ~ '^0[0-9]{9}$' then d := '+212' || substr(d, 2);
  elsif d ~ '^\+2120[0-9]{9}$' then d := '+212' || substr(d, 6); -- "+212 06…"
  end if;
  if d ~ '^\+212[67][0-9]{8}$' then return d; end if;
  return null;
end $$;

-- '+212612345678' → '06••••••78'
create or replace function private.mask_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select '0' || substr(p, 5, 1) || '••••••' || right(p, 2)
$$;

-- The signed-in user's staff row, or an error. Every staff function starts with this.
create or replace function private.require_staff(p_owner_only boolean default false)
returns public.staff language plpgsql stable security definer set search_path = '' as $$
declare s public.staff;
begin
  select * into s from public.staff where user_id = auth.uid() and active;
  if not found then
    raise exception 'not_staff' using errcode = '42501';
  end if;
  if p_owner_only and s.role <> 'owner' then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  return s;
end $$;

-- What the staff screen shows about one customer.
create or replace function private.customer_json(c public.customers)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare st public.settings; next_at timestamptz;
begin
  select * into st from public.settings where id = 1;
  if c.last_stamp_at is not null then
    next_at := c.last_stamp_at + make_interval(mins => st.cooldown_minutes);
    if next_at <= now() then next_at := null; end if;
  end if;
  return jsonb_build_object(
    'id', c.id,
    'first_name', c.first_name,
    'phone_masked', private.mask_phone(c.phone),
    'stamps', c.stamps,
    'stamps_required', st.stamps_required,
    'reward_ready', c.stamps >= st.stamps_required,
    'total_visits', c.total_visits,
    'rewards_redeemed', c.rewards_redeemed,
    'last_stamp_at', c.last_stamp_at,
    'next_stamp_at', next_at,
    'created_at', c.created_at
  );
end $$;

-- ---------------------------------------------------------------- PUBLIC (anon) functions

-- Register a new customer. Returns {"ok":true,"token":"…"} or {"ok":false,"error":"invalid_phone" |
-- "invalid_name" | "invalid_email" | "phone_exists" | "rate_limited"}.
-- p_website is a honeypot: the form hides it from people; bots fill it.
create or replace function public.register_customer(
  p_phone text, p_first_name text, p_email text default null, p_consent boolean default false,
  p_website text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  st      public.settings;
  hdrs    jsonb;
  ip      text;
  iph     text;
  v_phone text;
  fname   text;
  mail    text;
  tok     text;
  new_id  uuid;
begin
  select * into st from public.settings where id = 1;

  -- who is calling (Supabase passes the client IP in x-forwarded-for; the first entry is the client)
  begin
    hdrs := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then hdrs := null;
  end;
  ip := coalesce(nullif(trim(split_part(hdrs ->> 'x-forwarded-for', ',', 1)), ''),
                 hdrs ->> 'cf-connecting-ip', hdrs ->> 'x-real-ip', 'unknown');
  select encode(sha256(convert_to(ip || s.ip_salt, 'UTF8')), 'hex') into iph from private.secrets s where s.id = 1;

  -- rate limits (checked BEFORE recording, so a blocked caller cannot fill the global counter)
  if (select count(*) from public.registration_attempts
       where ip_hash = iph and created_at > now() - interval '10 minutes') >= st.reg_per_ip_10min
  or (select count(*) from public.registration_attempts
       where ip_hash = iph and created_at > now() - interval '1 day') >= st.reg_per_ip_day
  or (select count(*) from public.registration_attempts
       where created_at > now() - interval '1 hour') >= st.reg_global_hour then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  insert into public.registration_attempts (ip_hash) values (iph);

  -- house-keeping: forget attempts older than 7 days
  if random() < 0.05 then
    delete from public.registration_attempts where created_at < now() - interval '7 days';
  end if;

  if coalesce(p_website, '') <> '' then
    return jsonb_build_object('ok', false, 'error', 'invalid_name');
  end if;

  v_phone := private.normalize_phone(p_phone);
  if v_phone is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_phone');
  end if;

  fname := regexp_replace(trim(coalesce(p_first_name, '')), '\s+', ' ', 'g');
  if char_length(fname) < 1 or char_length(fname) > 50 or fname ~ '[<>{}\[\]\\/@0-9]' then
    return jsonb_build_object('ok', false, 'error', 'invalid_name');
  end if;

  mail := nullif(lower(trim(coalesce(p_email, ''))), '');
  if mail is not null and (char_length(mail) > 254 or mail !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    return jsonb_build_object('ok', false, 'error', 'invalid_email');
  end if;

  tok := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');

  insert into public.customers (phone, first_name, email, consent_marketing, consent_at, card_token)
  values (v_phone, fname, mail, coalesce(p_consent, false),
          case when coalesce(p_consent, false) then now() end, tok)
  on conflict on constraint customers_phone_key do nothing
  returning id into new_id;

  if new_id is null then
    return jsonb_build_object('ok', false, 'error', 'phone_exists');
  end if;
  return jsonb_build_object('ok', true, 'token', tok);
end $$;

-- Read ONE card by its secret token. Never returns the phone, the e-mail or the id.
create or replace function public.get_card(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.customers; st public.settings;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into c from public.customers where card_token = p_token;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into st from public.settings where id = 1;
  return jsonb_build_object(
    'ok', true,
    'first_name', c.first_name,
    'stamps', c.stamps,
    'stamps_required', st.stamps_required,
    'reward_ready', c.stamps >= st.stamps_required,
    'rewards_redeemed', c.rewards_redeemed,
    'reward_text_fr', st.reward_text_fr,
    'reward_text_ar', st.reward_text_ar,
    'last_visit', c.last_stamp_at,
    'member_since', c.created_at
  );
end $$;

-- ---------------------------------------------------------------- STAFF functions (signed in)

-- Who am I? Used by every staff page.
create or replace function public.staff_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.staff; st public.settings;
begin
  s := private.require_staff();
  select * into st from public.settings where id = 1;
  return jsonb_build_object('display_name', s.display_name, 'role', s.role,
    'stamps_required', st.stamps_required, 'cooldown_minutes', st.cooldown_minutes);
end $$;

create or replace function public.staff_find_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.customers;
begin
  perform private.require_staff();
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into c from public.customers where card_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'customer', private.customer_json(c));
end $$;

-- Exact match only: staff cannot list or browse customers.
create or replace function public.staff_find_by_phone(p_phone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.customers; ph text;
begin
  perform private.require_staff();
  ph := private.normalize_phone(p_phone);
  if ph is null then return jsonb_build_object('ok', false, 'error', 'invalid_phone'); end if;
  select * into c from public.customers where phone = ph;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'customer', private.customer_json(c));
end $$;

-- +1 visit. Refuses during the cool-down and when the card is already full (redeem first).
create or replace function public.add_stamp(p_customer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s public.staff; st public.settings; c public.customers; next_at timestamptz;
begin
  s := private.require_staff();
  select * into st from public.settings where id = 1;
  select * into c from public.customers where id = p_customer_id for update;  -- row lock: no double stamp
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  if c.stamps >= st.stamps_required then
    return jsonb_build_object('ok', false, 'error', 'card_full', 'customer', private.customer_json(c));
  end if;
  if c.last_stamp_at is not null then
    next_at := c.last_stamp_at + make_interval(mins => st.cooldown_minutes);
    if next_at > now() then
      return jsonb_build_object('ok', false, 'error', 'cooldown', 'next_stamp_at', next_at,
                                'customer', private.customer_json(c));
    end if;
  end if;

  update public.customers
     set stamps = stamps + 1, total_visits = total_visits + 1, last_stamp_at = now()
   where id = c.id
   returning * into c;
  insert into public.activity_log (customer_id, staff_id, staff_name, action, stamps_after)
  values (c.id, s.user_id, s.display_name, 'stamp', c.stamps);
  return jsonb_build_object('ok', true, 'customer', private.customer_json(c));
end $$;

-- Give the reward. Only when the card is full; the card goes back to 0.
create or replace function public.redeem_reward(p_customer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s public.staff; st public.settings; c public.customers;
begin
  s := private.require_staff();
  select * into st from public.settings where id = 1;
  select * into c from public.customers where id = p_customer_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if c.stamps < st.stamps_required then
    return jsonb_build_object('ok', false, 'error', 'not_full', 'customer', private.customer_json(c));
  end if;
  update public.customers
     set stamps = 0, rewards_redeemed = rewards_redeemed + 1
   where id = c.id
   returning * into c;
  insert into public.activity_log (customer_id, staff_id, staff_name, action, stamps_after)
  values (c.id, s.user_id, s.display_name, 'redeem', c.stamps);
  return jsonb_build_object('ok', true, 'customer', private.customer_json(c));
end $$;

-- ---------------------------------------------------------------- OWNER functions

create or replace function public.owner_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare st public.settings; week_start timestamptz;
begin
  perform private.require_staff(true);
  select * into st from public.settings where id = 1;
  -- Monday 00:00 in the shop's time zone
  week_start := date_trunc('week', now() at time zone st.timezone) at time zone st.timezone;
  return jsonb_build_object(
    'total_customers',   (select count(*) from public.customers),
    'new_this_week',     (select count(*) from public.customers where created_at >= week_start),
    'visits_this_week',  (select count(*) from public.activity_log where action = 'stamp' and created_at >= week_start),
    'rewards_this_week', (select count(*) from public.activity_log where action = 'redeem' and created_at >= week_start),
    'rewards_total',     (select count(*) from public.activity_log where action = 'redeem'),
    'consented',         (select count(*) from public.customers where consent_marketing),
    'cards_full',        (select count(*) from public.customers where stamps >= st.stamps_required),
    'week_start',        week_start,
    'top_customers', coalesce((
      select jsonb_agg(t order by t.total_visits desc, t.created_at)
      from (select first_name, private.mask_phone(phone) as phone_masked, total_visits, rewards_redeemed,
                   stamps, last_stamp_at, created_at
              from public.customers
             where total_visits > 0
             order by total_visits desc, created_at
             limit 10) t), '[]'::jsonb)
  );
end $$;

create or replace function public.owner_activity(
  p_from timestamptz default null, p_to timestamptz default null, p_action text default null,
  p_limit int default 50, p_offset int default 0
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff(true);
  return coalesce((
    select jsonb_agg(r order by r.created_at desc)
    from (select l.id, l.created_at, l.action, l.staff_name, l.stamps_after,
                 c.first_name, private.mask_phone(c.phone) as phone_masked
            from public.activity_log l
            join public.customers c on c.id = l.customer_id
           where (p_from is null or l.created_at >= p_from)
             and (p_to is null or l.created_at < p_to)
             and (p_action is null or l.action = p_action)
           order by l.created_at desc
           limit least(greatest(coalesce(p_limit, 50), 1), 500)
          offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb);
end $$;

-- Customers who said YES to offers (law 09-08): first name + phone, for WhatsApp/SMS campaigns.
create or replace function public.owner_export_consented()
returns table (first_name text, phone text, consent_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff(true);
  return query
    select c.first_name, c.phone, c.consent_at
      from public.customers c
     where c.consent_marketing
     order by c.created_at;
end $$;

-- Right to erasure (law 09-08): the owner deletes a customer on request, by phone number.
create or replace function public.owner_delete_customer(p_phone text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare ph text; n int;
begin
  perform private.require_staff(true);
  ph := private.normalize_phone(p_phone);
  if ph is null then return jsonb_build_object('ok', false, 'error', 'invalid_phone'); end if;
  delete from public.customers where phone = ph;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', n > 0, 'error', case when n = 0 then 'not_found' end);
end $$;

create or replace function public.owner_list_staff()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff(true);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', s.user_id, 'display_name', s.display_name, 'role', s.role, 'active', s.active,
             'email', u.email, 'created_at', s.created_at, 'last_sign_in_at', u.last_sign_in_at,
             'is_me', s.user_id = auth.uid())
           order by s.role, s.created_at)
      from public.staff s join auth.users u on u.id = s.user_id), '[]'::jsonb);
end $$;

-- Change a staff member's name / role / active flag. The owner cannot lock themselves out.
create or replace function public.owner_set_staff(
  p_user_id uuid, p_display_name text default null, p_role text default null, p_active boolean default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me public.staff;
begin
  me := private.require_staff(true);
  if p_user_id = me.user_id and (coalesce(p_role, 'owner') <> 'owner' or p_active is false) then
    return jsonb_build_object('ok', false, 'error', 'cannot_change_self');
  end if;
  if p_role is not null and p_role not in ('owner', 'staff') then
    return jsonb_build_object('ok', false, 'error', 'invalid_role');
  end if;
  if p_display_name is not null and char_length(trim(p_display_name)) not between 1 and 60 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name');
  end if;
  update public.staff
     set display_name = coalesce(nullif(trim(p_display_name), ''), display_name),
         role = coalesce(p_role, role),
         active = coalesce(p_active, active)
   where user_id = p_user_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- First owner, ONLY from the SQL editor (not callable from the API):
--   select private.bootstrap_owner('owner@example.com', 'Prénom');
create or replace function private.bootstrap_owner(p_email text, p_display_name text default 'Propriétaire')
returns text language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid;
begin
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    return 'No user with this e-mail. Create it first in Authentication → Users → Add user.';
  end if;
  insert into public.staff (user_id, display_name, role, active)
  values (uid, p_display_name, 'owner', true)
  on conflict (user_id) do update set role = 'owner', active = true, display_name = excluded.display_name;
  return 'OK: ' || p_email || ' is now owner.';
end $$;

-- Privacy: delete customers with no visit for retention_months (and their log, by cascade).
create or replace function private.purge_inactive()
returns int language plpgsql volatile security definer set search_path = '' as $$
declare st public.settings; n int;
begin
  select * into st from public.settings where id = 1;
  delete from public.customers
   where coalesce(last_stamp_at, created_at) < now() - make_interval(months => st.retention_months);
  get diagnostics n = row_count;
  delete from public.registration_attempts where created_at < now() - interval '7 days';
  return n;
end $$;

-- Run the purge every night at 03:17 if pg_cron is available (it is on Supabase: Database → Extensions).
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'loyalty-purge-inactive';
    perform cron.schedule('loyalty-purge-inactive', '17 3 * * *', 'select private.purge_inactive()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%). Enable it in Database → Extensions and run this file again.', sqlerrm;
end $$;

-- ---------------------------------------------------------------- function permissions

-- Nobody may call anything by default (Supabase grants EXECUTE to anon/authenticated on new functions)...
revoke all on all functions in schema public  from public;
revoke all on all functions in schema private from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all functions in schema public  from anon, authenticated';
    execute 'revoke all on all functions in schema private from anon, authenticated';
    -- ...then exactly what each role needs:
    execute 'grant execute on function public.register_customer(text, text, text, boolean, text) to anon, authenticated';
    execute 'grant execute on function public.get_card(text) to anon, authenticated';
    execute 'grant execute on function public.staff_me() to authenticated';
    execute 'grant execute on function public.staff_find_by_token(text) to authenticated';
    execute 'grant execute on function public.staff_find_by_phone(text) to authenticated';
    execute 'grant execute on function public.add_stamp(uuid) to authenticated';
    execute 'grant execute on function public.redeem_reward(uuid) to authenticated';
    execute 'grant execute on function public.owner_stats() to authenticated';
    execute 'grant execute on function public.owner_activity(timestamptz, timestamptz, text, int, int) to authenticated';
    execute 'grant execute on function public.owner_export_consented() to authenticated';
    execute 'grant execute on function public.owner_delete_customer(text) to authenticated';
    execute 'grant execute on function public.owner_list_staff() to authenticated';
    execute 'grant execute on function public.owner_set_staff(uuid, text, text, boolean) to authenticated';
  end if;
end $$;

-- Future functions created by this role in public are NOT callable by the API unless granted explicitly.
alter default privileges in schema public revoke execute on functions from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'alter default privileges in schema public revoke execute on functions from anon, authenticated';
    execute 'alter default privileges in schema public revoke all on tables from anon, authenticated';
  end if;
end $$;
