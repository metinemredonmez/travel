#!/usr/bin/env bash
# Süreç birimlerini gerçek systemd ile dener (G-111; FIL-02, OPS, KEY-02): setup.sh'nin system, env, ctl ve units
# adımlarını çalıştırır, dört sürecin yerine deneme kodu (prob.cjs) koyar ve sınırlara birimin içinden bakar. Görsel birimi
# önce uygulamanın gerçek koduyla (derlenmiş api, sharp) çalışır, sonra onun da içinden bakılır.
# Ön koşul: bağımlılıklar kurulu, apps/api derlenmiş.
# Yalnız CI'ın tek kullanımlık makinesinde çalışır: kullanıcı, dizin ve birim kurar. Gerçek sunucuda ÇALIŞTIRILMAZ.
set -euo pipefail

[[ "${GITHUB_ACTIONS:-}" == true && $EUID -eq 0 ]] || { echo "Yalnız CI makinesinde, root olarak çalışır" >&2; exit 1; }
[[ ! -e /opt/ornek && ! -e /etc/ornek ]] || { echo "/opt/ornek ya da /etc/ornek zaten var" >&2; exit 1; }

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
cp -r "$HERE/../.." "$WORK/infra"
export APP_NAME=ornek DOMAIN=ornek.test REPO_URL=https://ornek.test/depo.git
APP=/opt/ornek/app
REPO="$(cd "$HERE/../../.." && pwd)"
[[ -f "$REPO/apps/api/dist/src/modules/media/image-service.js" ]] || { echo "apps/api derlenmemiş" >&2; exit 1; }
failures=0

setup() { bash "$WORK/infra/prod/setup.sh" "$@"; }
check() { # $1 açıklama; kalanı komut
  local label="$1"
  shift
  if "$@" >/dev/null 2>&1; then echo "tamam  $label"; else echo "HATA   $label"; failures=$((failures + 1)); fi
}

setup system
# Sahte sırlar: setup.sh'nin istediği adlar, değerleri de adları (üretimde sunucuda rastgele üretilir).
for k in $(grep -oE '\b[A-Z][A-Z0-9_]*(PASSWORD|_KEY|_PEPPER|_KEK)\b' "$WORK/infra/prod/setup.sh" | sort -u); do echo "$k=deneme-$k"; done >/etc/ornek/secrets.env
chmod 0600 /etc/ornek/secrets.env
install -d -m 0755 /etc/ornek/tls
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=deneme -days 1 \
  -keyout /dev/null -out /etc/ornek/tls/ca.crt 2>/dev/null
setup env ctl
echo 'MAIL_FROM="Örnek Ad <no-reply@ornek.test>"' >>/etc/ornek/worker.env

# Depo, sunucudaki yerine bağlanır; sahibi derleme kullanıcısı. Sonra dört sürecin yerine deneme kodu konur.
mount --bind "$REPO" "$APP"
trap 'umount "$APP" || true; chown -R "${SUDO_UID:-0}:${SUDO_GID:-0}" "$REPO"; chmod 0755 "$REPO"' EXIT
chown -R ornek:ornek "$APP"
chmod 0750 "$APP"
install -D -m 0755 "$(command -v node)" /opt/ornek/node/bin/node
runuser -u ornek -- mkdir -p "$APP/apps/api/dist/src/platform" "$APP/apps/web/.next" "$APP/apps/web/node_modules/next/dist/bin"
put() { install -m 0644 -o ornek -g ornek /dev/stdin "$APP/$1"; }
put prob.cjs <"$HERE/prob.cjs"
hostname -I | cut -d' ' -f1 | put ip.txt
stub() { echo "import prob from '$APP/prob.cjs'; await prob.$1;" | put "apps/api/dist/src/$2"; }
stub "unit('api')" main.js
stub "unit('admin')" admin-main.js
stub "unit('worker')" worker.js
echo "require('$APP/prob.cjs').unit('web');" | put apps/web/node_modules/next/dist/bin/next
put apps/api/dist/src/platform/config.js <<'JS'
const need = (key) => () => { if (!process.env[key]) throw new Error(key); };
export const loadConfig = need('DATABASE_URL_API');
export const loadWorkerConfig = need('DATABASE_URL_WORKER');
export const loadAdminConfig = need('DATABASE_URL_ADMIN');
JS
# Önceki kurulumdan kalan, yalnız sahibine açık medya dosyası: ortak gruba açılmalı.
install -m 0600 -o ornek -g ornek /dev/stdin /var/lib/ornek/media/ortak <<<eski
# Önceki sürümün pm2 kayıtları: yalnız bu uygulamanınkiler kaldırılmalı.
install -m 0755 /dev/stdin /usr/local/bin/pm2 <<'SH'
#!/bin/sh
echo "$*" >>/tmp/pm2-cagrilari
[ "$1" = jlist ] && echo '[{"name":"baska-api"},{"name":"ornek-api"},{"name":"ornek-web"},{"name":"ornek-baska"}]'
exit 0
SH
install -m 2755 -o root -g mail "$(command -v id)" /usr/local/bin/ornek-setgid

setup units
check "pm2'den yalnız bu uygulamanın kayıtları silinir" \
  test "$(grep '^delete' /tmp/pm2-cagrilari | sort | tr '\n' ';')" = 'delete ornek-api;delete ornek-web;'
check "birimler geçerli" systemd-analyze verify /etc/systemd/system/ornek-{api,worker,admin,web}.service /etc/systemd/system/ornek-image.socket
for f in base api worker admin web migrator secrets; do
  check "$f.env yalnız root" test "$(stat -c '%a %U:%G' "/etc/ornek/$f.env")" = '600 root:root'
done
check "medya ortak grupta" test "$(stat -c '%a %G' /var/lib/ornek/media/ortak)" = '660 ornek-media'

ornek kontrol
check "dört sürecin ayarı da okunur" test "$(ornek kontrol | grep -c ' tamam$')" = 4

result() { journalctl -o cat --no-pager -u "ornek-$1" | grep "^SONUC $1 " | tail -n 1; }
wait_result() { # $1 süreç  $2 beklenen taşıyıcı
  local i
  for i in $(seq 1 60); do
    [[ "$(result "$1")" == *"tasiyici=$2" ]] && return 0
    sleep 1
  done
  return 1
}
ornek baslat
for p in api worker admin web; do
  check "$p sonuç verdi" wait_result "$p" -
  check "$p: birimin içinden bütün denetimler" grep -q ' hata=0 ' <<<"$(result "$p")"
  check "$p çalışıyor ve açılışta başlar" bash -c "systemctl is-active ornek-$p && systemctl is-enabled ornek-$p"
done
ornek durum || true

# Görsel birimi: gerçek kod worker'ın denetiminde çalıştı; şimdi çözücünün yerine içeriden bakan ve sonra bellek
# tavanını aşan deneme kodu konur. Bağlantıyı root açar (sokete worker dışında kimse bağlanamaz).
check "gerçek çözücü birimde çalıştı" bash -c "journalctl -o cat --no-pager -u 'ornek-image@*' | grep -q 'Started ornek-image@'"
# Node'un kendi izin modeli bu denemede kapalıdır: ölçülen yalnız işletim sistemi sınırıdır.
echo "import prob from '$APP/prob.cjs'; await prob.image();" | put gorsel.mjs
install -d -m 0755 "/etc/systemd/system/ornek-image@.service.d"
printf '[Service]\nExecStart=\nExecStart=/opt/ornek/node/bin/node %s/gorsel.mjs\n' "$APP" >"/etc/systemd/system/ornek-image@.service.d/deneme.conf"
systemctl daemon-reload
timeout 40 node -e "require('node:net').connect('/run/ornek-image.sock').on('close', () => process.exit(0)).resume()" || true
sleep 1
image_log="$(journalctl -o cat --no-pager -u 'ornek-image@*')"
check "görsel birimi: içinden bütün denetimler" grep -qE '^SONUC image hata=0( |$)' <<<"$image_log"
check "görsel birimi: bellek tavanını çekirdek uygular" bash -c '! grep -q "tavan yok" <<<"$1" && grep -qi "oom" <<<"$1"' _ "$image_log"
check "worker ayakta" systemctl is-active ornek-worker
rm -r "/etc/systemd/system/ornek-image@.service.d"
systemctl daemon-reload

# E-posta taşıyıcısı `sendmail` olunca yalnız worker'ın birimi değişir.
sed -i 's/^MAIL_TRANSPORT=.*/MAIL_TRANSPORT=sendmail/' /etc/ornek/worker.env
setup units
ornek yeniden
check "worker (sendmail) sonuç verdi" wait_result worker sendmail
check "worker (sendmail): birimin içinden bütün denetimler" grep -q ' hata=0 ' <<<"$(result worker)"

ornek durdur
for p in api worker admin web; do
  check "$p durdu ve açılışta başlamaz" bash -c "! systemctl is-active ornek-$p && ! systemctl is-enabled ornek-$p"
done

check "görsel soketi worker'la kapanır" bash -c '! test -S /run/ornek-image.sock'

for p in api worker admin web; do journalctl -o cat --no-pager -u "ornek-$p" | grep -E '^(HATA|SONUC)' || true; done
grep -E 'SONUC|oom|Result|Failed' <<<"$image_log" | sort | uniq -c || true
if [[ $failures -gt 0 ]]; then journalctl --no-pager -n 120 -u 'ornek-*' || true; fi
systemd-analyze security --no-pager ornek-api.service ornek-worker.service ornek-admin.service ornek-web.service 2>/dev/null | tail -n 5 || true
echo "Düşen: $failures"
[[ $failures -eq 0 ]]
