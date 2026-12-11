#!/usr/bin/env bash
# Yalnız yerel ilk kurulumda (boş veri dizini) süper kullanıcıyla çalışır.
# Üretimde rolleri ve eklentileri altyapı/sağlayıcı yöneticisi kurar (41-data-model §16).
# İki veritabanı: `travel` (geliştirme) ve `travel_test` (entegrasyon testleri; testler sıfırlar).
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v migrator_pw="$MIGRATOR_PASSWORD" \
  -v app_api_pw="$APP_API_PASSWORD" <<'SQL'
CREATE ROLE migrator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD :'migrator_pw';
CREATE ROLE app_api  LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD :'app_api_pw';
SQL

for db in travel travel_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE DATABASE $db OWNER migrator;
REVOKE ALL ON DATABASE $db FROM PUBLIC;
GRANT CONNECT ON DATABASE $db TO app_api;
SQL
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA ext AUTHORIZATION migrator;
CREATE EXTENSION IF NOT EXISTS postgis    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS pg_trgm    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS btree_gist SCHEMA ext;
GRANT USAGE ON SCHEMA ext TO app_api;
SQL
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -c "ALTER DATABASE $db SET search_path = pg_catalog, ext"
done
