#!/usr/bin/env bash
# Yedek doğrulama hedefi (P-10; 40 §14.9 backup-verify). İdempotent; süper kullanıcıyla çalışır.
# `travel_restore`: sahibi migrator, eklentiler `ext` şemasında (yedek eklentileri taşımaz). Uygulama rollerine
# CONNECT verilmez: geri yüklenen veri uygulamadan okunamaz.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
SELECT 'CREATE DATABASE travel_restore OWNER migrator'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'travel_restore') \gexec
REVOKE ALL ON DATABASE travel_restore FROM PUBLIC;
ALTER DATABASE travel_restore SET search_path = pg_catalog, ext;
SQL
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname travel_restore <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS ext AUTHORIZATION migrator;
CREATE EXTENSION IF NOT EXISTS postgis    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS pg_trgm    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS btree_gist SCHEMA ext;
SQL
