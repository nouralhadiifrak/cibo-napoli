#!/usr/bin/env bash
# PROOF that the publishable (anon) key can do only two things: register a customer and read ONE card by token.
# Raw HTTP calls, exactly what an attacker with the key from the page source could send.
# Usage: SUPABASE_URL=https://xxxx.supabase.co KEY=sb_publishable_... [TOKEN=<a real card token>] tests/rest-proof.sh
set -uo pipefail
U="${SUPABASE_URL%/}"; K="$KEY"; pass=0; fail=0
call() { curl -s -o /tmp/rp.body -w '%{http_code}' -X "$1" "$U$2" -H "apikey: $K" -H 'Content-Type: application/json' -H 'Prefer: return=representation' ${3:+-d "$3"}; }
expect_denied() { # $1 label, $2 method, $3 path, $4 body
  code=$(call "$2" "$3" "${4:-}"); body=$(head -c 160 /tmp/rp.body)
  if [[ "$code" =~ ^(401|403|404)$ ]] || [[ "$body" == "[]" ]]; then echo "  DENIED  ($code) $1"; pass=$((pass+1));
  else echo "  !! ALLOWED ($code) $1 → $body"; fail=$((fail+1)); fi
}
echo "Target: $U"
echo "--- direct table access with the publishable key"
for t in customers activity_log staff settings registration_attempts; do
  expect_denied "read table $t" GET "/rest/v1/$t?select=*"
done
expect_denied "insert a customer directly" POST "/rest/v1/customers" '{"phone":"+212699999999","first_name":"Hack","card_token":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'
expect_denied "set everybody's stamps to 99" PATCH "/rest/v1/customers?id=not.is.null" '{"stamps":99}'
expect_denied "delete customers" DELETE "/rest/v1/customers?id=not.is.null"
expect_denied "write the activity log" POST "/rest/v1/activity_log" '{"customer_id":"00000000-0000-0000-0000-000000000000","staff_name":"x","action":"stamp","stamps_after":1}'
expect_denied "make myself staff" POST "/rest/v1/staff" '{"user_id":"00000000-0000-0000-0000-000000000000","display_name":"x","role":"owner"}'
echo "--- staff / owner functions with the publishable key"
expect_denied "add_stamp"              POST /rest/v1/rpc/add_stamp '{"p_customer_id":"00000000-0000-0000-0000-000000000000"}'
expect_denied "redeem_reward"          POST /rest/v1/rpc/redeem_reward '{"p_customer_id":"00000000-0000-0000-0000-000000000000"}'
expect_denied "staff_find_by_phone"    POST /rest/v1/rpc/staff_find_by_phone '{"p_phone":"0600000001"}'
expect_denied "staff_find_by_token"    POST /rest/v1/rpc/staff_find_by_token '{"p_token":"x"}'
expect_denied "owner_stats"            POST /rest/v1/rpc/owner_stats '{}'
expect_denied "owner_activity"         POST /rest/v1/rpc/owner_activity '{}'
expect_denied "owner_export_consented" POST /rest/v1/rpc/owner_export_consented '{}'
expect_denied "owner_list_staff"       POST /rest/v1/rpc/owner_list_staff '{}'
expect_denied "owner_delete_customer"  POST /rest/v1/rpc/owner_delete_customer '{"p_phone":"0600000001"}'
expect_denied "bootstrap_owner"        POST /rest/v1/rpc/bootstrap_owner '{"p_email":"x@x.ma"}'
expect_denied "manage-staff edge function" POST /functions/v1/manage-staff '{"action":"create","email":"h@x.ma","password":"0123456789","display_name":"h"}'
echo "--- reading cards"
code=$(call POST /rest/v1/rpc/get_card '{"p_token":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}')
if grep -q not_found /tmp/rp.body; then echo "  DENIED  a guessed token reads nothing"; pass=$((pass+1)); else echo "  !! guessed token: $(cat /tmp/rp.body)"; fail=$((fail+1)); fi
if [ -n "${TOKEN:-}" ]; then
  call POST /rest/v1/rpc/get_card "{\"p_token\":\"$TOKEN\"}" >/dev/null
  if grep -qE '"ok": ?true' /tmp/rp.body && ! grep -qE '"(phone|email|id|card_token)"' /tmp/rp.body; then
    echo "  OK      own card readable with its token, without phone/e-mail/id: $(head -c 200 /tmp/rp.body)"; pass=$((pass+1))
  else echo "  !! own card: $(cat /tmp/rp.body)"; fail=$((fail+1)); fi
fi
echo; echo "Result: $pass checks passed, $fail failed."
[ "$fail" -eq 0 ]
