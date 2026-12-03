#!/usr/bin/env bash
# =============================================================================
# Growtech Nurseries — create and configure a brand-new Supabase project.
#
#   SUPABASE_ACCESS_TOKEN=sbp_xxxxx ./scripts/provision-supabase.sh
#
# What it does, in order:
#   1. creates the project (org auto-detected when you only have one)
#   2. waits until Supabase reports it healthy
#   3. links it, pushes supabase/migrations/, deploys admin-users
#   4. sets the function secrets (ALLOWED_ORIGINS, USERNAME_EMAIL_DOMAIN)
#   5. reads the project's publishable/anon key and writes .env
#   6. runs scripts/build-config.mjs, then scripts/check-supabase.mjs
#
# Optional environment variables:
#   ORG_ID=...            organization to create the project in
#   PROJECT_NAME=...      defaults to growtech-nurseries
#   REGION=...            defaults to eu-central-1 (closest to Kenya)
#   DB_PASSWORD=...       generated when unset — SAVE IT, it is not shown again
#   SITE_ORIGIN=...       defaults to http://localhost:5173
#   DOMAIN=...            username→email domain, defaults to growtech.local
#   SKIP_ACCOUNTS=1       do not create the first admin/staff accounts
#
# Get an access token at https://supabase.com/dashboard/account/tokens
# The token is a personal credential: keep it in your shell, never in a file
# that gets committed.
# =============================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

PROJECT_NAME="${PROJECT_NAME:-growtech-nurseries}"
REGION="${REGION:-eu-central-1}"
SITE_ORIGIN="${SITE_ORIGIN:-http://localhost:5173}"
DOMAIN="${DOMAIN:-growtech.local}"
SKIP_ACCOUNTS="${SKIP_ACCOUNTS:-0}"

step() { printf '\n\033[1m==> %s\033[0m\n' "$1"; }
fail() { printf '\033[31mError:\033[0m %s\n' "$1" >&2; exit 1; }

# The CLI runs through npx, so nothing has to be installed globally.
supa() { npx --yes supabase@3 "$@"; }

# Tiny JSON helper (jq is not assumed).
json_field() {
  python3 -c '
import json, sys
path = sys.argv[1]
data = json.load(sys.stdin)
if isinstance(data, dict) and "projects" in data and path.split(".")[0] != "projects":
    data = data["projects"]
for key in path.split("."):
    if isinstance(data, list):
        data = data[int(key)]
    else:
        data = data.get(key)
    if data is None:
        sys.exit(1)
print(data)
' "$1"
}

[[ -n "${SUPABASE_ACCESS_TOKEN:-}" ]] || fail "Set SUPABASE_ACCESS_TOKEN first (https://supabase.com/dashboard/account/tokens)."
command -v node >/dev/null || fail "node is required for scripts/build-config.mjs."
command -v python3 >/dev/null || fail "python3 is required for the account script."

# ----------------------------------------------------------------- 1. project
step "Locating your organization"
if [[ -z "${ORG_ID:-}" ]]; then
  ORGS_JSON="$(supa orgs list --output-format json)"
  ORG_COUNT="$(printf '%s' "$ORGS_JSON" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d) if isinstance(d,list) else 1)')"
  if [[ "$ORG_COUNT" != "1" ]]; then
    printf '%s\n' "$ORGS_JSON" | python3 -m json.tool >&2 || true
    fail "You belong to $ORG_COUNT organizations — set ORG_ID (the 'id' field above) and re-run."
  fi
  ORG_ID="$(printf '%s' "$ORGS_JSON" | json_field "0.id")"
fi
echo "organization: $ORG_ID"

if [[ -z "${DB_PASSWORD:-}" ]]; then
  DB_PASSWORD="$(python3 -c 'import secrets,string; a=string.ascii_letters+string.digits+"!@#%^*-_+="; print("".join(secrets.choice(a) for _ in range(28)))')"
  GENERATED_PASSWORD=1
fi

step "Creating project \"$PROJECT_NAME\" in $REGION"
supa projects create "$PROJECT_NAME" \
  --org-id "$ORG_ID" \
  --region "$REGION" \
  --db-password "$DB_PASSWORD" \
  --yes || fail "Project creation failed. Does the name already exist?"

step "Waiting for the project to become healthy (usually 1-3 minutes)"
PROJECT_REF=""
for attempt in $(seq 1 60); do
  PROJECTS_JSON="$(supa projects list --output-format json)"
  PROJECT_REF="$(printf '%s' "$PROJECTS_JSON" | python3 -c '
import json, sys
name = sys.argv[1]
data = json.load(sys.stdin)
rows = data if isinstance(data, list) else data.get("projects", [])
for row in rows:
    if row.get("name") == name:
        print(row.get("id") or row.get("ref") or "")
        break
' "$PROJECT_NAME" || true)"
  STATUS="$(printf '%s' "$PROJECTS_JSON" | python3 -c '
import json, sys
name = sys.argv[1]
data = json.load(sys.stdin)
rows = data if isinstance(data, list) else data.get("projects", [])
for row in rows:
    if row.get("name") == name:
        print(row.get("status", "?"))
        break
' "$PROJECT_NAME" || true)"
  if [[ -n "$PROJECT_REF" && "$STATUS" == "ACTIVE_HEALTHY" ]]; then
    break
  fi
  printf '   %2ds  %s\n' "$((attempt * 10))" "${STATUS:-creating}"
  sleep 10
done
[[ -n "$PROJECT_REF" ]] || fail "Project not found after 10 minutes — check the dashboard."
[[ "${STATUS:-}" == "ACTIVE_HEALTHY" ]] || echo "   (still $STATUS — continuing anyway)"

PROJECT_URL="https://${PROJECT_REF}.supabase.co"
echo "project ref: $PROJECT_REF"
echo "project url: $PROJECT_URL"

# ---------------------------------------------------------------- 2. schema
step "Linking and pushing the migrations"
supa link --project-ref "$PROJECT_REF" --yes
supa db push --remote --password "$DB_PASSWORD" --include-all --yes

step "Deploying the admin-users Edge Function (bundled server-side, no Docker)"
supa functions deploy admin-users --use-api --yes

step "Setting the function secrets"
supa secrets set \
  "ALLOWED_ORIGINS=$SITE_ORIGIN" \
  "USERNAME_EMAIL_DOMAIN=$DOMAIN" \
  --yes

# ------------------------------------------------------------------ 3. keys
step "Reading the project's API keys"
KEYS_JSON="$(supa projects api-keys --reveal --output-format json)"
ANON_KEY="$(printf '%s' "$KEYS_JSON" | python3 -c '
import json, sys
data = json.load(sys.stdin)
rows = data if isinstance(data, list) else data.get("keys", [])
def value(row):
    return row.get("api_key") or row.get("key") or ""
def name(row):
    return (row.get("name") or row.get("type") or row.get("id") or "").lower()
for wanted in ("publishable", "anon"):
    for row in rows:
        if name(row) == wanted or wanted in name(row):
            print(value(row)); sys.exit(0)
sys.exit(1)
')" || fail "Could not find the publishable/anon key in the CLI output. Copy it from Project Settings → API."
SERVICE_KEY="$(printf '%s' "$KEYS_JSON" | python3 -c '
import json, sys
data = json.load(sys.stdin)
rows = data if isinstance(data, list) else data.get("keys", [])
for wanted in ("secret", "service_role"):
    for row in rows:
        blob = " ".join(str(row.get(k, "")) for k in ("name", "type", "id")).lower()
        if wanted in blob:
            print(row.get("api_key") or row.get("key") or ""); sys.exit(0)
sys.exit(1)
' || true)"

# ------------------------------------------------------------------ 4. .env
step "Writing .env and js/config.js"
if [[ -f .env ]]; then
  cp .env ".env.backup.$(date +%Y%m%d-%H%M%S)"
  echo "   existing .env backed up"
fi
cat > .env <<EOF
# Generated by scripts/provision-supabase.sh on $(date -u +%Y-%m-%dT%H:%MZ)
SUPABASE_URL=$PROJECT_URL
SUPABASE_ANON_KEY=$ANON_KEY
USERNAME_EMAIL_DOMAIN=$DOMAIN
ADMIN_FUNCTION_URL=
OVERDUE_AFTER_DAYS=14
EOF
node scripts/build-config.mjs

# ------------------------------------------------------- 5. first accounts
if [[ "$SKIP_ACCOUNTS" != "1" ]]; then
  if [[ -n "$SERVICE_KEY" ]]; then
    step "Creating the first admin and staff accounts"
    echo "   (the passwords below are shown once — store them now)"
    SUPABASE_URL="$PROJECT_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_KEY" \
      python3 scripts/create_accounts.py || echo "   account creation failed — run scripts/create_accounts.py yourself"
  else
    echo "   no secret key available — run scripts/create_accounts.py yourself"
  fi
fi

# ---------------------------------------------------------------- 6. verify
step "Verifying the connection"
node scripts/check-supabase.mjs || true

step "Done"
if [[ -n "${GENERATED_PASSWORD:-}" ]]; then
  DB_PASSWORD_NOTE="was generated and is shown below"
else
  DB_PASSWORD_NOTE="is the one you supplied"
fi
cat <<EOF
Project:  $PROJECT_NAME ($PROJECT_REF, $REGION)
URL:      $PROJECT_URL
Database: password ${DB_PASSWORD_NOTE}

Next:
  python3 -m http.server 5173          # then open http://localhost:5173
  node scripts/check-supabase.mjs      # re-run any time

Save these now — they are not shown again:
  database password: ${DB_PASSWORD}
EOF
