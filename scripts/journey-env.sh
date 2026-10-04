#!/usr/bin/env bash
#
# The A09 lane's dedicated journey database and placeholder environment
# (ticket A09, plan commit 10; A09b's journey run calls it too).
#
#   1. Creates the database bdw_a09_e2e on the local Postgres if it is missing.
#      An existing database is left as it is (createdb-style idempotence).
#   2. Migrates it: DATABASE_URL=<that database> yarn workspace server db:migrate.
#   3. Writes server/.env.local and client/web/.env.local for this worktree:
#      the dedicated database, a blank OPENAI_API_KEY and the placeholder chat
#      and merge models, so a dev server here never writes to bdw and never
#      reaches a paid provider. server/.env.local loads before server/.env and
#      the first value wins (server/src/env.ts); process env wins over both.
#      Skipped with JOURNEY_ENV_FILES=skip: A09b's journey run (journey.prepare.ts)
#      passes every setting as process env, so it needs only steps 1 and 2 and
#      must leave the worktree's env files, or their absence, as they are.
#
# Guards, all checked before anything is created or written:
#   - The only database this script creates, migrates or writes is
#     bdw_a09_e2e. A JOURNEY_DATABASE_URL that names any other database is
#     refused (exit 2), so bdw and bdw_dev are impossible.
#   - An existing .env.local is replaced only when it carries the marker line
#     below; an unmarked file, or a symlink, is refused (exit 3). Not checked
#     with JOURNEY_ENV_FILES=skip, which reads and writes no env file.
#   - Postgres must answer (exit 4 otherwise).
#
# Usage, from any directory:  bash scripts/journey-env.sh
#
# Environment (all optional):
#   PGHOST, PGPORT, PGUSER, PGPASSWORD  where Postgres is (127.0.0.1, 5432, postgres, none);
#                                       a password must be URL-safe, since it goes into the URL
#   JOURNEY_DATABASE_URL                the whole URL instead; must end in /bdw_a09_e2e, no ? or #
#   JOURNEY_SERVER_PORT                 the lane's API port (3109)
#   JOURNEY_WEB_PORT                    the lane's Vite port (5109)
#   JOURNEY_ENV_FILES                   write (default) or skip: database only, no env file

set -euo pipefail

readonly JOURNEY_DB=bdw_a09_e2e
readonly MARKER='# written by scripts/journey-env.sh'

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly ROOT
readonly SERVER_ENV="$ROOT/server/.env.local"
readonly CLIENT_ENV="$ROOT/client/web/.env.local"

say() { printf 'journey-env: %s\n' "$*"; }
fail() {
  local code=$1
  shift
  printf 'journey-env: %s\n' "$*" >&2
  exit "$code"
}

env_files=${JOURNEY_ENV_FILES:-write}
[[ "$env_files" == write || "$env_files" == skip ]] ||
  fail 2 "refusing: JOURNEY_ENV_FILES must be 'write' or 'skip' (got '$env_files')."
readonly env_files

# --- Which database ----------------------------------------------------------

if [[ -n "${JOURNEY_DATABASE_URL:-}" ]]; then
  database_url=$JOURNEY_DATABASE_URL
else
  pg_user=${PGUSER:-postgres}
  pg_auth=$pg_user${PGPASSWORD:+:$PGPASSWORD}
  database_url="postgresql://$pg_auth@${PGHOST:-127.0.0.1}:${PGPORT:-5432}/$JOURNEY_DB"
fi

# The name guard. Everything below uses this URL or its server's maintenance
# database, never a name from anywhere else.
# A query string or fragment is refused outright: "/bdw?x=/bdw_a09_e2e" would
# pass the suffix match below and name bdw.
if [[ "$database_url" == *[?#]* || "$database_url" != */"$JOURNEY_DB" ]]; then
  fail 2 "refusing: JOURNEY_DATABASE_URL must name the database $JOURNEY_DB (end in /$JOURNEY_DB, no query string or fragment)." \
    "This script never creates, migrates or writes any other database, bdw and bdw_dev included."
fi
readonly database_url

# Listing and creating go through the server's own maintenance database.
readonly maintenance_url="${database_url%/*}/postgres"

# Shown without the password.
redact() { printf '%s' "$1" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#'; }

server_port=${JOURNEY_SERVER_PORT:-3109}
web_port=${JOURNEY_WEB_PORT:-5109}
for port in "$server_port" "$web_port"; do
  [[ "$port" =~ ^[0-9]+$ ]] || fail 2 "refusing: ports must be numbers (got '$port')."
done

# --- The env files may be written --------------------------------------------

refuse_unless_ours() {
  local file=$1
  if [[ -L "$file" ]]; then
    fail 3 "refusing: $file is a symlink; writing through it would change another file." \
      "Move it aside, then run again."
  fi
  if [[ -e "$file" ]] && ! grep -qxF "$MARKER" "$file"; then
    fail 3 "refusing to overwrite $file: it was not written by this script (no '$MARKER' line)." \
      "Move it aside (for example to $file.bak), then run again."
  fi
}
if [[ "$env_files" == write ]]; then
  refuse_unless_ours "$SERVER_ENV"
  refuse_unless_ours "$CLIENT_ENV"
fi

# --- Postgres ----------------------------------------------------------------

pg_isready -q -d "$maintenance_url" ||
  fail 4 "Postgres is not answering at $(redact "$maintenance_url"). Start it, or set PGHOST/PGPORT/PGUSER."

exists=$(psql "$maintenance_url" -X -A -t -q -v ON_ERROR_STOP=1 \
  -c "SELECT 1 FROM pg_database WHERE datname = '$JOURNEY_DB'")
if [[ "$exists" == "1" ]]; then
  say "database $JOURNEY_DB: present, left as it is"
else
  createdb --maintenance-db="$maintenance_url" "$JOURNEY_DB"
  say "database $JOURNEY_DB: created"
fi

# Process env wins over the env files; migrate.ts targets DATABASE_URL (no --dev).
say "migrating $(redact "$database_url")"
(cd "$ROOT" && DATABASE_URL="$database_url" yarn workspace server db:migrate)

# --- Env files -----------------------------------------------------------------

if [[ "$env_files" == skip ]]; then
  say "env files: skipped (JOURNEY_ENV_FILES=skip); database $JOURNEY_DB ready"
  exit 0
fi

existing_token() {
  [[ -f "$SERVER_ENV" ]] || return 0
  sed -n 's/^DEV_AUTH_TOKEN=//p' "$SERVER_ENV" | head -n 1
}
dev_auth_token=$(existing_token)
if [[ -z "$dev_auth_token" ]]; then
  dev_auth_token="a09-journey-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
fi

# Writes $2 to $1 unless it already reads exactly that; reports which.
write_if_changed() {
  local file=$1 content=$2 tmp
  if [[ -f "$file" ]] && [[ "$(cat "$file")" == "$content" ]]; then
    say "$file: unchanged"
    return 0
  fi
  tmp=$(mktemp "$file.XXXXXX")
  printf '%s\n' "$content" >"$tmp"
  mv "$tmp" "$file"
  say "$file: written"
}

write_if_changed "$SERVER_ENV" "$MARKER
# The A09 lane only: the dedicated journey database and the placeholder provider.
# Loaded before server/.env; the first value wins, and process env wins over both.
DATABASE_URL=$database_url
# Seed and reset scripts read this one: in this lane they reach the journey database too.
DATABASE_URL_DEV=$database_url
# Blank: no paid provider is reachable from this lane.
OPENAI_API_KEY=
# Chat replies come from the placeholder provider (\"echo - ...\") whatever model the client sends.
CHAT_MODEL=placeholder
MERGE_CONCLUSION_MODEL=placeholder
APP_ENV=development
DEV_AUTH_ENABLED=true
DEV_AUTH_TOKEN=$dev_auth_token
# Blank: any loopback origin on a :51xx port may call the API (5109 here, 5119 for A09b).
CORS_ORIGIN=
PORT=$server_port"

write_if_changed "$CLIENT_ENV" "$MARKER
# The A09 lane only: the local API on the journey database, and the local sign-in.
VITE_API_URL=http://127.0.0.1:$server_port
VITE_ENABLE_LOCAL_AUTH_BYPASS=true
VITE_DEV_AUTH_TOKEN=$dev_auth_token"

cat <<EOF

Ready. Start the lane's two servers from $ROOT:
  yarn workspace server dev
  yarn workspace web dev --host 127.0.0.1 --port $web_port
Then open http://127.0.0.1:$web_port and sign in with the local bypass.
EOF
