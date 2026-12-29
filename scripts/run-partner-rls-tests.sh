#!/usr/bin/env bash
# Local-only RLS tests. Never points at production.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_NAME="${PARTNER_RLS_DB:-bonsai_partner_rls}"
PSQL=(psql -v ON_ERROR_STOP=1 -d "$DB_NAME")

if ! command -v psql >/dev/null; then
  echo "psql is required for partner RLS tests" >&2
  exit 1
fi

dropdb --if-exists "$DB_NAME" >/dev/null
createdb "$DB_NAME"

"${PSQL[@]}" -f "$ROOT/supabase/tests/setup_partner_rls.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261229250000_white_label_partners.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261229260000_partner_pricing.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261229270000_partner_listing_discount.sql"
"${PSQL[@]}" -f "$ROOT/supabase/tests/partner_rls.sql"

echo "Partner RLS tests passed."
