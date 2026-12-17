"""ai servisinin yapılandırması (42 §2; KEY-01, KEY-02, TOK-02).

Eksik ya da güvensiz ayarla süreç başlamaz. Anahtarlar yalnız açık anahtardır: ai hiçbir imza anahtarı tutmaz.
- Servis JWT'si: api ve worker için ayrı Ed25519 açık anahtarı (`kid` = `iss`). İkisi aynı olamaz (TOK-02).
- Referans paketi: worker'ın Ed25519 imza anahtarının açık yarısı. Servis JWT anahtarlarından farklı olmalı.
- `file` aktarımı (paket bir dizinden okunur) yalnız local/ci; nesne deposu seçilene kadar diğer profillerde `none`
  ve servis hazır olmaz (/readyz 503).
- Model sağlayıcısı (`AI_LLM_PROVIDER`): varsayılan `none` (LLM uçları 503). `scripted` yalnız local/ci: yanıtlar
  `AI_LLM_SCRIPT_FILE` senaryosundan okunur, ağa çıkılmaz. Gerçek sağlayıcı seçim kapısından (AI-E) ve KVKK aktarım
  kararından (PRD S-03) sonra eklenir.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat, load_pem_public_key

PROFILES = ("local", "ci", "staging", "prod")
DEV_PROFILES = ("local", "ci")
REFRESH_SECONDS = 600


class ConfigError(Exception):
    """Başlangıç hatası. Mesaj anahtar değeri taşımaz, yalnız ayar adını."""


@dataclass(frozen=True)
class Settings:
    profile: str
    host: str
    port: int
    issuer_keys: Mapping[str, Ed25519PublicKey]
    reference_public_key: Ed25519PublicKey
    reference_dir: Path | None
    reference_refresh_seconds: int = REFRESH_SECONDS
    max_body_bytes: int = 16_384
    llm_provider: str = "none"
    llm_script_file: Path | None = None


def _public_key(raw: str, name: str) -> Ed25519PublicKey:
    try:
        key = load_pem_public_key(raw.replace("\\n", "\n").encode())
    except ValueError as err:
        raise ConfigError(f"{name} geçerli bir PEM açık anahtarı değil") from err
    if not isinstance(key, Ed25519PublicKey):
        raise ConfigError(f"{name} Ed25519 açık anahtarı olmalı")
    return key


def _raw(key: Ed25519PublicKey) -> bytes:
    return key.public_bytes(Encoding.Raw, PublicFormat.Raw)


def load_settings(env: Mapping[str, str] = os.environ) -> Settings:
    profile = env.get("APP_PROFILE", "")
    if profile not in PROFILES:
        raise ConfigError("APP_PROFILE local, ci, staging ya da prod olmalı")

    api_raw = env.get("AI_SVC_JWT_PUBLIC_KEY_API", "")
    if not api_raw:
        raise ConfigError("AI_SVC_JWT_PUBLIC_KEY_API gerekli")
    keys: dict[str, Ed25519PublicKey] = {"api": _public_key(api_raw, "AI_SVC_JWT_PUBLIC_KEY_API")}
    worker_raw = env.get("AI_SVC_JWT_PUBLIC_KEY_WORKER", "")
    if worker_raw:
        keys["worker"] = _public_key(worker_raw, "AI_SVC_JWT_PUBLIC_KEY_WORKER")
        if _raw(keys["worker"]) == _raw(keys["api"]):
            raise ConfigError("api ve worker servis JWT anahtarları aynı olamaz")

    ref_raw = env.get("AI_REFERENCE_PUBLIC_KEY", "")
    if not ref_raw:
        raise ConfigError("AI_REFERENCE_PUBLIC_KEY gerekli")
    ref_key = _public_key(ref_raw, "AI_REFERENCE_PUBLIC_KEY")
    if any(_raw(ref_key) == _raw(k) for k in keys.values()):
        raise ConfigError("Referans paketi anahtarı servis JWT anahtarından farklı olmalı")

    transport = env.get("AI_REFERENCE_TRANSPORT", "none")
    reference_dir: Path | None = None
    if transport == "file":
        if profile not in DEV_PROFILES:
            raise ConfigError("AI_REFERENCE_TRANSPORT=file yalnız local ve ci profilinde")
        raw_dir = env.get("AI_REFERENCE_DIR", "")
        if not raw_dir or not Path(raw_dir).is_absolute():
            raise ConfigError("AI_REFERENCE_DIR mutlak bir yol olmalı")
        reference_dir = Path(raw_dir)
    elif transport != "none":
        raise ConfigError("AI_REFERENCE_TRANSPORT none ya da file olmalı")

    refresh = REFRESH_SECONDS
    if profile in DEV_PROFILES and env.get("AI_REFERENCE_REFRESH_SECONDS"):
        refresh = _int(env["AI_REFERENCE_REFRESH_SECONDS"], "AI_REFERENCE_REFRESH_SECONDS", 1, 3600)

    llm_provider = env.get("AI_LLM_PROVIDER", "none")
    llm_script_file: Path | None = None
    if llm_provider == "scripted":
        if profile not in DEV_PROFILES:
            raise ConfigError("AI_LLM_PROVIDER=scripted yalnız local ve ci profilinde")
        raw_script = env.get("AI_LLM_SCRIPT_FILE", "")
        if not raw_script or not Path(raw_script).is_absolute():
            raise ConfigError("AI_LLM_SCRIPT_FILE mutlak bir yol olmalı")
        llm_script_file = Path(raw_script)
    elif llm_provider != "none":
        raise ConfigError("AI_LLM_PROVIDER none ya da scripted olmalı")

    host = env.get("AI_HOST", "127.0.0.1")
    port = _int(env.get("AI_PORT", "8000"), "AI_PORT", 1, 65535)
    # D2-08: tekrar önbelleği süreç içi; birden çok işçi süreci aynı token'ı ayrı ayrı kabul ederdi.
    concurrency = env.get("WEB_CONCURRENCY", "1")
    if concurrency != "1":
        raise ConfigError("WEB_CONCURRENCY yalnız 1 olabilir (servis JWT tekrar önbelleği süreç içi; 42 §2)")
    return Settings(
        profile=profile,
        host=host,
        port=port,
        issuer_keys=keys,
        reference_public_key=ref_key,
        reference_dir=reference_dir,
        reference_refresh_seconds=refresh,
        llm_provider=llm_provider,
        llm_script_file=llm_script_file,
    )


def _int(value: str, name: str, low: int, high: int) -> int:
    if not value.isdigit() or not low <= int(value) <= high:
        raise ConfigError(f"{name} {low}–{high} arasında bir tam sayı olmalı")
    return int(value)
