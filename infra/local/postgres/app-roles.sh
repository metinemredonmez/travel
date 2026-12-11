#!/usr/bin/env bash
# Uygulama giriş rolleri (41-data-model §16.1). İdempotent: var olan kümede eksik rolü ekler, ayarları yeniler.
# Süper kullanıcıyla çalışır; parolalar ortamdan psql değişkeni olarak geçer (komut satırında görünmez).
# Gerekenler: POSTGRES_USER, APP_API_PASSWORD, APP_WORKER_PASSWORD.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_api_pw="$APP_API_PASSWORD" -v app_worker_pw="$APP_WORKER_PASSWORD" <<'SQL'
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

for db in travel travel_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -c "GRANT CONNECT ON DATABASE $db TO app_api, app_worker"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" \
    -c "GRANT USAGE ON SCHEMA ext TO app_api, app_worker"
done
