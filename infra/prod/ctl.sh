#!/usr/bin/env bash
# Üretim sunucusunda günlük komutlar. `setup.sh ctl` bu dosyayı /usr/local/bin/<ad> olarak kurar.
set -euo pipefail

APP_NAME="__APP_NAME__"
ROOT="/opt/$APP_NAME"
APP_DIR="$ROOT/app"
ETC="/etc/$APP_NAME"
NODE="$ROOT/node/bin/node"
SETUP="$ROOT/setup/infra/prod/setup.sh"
PROCS=(api worker admin web)

[[ $EUID -eq 0 ]] || { echo "root olarak çalıştırın" >&2; exit 1; }
# shellcheck disable=SC1091
. "$ETC/deploy.conf"
API_HEALTH_PORT=$((PORT_BASE + 1))
ADMIN_HEALTH_PORT=$((PORT_BASE + 3))
WORKER_HEALTH_PORT=$((PORT_BASE + 4))
WEB_PORT=$((PORT_BASE + 5))

need_units() {
  local p
  for p in "${PROCS[@]}"; do
    [[ -f "/etc/systemd/system/$APP_NAME-$p.service" ]] || { echo "Süreç birimleri yok (önce: setup.sh units)" >&2; exit 1; }
  done
}

# Sürecin yapılandırmasını, süreci başlatmadan yükler: eksik ya da geçersiz ilk değeri söyler. Sır yazmaz.
config_check() { # $1 süreç
  local loader
  case "$1" in
    api) loader=loadConfig ;;
    worker) loader=loadWorkerConfig ;;
    admin) loader=loadAdminConfig ;;
    web)
      [[ -d "$APP_DIR/apps/web/.next" ]] && echo tamam || echo "eksik: web derlenmemiş"
      return 0
      ;;
  esac
  # Ortam dosyasını yalnız root okur: değerleri sürecin kendi kullanıcısına systemd verir (birimdeki gibi).
  systemd-run --quiet --wait --collect --pipe --uid="$APP_NAME-$1" --gid="$APP_NAME-$1" \
    -p SupplementaryGroups="$APP_NAME" -p EnvironmentFile="$ETC/base.env" -p EnvironmentFile="$ETC/$1.env" \
    --setenv=HOME=/nonexistent --setenv=PATH=/usr/bin:/bin \
    "$NODE" --input-type=module -e "
      const m = await import('$APP_DIR/apps/api/dist/src/platform/config.js');
      try { m.$loader(); console.log('tamam'); } catch (e) { console.log('eksik: ' + e.message); }
    " 2>&1 </dev/null | tail -n 1
}

http_code() { curl -s -o /dev/null -m 3 -w '%{http_code}' "$1" 2>/dev/null || true; }

cmd_kontrol() {
  local p
  echo "Yapılandırma (süreç başlatılmaz):"
  for p in "${PROCS[@]}"; do printf '  %-7s %s\n' "$p" "$(config_check "$p")"; done
}

cmd_durum() {
  echo "Kod:       $(runuser -u "$APP_NAME" -- git -C "$APP_DIR" log -1 --format='%h %cs %s' 2>/dev/null | cut -c1-80 || echo yok)"
  echo "Veritabanı: $(pg_lsclusters -h 2>/dev/null | awk -v p="$PG_PORT" '$3 == p { print $1 "/" $2, "port", $3, $4 }' || true)"
  echo "Redis:     redis-server@$APP_NAME $(systemctl is-active "redis-server@$APP_NAME" 2>/dev/null || true) (port $VALKEY_PORT)"
  echo "Medya:     $(du -sh "/var/lib/$APP_NAME/media" 2>/dev/null | cut -f1 || true) (/var/lib/$APP_NAME/media), diskte boş $(df -h --output=avail "/var/lib/$APP_NAME" 2>/dev/null | tail -1 | tr -d ' ' || true)"
  echo "Süreçler:"
  local p
  for p in "${PROCS[@]}"; do
    printf '  %-7s %-9s %s\n' "$p" "$(systemctl is-active "$APP_NAME-$p" 2>/dev/null || true)" \
      "$(systemctl show "$APP_NAME-$p" -p MemoryCurrent -p NRestarts -p ActiveEnterTimestamp --value 2>/dev/null | tr '\n' ' ' || true)"
  done
  echo "Sağlık (yerel):"
  echo "  api    /readyz -> $(http_code "http://127.0.0.1:$API_HEALTH_PORT/readyz")"
  echo "  worker /readyz -> $(http_code "http://127.0.0.1:$WORKER_HEALTH_PORT/readyz")"
  echo "  admin  /readyz -> $(http_code "http://127.0.0.1:$ADMIN_HEALTH_PORT/readyz")"
  echo "  web    /       -> $(http_code "http://127.0.0.1:$WEB_PORT/")"
  if [[ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]]; then
    echo "Sertifika: $DOMAIN, bitiş $(openssl x509 -enddate -noout -in "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" | cut -d= -f2)"
  else
    echo "Sertifika: yok (https kurulmadı)"
  fi
  if [[ -f "/etc/letsencrypt/live/admin.$DOMAIN/fullchain.pem" ]]; then
    echo "Sertifika: admin.$DOMAIN, bitiş $(openssl x509 -enddate -noout -in "/etc/letsencrypt/live/admin.$DOMAIN/fullchain.pem" | cut -d= -f2)"
  else
    echo "Sertifika: admin.$DOMAIN yok (setup.sh admin_cert)"
  fi
}

# Yalnız yapılandırması tam olan süreçler başlatılır; eksik olan atlanır ve nedeni yazılır.
cmd_baslat() {
  need_units
  local p res
  for p in "${PROCS[@]}"; do
    res="$(config_check "$p")"
    if [[ "$res" == tamam ]]; then
      systemctl enable --quiet --now "$APP_NAME-$p"
      echo "  $p başlatıldı (açılışta yeniden başlar)"
    else
      echo "  $p atlandı ($res)"
    fi
  done
}

running() {
  local p
  for p in "${PROCS[@]}"; do if systemctl is-active --quiet "$APP_NAME-$p"; then echo "$APP_NAME-$p"; fi; done
}

cmd_durdur() {
  need_units
  local p
  for p in "${PROCS[@]}"; do systemctl disable --quiet --now "$APP_NAME-$p" && echo "  $p durduruldu (açılışta başlamaz)"; done
}

cmd_yeniden() {
  need_units
  local n
  for n in $(running); do systemctl restart "$n" && echo "  $n yeniden başlatıldı"; done
}

# Kodu çeker, bağımlılıkları kurar, derler, göçleri çalıştırır; çalışan süreçleri yeniden yükler.
cmd_guncelle() {
  APP_NAME="$APP_NAME" bash "$SETUP" app migrate </dev/null
  cmd_yeniden
}

# Girilmesi gereken DNS kayıtları ve her birinin şu an DNS'teki durumu.
cmd_dns() {
  local f="$ETC/dns-kayitlari.tsv" type name value fqdn now
  [[ -f "$f" ]] || { echo "Kayıt listesi yok (önce: setup.sh mail)"; return 1; }
  while IFS=$'\t' read -r type name value; do
    [[ "$type" == \#* || -z "$type" ]] && continue
    fqdn="$DOMAIN"
    [[ "$name" != "@" ]] && fqdn="$name.$DOMAIN"
    now=""
    command -v dig >/dev/null && now="$(dig +short "$type" "$fqdn" </dev/null 2>/dev/null | sed 's/" "//g; s/"//g' | tr '\n' '|')"
    if [[ "|$now" == *"|$value|"* ]]; then echo "tamam  $type  $name"; else echo "EKSİK  $type  $name"; fi
    echo "         $value"
  done < <(cat "$f"; if [[ -f "$ETC/acme-admin-txt" ]]; then cat "$ETC/acme-admin-txt"; fi)
  echo
  echo "Ad sütunu alan adı panelindeki kayıt adıdır (@ = $DOMAIN). EKSİK: kayıt yok ya da değeri farklı."
  [[ -f "$ETC/acme-admin-txt" ]] && echo "_acme-challenge kaydı panel sertifikası içindir; sertifika alınınca silinebilir."
  return 0
}

cmd_log() {
  [[ " ${PROCS[*]} " == *" ${1:-api} "* && "${2:-100}" =~ ^[0-9]{1,5}$ ]] || { echo "Kullanım: $APP_NAME log <${PROCS[*]}> [satır]" >&2; return 1; }
  journalctl --no-pager -u "$APP_NAME-${1:-api}" -n "${2:-100}"
}

# Panelin yerel (şifreli) yönetici hesabı: aç, şifresini değiştir, doğrulayıcısını sıfırla, ilk admin rolünü ver.
# - Şifre komut satırına yazılmaz: uçbirimde yankısız sorulur (kabuk geçmişine ve süreç listesine düşmez).
# - Komut şema sahibi rolle bağlanır; bağlantı sırrı komut satırına yazılmaz, `EnvironmentFile` ile verilir.
# - Hangi veritabanına yazdığını komutun kendisi ekrana basar. Her çalışma denetim kaydına yazılır.
cmd_yonetici() {
  local sub="${1:-}" script
  local -a args
  [[ $# -gt 0 ]] && shift
  case "$sub" in
    ac) script=admin-local args=(create "$@") ;;
    sifre) script=admin-local args=(set-password "$@") ;;
    dogrulayici-sifirla) script=admin-local args=(reset-mfa "$@") ;;
    rol) script=admin-grant args=("$@") ;;
    *)
      cat <<USAGE
Kullanım: $APP_NAME yonetici <işlem>
  ac --username <ad> --email <e-posta> --name "<görünen ad>"   yeni hesap (rolsüz); şifre sorulur
  sifre --username <ad>                                        yeni şifre sorulur; açık oturumlar kapanır
  dogrulayici-sifirla --username <ad>                          sonraki girişte doğrulayıcı yeniden kurulur
  rol --email <e-posta>                                        ilk iki admine admin rolü (sonrası panelden)
USAGE
      return 1
      ;;
  esac
  [[ -f "$ETC/migrator.env" ]] || { echo "migrator.env yok (önce: setup.sh env)" >&2; return 1; }
  [[ -f "$APP_DIR/apps/api/dist/src/cli/$script.js" ]] || { echo "Komut derlenmemiş (önce: $APP_NAME guncelle)" >&2; return 1; }
  local -a tty=(--pipe)
  [[ -t 0 ]] && tty=(--pty)
  # Alan adı parçaları şifrede geçemez (şifre politikası): köken yalnız bu amaçla verilir. Panelin adresi henüz
  # yazılmadıysa sitenin alan adı kullanılır. Köken sır değildir.
  local origin
  origin="$(sed -n 's/^ADMIN_PUBLIC_ORIGIN=//p' "$ETC/admin.env" 2>/dev/null | head -n 1)"
  [[ -n "$origin" ]] || origin="https://$DOMAIN"
  systemd-run --quiet --wait --collect "${tty[@]}" --uid="$APP_NAME" --gid="$APP_NAME" \
    --working-directory="$APP_DIR/apps/api" -p EnvironmentFile="$ETC/migrator.env" \
    --setenv=HOME="/var/lib/$APP_NAME" --setenv=PATH=/usr/bin:/bin --setenv=ADMIN_PUBLIC_ORIGIN="$origin" \
    "$NODE" "dist/src/cli/$script.js" "${args[@]}"
}

case "${1:-}" in
  durum) cmd_durum ;;
  kontrol) cmd_kontrol ;;
  baslat) cmd_baslat ;;
  durdur) cmd_durdur ;;
  yeniden) cmd_yeniden ;;
  guncelle) cmd_guncelle ;;
  dns) cmd_dns ;;
  log) cmd_log "${2:-}" "${3:-}" ;;
  yonetici) shift; cmd_yonetici "$@" ;;
  *)
    cat <<USAGE
Kullanım: $APP_NAME <komut>
  durum      kod sürümü, veritabanı, Redis, süreçler, sağlık, sertifika
  kontrol    her sürecin yapılandırması tam mı (eksik ilk değeri söyler)
  baslat     yapılandırması tam olan süreçleri başlatır
  durdur     süreçleri durdurur
  yeniden    çalışan süreçleri yeniden yükler (ortam dosyası değişince)
  guncelle   yeni kodu çeker, derler, göçleri çalıştırır, yeniden yükler
  dns        girilecek DNS kayıtları ve şu anki durumları
  log <ad>   son kayıtlar (api | worker | admin | web)
  yonetici   panel yönetici hesabı: ac | sifre | dogrulayici-sifirla | rol
USAGE
    ;;
esac
