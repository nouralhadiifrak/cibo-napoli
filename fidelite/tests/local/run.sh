#!/usr/bin/env bash
# Runs the SQL security tests on a throw-away local Postgres database (never on Supabase).
# Usage: PGHOST=... PGPORT=... PGUSER=postgres tests/local/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=loyalty_test_$$
createdb "$DB"
trap 'dropdb "$DB"' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/local/00_fake_supabase.sql
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/01_schema.sql
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/01_schema.sql   # running it twice must work
psql -q -v ON_ERROR_STOP=1 -d "$DB" -o /dev/null -f tests/local/10_security_tests.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  /  /'
