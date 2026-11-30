-- LOCAL TESTS: run after 00_fake_supabase.sql and 01_schema.sql. Stops at the first failure (ON_ERROR_STOP).
\set ON_ERROR_STOP on
\set QUIET on

-- test helpers (invoker rights: they run with the role that calls them)
create schema tst;
grant usage on schema tst to anon, authenticated;
create function tst.denied(q text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when insufficient_privilege then return true;   -- 42501: permission denied / not_staff
         when undefined_function then return true;         -- function not visible
end $$;
create function tst.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', label; end if;
  raise notice 'PASS: %', label;
end $$;
grant execute on all functions in schema tst to anon, authenticated;
create table tst.vars (k text primary key, v text);
grant all on tst.vars to anon, authenticated;

-- people
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'owner@test.ma'),
  ('00000000-0000-0000-0000-00000000000b', 'staff@test.ma'),
  ('00000000-0000-0000-0000-00000000000c', 'stranger@test.ma'),
  ('00000000-0000-0000-0000-00000000000d', 'former@test.ma');
select private.bootstrap_owner('owner@test.ma', 'Nour');
insert into public.staff (user_id, display_name, role) values
  ('00000000-0000-0000-0000-00000000000b', 'Yassine', 'staff');
insert into public.staff (user_id, display_name, role, active) values
  ('00000000-0000-0000-0000-00000000000d', 'Ancien', 'staff', false);
update public.settings set stamps_required = 3, cooldown_minutes = 180;

\echo '--- anon (publishable key, not signed in) ---'
set role anon;
set request.jwt.claims = '{"role":"anon"}';
set request.headers = '{"x-forwarded-for":"41.250.1.1, 10.0.0.1"}';

select tst.ok((public.register_customer('06 12 34 56 78', 'Amina', 'amina@example.ma', true) ->> 'ok')::boolean,
              'anon can register a customer (06 12 34 56 78)');
select tst.ok(public.register_customer('+212612345678', 'Amina bis') ->> 'error' = 'phone_exists',
              'same number in another format → phone_exists, no duplicate');
select tst.ok(public.register_customer('0512345678', 'Fixe') ->> 'error' = 'invalid_phone',
              'landline 05… refused (mobile only)');
-- 3 attempts already from this IP in 10 minutes → blocked
select tst.ok(public.register_customer('0700000001', 'Bot') ->> 'error' = 'rate_limited',
              'rate limit: 4th attempt from the same IP within 10 minutes is refused');
set request.headers = '{"x-forwarded-for":"41.250.2.2"}';
select tst.ok(public.register_customer('0700000002', 'Robot', null, false, 'http://spam') ->> 'error' = 'invalid_name',
              'honeypot filled → refused');
select tst.ok(public.register_customer('0700000003', '<script>') ->> 'error' = 'invalid_name',
              'name with < > refused');
set request.headers = '{"x-forwarded-for":"41.250.3.3"}';
select tst.ok(public.register_customer('0700000004', 'Karim', 'pas-un-email') ->> 'error' = 'invalid_email',
              'bad e-mail refused');
select tst.ok((public.register_customer('0700000004', 'Karim') ->> 'ok')::boolean, 'Karim registered (no e-mail, no consent)');

-- direct table access: everything denied
select tst.ok(tst.denied('select * from public.customers'), 'anon cannot SELECT customers');
select tst.ok(tst.denied('select * from public.activity_log'), 'anon cannot SELECT activity_log');
select tst.ok(tst.denied('select * from public.staff'), 'anon cannot SELECT staff');
select tst.ok(tst.denied('select * from public.settings'), 'anon cannot SELECT settings');
select tst.ok(tst.denied('select * from public.registration_attempts'), 'anon cannot SELECT registration_attempts');
select tst.ok(tst.denied($q$insert into public.customers (phone, first_name, card_token) values ('+212699999999','X', repeat('a',43))$q$),
              'anon cannot INSERT into customers directly');
select tst.ok(tst.denied('update public.customers set stamps = 99'), 'anon cannot UPDATE stamps directly');
select tst.ok(tst.denied('delete from public.customers'), 'anon cannot DELETE customers');
select tst.ok(tst.denied('select * from private.secrets'), 'anon cannot read the private schema');
-- staff / owner functions: denied
select tst.ok(tst.denied($q$select public.add_stamp('00000000-0000-0000-0000-000000000000')$q$), 'anon cannot call add_stamp');
select tst.ok(tst.denied($q$select public.redeem_reward('00000000-0000-0000-0000-000000000000')$q$), 'anon cannot call redeem_reward');
select tst.ok(tst.denied($q$select public.staff_find_by_phone('0612345678')$q$), 'anon cannot search by phone');
select tst.ok(tst.denied($q$select public.staff_find_by_token('x')$q$), 'anon cannot call staff_find_by_token');
select tst.ok(tst.denied('select public.owner_stats()'), 'anon cannot read stats');
select tst.ok(tst.denied('select * from public.owner_export_consented()'), 'anon cannot export customers');
select tst.ok(tst.denied('select public.owner_list_staff()'), 'anon cannot list staff');
select tst.ok(tst.denied($q$select private.bootstrap_owner('stranger@test.ma')$q$), 'anon cannot make itself owner');
select tst.ok(tst.denied($q$select private.normalize_phone('x')$q$), 'anon cannot call private helpers');

-- get_card: only with the exact token, only safe fields
reset role;
insert into tst.vars values ('tok_amina', (select card_token from public.customers where first_name = 'Amina'))
  on conflict (k) do update set v = excluded.v;
insert into tst.vars values ('id_amina', (select id::text from public.customers where first_name = 'Amina'));
insert into tst.vars values ('id_karim', (select id::text from public.customers where first_name = 'Karim'));
select tst.ok((select length(v) = 43 from tst.vars where k = 'tok_amina'), 'token is 43 characters (256 random bits)');
select tst.ok((select card_token !~ '612345678' from public.customers where first_name = 'Amina'), 'token does not contain the phone');
set role anon;
select tst.ok((public.get_card((select v from tst.vars where k = 'tok_amina')) ->> 'first_name') = 'Amina', 'anon reads its own card with the token');
select tst.ok(not (public.get_card((select v from tst.vars where k = 'tok_amina')) ?| array['phone','email','id','card_token']),
              'get_card never returns phone, e-mail, id or token');
select tst.ok(public.get_card(repeat('A', 43)) ->> 'error' = 'not_found', 'a guessed token finds nothing');
select tst.ok(public.get_card('%') ->> 'error' = 'not_found', 'wildcards do not work');
select tst.ok(public.get_card(null) ->> 'error' = 'not_found', 'null token finds nothing');

\echo '--- signed in but NOT staff (e.g. someone who managed to sign up) ---'
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000c"}';
select tst.ok(tst.denied($q$select public.add_stamp('$q$ || (select v from tst.vars where k='id_amina') || $q$')$q$), 'non-staff user cannot add a stamp');
select tst.ok(tst.denied('select public.staff_me()'), 'non-staff user is not staff');
select tst.ok(tst.denied('select * from public.customers'), 'authenticated cannot SELECT customers');
select tst.ok(tst.denied('update public.customers set stamps = 99'), 'authenticated cannot UPDATE stamps');

\echo '--- deactivated staff ---'
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000d"}';
select tst.ok(tst.denied($q$select public.add_stamp('$q$ || (select v from tst.vars where k='id_amina') || $q$')$q$), 'deactivated staff cannot add a stamp');

\echo '--- staff ---'
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b"}';
select tst.ok(public.staff_me() ->> 'role' = 'staff', 'staff_me works for staff');
select tst.ok(public.staff_find_by_token((select v from tst.vars where k='tok_amina')) -> 'customer' ->> 'first_name' = 'Amina', 'staff finds a card by token (scan)');
select tst.ok(public.staff_find_by_phone('0612345678') -> 'customer' ->> 'phone_masked' = '06••••••78', 'staff finds by phone; phone is masked');
select tst.ok(public.staff_find_by_phone('061234') ->> 'error' = 'invalid_phone', 'partial phone search refused (no browsing)');
select tst.ok(tst.denied('select * from public.customers'), 'staff cannot SELECT customers directly');
select tst.ok(tst.denied('update public.customers set stamps = 99'), 'staff cannot edit points directly');
select tst.ok(tst.denied('insert into public.activity_log (customer_id, staff_name, action, stamps_after) values (gen_random_uuid(), $$x$$, $$stamp$$, 1)'),
              'staff cannot write the log directly');
select tst.ok(tst.denied('select public.owner_stats()'), 'staff cannot see owner stats');
select tst.ok(tst.denied('select * from public.owner_export_consented()'), 'staff cannot export');
select tst.ok(tst.denied('select public.owner_list_staff()'), 'staff cannot manage staff');

select tst.ok((public.add_stamp((select v::uuid from tst.vars where k='id_amina')) ->> 'ok')::boolean, '+1 visit works');
select tst.ok(public.add_stamp((select v::uuid from tst.vars where k='id_amina')) ->> 'error' = 'cooldown', 'second stamp right away → cooldown (3 h)');
select tst.ok(public.redeem_reward((select v::uuid from tst.vars where k='id_amina')) ->> 'error' = 'not_full', 'redeem refused when card is not full');

-- fast-forward time: pretend the last stamp was 4 hours ago, twice
reset role;
update public.customers set last_stamp_at = now() - interval '4 hours' where first_name = 'Amina';
set role authenticated;
select tst.ok((public.add_stamp((select v::uuid from tst.vars where k='id_amina')) -> 'customer' ->> 'stamps')::int = 2, 'after 4 h: stamp 2/3');
reset role;
update public.customers set last_stamp_at = now() - interval '4 hours' where first_name = 'Amina';
set role authenticated;
select tst.ok((public.add_stamp((select v::uuid from tst.vars where k='id_amina')) -> 'customer' ->> 'reward_ready')::boolean, 'stamp 3/3 → reward ready');
reset role;
update public.customers set last_stamp_at = now() - interval '4 hours' where first_name = 'Amina';
set role authenticated;
select tst.ok(public.add_stamp((select v::uuid from tst.vars where k='id_amina')) ->> 'error' = 'card_full', 'full card: no more stamps until redeemed');
select tst.ok((public.redeem_reward((select v::uuid from tst.vars where k='id_amina')) -> 'customer' ->> 'stamps')::int = 0, 'redeem → card back to 0');
select tst.ok(public.redeem_reward((select v::uuid from tst.vars where k='id_amina')) ->> 'error' = 'not_full', 'cannot redeem twice');

set role anon;
set request.jwt.claims = '{"role":"anon"}';
select tst.ok((public.get_card((select v from tst.vars where k = 'tok_amina')) ->> 'rewards_redeemed')::int = 1, 'customer card shows 1 reward used');

\echo '--- owner ---'
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}';
select tst.ok((public.owner_stats() ->> 'total_customers')::int = 2, 'owner stats: 2 customers');
select tst.ok((public.owner_stats() ->> 'visits_this_week')::int = 3, 'owner stats: 3 visits this week');
select tst.ok((public.owner_stats() ->> 'rewards_total')::int = 1, 'owner stats: 1 reward');
select tst.ok(jsonb_array_length(public.owner_activity()) = 4, 'activity log: 3 stamps + 1 redeem');
select tst.ok(public.owner_activity() -> 0 ->> 'staff_name' = 'Yassine', 'activity log has the staff name');
select tst.ok((select count(*) = 1 and min(first_name) = 'Amina' from public.owner_export_consented()), 'export: only customers who consented (Amina, not Karim)');
select tst.ok(public.owner_set_staff('00000000-0000-0000-0000-00000000000a', null, 'staff') ->> 'error' = 'cannot_change_self', 'owner cannot demote themselves');
select tst.ok((public.owner_set_staff('00000000-0000-0000-0000-00000000000b', null, null, false) ->> 'ok')::boolean, 'owner deactivates Yassine');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b"}';
select tst.ok(tst.denied('select public.staff_me()'), 'Yassine is locked out at once');

\echo '--- concurrency guard ---'
reset role;
select tst.ok((select count(*) from pg_proc where proname = 'add_stamp' and prosecdef) = 1, 'add_stamp is SECURITY DEFINER');
select tst.ok((select bool_and('search_path=""' = any(proconfig)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname in ('public','private') and p.prosecdef), 'every SECURITY DEFINER function pins search_path');
select tst.ok((select bool_and(relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname in ('public','private') and c.relkind = 'r'), 'RLS enabled on every table');
select tst.ok((select count(*) = 0 from pg_policies where schemaname in ('public','private')), 'no RLS policy exists (deny all)');
select tst.ok((select count(*) = 2 from information_schema.routine_privileges where grantee = 'anon' and routine_schema = 'public'),
              'anon can execute exactly 2 functions (register_customer, get_card)');
\echo 'ALL TESTS PASSED'
