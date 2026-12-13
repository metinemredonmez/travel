#!/usr/bin/env bash
# Yerel Valhalla (GEO-02; 40 §10, ADR-009): Apple `container` ile karo derleme ve servis. Docker kullanılmaz.
#
#   infra/local/valhalla.sh build <pbf> <veri-sürümü>   # ör. .local/osm/.../turkey-261212.osm.pbf osm-tr-2026-12-12
#   infra/local/valhalla.sh config <veri-sürümü>         # yalnız valhalla.json'u yeniden yazar (karoya dokunmaz)
#   infra/local/valhalla.sh up <veri-sürümü>             # 127.0.0.1:${VALHALLA_PORT:-8002}
#   infra/local/valhalla.sh down | status
#
# - İmaj yalnız yerelde varsa kullanılır; betik hiçbir şey indirmez (indirme sahibin onayıyla, elle:
#   `container image pull ghcr.io/valhalla/valhalla:3.9.3-arm64`; manifest
#   sha256:d9b50084063960a51beafccaf1261842404547013e2307f13aa3ad8984dba2bf, 17.11.2026).
# - Derleme yalnız PBF'i okur: zaman dilimi, hız tablosu, yükseklik ve trafik verisi indirilmez (betikli imaj
#   bunları internetten çeker; bu yüzden kullanılmıyor). Konteynerde DNS kapalı.
# - Karolar `.local/valhalla/<veri-sürümü>/` altında (depoya girmez). Servis yalnız loopback'e açılır.
# - Sınırlar 40 §10.2: matris 2.500 çift; isokron 240 dk. `max_matrix_distance` 1.000 km: Valhalla bu değeri
#   yalnız kuş uçuşu doğrulamasında değil, matris aramasının maliyet eşiğinde de kullanır. Varsayılan 400 km'de
#   İstanbul–İğneada (~2,8 sa) "bağlantısız" döndü, 600 km'de Kadıköy–Ankara (~3,6 sa); 800 km ve üstünde ikisi de
#   bulundu (OSM-TR 2026-12-12, 13.12.2026 ölçümü). 240 dk ürün sınırı için pay bırakılır; 384 km kuş uçuşu
#   filtresi uygulamada (MATRIX_MAX_CROW_M), motora daha uzak hedef gitmez.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="ghcr.io/valhalla/valhalla:3.9.3-arm64"
NAME="travel-valhalla"
PORT="${VALHALLA_PORT:-8002}"
DATA_ROOT="$ROOT/.local/valhalla"

container system status >/dev/null 2>&1 || container system start --disable-kernel-install
container image inspect "$IMAGE" >/dev/null 2>&1 || { echo "İmaj yerelde yok: $IMAGE (indirme sahibin onayıyla yapılır)" >&2; exit 1; }

version_ok() { [[ "$1" =~ ^osm-tr-[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; }

# Derleme ve servis ayarı tek yerde; `build` ve `config` aynı komutu kullanır.
CONFIG_CMD='valhalla_build_config \
  --mjolnir-tile-dir /data/valhalla_tiles \
  --mjolnir-tile-extract /data/valhalla_tiles.tar \
  --mjolnir-admin /data/admins.sqlite \
  --mjolnir-timezone /data/timezones.sqlite \
  --mjolnir-concurrency 8 \
  --service-limits-auto-max-matrix-distance 1000000 \
  --service-limits-auto-max-matrix-location-pairs 2500 \
  --service-limits-isochrone-max-time-contour 240 \
  > /data/valhalla.json'

build() {
  local pbf="${1:?PBF yolu gerekli}" version="${2:?veri sürümü gerekli (osm-tr-YYYY-AA-GG)}"
  version_ok "$version" || { echo "Geçersiz veri sürümü: $version" >&2; exit 2; }
  [[ -f "$pbf" ]] || { echo "PBF yok: $pbf" >&2; exit 1; }
  local out="$DATA_ROOT/$version"
  [[ -e "$out/valhalla_tiles.tar" ]] && { echo "Zaten derlenmiş: $out" >&2; exit 1; }
  mkdir -p "$out"
  local pbf_dir pbf_name
  pbf_dir="$(cd "$(dirname "$pbf")" && pwd)"
  pbf_name="$(basename "$pbf")"
  # Derleme 8 çekirdek ve 12 GiB bellekle; süre build.log'da. Tepe bellek ayrıca `container stats
  # travel-valhalla-build` ile izlenebilir.
  container run --rm --name travel-valhalla-build --no-dns --cpus 8 --memory 12g \
    --mount "type=bind,source=$pbf_dir,target=/osm,readonly" \
    -v "$out:/data" \
    "$IMAGE" bash -euo pipefail -c "
      $CONFIG_CMD
      start=\$(date +%s)
      valhalla_build_admins -c /data/valhalla.json /osm/$pbf_name
      valhalla_build_tiles -c /data/valhalla.json /osm/$pbf_name
      valhalla_build_extract -c /data/valhalla.json -v
      rm -rf /data/valhalla_tiles
      echo \"derleme_sn=\$((\$(date +%s) - start))\"
    " 2>&1 | tee "$out/build.log"
  du -sh "$out"
}

config() {
  local version="${1:?veri sürümü gerekli}"
  version_ok "$version" || { echo "Geçersiz veri sürümü: $version" >&2; exit 2; }
  local dir="$DATA_ROOT/$version"
  [[ -f "$dir/valhalla_tiles.tar" ]] || { echo "Karo yok: $dir (önce build)" >&2; exit 1; }
  container run --rm --name travel-valhalla-config --no-dns -v "$dir:/data" "$IMAGE" bash -euo pipefail -c "$CONFIG_CMD"
  echo "yazıldı: $dir/valhalla.json"
}

up() {
  local version="${1:?veri sürümü gerekli}"
  version_ok "$version" || { echo "Geçersiz veri sürümü: $version" >&2; exit 2; }
  local dir="$DATA_ROOT/$version"
  [[ -f "$dir/valhalla_tiles.tar" ]] || { echo "Karo yok: $dir (önce build)" >&2; exit 1; }
  container inspect "$NAME" >/dev/null 2>&1 && { container stop "$NAME" >/dev/null 2>&1 || true; container rm "$NAME" >/dev/null 2>&1 || true; }
  container run -d --name "$NAME" --no-dns --cpus 4 --memory 4g \
    --mount "type=bind,source=$dir,target=/data,readonly" \
    -p "127.0.0.1:${PORT}:8002" \
    "$IMAGE" valhalla_service /data/valhalla.json 4 >/dev/null
  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:${PORT}/status" >/dev/null 2>&1; then
      echo "valhalla: http://127.0.0.1:${PORT}  veri: $version"; return 0
    fi
    sleep 1
  done
  echo "Valhalla hazır olmadı" >&2; return 1
}

down() {
  if container inspect "$NAME" >/dev/null 2>&1; then
    container stop "$NAME" >/dev/null 2>&1 || true
    container rm "$NAME" >/dev/null 2>&1 || true
  fi
}

case "${1:-}" in
  build) shift; build "$@" ;;
  config) shift; config "$@" ;;
  up) shift; up "$@" ;;
  down) down ;;
  status) container list --all | grep -E "NAME|$NAME" || true ;;
  *) echo "kullanım: $0 build <pbf> <osm-tr-YYYY-AA-GG> | config <osm-tr-YYYY-AA-GG> | up <osm-tr-YYYY-AA-GG> | down | status" >&2; exit 2 ;;
esac
