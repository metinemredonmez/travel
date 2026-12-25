#!/usr/bin/env bash
# Tek sunuculu üretim kurulumu (Ubuntu 24.04, x86_64). Ayrıntı ve sıra: infra/prod/README.md.
#
# Makine başka projelerle paylaşılıyor olabilir. Bu yüzden her adım yalnız ekler: ayrı sistem kullanıcısı, ayrı
# dizinler, ayrı portlar, ayrı PostgreSQL kümesi, ayrı Redis örneği, ayrı nginx sitesi. Var olan bir siteye,
# sürece ya da veritabanına dokunmaz. Adımlar tekrar çalıştırılabilir; var olan sır ve ortam dosyası ezilmez.
#
# Kullanım (root):
#   APP_NAME=<ad> DOMAIN=<alan> REPO_URL=<git adresi> bash setup.sh <adım>...
# Adımlar: system node secrets tls postgres valkey env app migrate units nginx ctl | all | mail | https | admin_cert | admin_site
#   all   = mail, https ve admin adımları dışındaki bütün adımlar, bu sırayla.
#   mail  = makinedeki posta aktarıcısıyla e-posta ayarı, DKIM anahtarı ve DNS kayıt listesi (README "E-posta").
#   https = DNS sunucuya döndükten ve sertifika alındıktan sonra (README "Yayına alma").
#   admin_cert = panelin (admin.<alan>) sertifikası, DNS doğrulamasıyla; TXT kaydını elle girersiniz (Karar 34).
#   admin_site = panelin nginx sitesi, yalnız özel ağdan (admin_cert'ten sonra).
# İlk çalıştırmadan sonra ayarlar /etc/<ad>/deploy.conf dosyasından okunur; yalnız APP_NAME vermek yeter.
set -euo pipefail
umask 027

die() { echo "HATA: $*" >&2; exit 1; }
log() { echo "[$(date +%H:%M:%S)] $*"; }

[[ $EUID -eq 0 ]] || die "root olarak çalıştırın"
[[ "$(uname -m)" == "x86_64" ]] || die "yalnız x86_64 desteklenir"

APP_NAME="${APP_NAME:?APP_NAME gerekli}"
[[ "$APP_NAME" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "Geçersiz APP_NAME"
SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="/opt/$APP_NAME"
APP_DIR="$ROOT/app"
NODE_DIR="$ROOT/node"
HOME_DIR="/var/lib/$APP_NAME"
# Panelden yüklenen fotoğraf ve kanıtlar (ADM-03): kodun ve panelin statik dizininin dışında, yalnız <ad>-media grubu.
MEDIA_DIR="$HOME_DIR/media"
ETC="/etc/$APP_NAME"
TLS="$ETC/tls"
SECRETS="$ETC/secrets.env"
WWW="/var/www/$APP_NAME"
UNIT_DIR=/etc/systemd/system
IMAGE_SOCKET="/run/$APP_NAME-image.sock"

# shellcheck disable=SC1091
[[ -f "$ETC/deploy.conf" ]] && . "$ETC/deploy.conf"
DOMAIN="${DOMAIN:?DOMAIN gerekli}"
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "Geçersiz DOMAIN"
REPO_URL="${REPO_URL:?REPO_URL gerekli}"
REPO_REF="${REPO_REF:-main}"
NODE_VERSION="${NODE_VERSION:-26.15.0}"
PNPM_VERSION="${PNPM_VERSION:-10.34.10}"
PG_MAJOR=18
PG_CLUSTER="${PG_CLUSTER:-main}"
PG_PORT="${PG_PORT:-5433}"
PG_DB=travel
VALKEY_PORT="${VALKEY_PORT:-6390}"
PORT_BASE="${PORT_BASE:-3710}"
API_PORT=$PORT_BASE
API_HEALTH_PORT=$((PORT_BASE + 1))
ADMIN_PORT=$((PORT_BASE + 2))
ADMIN_HEALTH_PORT=$((PORT_BASE + 3))
WORKER_HEALTH_PORT=$((PORT_BASE + 4))
WEB_PORT=$((PORT_BASE + 5))
# Yönetim paneli (Karar 34): admin.<alan>, yalnız özel ağdan. DNS'teki kaydı sunucunun özel ağ adresini gösterir;
# nginx o adı yalnız PRIVATE_NETS aralığına açar. Varsayılan aralık paylaşılan adres alanıdır (RFC 6598).
ADMIN_HOST="admin.$DOMAIN"
PRIVATE_NETS="${PRIVATE_NETS:-100.64.0.0/10}"

secret() {
  local v
  v="$(grep -m1 "^$1=" "$SECRETS" 2>/dev/null | cut -d= -f2-)" || true
  [[ -n "$v" ]] || die "Sır yok: $1 (önce: secrets)"
  printf '%s' "$v"
}

# Komut ikamesi içindeki hata betiği durdurmaz; gereken sırlar adım başında ana kabukta denetlenir.
require_secrets() {
  local k
  for k in "$@"; do secret "$k" >/dev/null; done
}

# Derleme kullanıcısıyla (<ad>; uygulamanın süreçleri bu kullanıcıyla çalışmaz), kendi cgroup'unda ve bellek sınırıyla
# çalıştırır: derleme makinedeki diğer işleri bellekten düşüremez. Sırlar komut satırına yazılmaz; `-p EnvironmentFile=` ile verilir.
run_as_app() {
  systemd-run --quiet --wait --collect --pipe --uid="$APP_NAME" --gid="$APP_NAME" \
    -p MemoryHigh=2000M -p MemoryMax=3000M -p CPUWeight=50 -p Nice=10 \
    --working-directory="$APP_DIR" \
    --setenv=HOME="$HOME_DIR" --setenv=PATH="$NODE_DIR/bin:/usr/local/bin:/usr/bin:/bin" --setenv=CI=1 \
    "$@" </dev/null
}

# İç CA ile `localhost` / 127.0.0.1 için sunucu sertifikası. 60 günden az kaldıysa yeniler.
issue_cert() { # $1 hedef dizin  $2 kullanıcı  $3 grup
  local dir="$1" tmp
  if [[ -f "$dir/server.crt" ]] && openssl x509 -checkend $((60 * 86400)) -noout -in "$dir/server.crt" >/dev/null; then
    return 0
  fi
  tmp="$(mktemp -d)"
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=localhost" \
    -keyout "$tmp/server.key" -out "$tmp/server.csr" 2>/dev/null
  printf '%s\n' 'subjectAltName=DNS:localhost,IP:127.0.0.1' 'basicConstraints=critical,CA:FALSE' \
    'keyUsage=critical,digitalSignature' 'extendedKeyUsage=serverAuth' >"$tmp/ext"
  openssl x509 -req -in "$tmp/server.csr" -CA "$TLS/ca.crt" -CAkey "$TLS/ca.key" -CAcreateserial -days 1825 -sha256 \
    -extfile "$tmp/ext" -out "$tmp/server.crt" 2>/dev/null
  install -m 0600 -o "$2" -g "$3" "$tmp/server.key" "$dir/server.key"
  install -m 0644 -o "$2" -g "$3" "$tmp/server.crt" "$dir/server.crt"
  rm -rf "$tmp"
  log "Sertifika yazıldı: $dir (bitiş: $(openssl x509 -enddate -noout -in "$dir/server.crt" | cut -d= -f2))"
}

step_system() {
  getent group "$APP_NAME" >/dev/null || groupadd --system "$APP_NAME"
  id -u "$APP_NAME" &>/dev/null ||
    useradd --system --gid "$APP_NAME" --home-dir "$HOME_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_NAME"
  # Süreç başına ayrı kullanıcı (G-111) ve yüklenen dosyaların ortak grubu.
  local p
  getent group "$APP_NAME-media" >/dev/null || groupadd --system "$APP_NAME-media"
  for p in api worker admin web image; do
    id -u "$APP_NAME-$p" &>/dev/null ||
      useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin "$APP_NAME-$p"
  done
  install -d -m 0755 -o root -g root "$ROOT"
  install -d -m 0750 -o "$APP_NAME" -g "$APP_NAME" "$APP_DIR" "$HOME_DIR"
  [[ -d "$MEDIA_DIR" ]] || install -d -m 2770 -o root -g "$APP_NAME-media" "$MEDIA_DIR"
  install -d -m 0750 -o root -g "$APP_NAME" "$ETC"
  # Sır içermez. Ortam değişkeni verilirse o geçerli olur.
  cat >"$ETC/deploy.conf" <<EOF
: "\${DOMAIN:=$DOMAIN}"
: "\${REPO_URL:=$REPO_URL}"
: "\${REPO_REF:=$REPO_REF}"
: "\${NODE_VERSION:=$NODE_VERSION}"
: "\${PNPM_VERSION:=$PNPM_VERSION}"
: "\${PG_CLUSTER:=$PG_CLUSTER}"
: "\${PG_PORT:=$PG_PORT}"
: "\${VALKEY_PORT:=$VALKEY_PORT}"
: "\${PORT_BASE:=$PORT_BASE}"
EOF
  chown "root:$APP_NAME" "$ETC/deploy.conf"
  chmod 0640 "$ETC/deploy.conf"
  log "Kullanıcı ve dizinler hazır: $APP_NAME, $ROOT, $ETC"
}

# Node.js resmî dağıtımından, SHA-256 özeti doğrulanarak; sistemdeki Node'a dokunulmaz.
step_node() {
  local dest="$ROOT/node-v$NODE_VERSION" file="node-v$NODE_VERSION-linux-x64.tar.xz" base="https://nodejs.org/dist/v$NODE_VERSION" tmp
  if [[ ! -x "$dest/bin/node" ]]; then
    tmp="$(mktemp -d)"
    curl -fsSL --proto '=https' --tlsv1.2 -o "$tmp/$file" "$base/$file"
    curl -fsSL --proto '=https' --tlsv1.2 -o "$tmp/SHASUMS256.txt" "$base/SHASUMS256.txt"
    (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum --check --status -) || die "Node.js özeti tutmuyor"
    install -d -m 0755 "$dest"
    tar -xJf "$tmp/$file" -C "$dest" --strip-components=1 --no-same-owner
    chmod -R go+rX "$dest"
    rm -rf "$tmp"
  fi
  ln -sfn "$dest" "$NODE_DIR"
  if [[ "$("$NODE_DIR/bin/pnpm" --version 2>/dev/null || true)" != "$PNPM_VERSION" ]]; then
    PATH="$NODE_DIR/bin:$PATH" npm install --global --prefix "$dest" --no-fund --no-audit --loglevel=error "pnpm@$PNPM_VERSION" </dev/null
    chmod -R go+rX "$dest"
  fi
  log "Node $("$NODE_DIR/bin/node" --version), pnpm $("$NODE_DIR/bin/pnpm" --version)"
}

# Sırlar sunucuda üretilir, ekrana yazılmaz, depoya girmez. Var olan değer korunur.
step_secrets() {
  local k
  touch "$SECRETS"
  chown root:root "$SECRETS"
  chmod 0600 "$SECRETS"
  for k in PG_MIGRATOR_PASSWORD PG_APP_API_PASSWORD PG_APP_WORKER_PASSWORD PG_APP_ADMIN_PASSWORD PG_BACKUP_AGENT_PASSWORD \
    VALKEY_PASSWORD VALKEY_API_PASSWORD VALKEY_WORKER_PASSWORD VALKEY_ADMIN_PASSWORD \
    RATE_LIMIT_KEY CSRF_KEY IDENTITY_PEPPER CURSOR_KEY REDIRECT_KEY EMAIL_SECRET_KEK EMAIL_ADDRESS_HMAC_KEY \
    PAYOUT_KEK ADMIN_RATE_LIMIT_KEY ADMIN_CSRF_KEY ADMIN_PEPPER INTEGRATION_SECRET_KEK; do
    grep -q "^$k=" "$SECRETS" || printf '%s=%s\n' "$k" "$(openssl rand -hex 32)" >>"$SECRETS"
  done
  log "Sırlar hazır: $(grep -c '=' "$SECRETS") değer ($SECRETS, yalnız root okur)"
}

# İç CA (KEY-01, NET-01): veritabanı ve Redis bağlantıları bu CA ile doğrulanır. CA anahtarını yalnız root okur.
step_tls() {
  install -d -m 0750 -o root -g "$APP_NAME" "$TLS"
  if [[ ! -f "$TLS/ca.key" ]]; then
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 -sha256 \
      -subj "/CN=$APP_NAME internal CA" -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
      -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout "$TLS/ca.key" -out "$TLS/ca.crt" 2>/dev/null
  fi
  chown root:root "$TLS/ca.key"
  chmod 0600 "$TLS/ca.key"
  chown "root:$APP_NAME" "$TLS/ca.crt"
  chmod 0644 "$TLS/ca.crt"
  log "İç CA hazır (bitiş: $(openssl x509 -enddate -noout -in "$TLS/ca.crt" | cut -d= -f2))"
}

pg_psql() { runuser -u postgres -- psql -X -q -v ON_ERROR_STOP=1 -p "$PG_PORT" "$@"; }

step_postgres() {
  local pkg="postgresql-$PG_MAJOR" conf="/etc/postgresql/$PG_MAJOR/$PG_CLUSTER" hold line port
  local -a pins=()
  require_secrets PG_MIGRATOR_PASSWORD PG_APP_API_PASSWORD PG_APP_WORKER_PASSWORD PG_APP_ADMIN_PASSWORD PG_BACKUP_AGENT_PASSWORD
  [[ -f "$TLS/ca.key" ]] || die "İç CA yok (önce: tls)"
  if ! dpkg -s "$pkg-postgis-3" &>/dev/null; then
    locale -a | grep -qi '^en_US\.utf-\?8$' || die "en_US.UTF-8 yereli yok (locale-gen en_US.UTF-8)"
    # Başka ana sürümlerin kurulu PostGIS paketleri bulundukları sürümde tutulur: kurulum, başka bir projenin
    # veritabanının yüklediği PostGIS kitaplığını değiştirmez. (Ortak GEOS ve libpq yine yükselir; README.)
    while read -r line; do
      [[ -n "$line" ]] && pins+=("$line")
    done < <(dpkg-query -W -f='${db:Status-Abbrev} ${Package}=${Version}\n' 'postgresql-*-postgis-3*' 2>/dev/null |
      awk '$1 == "ii" { print $2 }' | grep -v "^postgresql-$PG_MAJOR-" || true)
    dpkg-query -W -f='${Package}=${Version}\n' libpq5 libgeos-c1t64 gdal-data gdal-plugins >"$ETC/apt-onceki-surumler.txt" 2>/dev/null || true
    # Paket kendi kümesini açmasın; kümeyi aşağıda port ve yerel ayarıyla biz açarız.
    hold="/etc/postgresql-common/createcluster.d/00-$APP_NAME-kurulum.conf"
    install -d -m 0755 /etc/postgresql-common/createcluster.d
    echo 'create_main_cluster = false' >"$hold"
    chmod 0644 "$hold"
    apt-get update -qq </dev/null || { rm -f "$hold"; die "apt-get update başarısız"; }
    # NEEDRESTART_SUSPEND: kurulum başka hiçbir servisi kendiliğinden yeniden başlatmaz.
    DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get install -y --no-install-recommends \
      "$pkg" "$pkg-postgis-3" "${pins[@]}" </dev/null || { rm -f "$hold"; die "PostgreSQL kurulumu başarısız"; }
    rm -f "$hold"
  fi

  if ! pg_lsclusters -h | awk '{ print $1 "/" $2 }' | grep -qx "$PG_MAJOR/$PG_CLUSTER"; then
    ss -tlnH "sport = :$PG_PORT" | grep -q . && die "Port dolu: $PG_PORT"
    pg_createcluster "$PG_MAJOR" "$PG_CLUSTER" --port "$PG_PORT" --locale en_US.UTF-8 --encoding UTF8 \
      -- --auth-local=peer --auth-host=scram-sha-256 </dev/null >/dev/null
  fi
  port="$(pg_lsclusters -h | awk -v v="$PG_MAJOR" -v c="$PG_CLUSTER" '$1 == v && $2 == c { print $3 }')"
  [[ "$port" == "$PG_PORT" ]] || die "Küme $PG_MAJOR/$PG_CLUSTER başka portta: $port"

  install -d -m 0750 -o postgres -g postgres "$conf/tls"
  issue_cert "$conf/tls" postgres postgres
  cat >"$conf/conf.d/50-$APP_NAME.conf" <<EOF
# setup.sh yazar. Yalnız yerel döngü adresi, yalnız TLS (NET-01), yalnız SCRAM.
listen_addresses = '127.0.0.1'
ssl = on
ssl_cert_file = '$conf/tls/server.crt'
ssl_key_file = '$conf/tls/server.key'
ssl_min_protocol_version = 'TLSv1.2'
password_encryption = 'scram-sha-256'
max_connections = 60
shared_buffers = '256MB'
timezone = 'UTC'
log_timezone = 'UTC'
log_min_duration_statement = '1s'
EOF
  cat >"$conf/pg_hba.conf" <<EOF
# setup.sh yazar. Yönetim yalnız yerel soketten ve işletim sistemi kullanıcısıyla; uygulama rolleri yalnız TLS ile.
local   all       postgres                                                      peer
hostssl $PG_DB    migrator,app_api,app_worker,app_admin,backup_agent  127.0.0.1/32  scram-sha-256
EOF
  chown postgres:postgres "$conf/conf.d/50-$APP_NAME.conf" "$conf/pg_hba.conf"
  chmod 0640 "$conf/pg_hba.conf"
  chmod 0644 "$conf/conf.d/50-$APP_NAME.conf"
  # Açılışta başlatmayı postgresql-common üreteci yapar (start.conf: auto); yeni küme için birimler yenilenir.
  systemctl daemon-reload
  systemctl restart "postgresql@$PG_MAJOR-$PG_CLUSTER"
  for _ in $(seq 1 30); do
    pg_isready -q -h 127.0.0.1 -p "$PG_PORT" && break
    sleep 1
  done
  pg_isready -q -h 127.0.0.1 -p "$PG_PORT" || die "PostgreSQL $PG_PORT portunda hazır değil"

  # Roller, veritabanı, eklentiler (41-data-model §16). Parolalar ortamdan okunur; komut satırına yazılmaz.
  MIGRATOR_PASSWORD="$(secret PG_MIGRATOR_PASSWORD)" pg_psql -d postgres <<'SQL'
\getenv migrator_pw MIGRATOR_PASSWORD
SELECT 'CREATE ROLE migrator LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migrator') \gexec
ALTER ROLE migrator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD :'migrator_pw';
SELECT 'CREATE DATABASE travel OWNER migrator' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'travel') \gexec
REVOKE ALL ON DATABASE travel FROM PUBLIC;
ALTER DATABASE travel SET search_path = pg_catalog, ext;
SQL
  pg_psql -d "$PG_DB" <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS ext AUTHORIZATION migrator;
CREATE EXTENSION IF NOT EXISTS postgis    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS pg_trgm    SCHEMA ext;
CREATE EXTENSION IF NOT EXISTS btree_gist SCHEMA ext;
SQL
  APP_DATABASES="$PG_DB" POSTGRES_USER=postgres PGPORT="$PG_PORT" \
    APP_API_PASSWORD="$(secret PG_APP_API_PASSWORD)" APP_WORKER_PASSWORD="$(secret PG_APP_WORKER_PASSWORD)" \
    APP_ADMIN_PASSWORD="$(secret PG_APP_ADMIN_PASSWORD)" BACKUP_AGENT_PASSWORD="$(secret PG_BACKUP_AGENT_PASSWORD)" \
    runuser -u postgres -- bash "$SELF_DIR/../local/postgres/app-roles.sh" >/dev/null

  # Kanıt: uygulama rolü TLS ve tam doğrulamayla bağlanır; düz metin bağlantı reddedilir.
  local ok
  ok="$(PGPASSWORD="$(secret PG_APP_API_PASSWORD)" psql -X -At \
    "host=127.0.0.1 port=$PG_PORT dbname=$PG_DB user=app_api sslmode=verify-full sslrootcert=$TLS/ca.crt" \
    -c "SELECT current_user || ' ' || ssl::text || ' ' || version FROM pg_stat_ssl WHERE pid = pg_backend_pid()")"
  [[ "$ok" == app_api\ true\ TLSv1.* ]] || die "TLS doğrulaması başarısız"
  if PGPASSWORD="$(secret PG_APP_API_PASSWORD)" psql -X -At "host=127.0.0.1 port=$PG_PORT dbname=$PG_DB user=app_api sslmode=disable" -c 'SELECT 1' &>/dev/null; then
    die "Düz metin bağlantı kabul edildi"
  fi
  log "PostgreSQL $PG_MAJOR/$PG_CLUSTER hazır: 127.0.0.1:$PG_PORT, veritabanı $PG_DB ($ok); düz metin reddedildi"
}

# Servis kullanıcıları (DAT-04): infra/valkey/users.conf'taki satırlar, şifrelerin yalnız özetiyle.
valkey_users() {
  local file="$SELF_DIR/../valkey/users.conf" text pair
  [[ -f "$file" ]] || die "infra/valkey/users.conf yok (infra dizinini bütün olarak kopyalayın)"
  text="$(grep '^user ' "$file")"
  for pair in app_api:VALKEY_API_PASSWORD app_worker:VALKEY_WORKER_PASSWORD app_admin:VALKEY_ADMIN_PASSWORD; do
    text="${text//sha256-${pair%%:*}/#$(printf '%s' "$(secret "${pair#*:}")" | sha256sum | cut -d' ' -f1)}"
  done
  [[ "$text" != *sha256-* ]] || die "users.conf'ta bilinmeyen kullanıcı var"
  printf '%s\n' "$text"
}

valkey_url() { # $1 kullanıcı  $2 sır adı
  printf 'rediss://%s:%s@127.0.0.1:%s' "$1" "$(secret "$2")" "$VALKEY_PORT"
}

# Önceki sürümün yazdığı operatör şifreli adresi sürecin kendi kullanıcısına çevirir. Elle girilmiş başka bir adrese
# dokunmaz; kullanıcılar depoda kurulu değilse (önce: valkey) hiçbir şey yapmaz. Sır komut satırına düşmez.
valkey_own_user() { # $1 dosya  $2 kullanıcı  $3 sır adı
  local old line tmp="$1.new"
  grep -q "^user $2 " "/etc/redis/redis-$APP_NAME.conf" 2>/dev/null || return 0
  old="VALKEY_URL=rediss://:$(secret VALKEY_PASSWORD)@127.0.0.1:$VALKEY_PORT"
  (umask 077 && : >"$tmp")
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" == "$old" ]] && line="VALKEY_URL=$(valkey_url "$2" "$3")"
    printf '%s\n' "$line"
  done <"$1" >"$tmp"
  if cmp -s "$1" "$tmp"; then rm -f "$tmp"; else cat "$tmp" >"$1"; rm -f "$tmp"; log "$(basename "$1"): VALKEY_URL artık $2 kullanıcısıyla"; fi
}

# Kuyruk ve hız sınırı deposu: makinedeki redis-server paketinin ikinci, ayrı örneği. Yalnız TLS, yalnız yerel.
# requirepass operatörün (varsayılan kullanıcı) şifresidir; süreçler kendi kullanıcısıyla bağlanır.
step_valkey() {
  local conf="/etc/redis/redis-$APP_NAME.conf" data="/var/lib/redis/$APP_NAME" tls="/etc/redis/$APP_NAME-tls" pong users
  require_secrets VALKEY_PASSWORD VALKEY_API_PASSWORD VALKEY_WORKER_PASSWORD VALKEY_ADMIN_PASSWORD
  users="$(valkey_users)"
  [[ -f "$TLS/ca.key" ]] || die "İç CA yok (önce: tls)"
  [[ -f /lib/systemd/system/redis-server@.service ]] || die "redis-server şablon birimi yok (apt install redis-server)"
  ldd "$(command -v redis-server)" | grep -q libssl || die "redis-server TLS desteğiyle derlenmemiş"
  install -d -m 0750 -o redis -g redis "$data" "$tls"
  issue_cert "$tls" redis redis
  install -m 0644 -o redis -g redis "$TLS/ca.crt" "$tls/ca.crt"
  (
    umask 077
    cat >"$conf.new" <<EOF
# setup.sh yazar.
bind 127.0.0.1
protected-mode yes
port 0
tls-port $VALKEY_PORT
tls-cert-file $tls/server.crt
tls-key-file $tls/server.key
tls-ca-cert-file $tls/ca.crt
tls-auth-clients no
tls-protocols "TLSv1.2 TLSv1.3"
requirepass $(secret VALKEY_PASSWORD)
$users
daemonize no
pidfile /run/redis-$APP_NAME/redis-server.pid
logfile /var/log/redis/redis-server-$APP_NAME.log
dir $data
dbfilename dump.rdb
appendonly yes
appendfsync everysec
databases 1
maxmemory 256mb
maxmemory-policy noeviction
tcp-keepalive 60
EOF
  )
  chown redis:redis "$conf.new"
  chmod 0640 "$conf.new"
  if [[ -f "$conf" ]] && cmp -s "$conf" "$conf.new"; then
    rm -f "$conf.new"
    systemctl enable --quiet --now "redis-server@$APP_NAME"
  else
    mv "$conf.new" "$conf"
    systemctl enable --quiet "redis-server@$APP_NAME"
    systemctl restart "redis-server@$APP_NAME"
  fi
  for _ in $(seq 1 15); do
    pong="$(REDISCLI_AUTH="$(secret VALKEY_PASSWORD)" redis-cli --tls --cacert "$TLS/ca.crt" -h 127.0.0.1 -p "$VALKEY_PORT" ping 2>/dev/null || true)"
    [[ "$pong" == PONG ]] && break
    sleep 1
  done
  [[ "$pong" == PONG ]] || die "Redis örneği $VALKEY_PORT portunda yanıt vermiyor"
  log "Redis örneği hazır: redis-server@$APP_NAME, 127.0.0.1:$VALKEY_PORT (yalnız TLS)"
}

db_url() { # $1 rol  $2 sır adı
  printf 'postgresql://%s:%s@127.0.0.1:%s/%s?sslmode=verify-full&sslrootcert=%s' "$1" "$(secret "$2")" "$PG_PORT" "$PG_DB" "$TLS/ca.crt"
}

write_env() { # $1 dosya  $2 mod  $3 grup; içerik stdin'den. Var olan dosya ezilmez (sahibin girdiği değerler korunur).
  local f="$ETC/$1"
  if [[ -f "$f" ]]; then
    cat >/dev/null
    log "$1 var; dokunulmadı"
    return 0
  fi
  (umask 077 && cat >"$f")
  chown "root:$3" "$f"
  chmod "$2" "$f"
  log "$1 yazıldı"
}

# Süreç başına ayrı ortam dosyası: sürece yalnız kendi veritabanı rolü verilir. Dosyaları yalnız root okur; değerleri
# sürece systemd verir (units adımı, G-111). Boş bırakılan değerler sahibin hesaplarından gelir; onlar girilmeden ilgili
# süreç başlamaz (config.ts bilerek durdurur).
step_env() {
  local origin="https://$DOMAIN"
  require_secrets PG_MIGRATOR_PASSWORD PG_APP_API_PASSWORD PG_APP_WORKER_PASSWORD PG_APP_ADMIN_PASSWORD \
    VALKEY_API_PASSWORD VALKEY_WORKER_PASSWORD VALKEY_ADMIN_PASSWORD \
    RATE_LIMIT_KEY CSRF_KEY IDENTITY_PEPPER CURSOR_KEY REDIRECT_KEY EMAIL_SECRET_KEK EMAIL_ADDRESS_HMAC_KEY PAYOUT_KEK \
    ADMIN_RATE_LIMIT_KEY ADMIN_CSRF_KEY ADMIN_PEPPER INTEGRATION_SECRET_KEK
  write_env base.env 0600 root <<EOF
APP_PROFILE=prod
LOG_FORMAT=json
NODE_ENV=production
EOF
  write_env api.env 0600 root <<EOF
API_HOST=127.0.0.1
API_PORT=$API_PORT
API_HEALTH_PORT=$API_HEALTH_PORT
DATABASE_URL_API=$(db_url app_api PG_APP_API_PASSWORD)
VALKEY_URL=$(valkey_url app_api VALKEY_API_PASSWORD)
WEB_ORIGINS=$origin
APP_PUBLIC_ORIGIN=$origin
RATE_LIMIT_KEY=$(secret RATE_LIMIT_KEY)
CSRF_KEY=$(secret CSRF_KEY)
IDENTITY_PEPPER=$(secret IDENTITY_PEPPER)
CURSOR_KEY=$(secret CURSOR_KEY)
REDIRECT_KEY=$(secret REDIRECT_KEY)
EMAIL_SECRET_KEK=$(secret EMAIL_SECRET_KEK)
EMAIL_SECRET_KEK_VERSION=1
EMAIL_ADDRESS_HMAC_KEY=$(secret EMAIL_ADDRESS_HMAC_KEY)
PAYOUT_KEK=$(secret PAYOUT_KEK)
PAYOUT_KEK_VERSION=1
WEATHER_PROVIDER=disabled
ROUTING_PROVIDER=disabled
# nginx aynı makinede: X-Forwarded-For yalnız bu adreslerden gelen bağlantıda ve tek değerse kullanılır (G-101).
TRUSTED_PROXY_ADDRESSES=127.0.0.1,::1
# Yayındaki tesis fotoğrafları buradan okunur (PLC-01); worker.env'deki ile aynı dizin. Boşsa sitede fotoğraf görünmez.
MEDIA_STORE_DIR=$MEDIA_DIR

# --- Sahibin gireceği değerler (boşken api başlamaz) ---
# Yayındaki aydınlatma metninin sürümü (hukuk metni kesinleşince).
PRIVACY_NOTICE_VERSION=
# CAPTCHA: turnstile ya da hcaptcha; iki ayrı site anahtarı (giriş kodu isteme, gruba katılma).
CAPTCHA_PROVIDER=
CAPTCHA_SECRET=
CAPTCHA_SITE_KEY_OTP_REQUEST=
CAPTCHA_SITE_KEY_TRIP_JOIN=
EOF
  write_env worker.env 0600 root <<EOF
WORKER_HEALTH_PORT=$WORKER_HEALTH_PORT
DATABASE_URL_WORKER=$(db_url app_worker PG_APP_WORKER_PASSWORD)
VALKEY_URL=$(valkey_url app_worker VALKEY_WORKER_PASSWORD)
APP_PUBLIC_ORIGIN=$origin
EMAIL_SECRET_KEK=$(secret EMAIL_SECRET_KEK)
EMAIL_SECRET_KEK_VERSION=1
EMAIL_ADDRESS_HMAC_KEY=$(secret EMAIL_ADDRESS_HMAC_KEY)
# Panelden girilen giriş sağlayıcısı sırlarının anahtarı (ADM-16); admin.env'deki ile aynı değer (SMS gönderimi).
INTEGRATION_SECRET_KEK=$(secret INTEGRATION_SECRET_KEK)
INTEGRATION_SECRET_KEK_VERSION=1
WEATHER_PROVIDER=disabled
# Deprem uyarıları (WX-02): emsc yapılınca EMSC SeismicPortal'dan alınır; anahtar istemez.
EARTHQUAKE_PROVIDER=disabled
ROUTING_PROVIDER=disabled
# Panelden yüklenen dosyaların deposu (ADM-03); admin.env'deki ile aynı dizin. Worker görselleri burada tarar.
MEDIA_STORE_DIR=$MEDIA_DIR
# Yüklenen görseli çözen yalıtılmış birimin soketi (units adımı, G-111). Boşsa worker başlamaz.
MEDIA_IMAGE_SOCKET=$IMAGE_SOCKET

# --- E-posta (boşken worker başlamaz) ---
# "mail" adımı doldurur: iletiler aynı makinedeki posta aktarıcısından çıkar (README "E-posta"). Bu şablonda ters
# tırnak yazılmaz: tırnaksız heredoc onu komut olarak çalıştırır.
MAIL_TRANSPORT=
MAIL_FROM=
# Panelin https adresi; admin.env'deki ile aynı. Boşken panelin kayıt ve şifre yenileme e-postaları gönderilmez.
ADMIN_PUBLIC_ORIGIN=
EOF
  write_env admin.env 0600 root <<EOF
ADMIN_HOST=127.0.0.1
ADMIN_PORT=$ADMIN_PORT
ADMIN_HEALTH_PORT=$ADMIN_HEALTH_PORT
DATABASE_URL_ADMIN=$(db_url app_admin PG_APP_ADMIN_PASSWORD)
VALKEY_URL=$(valkey_url app_admin VALKEY_ADMIN_PASSWORD)
ADMIN_STATIC_DIR=$APP_DIR/apps/admin/out
# Panelden yüklenen dosyaların deposu (ADM-03); worker.env'deki ile aynı dizin, statik dizinin dışında.
MEDIA_STORE_DIR=$MEDIA_DIR
ADMIN_RATE_LIMIT_KEY=$(secret ADMIN_RATE_LIMIT_KEY)
ADMIN_CSRF_KEY=$(secret ADMIN_CSRF_KEY)
ADMIN_PEPPER=$(secret ADMIN_PEPPER)
# Kayıt ve şifre yenileme bağlantıları worker'la aynı anahtarla şifrelenir (ADM-14).
EMAIL_SECRET_KEK=$(secret EMAIL_SECRET_KEK)
EMAIL_SECRET_KEK_VERSION=1
EMAIL_ADDRESS_HMAC_KEY=$(secret EMAIL_ADDRESS_HMAC_KEY)
# Google, Apple ve SMS sağlayıcısının anahtarları panelden girilir ve bu anahtarla şifrelenir (ADM-16); worker.env'deki
# ile aynı değer.
INTEGRATION_SECRET_KEK=$(secret INTEGRATION_SECRET_KEK)
INTEGRATION_SECRET_KEK_VERSION=1
# nginx aynı makinede: X-Forwarded-For yalnız bu adreslerden gelen bağlantıda ve tek değerse kullanılır (G-101).
TRUSTED_PROXY_ADDRESSES=127.0.0.1,::1

# --- Sahibin gireceği değerler ---
# Panelin https adresi (özel ağda; herkese açık DNS kaydı açılmaz). Boşken panel başlamaz.
ADMIN_PUBLIC_ORIGIN=
# Panelden kayıt olunabilecek e-posta alan adları, virgülle (ör. ornek.com.tr). Boşken kayıt kapalı.
ADMIN_REGISTER_EMAIL_DOMAINS=
# Kurumsal kimlik sağlayıcının OIDC istemcisi (isteğe bağlı): altısı birden ya da hiçbiri. Boşken yalnız kullanıcı
# adı ve şifreyle giriş açıktır.
ADMIN_OIDC_ISSUER=
ADMIN_OIDC_CLIENT_ID=
ADMIN_OIDC_CLIENT_SECRET=
ADMIN_OIDC_AUTHORIZATION_ENDPOINT=
ADMIN_OIDC_TOKEN_ENDPOINT=
ADMIN_OIDC_JWKS_URI=
# Google Workspace seçilirse zorunlu: yalnız bu alan adının hesapları girebilir (ör. ornek.com.tr).
ADMIN_OIDC_HOSTED_DOMAIN=
EOF
  write_env web.env 0600 root <<EOF
API_INTERNAL_URL=http://127.0.0.1:$API_PORT
EOF
  # Göç rolü şema sahibidir; dosyayı yalnız root okur, değeri göç sürecine `systemd-run` verir. Göç derleme
  # kullanıcısıyla çalışır; uygulamanın süreçleri ayrı kullanıcılardır ve göçün ortamını göremez (G-111).
  write_env migrator.env 0600 root <<EOF
APP_PROFILE=prod
DATABASE_URL_MIGRATOR=$(db_url migrator PG_MIGRATOR_PASSWORD)
EOF
  env_upgrade
}

# Önceki sürümle yazılmış ortam dosyalarına yeni anahtarları ekler; var olan değere dokunmaz (ADM-14, ADM-16, G-101;
# 21.12.2026). Giriş sağlayıcısı anahtarı iki dosyaya da sırlar dosyasındaki aynı addan, yani aynı değerle yazılır.
env_upgrade() {
  local api="$ETC/api.env" admin="$ETC/admin.env" worker="$ETC/worker.env" origin k f
  # Güvenilen vekil (nginx bu makinede): satır hiç yoksa eklenir; bilerek boş bırakılmış satıra dokunulmaz.
  for f in "$api" "$admin"; do
    [[ -f "$f" ]] || continue
    grep -qE '^TRUSTED_PROXY_ADDRESSES=' "$f" || printf 'TRUSTED_PROXY_ADDRESSES=127.0.0.1,::1\n' >>"$f"
  done
  [[ -f "$api" ]] && set_env_default "$api" MEDIA_STORE_DIR "$MEDIA_DIR"
  [[ -f "$api" ]] && valkey_own_user "$api" app_api VALKEY_API_PASSWORD
  [[ -f "$admin" ]] && valkey_own_user "$admin" app_admin VALKEY_ADMIN_PASSWORD
  [[ -f "$worker" ]] && valkey_own_user "$worker" app_worker VALKEY_WORKER_PASSWORD
  if [[ -f "$admin" ]]; then
    for k in EMAIL_SECRET_KEK EMAIL_ADDRESS_HMAC_KEY INTEGRATION_SECRET_KEK; do add_env_secret "$admin" "$k"; done
    set_env_default "$admin" EMAIL_SECRET_KEK_VERSION 1
    set_env_default "$admin" INTEGRATION_SECRET_KEK_VERSION 1
    set_env_default "$admin" MEDIA_STORE_DIR "$MEDIA_DIR"
    grep -qE '^ADMIN_REGISTER_EMAIL_DOMAINS=' "$admin" || printf 'ADMIN_REGISTER_EMAIL_DOMAINS=\n' >>"$admin"
  fi
  if [[ -f "$worker" ]]; then
    add_env_secret "$worker" INTEGRATION_SECRET_KEK
    set_env_default "$worker" INTEGRATION_SECRET_KEK_VERSION 1
    set_env_default "$worker" MEDIA_STORE_DIR "$MEDIA_DIR"
    set_env_default "$worker" MEDIA_IMAGE_SOCKET "$IMAGE_SOCKET"
    grep -qE '^ADMIN_PUBLIC_ORIGIN=' "$worker" || printf 'ADMIN_PUBLIC_ORIGIN=\n' >>"$worker"
    # Panelin adresi admin.env'de girilmişse worker'a da aynısı yazılır (yalnız boşsa).
    origin="$(grep -m1 -E '^ADMIN_PUBLIC_ORIGIN=.+' "$admin" 2>/dev/null | cut -d= -f2-)" || true
    [[ -n "$origin" ]] && set_env_default "$worker" ADMIN_PUBLIC_ORIGIN "$origin"
  fi
  log "ortam dosyaları güncel (eksik anahtarlar eklendi, var olanlara dokunulmadı)"
}

# Sırrı dosyaya komut satırına düşürmeden ekler (printf kabuğun kendi komutu; değer süreç listesinde görünmez).
add_env_secret() { # $1 dosya  $2 anahtar (sır adı aynı)
  local file="$1" key="$2" value
  grep -qE "^$key=.+" "$file" && return 0
  value="$(secret "$key")"
  if grep -qE "^$key=\$" "$file"; then
    # Boş satır varsa önce o satır çıkarılır, değer sona eklenir.
    local tmp
    tmp="$(mktemp "$ETC/.tmp.XXXXXX")"
    grep -vE "^$key=\$" "$file" >"$tmp" || true
    cat "$tmp" >"$file"
    rm -f "$tmp"
  fi
  printf '%s=%s\n' "$key" "$value" >>"$file"
}

step_app() {
  if [[ ! -d "$APP_DIR/.git" ]]; then
    run_as_app git clone --quiet --branch "$REPO_REF" "$REPO_URL" .
  else
    run_as_app git fetch --quiet --prune origin
    run_as_app git checkout --quiet "$REPO_REF"
    run_as_app git merge --quiet --ff-only "origin/$REPO_REF"
  fi
  log "Kod: $(run_as_app git log -1 --format='%h %s' | cut -c1-90)"
  run_as_app pnpm install --frozen-lockfile --reporter=append-only | tail -n 4
  # Paketler sırayla derlenir (bellek tavanı düşük kalsın). Web derlemesi API adresini derleme anında okur
  # (next.config rewrites).
  run_as_app --setenv=APP_PROFILE=prod --setenv=API_INTERNAL_URL="http://127.0.0.1:$API_PORT" \
    pnpm -r --workspace-concurrency=1 --filter './apps/*' --filter './packages/*' build | tail -n 25
  [[ -f "$APP_DIR/apps/api/dist/src/main.js" ]] || die "api derlenmedi"
  [[ -d "$APP_DIR/apps/web/.next" ]] || die "web derlenmedi"
  [[ -f "$APP_DIR/apps/admin/out/index.html" ]] || die "panel derlenmedi"
  log "Derleme tamam: api, web, panel"
}

# Göçler şema sahibi rolle çalışır; parola dosyasını yalnız root okur ve sürece systemd verir.
step_migrate() {
  [[ -f "$ETC/migrator.env" ]] || die "migrator.env yok (önce: env)"
  pg_isready -q -h 127.0.0.1 -p "$PG_PORT" || die "Veritabanı hazır değil (önce: postgres)"
  run_as_app -p EnvironmentFile="$ETC/migrator.env" pnpm db:migrate | tail -n 8
}

# Uygulama süreçlerinin systemd birimleri (G-111; FIL-02, OPS). Her süreç kendi sistem kullanıcısıyla çalışır:
# - Kodu ve derlemeyi okur, yazamaz (sahibi derleme kullanıcısı <ad>; o kullanıcıyla çalışan süreç yoktur).
# - Ortam dosyalarını yalnız root okur; systemd her sürece yalnız kendi dosyasını ortam değişkeni olarak verir. Süreçler
#   ayrı kullanıcı olduğu için birbirinin ortamını da okuyamaz.
# - Yüklenen görseli worker çözmez: her dosya için ağsız, tek kullanımlık ayrı bir birim çalışır (write_image_units).
# - Bellek tavanını çekirdek koyar ve alt süreçleri de sayar.
# Node'un JIT'i yazılabilir ve çalıştırılabilir bellek ister: MemoryDenyWriteExecute bilerek yok.
hardening() { # $1 izinli adres aileleri
  cat <<EOF
ProtectSystem=strict
NoNewPrivileges=yes
CapabilityBoundingSet=
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
RestrictAddressFamilies=${1:-AF_INET AF_INET6 AF_UNIX AF_NETLINK}
SystemCallArchitectures=native
EOF
}

write_unit() { # $1 süreç  $2 çalışma dizini  $3 komut  $4 bellek tavanı (MB); ek satırlar stdin'den
  local name="$APP_NAME-$1" groups="$APP_NAME" image="" tmp
  [[ "$1" == web ]] || groups="$APP_NAME $APP_NAME-media"
  [[ "$1" == worker ]] && image=" $APP_NAME-image.socket"
  tmp="$(mktemp)"
  {
    cat <<EOF
# setup.sh yazar (units adımı); elle düzenlemeyin.
[Unit]
Description=$name
After=network-online.target postgresql@$PG_MAJOR-$PG_CLUSTER.service redis-server@$APP_NAME.service$image
Wants=network-online.target$image
StartLimitIntervalSec=300
StartLimitBurst=8

[Service]
User=$name
Group=$name
SupplementaryGroups=$groups
UMask=0007
WorkingDirectory=$2
EnvironmentFile=$ETC/base.env
EnvironmentFile=$ETC/$1.env
Environment=HOME=/nonexistent
Environment=NODE_EXTRA_CA_CERTS=$TLS/ca.crt
ExecStart=$NODE_DIR/bin/node $3
Restart=always
RestartSec=5
TimeoutStopSec=20
MemoryMax=$4M
MemorySwapMax=0
OOMPolicy=continue
TasksMax=256
PrivateTmp=yes
ProtectHome=yes
ProtectProc=invisible
EOF
    cat
    printf '\n[Install]\nWantedBy=multi-user.target\n'
  } >"$tmp"
  install -m 0644 -o root -g root "$tmp" "$UNIT_DIR/$name.service"
  rm -f "$tmp"
}

# Yüklenen görseli çözen birim (FIL-02): yerel çözücüdeki bir açık en çok bu birimin yetkilerine ulaşır. systemd sokete
# gelen her bağlantı için yeni bir süreç başlatır; süreç tek dosya işler ve biter. Ağı yoktur, ortam dosyalarını, medya
# dizinini ve öteki süreçleri göremez; sokete yalnız worker bağlanabilir. Soket worker'la birlikte açılır ve kapanır.
write_image_units() {
  local name="$APP_NAME-image" tmp
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
# setup.sh yazar (units adımı); elle düzenlemeyin.
[Unit]
Description=$name (yüklenen görseller)
PartOf=$APP_NAME-worker.service

[Socket]
ListenStream=$IMAGE_SOCKET
Accept=yes
MaxConnections=2
SocketUser=root
SocketGroup=$APP_NAME-worker
SocketMode=0660
RemoveOnStop=yes
EOF
  install -m 0644 -o root -g root "$tmp" "$UNIT_DIR/$name.socket"
  {
    cat <<EOF
# setup.sh yazar (units adımı); elle düzenlemeyin.
[Unit]
Description=$name (tek görsel)
CollectMode=inactive-or-failed

[Service]
User=$name
Group=$name
SupplementaryGroups=$APP_NAME
UMask=0077
WorkingDirectory=/
StandardInput=socket
StandardOutput=socket
StandardError=journal
Environment=HOME=/nonexistent
ExecStart=$NODE_DIR/bin/node --permission --allow-fs-read=$APP_DIR --allow-addons --disable-warning=PERM0001 --max-old-space-size=64 --disallow-code-generation-from-strings $APP_DIR/apps/api/dist/src/modules/media/image-service.js
RuntimeMaxSec=60
TimeoutStopSec=2
MemoryMax=900M
MemorySwapMax=0
TasksMax=64
CPUWeight=50
PrivateNetwork=yes
IPAddressDeny=any
InaccessiblePaths=$ETC $HOME_DIR
PrivateTmp=yes
ProtectHome=yes
ProtectProc=invisible
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
EOF
    hardening AF_UNIX
  } >"$tmp"
  install -m 0644 -o root -g root "$tmp" "$UNIT_DIR/$name@.service"
  rm -f "$tmp"
}

# Yüklenen dosyalar üç süreçte ortaktır: panel yazar, worker işler ve siler, api okur ve yalnız karantinaya yazar (işletme
# belgesi, G-107); temiz fotoğraf ve kanıt dizinleri api'ye kapalıdır.
# Dizinler grubu miras bırakır (setgid), dosyalar öteki kullanıcılara kapalıdır. Dosyaların içeriğine dokunulmaz.
share_media() {
  install -d -m 2770 -o root -g "$APP_NAME-media" "$MEDIA_DIR" "$MEDIA_DIR/quarantine"
  find "$MEDIA_DIR" -mindepth 1 -type d -exec chgrp "$APP_NAME-media" {} + -exec chmod 2770 {} +
  find "$MEDIA_DIR" -type f -exec chgrp "$APP_NAME-media" {} + -exec chmod 0660 {} +
}

step_units() {
  local p
  for p in api worker admin web; do [[ -f "$ETC/$p.env" ]] || die "$p.env yok (önce: env)"; done
  for p in api worker admin web image; do
    id -u "$APP_NAME-$p" &>/dev/null || die "$APP_NAME-$p kullanıcısı yok (önce: system)"
  done
  # Önceki sürümle yazılmış worker.env'de soket satırı yoktur; onsuz worker başlamaz.
  set_env_default "$ETC/worker.env" MEDIA_IMAGE_SOCKET "$IMAGE_SOCKET"
  retire_pm2
  share_media
  { hardening && echo "ReadWritePaths=$MEDIA_DIR/quarantine"; } | write_unit api "$APP_DIR/apps/api" dist/src/main.js 700
  { hardening && echo "ReadWritePaths=$MEDIA_DIR"; } | write_unit admin "$APP_DIR/apps/api" dist/src/admin-main.js 500
  if grep -qE '^MAIL_TRANSPORT="?sendmail"?$' "$ETC/worker.env"; then
    # Aktarıcının `sendmail` komutu (Karar 28) iletiyi kuyruğa kendi grubunun yetkisiyle bırakır: yetki yükselmesini ve
    # /var'a yazmayı kapatan satırlar bu taşıyıcıda konmaz. Kullanıcı, dosya izinleri ve bellek tavanı geçerli kalır.
    echo "ProtectSystem=full" | write_unit worker "$APP_DIR/apps/api" dist/src/worker.js 700
  else
    { hardening && echo "ReadWritePaths=$MEDIA_DIR"; } | write_unit worker "$APP_DIR/apps/api" dist/src/worker.js 700
  fi
  write_image_units
  # Site yalnız api'ye bağlanır: çekirdek başka adrese izin vermez (ARC-01, EXT-02). Next.js önbelleği kodun dışında durur.
  install -d -m 0755 -o "$APP_NAME" -g "$APP_NAME" "$APP_DIR/apps/web/.next/cache"
  {
    hardening
    printf '%s\n' "CacheDirectory=$APP_NAME-web" "BindPaths=/var/cache/$APP_NAME-web:$APP_DIR/apps/web/.next/cache" \
      'IPAddressDeny=any' 'IPAddressAllow=localhost' 'Environment=NEXT_TELEMETRY_DISABLED=1'
  } | write_unit web "$APP_DIR/apps/web" "node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port $WEB_PORT" 900
  chown root:root "$ETC"/{base,api,worker,admin,web}.env
  chmod 0600 "$ETC"/{base,api,worker,admin,web}.env
  systemctl daemon-reload
  log "Süreç birimleri yazıldı: $UNIT_DIR/$APP_NAME-{api,worker,admin,web}.service, $APP_NAME-image.socket (süreçler başlatılmadı; $APP_NAME baslat)"
}

# Önceki sürüm süreçleri root pm2'siyle çalıştırıyordu: yalnız bu uygulamanın dört kaydı kaldırılır, öteki projelerin
# kayıtlarına dokunulmaz. `pm2 save` ortak listenin o anki durumunu yazar.
retire_pm2() {
  local n removed=0
  command -v pm2 >/dev/null || return 0
  for n in $(pm2 jlist </dev/null 2>/dev/null | grep -oE "\"name\":\"$APP_NAME-(api|worker|admin|web)\"" | cut -d'"' -f4 | sort -u); do
    pm2 delete "$n" </dev/null >/dev/null
    removed=1
    log "pm2 kaydı kaldırıldı: $n"
  done
  if [[ $removed -eq 1 ]]; then pm2 save </dev/null >/dev/null; fi
  rm -f "$ROOT/ecosystem.config.cjs"
}

# Ortam dosyasında boş ya da eksik bir anahtarı doldurur; dolu satıra dokunmaz (elle girilen değer korunur).
set_env_default() { # $1 dosya  $2 anahtar  $3 değer
  local file="$1" key="$2" value="$3" tmp
  grep -qE "^$key=.+" "$file" && return 0
  tmp="$(mktemp "$ETC/.tmp.XXXXXX")"
  if grep -qE "^$key=\$" "$file"; then
    awk -v k="$key" -v v="$value" '$0 == k "=" { print k "=" v; next } { print }' "$file" >"$tmp"
  else
    cat "$file" >"$tmp"
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  cat "$tmp" >"$file"
  rm -f "$tmp"
}

# Aktarıcı yerel döngüden kimlik doğrulamasız gönderimi kabul ediyor mu? Alıcı aşamasına kadar konuşur; ileti
# gönderilmez (DATA yok). Alt kabukta çalışır: bağlantı açılamazsa yalnız alt kabuk biter.
smtp_relay_ok() { # $1 port  $2 gönderici adresi
  (
    exec 9<>"/dev/tcp/127.0.0.1/$1" || exit 1
    reply() { # $1 beklenen kod; çok satırlı yanıtın son satırına bakar
      local l
      while IFS= read -r -t 5 -u 9 l; do
        l="${l%$'\r'}"
        if [[ "${l:3:1}" != "-" ]]; then
          [[ "${l:0:3}" == "$1" ]]
          return
        fi
      done
      return 1
    }
    reply 220 || exit 1
    printf 'EHLO localhost\r\n' >&9
    reply 250 || exit 1
    printf 'MAIL FROM:<%s>\r\n' "$2" >&9
    reply 250 || exit 1
    printf 'RCPT TO:<postmaster@example.com>\r\n' >&9
    if reply 250; then ok=0; else ok=1; fi
    printf 'RSET\r\nQUIT\r\n' >&9
    exit "$ok"
  ) 2>/dev/null
}

# E-posta (Karar 26: kendi posta sunucumuz). `all` içinde değildir; makinede kurulu bir posta aktarıcısı ister.
# 1) worker ortamındaki boş e-posta satırlarını doldurur. Aktarıcı yerel döngüden gönderimi kabul ediyorsa taşıyıcı
# `smtp` olur; reddediyorsa ileti aktarıcının `sendmail` komutuna verilir (Karar 28). İki durumda da aktarıcının
# ayarına dokunmaz ve ileti göndermez. 2) Makinede OpenDKIM imza tabloları varsa alan adı için ayrı
# bir seçiciyle anahtar üretir ve tablolara birer satır ekler; var olan satır ve anahtara dokunmaz, sınama düşerse geri
# alır. 3) Girilmesi gereken DNS kayıtlarını $ETC/dns-kayitlari.tsv dosyasına yazar. DNS'i değiştirmez.
step_mail() {
  local env="$ETC/worker.env" out="$ETC/dns-kayitlari.tsv" sel="${DKIM_SELECTOR:-s1}" smtp_port="${MAIL_SMTP_PORT:-25}"
  local sm="${MAIL_SENDMAIL_PATH:-/usr/sbin/sendmail}"
  local kt=/etc/opendkim/KeyTable st=/etc/opendkim/SigningTable kd="/etc/opendkim/keys/$DOMAIN" ip4 ip6 spf dkim="" priv
  [[ -f "$env" ]] || die "worker.env yok (önce: env)"
  [[ "$sel" =~ ^[a-z0-9]{1,20}$ ]] || die "Geçersiz DKIM_SELECTOR"
  [[ "$smtp_port" =~ ^[0-9]{1,5}$ ]] || die "Geçersiz MAIL_SMTP_PORT"
  [[ "$sm" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "Geçersiz MAIL_SENDMAIL_PATH (mutlak yol olmalı)"
  set_env_default "$env" MAIL_FROM "\"$APP_NAME <no-reply@$DOMAIN>\""
  if smtp_relay_ok "$smtp_port" "no-reply@$DOMAIN"; then
    set_env_default "$env" MAIL_TRANSPORT smtp
    set_env_default "$env" MAIL_SMTP_HOST 127.0.0.1
    set_env_default "$env" MAIL_SMTP_PORT "$smtp_port"
    log "worker.env: e-posta ayarları hazır (aktarıcı 127.0.0.1:$smtp_port)"
  elif [[ -x "$sm" ]] && runuser -u "$APP_NAME-worker" -- test -x "$sm"; then
    # Aktarıcı yerel döngüden kimlik doğrulamasız SMTP'yi reddediyor: ileti aktarıcının kendi komutuna verilir.
    # Yalnız komutun worker kullanıcısınca çalıştırılabildiğine bakılır; komut burada çalıştırılmaz.
    set_env_default "$env" MAIL_TRANSPORT sendmail
    set_env_default "$env" MAIL_SENDMAIL_PATH "$sm"
    log "worker.env: e-posta ayarları hazır (aktarıcının sendmail komutu: $sm)"
  else
    log "UYARI: aktarıcı 127.0.0.1:$smtp_port üzerinden kimlik doğrulamasız gönderimi kabul etmiyor"
    log "       ve $sm komutu uygulama kullanıcısınca çalıştırılamıyor;"
    log "       MAIL_TRANSPORT yazılmadı, worker başlamaz (README \"E-posta\")"
  fi

  if [[ -f "$kt" && -f "$st" ]] && command -v opendkim-genkey >/dev/null && systemctl is-active --quiet opendkim; then
    if awk -v d="*@$DOMAIN" '$1 == d { found = 1 } END { exit !found }' "$st"; then
      log "DKIM: $DOMAIN için imza satırı zaten var; dokunulmadı"
      sel="$(awk -v d="*@$DOMAIN" '$1 == d { split($2, a, "._domainkey."); print a[1]; exit }' "$st")"
    else
      install -d -m 0755 -o root -g opendkim "$kd"
      if [[ ! -f "$kd/$sel.private" ]]; then
        opendkim-genkey -b 2048 -d "$DOMAIN" -s "$sel" -D "$kd" </dev/null
        chown root:opendkim "$kd/$sel.private" "$kd/$sel.txt"
        chmod 0640 "$kd/$sel.private"
        chmod 0644 "$kd/$sel.txt"
      fi
      cp -p "$kt" "$kt.$APP_NAME.bak"
      cp -p "$st" "$st.$APP_NAME.bak"
      [[ -z "$(tail -c1 "$kt")" ]] || echo >>"$kt"
      [[ -z "$(tail -c1 "$st")" ]] || echo >>"$st"
      printf '%s._domainkey.%s %s:%s:%s\n' "$sel" "$DOMAIN" "$DOMAIN" "$sel" "$kd/$sel.private" >>"$kt"
      printf '*@%s %s._domainkey.%s\n' "$DOMAIN" "$sel" "$DOMAIN" >>"$st"
      if opendkim -n -x /etc/opendkim.conf &>/dev/null && systemctl reload opendkim && sleep 2 && systemctl is-active --quiet opendkim; then
        rm -f "$kt.$APP_NAME.bak" "$st.$APP_NAME.bak"
        log "DKIM: $DOMAIN için seçici $sel eklendi (öteki alan adlarının satırları değişmedi)"
      else
        cp -p "$kt.$APP_NAME.bak" "$kt"
        cp -p "$st.$APP_NAME.bak" "$st"
        rm -f "$kt.$APP_NAME.bak" "$st.$APP_NAME.bak"
        systemctl reload opendkim || systemctl restart opendkim || true
        die "DKIM satırları geri alındı (imzalayıcı sınaması başarısız)"
      fi
    fi
    [[ -f "$kd/$sel.txt" ]] && dkim="$(grep -o '"[^"]*"' "$kd/$sel.txt" | tr -d '"\n')"
  else
    log "DKIM: OpenDKIM imza tabloları yok; anahtar eklenmedi"
  fi

  # Giden bağlantıların çıktığı adresler: SPF bunları yetkilendirir.
  # IPv6 yolu yoksa `ip` hata döner; bu durumda SPF yalnız IPv4 taşır.
  ip4="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }' || true)"
  ip6="$(ip -6 route get 2606:4700:4700::1111 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }' || true)"
  [[ -n "$ip4" ]] || die "Giden IPv4 adresi bulunamadı"
  spf="v=spf1 ip4:$ip4"
  [[ -n "$ip6" && "$ip6" != fe80:* && "$ip6" != fd* ]] && spf="$spf ip6:$ip6"
  {
    printf '# tür\tad\tdeğer (setup.sh mail yazar; alan adı panelinde girilir)\n'
    printf 'A\t@\t%s\n' "$ip4"
    printf 'A\twww\t%s\n' "$ip4"
    printf 'TXT\t@\t%s -all\n' "$spf"
    [[ -n "$dkim" ]] && printf 'TXT\t%s._domainkey\t%s\n' "$sel" "$dkim"
    priv="$(admin_private_ip || true)"
    [[ -n "$priv" ]] && printf 'A\tadmin\t%s\n' "$priv"
    printf 'TXT\t_dmarc\tv=DMARC1; p=quarantine; adkim=r; aspf=r\n'
  } >"$out"
  chown root:"$APP_NAME" "$out"
  chmod 0640 "$out"
  log "DNS kayıtları yazıldı: $out ($APP_NAME dns ile görülür)"
  # Taşıyıcı worker biriminin sınırlarını belirler: birimler yazılmışsa yeni ayarla yeniden yazılır.
  if [[ -f "$UNIT_DIR/$APP_NAME-worker.service" ]]; then step_units; fi
  if [[ "$spf" == *ip6:* ]] && command -v dig >/dev/null && [[ -z "$(dig +short -x "$ip6" </dev/null 2>/dev/null)" ]]; then
    log "UYARI: IPv6 adresinin ters DNS (PTR) kaydı yok; bazı alıcılar IPv6'dan gelen postayı reddeder"
  fi
}

nginx_apply() { # $1 yeni site dosyası, $2 site adı (varsayılan: alan adı)
  local name="${2:-$DOMAIN}" site link first_before first_after backup=""
  site="/etc/nginx/sites-available/$name"
  link="/etc/nginx/sites-enabled/$name"
  first_before="$(find /etc/nginx/sites-enabled -maxdepth 1 \( -type l -o -type f \) ! -name "$name" -printf '%f\n' | LC_ALL=C sort | head -n 1)"
  [[ -f "$site" ]] && backup="$(mktemp)" && cp -p "$site" "$backup"
  install -m 0644 -o root -g root "$1" "$site"
  ln -sfn "$site" "$link"
  # Bilinmeyen alan adlarına yanıt veren site (ilk yüklenen) değişmemeli.
  first_after="$(find /etc/nginx/sites-enabled -maxdepth 1 \( -type l -o -type f \) -printf '%f\n' | LC_ALL=C sort | head -n 1)"
  if [[ -n "$first_before" && "$first_after" != "$first_before" ]] || ! nginx -t 2>/dev/null; then
    if [[ -n "$backup" ]]; then cp -p "$backup" "$site"; else rm -f "$link" "$site"; fi
    die "nginx ayarı geri alındı (sınama başarısız ya da varsayılan site değişecekti)"
  fi
  [[ -n "$backup" ]] && rm -f "$backup"
  systemctl reload nginx
}

# 1. aşama: yalnız 80. portta bakım sayfası ve sertifika doğrulama yolu. DNS sunucuya dönmeden zararsızdır.
step_nginx() {
  local tmp
  command -v nginx >/dev/null || die "nginx kurulu değil"
  install -d -m 0755 -o root -g root "$WWW" "$WWW/.well-known/acme-challenge"
  sed "s/__DOMAIN__/$DOMAIN/g" "$SELF_DIR/bakim.html" >"$WWW/bakim.html"
  chmod 0644 "$WWW/bakim.html"
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
# setup.sh yazar (1. aşama: sertifika öncesi).
server {
    listen 80;
    server_name $DOMAIN www.$DOMAIN;
    server_tokens off;
    root $WWW;

    location ^~ /.well-known/acme-challenge/ { default_type text/plain; try_files \$uri =404; }
    location = /bakim.html { internal; add_header Cache-Control "no-store" always; add_header Retry-After "3600" always; }
    location / { return 503; }
    error_page 503 /bakim.html;
}
EOF
  nginx_apply "$tmp"
  rm -f "$tmp"
  log "nginx sitesi etkin (80, bakım sayfası): $DOMAIN"
}

# 2. aşama: sertifika alındıktan sonra. Tek origin (ADR-008): /v1, /r, /og API'ye; gerisi web'e.
step_https() {
  local cert="/etc/letsencrypt/live/$DOMAIN" tmp
  [[ -f "$cert/fullchain.pem" && -f "$cert/privkey.pem" ]] || die "Sertifika yok: $cert (README: Yayına alma)"
  # nginx 1.25 öncesinde `http2` dinleme soketine uygulanır ve aynı porttaki bütün siteleri etkiler; makinede
  # zaten kullanılıyorsa eklenir, kullanılmıyorsa eklenmez.
  local h2=""
  nginx -T 2>/dev/null | grep -qE '^[[:space:]]*listen[[:space:]][^;]*443[^;]*http2' && h2=" http2"
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
# setup.sh yazar (2. aşama: https).
upstream ${APP_NAME//-/_}_api { server 127.0.0.1:$API_PORT; keepalive 16; }
upstream ${APP_NAME//-/_}_web { server 127.0.0.1:$WEB_PORT; keepalive 16; }

server {
    listen 80;
    server_name $DOMAIN www.$DOMAIN;
    server_tokens off;
    root $WWW;
    location ^~ /.well-known/acme-challenge/ { default_type text/plain; try_files \$uri =404; }
    location / { return 301 https://$DOMAIN\$request_uri; }
}

server {
    listen 443 ssl$h2;
    server_name www.$DOMAIN;
    server_tokens off;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    return 301 https://$DOMAIN\$request_uri;
}

server {
    listen 443 ssl$h2;
    server_name $DOMAIN;
    server_tokens off;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 12m;
    root $WWW;

    # Uygulama kapalıyken bakım sayfası. Güvenlik başlıklarını uygulama kendisi yazar (CSP, HSTS).
    error_page 502 503 504 /bakim.html;
    location = /bakim.html { internal; add_header Cache-Control "no-store" always; }

    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-Proto https;
    # İstemcinin gönderdiği X-Forwarded-For atılır; yerine bağlantının gerçek adresi yazılır (NET-03).
    proxy_set_header X-Forwarded-For \$remote_addr;
    proxy_connect_timeout 5s;
    proxy_read_timeout 120s;

    location ~ ^/(v1|r|og)(/|\$) {
        proxy_buffering off;
        proxy_pass http://${APP_NAME//-/_}_api;
    }
    location / {
        proxy_pass http://${APP_NAME//-/_}_web;
    }
}
EOF
  nginx_apply "$tmp"
  rm -f "$tmp"
  log "nginx sitesi https ile etkin: $DOMAIN"
}

# Panelin özel ağ adresi: ADMIN_PRIVATE_IP verilmişse o; yoksa makinede 100.64.0.0/10 içindeki ilk IPv4 adresi.
admin_private_ip() {
  if [[ -n "${ADMIN_PRIVATE_IP:-}" ]]; then
    [[ "$ADMIN_PRIVATE_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || die "Geçersiz ADMIN_PRIVATE_IP"
    printf '%s\n' "$ADMIN_PRIVATE_IP"
    return
  fi
  ip -4 -o addr show 2>/dev/null | awk '{ split($4, a, "/"); split(a[1], o, "."); if (o[1] == 100 && o[2] >= 64 && o[2] <= 127) { print a[1]; exit } }'
}

# Panelin sertifikası (Karar 34). Ad özel ağ adresine çözüldüğü için HTTP doğrulaması çalışmaz; DNS doğrulaması
# kullanılır. DNS'i değiştirmez: certbot'un verdiği TXT değerini ekrana ve $ETC/acme-admin-txt dosyasına yazar
# (`<ad> dns` de gösterir), kayıt alan adının kendi ad sunucusunda görünene kadar bekler (en çok 60 dakika).
# Yenilemede de aynı kanca çalışır: yeni değer DNS'e girilmezse yenileme düşer (README "Panel").
step_admin_cert() {
  local hook="$ETC/acme-admin-auth.sh" cleanup="$ETC/acme-admin-cleanup.sh" out="$ETC/dns-kayitlari.tsv" priv tmp
  command -v certbot >/dev/null || die "certbot kurulu değil"
  command -v dig >/dev/null || die "dig kurulu değil (dnsutils)"
  priv="$(admin_private_ip || true)"
  [[ -n "$priv" ]] || die "Panelin özel ağ adresi bulunamadı (ADMIN_PRIVATE_IP verin)"
  if [[ -f "$out" ]]; then
    tmp="$(mktemp)"
    awk -F'\t' '!($1 == "A" && $2 == "admin")' "$out" >"$tmp"
    printf 'A\tadmin\t%s\n' "$priv" >>"$tmp"
    install -m 0640 -o root -g "$APP_NAME" "$tmp" "$out"
    rm -f "$tmp"
  fi
  # Kancalar certbot'un yenileme zamanlayıcısından da çalışır: yollar dosyaya yazılır, ortamdan okunmaz.
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
#!/usr/bin/env bash
# setup.sh yazar: panel sertifikasının DNS doğrulaması (Karar 34). DNS'i değiştirmez; değeri gösterir ve bekler.
set -euo pipefail
txt="$ETC/acme-admin-txt"
zone="$DOMAIN"
EOF
  cat >>"$tmp" <<'EOF'
name="_acme-challenge.${CERTBOT_DOMAIN:?}"
label="${name%."$zone"}"
umask 027
printf 'TXT\t%s\t%s\n' "$label" "${CERTBOT_VALIDATION:?}" >"$txt"
msg="DNS'e girilecek kayıt: TXT  $label  $CERTBOT_VALIDATION"
logger -t acme-admin "$msg" || true
{ printf '\n%s\nKayıt alan adının ad sunucusunda görünene kadar bekleniyor (en çok 60 dakika)...\n' "$msg" >/dev/tty; } 2>/dev/null || true
for _ in $(seq 1 120); do
  ok=1
  for ns in $(dig +short NS "$zone" 2>/dev/null); do
    dig +short TXT "$name" "@$ns" 2>/dev/null | tr -d '"' | grep -qxF "$CERTBOT_VALIDATION" || ok=0
  done
  [[ -n "$(dig +short NS "$zone" 2>/dev/null)" && $ok -eq 1 ]] && exit 0
  sleep 30
done
echo "TXT kaydı 60 dakikada görünmedi: $name" >&2
exit 1
EOF
  install -m 0700 -o root -g root "$tmp" "$hook"
  cat >"$tmp" <<EOF
#!/usr/bin/env bash
# setup.sh yazar: doğrulama bitince değer dosyası silinir; TXT kaydı DNS'ten kaldırılabilir.
rm -f "$ETC/acme-admin-txt"
EOF
  install -m 0700 -o root -g root "$tmp" "$cleanup"
  rm -f "$tmp"
  certbot certonly --manual --preferred-challenges dns \
    --manual-auth-hook "$hook" --manual-cleanup-hook "$cleanup" \
    --deploy-hook "systemctl reload nginx" --keep-until-expiring \
    --cert-name "$ADMIN_HOST" -d "$ADMIN_HOST"
  log "Panel sertifikası hazır: $ADMIN_HOST (sonra: admin_site)"
}

# Panelin nginx sitesi (Karar 34): 443'te admin.<alan>, yalnız PRIVATE_NETS'ten; öteki adreslere 403. Panelin süreci
# 127.0.0.1:$ADMIN_PORT'ta kalır. Site dosyası "<alan>-admin" adıyla: ilk yüklenen (varsayılan) site değişmez.
step_admin_site() {
  local cert="/etc/letsencrypt/live/$ADMIN_HOST" tmp allow="" n h2=""
  [[ -f "$cert/fullchain.pem" && -f "$cert/privkey.pem" ]] || die "Sertifika yok: $cert (önce: admin_cert)"
  for n in $PRIVATE_NETS; do
    [[ "$n" =~ ^[0-9a-fA-F.:]+/[0-9]{1,3}$ ]] || die "Geçersiz PRIVATE_NETS: $n"
    allow+="    allow $n;"$'\n'
  done
  nginx -T 2>/dev/null | grep -qE '^[[:space:]]*listen[[:space:]][^;]*443[^;]*http2' && h2=" http2"
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
# setup.sh yazar (Karar 34: yönetim paneli yalnız özel ağdan).
upstream ${APP_NAME//-/_}_admin { server 127.0.0.1:$ADMIN_PORT; keepalive 8; }

server {
    listen 443 ssl$h2;
    server_name $ADMIN_HOST;
    server_tokens off;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 1m;

$allow    deny all;

    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-Proto https;
    # İstemcinin gönderdiği X-Forwarded-For atılır; yerine bağlantının gerçek adresi yazılır (NET-03, G-101).
    proxy_set_header X-Forwarded-For \$remote_addr;
    proxy_connect_timeout 5s;
    proxy_read_timeout 60s;

    # Yalnız dosya yükleme adresi büyük gövde alır; asıl sınır (15 MB, tür, özet, bilet) uygulamadadır (FIL-01).
    location ~ ^/admin/v1/media/[0-9a-f-]+/content\$ {
        client_max_body_size 16m;
        proxy_pass http://${APP_NAME//-/_}_admin;
    }
    location / { proxy_pass http://${APP_NAME//-/_}_admin; }
}
EOF
  nginx_apply "$tmp" "$DOMAIN-admin"
  rm -f "$tmp"
  log "Panel sitesi etkin: https://$ADMIN_HOST (yalnız: $PRIVATE_NETS)"
}

step_ctl() {
  # root'un çalıştırdığı betikler uygulama kullanıcısının yazabildiği kod ağacından okunmaz: root'a ait kopya.
  local dest="$ROOT/setup/infra"
  if [[ "$SELF_DIR" != "$dest/prod" ]]; then
    install -d -m 0755 -o root -g root "$dest/prod" "$dest/local/postgres"
    install -m 0644 -o root -g root "$SELF_DIR"/{setup.sh,ctl.sh,bakim.html} "$dest/prod/"
    install -m 0644 -o root -g root "$SELF_DIR/../local/postgres/app-roles.sh" "$dest/local/postgres/"
    install -D -m 0644 -o root -g root "$SELF_DIR/../valkey/users.conf" "$dest/valkey/users.conf"
  fi
  sed "s/__APP_NAME__/$APP_NAME/g" "$dest/prod/ctl.sh" >"/usr/local/bin/$APP_NAME"
  chown root:root "/usr/local/bin/$APP_NAME"
  chmod 0755 "/usr/local/bin/$APP_NAME"
  log "Komut kuruldu: $APP_NAME (durum, kontrol, dns, baslat, durdur, yeniden, guncelle, log)"
}

[[ $# -ge 1 ]] || die "Adım verin: system node secrets tls postgres valkey env app migrate units nginx ctl | all | mail | https | admin_cert | admin_site"
steps=("$@")
[[ "$1" == all ]] && steps=(system node secrets tls postgres valkey env app migrate units nginx ctl)
for s in "${steps[@]}"; do
  declare -F "step_$s" >/dev/null || die "Bilinmeyen adım: $s"
  log "== $s"
  "step_$s"
done
