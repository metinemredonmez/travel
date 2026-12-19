#!/usr/bin/env bash
# Yerel servisler: Apple `container` ile PostgreSQL+PostGIS ve Valkey. Docker kullanılmaz.
# Kullanım: infra/local/services.sh up|down|status|reset|roles
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="$ROOT/.env"
[[ -f "$ENV_FILE" ]] || { echo ".env yok: cp .env.example .env" >&2; exit 1; }
set -a; source "$ENV_FILE"; set +a

PG_IMAGE="travel-postgres:18.7-local"
VALKEY_IMAGE="docker.io/valkey/valkey:9.2.2-alpine@sha256:ae04a5023e8dcdcf6aee74542ca38e1e55769bad888e7b2fb99c232b6a63b21a"
PG_NAME="travel-postgres"
VALKEY_NAME="travel-valkey"
PG_VOLUME="travel-pgdata"

container system status >/dev/null 2>&1 || container system start --disable-kernel-install

exists() { container inspect "$1" >/dev/null 2>&1; }
running() { container list --format json 2>/dev/null | grep -q "\"$1\""; }

wait_pg() {
  for _ in $(seq 1 60); do
    if container exec "$PG_NAME" pg_isready -U postgres -d travel >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "PostgreSQL hazır olmadı" >&2; return 1
}

up() {
  if ! container image inspect "$PG_IMAGE" >/dev/null 2>&1; then
    container build -t "$PG_IMAGE" -f "$ROOT/infra/local/postgres/Containerfile" "$ROOT/infra/local/postgres"
  fi
  container volume inspect "$PG_VOLUME" >/dev/null 2>&1 || container volume create "$PG_VOLUME" >/dev/null
  if ! running "$PG_NAME"; then
    exists "$PG_NAME" && container rm "$PG_NAME" >/dev/null
    container run -d --name "$PG_NAME" \
      -e POSTGRES_PASSWORD="$POSTGRES_SUPERUSER_PASSWORD" \
      -e MIGRATOR_PASSWORD="$MIGRATOR_PASSWORD" \
      -e APP_API_PASSWORD="$APP_API_PASSWORD" \
      -e APP_WORKER_PASSWORD="$APP_WORKER_PASSWORD" \
      -v "$PG_VOLUME:/var/lib/postgresql" \
      -p "127.0.0.1:${PG_PORT}:5432" \
      "$PG_IMAGE" >/dev/null
  fi
  if ! running "$VALKEY_NAME"; then
    exists "$VALKEY_NAME" && container rm "$VALKEY_NAME" >/dev/null
    # Parola komut satırında görünmesin diye yapılandırma stdin'den verilir. Yalnız önbellek/sayaç: diske yazılmaz.
    container run -d --name "$VALKEY_NAME" -e VALKEY_PASSWORD="$VALKEY_PASSWORD" \
      -p "127.0.0.1:${VALKEY_PORT}:6379" "$VALKEY_IMAGE" \
      sh -c 'printf "requirepass %s\nsave \"\"\nappendonly no\n" "$VALKEY_PASSWORD" | valkey-server -' >/dev/null
  fi
  wait_pg
  roles
  echo "postgres: 127.0.0.1:${PG_PORT}  valkey: 127.0.0.1:${VALKEY_PORT}"
}

# Uygulama rollerini var olan kümede de güncel tutar (idempotent). Parolalar komut satırına yazılmaz:
# `-e AD` değeri bu kabuğun ortamından devralır.
roles() {
  # Yedek rolü isteğe bağlı: parola .env'de varsa geçer (macOS bash 3.2'de boş dizi `set -u` ile güvenli açılır).
  # Admin süreci rolü (ADM-S) her zaman kurulur; parola .env'de yoksa giriş kapalı kalır.
  local backup=()
  [[ -n "${BACKUP_AGENT_PASSWORD:-}" ]] && backup=(-e BACKUP_AGENT_PASSWORD)
  [[ -n "${APP_ADMIN_PASSWORD:-}" ]] && backup+=(-e APP_ADMIN_PASSWORD)
  container exec -i -e POSTGRES_USER=postgres -e APP_API_PASSWORD -e APP_WORKER_PASSWORD ${backup[@]+"${backup[@]}"} "$PG_NAME" \
    bash -s < "$ROOT/infra/local/postgres/app-roles.sh" >/dev/null
  container exec -i -e POSTGRES_USER=postgres "$PG_NAME" bash -s < "$ROOT/infra/local/postgres/restore-db.sh" >/dev/null
}

down() {
  for n in "$PG_NAME" "$VALKEY_NAME"; do
    if exists "$n"; then container stop "$n" >/dev/null 2>&1 || true; container rm "$n" >/dev/null 2>&1 || true; fi
  done
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  status) container list --all | grep -E "NAME|travel-" || true ;;
  roles) roles ;;
  reset) down; container volume rm "$PG_VOLUME" >/dev/null 2>&1 || true; up ;;
  *) echo "kullanım: $0 up|down|status|reset|roles" >&2; exit 2 ;;
esac
