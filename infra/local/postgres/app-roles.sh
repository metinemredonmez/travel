#!/usr/bin/env bash
# Uygulama giriş rolleri (41-data-model §16.1). İdempotent: var olan kümede eksik rolü ekler, ayarları yeniler.
# Süper kullanıcıyla çalışır; parolaları psql ortamdan okur (`\getenv`), komut satırına yazılmaz.
# Gerekenler: POSTGRES_USER, APP_API_PASSWORD, APP_WORKER_PASSWORD.
# İsteğe bağlı: APP_DATABASES (boşlukla ayrılmış veritabanı adları; varsayılan yerel kurulumun ikisi).
# İsteğe bağlı: BACKUP_AGENT_PASSWORD verilirse yedek rolü `backup_agent` kurulur (P-10; 40 §14.9).
# Admin süreci rolü `app_admin` (ADM-S; 40 §8.7) her zaman kurulur; APP_ADMIN_PASSWORD yoksa giriş kapalıdır (NOLOGIN):
# grants.sql yetkileri yine verir, admin süreci bu kümede bağlanamaz.
set -euo pipefail
: "${APP_API_PASSWORD:?}" "${APP_WORKER_PASSWORD:?}"
read -r -a DATABASES <<<"${APP_DATABASES:-travel travel_test}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv app_api_pw APP_API_PASSWORD
\getenv app_worker_pw APP_WORKER_PASSWORD
SELECT format('CREATE ROLE %I LOGIN', r) FROM unnest(ARRAY['app_api', 'app_worker']) AS r
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec
ALTER ROLE app_api    LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD :'app_api_pw';
ALTER ROLE app_worker LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD :'app_worker_pw';
-- Süre sınırları (41 §16.1, varsayım değerleri): uzun sorgu ve açık bırakılan transaction bağlantı tutmasın.
ALTER ROLE app_api    SET statement_timeout = '5s';
ALTER ROLE app_api    SET lock_timeout = '2s';
ALTER ROLE app_api    SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE app_worker SET statement_timeout = '60s';
ALTER ROLE app_worker SET lock_timeout = '5s';
ALTER ROLE app_worker SET idle_in_transaction_session_timeout = '60s';
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
SELECT 'CREATE ROLE app_admin NOLOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_admin') \gexec
ALTER ROLE app_admin NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
ALTER ROLE app_admin SET statement_timeout = '5s';
ALTER ROLE app_admin SET lock_timeout = '2s';
ALTER ROLE app_admin SET idle_in_transaction_session_timeout = '10s';
SQL
if [[ -n "${APP_ADMIN_PASSWORD:-}" ]]; then
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv app_admin_pw APP_ADMIN_PASSWORD
ALTER ROLE app_admin LOGIN PASSWORD :'app_admin_pw';
SQL
fi

for db in "${DATABASES[@]}"; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -c "GRANT CONNECT ON DATABASE $db TO app_api, app_worker, app_admin"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" \
    -c "GRANT USAGE ON SCHEMA ext TO app_api, app_worker"
done

# Yedek rolü: yalnız okur (pg_read_all_data), uygulama rollerinden ayrı kimlik bilgisi (DAT-04). pg_dump satır
# güvenliğini kapatır; RLS'li tabloyu atlamadan dökmek için BYPASSRLS gerekir (pg_read_all_data RLS'i aşmaz).
# Yazamaz: oturum varsayılanı salt okur, hiçbir tabloda yazma yetkisi yok; uygulama bu kimliği bilmez.
if [[ -n "${BACKUP_AGENT_PASSWORD:-}" ]]; then
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv backup_pw BACKUP_AGENT_PASSWORD
SELECT 'CREATE ROLE backup_agent LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'backup_agent') \gexec
ALTER ROLE backup_agent LOGIN NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD :'backup_pw';
ALTER ROLE backup_agent SET default_transaction_read_only = on;
ALTER ROLE backup_agent SET idle_in_transaction_session_timeout = '30min';
GRANT pg_read_all_data TO backup_agent;
SQL
  for db in "${DATABASES[@]}"; do
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -c "GRANT CONNECT ON DATABASE $db TO backup_agent"
  done
fi
