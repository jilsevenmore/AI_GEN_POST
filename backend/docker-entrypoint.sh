#!/bin/sh
set -e

# Wait for PostgreSQL to accept connections, then run migrations.
# Compose already gates startup on the postgres healthcheck, but this makes
# the image safe to run standalone (plain `docker run`) too.
python - <<'PY'
import os, socket, time
from urllib.parse import urlparse

url = os.environ.get("DATABASE_URL", "postgresql+asyncpg://postgres:postgres@localhost:5432/ai_gen_post")
parsed = urlparse(url.replace("+asyncpg", "").replace("+psycopg2", ""))
host = parsed.hostname or "localhost"
port = parsed.port or 5432

for attempt in range(30):
    try:
        with socket.create_connection((host, port), timeout=2):
            print(f"Database reachable at {host}:{port}")
            break
    except OSError as exc:
        print(f"Waiting for database at {host}:{port} ({attempt + 1}/30): {exc}")
        time.sleep(2)
else:
    raise SystemExit(f"Database not reachable at {host}:{port} after 60s")
PY

if [ "${RUN_MIGRATIONS:-true}" != "false" ]; then
    # Existing DBs created before the widening in 001_initial have
    # alembic_version.version_num VARCHAR(32), which cannot store later
    # revision ids longer than 32 chars. Widen idempotently first.
    python - <<'PY'
import os
import psycopg2

url = os.environ.get("DATABASE_URL", "postgresql+asyncpg://postgres:postgres@localhost:5432/ai_gen_post")
url = url.replace("postgresql+asyncpg://", "postgresql://").replace("postgresql+psycopg2://", "postgresql://")
with psycopg2.connect(url) as conn:
    with conn.cursor() as cur:
        cur.execute("SELECT to_regclass('public.alembic_version')")
        if cur.fetchone()[0] is not None:
            cur.execute("ALTER TABLE alembic_version ALTER COLUMN version_num TYPE VARCHAR(64)")
            print("Ensured alembic_version.version_num is VARCHAR(64)")
PY

    echo "Running database migrations (alembic upgrade head)..."
    alembic upgrade head
fi

exec "$@"
