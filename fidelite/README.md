# Loyalty card template (carte fidélité)

A digital stamp card for restaurants and shops in Morocco. Customers scan a QR code at the counter, sign up in
30 seconds and get a card on their phone, with no app and no login. Staff scan the card and add a stamp. The owner
gets stats, an activity log and a CSV export for WhatsApp offers.

It's a **template**: each new client gets one `config.js`, one Supabase project and one Vercel project.

- Stack: static HTML/CSS/vanilla JS on Vercel + Supabase (Postgres, Auth, RLS, one Edge Function). No build step.
- Languages: French (default) and Arabic (right to left).
- Demo restaurant in this folder: **Dar Zitoun** (made up).

## Demo mode (no Supabase)

Leave `supabase.url` and `supabase.publishableKey` **empty** in `config.js` (the default here) and the site runs with
no database. `js/demo.js` plays the database in the browser with 40 demo customers, using the same rules (unique
phone, full card, owner-only pages). The time limit between stamps is 1 minute instead of 3 hours.
- Deploy to Vercel (Root Directory `fidelite`) and show it from **one phone**: data stays on each device.
- Logins: `proprietaire@demo.ma` / `demo1234` (owner) and `personnel@demo.ma` / `demo1234` (staff).
- Ready cards: `/card/#DEMOcardAmina7sur10xxxxxxxxxxxxxxxxxxxxxxxx` (7/10), `/card/#DEMOcardYoussefPleinxxxxxxxxxxxxxxxxxxxxxxx` (full).
- A yellow bar says "Mode démo" and has a **Réinitialiser** button.
- For a real client, fill in the two Supabase values and follow "New client" below.

---

## Pages

| URL | Who | What |
|---|---|---|
| `/join/` | customer | sign up: phone (Moroccan mobile, unique), first name, e-mail (optional), offers consent (unchecked) |
| `/card/#<token>` | customer | the card: stamps, reward status, QR code, install button. The token is also saved on the phone. |
| `/privacy/` | customer | short privacy notice (law 09-08) |
| `/stand/` | owner | A5 counter stand to print (QR → `/join/`) |
| `/staff/login/` | staff | e-mail + password |
| `/staff/` | staff | scan a card (camera) or search by phone → **+1 visite** / **Utiliser la récompense** |
| `/staff/dashboard/` | owner | stats, top 10, activity log, CSV export, delete a customer |
| `/staff/team/` | owner | add / deactivate / delete staff, change role, set a new password |

The QR code on the card is the card's address (`https://site/card/#<43-character random token>`), never the phone
or the database id. The token sits after the `#`, so it's never sent to Vercel's servers or logs.

---

## New client in under 30 minutes

### 1. Supabase project (8 min)
1. On supabase.com: **New project** (one per client, EU region, free plan is fine). Keep the database password for yourself.
2. **SQL Editor → New query**: paste `supabase/01_schema.sql` → **Run**.
3. **Authentication → Sign In / Providers**: turn **OFF** "Allow new users to sign up".
4. **Authentication → Users → Add user → Create new user**: the owner's e-mail and a strong password,
   with "Auto Confirm User" ticked.
5. **SQL Editor**: `select private.bootstrap_owner('owner@email.ma', 'Prénom');`
6. **Project Settings → API Keys**: copy the **Project URL** and the **Publishable key** (`sb_publishable_…`).

### 2. Edge Function for staff accounts (4 min)
**Edge Functions → Deploy a new function → Via editor**. Name it `manage-staff`, paste
`supabase/functions/manage-staff/index.ts` and **turn OFF "Verify JWT"** (the function checks the caller itself). Deploy.
Or with the CLI: `supabase functions deploy manage-staff --no-verify-jwt --project-ref <ref>`.

Optional: in **Edge Functions → Secrets**, add `ALLOWED_ORIGINS` = the client's site address, e.g. `https://carte.client.ma`.

### 3. Config (8 min)
1. Copy this folder for the client (or a new branch).
2. Edit **`config.js`**: name, logo, colours, stamps needed, reward text, time between stamps, languages, contact
   e-mail for the privacy notice, Supabase URL + **publishable** key.
3. Put the logo in `assets/` (square, 512 px or more). Run `node scripts/make-icons.mjs` to make the phone icons,
   or save two square PNGs yourself as `assets/icons/icon-192.png` and `icon-512.png`.
4. Run **`node scripts/apply-config.mjs`**. It writes `manifest.webmanifest`, `vercel.json` (security headers with
   this client's Supabase address) and `supabase/02_settings.sql`. It refuses to run if you pasted a secret key.
5. **SQL Editor**: paste `supabase/02_settings.sql` → Run. These are the rules the database enforces: stamps
   needed, time limit and spam limits. Run it again whenever you change them in `config.js`.

### 4. Vercel (5 min)
**Add New → Project** → import the repo → **Root Directory: `fidelite`** → Framework: **Other** → no build
command → Deploy. Add the client's domain if they have one, then set `siteUrl` in `config.js` to it.

### 5. Check (5 min)
- Open `/stand/`, print it on A5 (or "Save as PDF").
- Scan the stand with your phone, sign up, open the card.
- Log in on `/staff/login/` with the owner account, scan your card, press **+1 visite**.
- Optional: run the security proof: `SUPABASE_URL=… KEY=sb_publishable_… tests/rest-proof.sh`.
- **Supabase → Advisors → Security**: should be clean, apart from "RLS enabled, no policy" (info), which is on purpose.

### Which key goes where

| Key | Where |
|---|---|
| Project URL | `config.js` → `supabase.url` |
| Publishable key `sb_publishable_…` | `config.js` → `supabase.publishableKey`. It's meant to be public. |
| Secret key / `service_role` | **Nowhere.** Supabase gives it to the Edge Function automatically. Never in the repo or the browser. |
| Database password | Your password manager. The site doesn't need it. |

---

## Security

- **RLS is on for every table, with no policy.** The publishable key can't read or write any table directly.
  Table privileges are also revoked, as a second lock.
- **The publishable key can only call two functions:** `register_customer` and `get_card(token)`. `get_card`
  returns the first name, stamps and reward status. Never the phone, e-mail or id.
- **Stamps and rewards** go only through `add_stamp` / `redeem_reward`. These are `SECURITY DEFINER` functions
  that check for an active staff account, lock the row (no double stamp) and apply the time limit (default 3 h).
  They refuse a stamp on a full card and refuse a redeem on a card that isn't full. They write the log with the
  staff name. Staff can't change points any other way.
- **Phone search is exact match only**, so staff can't browse the customer list. Phones are masked (`06••••••78`)
  on staff screens.
- **Spam limits on sign-up:** 3 per IP per 10 minutes, 10 per day, 150 per hour in total, plus a hidden honeypot field.
  IPs are stored only as salted hashes, for 7 days.
- **Owner-only:** stats, log, CSV export (only customers who ticked the box), delete a customer, staff management.
  The owner can't remove their own rights.
- **Headers (`vercel.json`):** strict CSP (scripts only from this site, connections only to this client's
  Supabase), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS, and `Permissions-Policy`
  with the camera **off everywhere except `/staff/`**.
- **Libraries are stored in `vendor/`** (supabase-js, qrcode-generator, html5-qrcode). No CDN.
- **Privacy (law 09-08):** consent is unchecked by default and its date is stored. Customers with no visit for
  24 months (configurable) are deleted every night by `pg_cron`. Customers can ask to be deleted. Remember the
  CNDP declaration for each client (`privacy.cndpNumber`).

## Demo for prospects
Use a separate Supabase project "demo". After steps 1–2, run `supabase/03_seed_demo.sql`: 40 customers and
5 weeks of activity. Two ready cards: `/card/#DEMOcardAmina7sur10xxxxxxxxxxxxxxxxxxxxxxxx` (7/10) and
`/card/#DEMOcardYoussefPleinxxxxxxxxxxxxxxxxxxxxxxx` (full). **Never run the seed on a real client's project.**

## Tests
- `tests/local/run.sh`: 70 database security checks on a throw-away local Postgres (`tests/local/00_fake_supabase.sql`
  copies the parts of Supabase that matter: roles, `auth.uid()`, default grants).
- `tests/e2e.mjs`: the full flow in Chromium with a fake camera, against the local mock (`tests/local/mock-supabase.mjs`)
  or a real deployment. Fails on any JS error or CSP violation.
- `tests/rest-proof.sh`: raw HTTP calls with the publishable key against a real project.

## Good to know
- **iPhone:** home-screen icons on iPhone have their own storage, separate from Safari. So on iPhone the card page
  drops the manifest, and "Add to Home Screen" saves the card's own address. The icon always opens the right card.
- **Camera:** `BarcodeDetector` is used where the browser has it (Chrome on Android). Otherwise html5-qrcode is
  loaded (iPhone, desktop). The camera needs HTTPS (Vercel provides it).
- **Lost phone:** staff find the customer by phone number. The card itself can be reopened from the link
  (Copy / Share buttons on the card).
- **Version 2:** Google Wallet / Apple Wallet buttons are in `card/index.html`, hidden until `features.wallet = true`.
- After changing CSS/JS, raise the `?v=` numbers in the HTML and `VERSION` in `sw.js`.
