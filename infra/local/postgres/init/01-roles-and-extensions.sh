#!/usr/bin/env bash
# Yalnız yerel ilk kurulumda (boş veri dizini) süper kullanıcıyla çalışır.
# Üretimde rolleri ve eklentileri altyapı/sağlayıcı yöneticisi kurar (41-data-model §16).
# İki veritabanı: `travel` (geliştirme) ve `travel_test` (entegrasyon testleri; testler sıfırlar).
# Var olan yerel kümeye sonradan eklenen roller için: `pnpm db:roles` (infra/local/services.sh roles).
set -euo pipefail

# Depodan çalışınca (CI) yanındaki betik, imaj içinde kopyalanmış betik kullanılır.
# Yol bilerek göreli bırakılır: CI'da betik `postgres` kullanıcısıyla depo içinden çalışır ve bu kullanıcı
# runner'ın ev dizinine giremez; mutlak yola çevirmek dosyayı görünmez yapar.
APP_ROLES="$(dirname "${BASH_SOURCE[0]}")/../app-roles.sh"
[[ -f "$APP_ROLES" ]] || APP_ROLES=/usr/local/share/travel/app-roles.sh
RESTORE_DB="$(dirname "${BASH_SOURCE[0]}")/../restore-db.sh"
[[ -f "$RESTORE_DB" ]] || RESTORE_DB=/usr/local/share/travel/restore-db.sh

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v migrator_pw="$MIGRATOR_PASSWORD" <<'SQL'
CREATE ROLE migrator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD :'migrator_pw';
SQL

for db in travel travel_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE DATABASE $db OWNER migrator;
REVOKE ALL ON DATABASE $db FROM PUBLIC;
SQL
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA ext AUTHORIZATION migrator;
CREATE EXTENSION IF NOT EXISTS postgis    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS pg_trgm    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS btree_gist SCHEMA ext;
SQL
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -c "ALTER DATABASE $db SET search_path = pg_catalog, ext"
done

bash "$APP_ROLES"
# Yedek doğrulama hedefi (P-10): uygulama rollerine açılmaz.
bash "$RESTORE_DB"
