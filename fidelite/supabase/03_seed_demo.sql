-- DEMO DATA for showing the system to prospects. Run ONLY on a demo project, never for a real client.
-- Creates ~40 customers and 5 weeks of activity. Safe to run again (it deletes the previous demo data first).
-- Demo cards you can open directly (replace the domain):
--   https://YOUR-DEMO.vercel.app/card/#DEMOcardAmina7sur10xxxxxxxxxxxxxxxxxxxxxxxx   (7/10)
--   https://YOUR-DEMO.vercel.app/card/#DEMOcardYoussefPleinxxxxxxxxxxxxxxxxxxxxxxx   (10/10, reward ready)
-- Search by phone on the staff screen: 06 00 00 00 01 (Amina), 06 00 00 00 02 (Youssef).

begin;
delete from public.customers where phone like '+2126000000%' or phone like '+2127000000%';

update public.settings set business_name = 'Dar Zitoun', stamps_required = 10, cooldown_minutes = 180,
  reward_text_fr = '1 repas offert', reward_text_ar = 'وجبة مجانية' where id = 1;

-- two fixed demo cards
insert into public.customers (phone, first_name, email, consent_marketing, consent_at, card_token, stamps, total_visits,
                              rewards_redeemed, last_stamp_at, created_at)
values
  ('+212600000001', 'Amina', 'amina@exemple.ma', true, now() - interval '30 days',
   'DEMOcardAmina7sur10xxxxxxxxxxxxxxxxxxxxxxxx', 7, 17, 1, now() - interval '2 days', now() - interval '30 days'),
  ('+212600000002', 'Youssef', null, true, now() - interval '34 days',
   'DEMOcardYoussefPleinxxxxxxxxxxxxxxxxxxxxxxx', 10, 20, 1, now() - interval '1 day', now() - interval '34 days');

-- 38 more customers with random progress
with names(n, fname) as (
  select row_number() over (), x from unnest(array[
    'Fatima','Mohamed','Khadija','Omar','Salma','Hamza','Imane','Mehdi','Sara','Ayoub','Nadia','Karim','Houda','Anas',
    'Meryem','Rachid','Zineb','Adil','Hajar','Soufiane','Laila','Yassine','Ghita','Ilyas','Kenza','Reda','Asmae','Bilal',
    'Nora','Hicham','Chaimae','Amine','Loubna','Othmane','Wiam','Tarik','Siham','Badr']) x
)
insert into public.customers (phone, first_name, consent_marketing, consent_at, card_token, stamps, total_visits,
                              rewards_redeemed, last_stamp_at, created_at)
select '+2127000000' || lpad(n::text, 2, '0'), fname, (n % 3 <> 0), case when n % 3 <> 0 then c_at end,
       rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '='),
       v % 10, v, v / 10, case when v > 0 then now() - (random() * interval '6 days') end, c_at
from (select n, fname, (random() * 24)::int as v, now() - (random() * interval '35 days') as c_at from names) s;

-- activity log: one 'stamp' row per visit (spread over the last 5 weeks) and one 'redeem' per reward
insert into public.activity_log (customer_id, staff_id, staff_name, action, stamps_after, created_at)
select c.id, null, (array['Yassine (démo)','Salma (démo)','Nour (démo)'])[1 + (g % 3)], 'stamp',
       1 + ((g - 1) % 10), c.created_at + (now() - c.created_at) * g / (c.total_visits + 1)
from public.customers c, generate_series(1, c.total_visits) g
where c.phone like '+2126000000%' or c.phone like '+2127000000%';

insert into public.activity_log (customer_id, staff_id, staff_name, action, stamps_after, created_at)
select c.id, null, 'Salma (démo)', 'redeem', 0, c.created_at + (now() - c.created_at) * (g * 10) / (c.total_visits + 1)
from public.customers c, generate_series(1, c.rewards_redeemed) g
where c.rewards_redeemed > 0 and (c.phone like '+2126000000%' or c.phone like '+2127000000%');

commit;
select count(*) as demo_customers from public.customers;
