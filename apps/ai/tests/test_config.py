"""Başlangıç yapılandırması (KEY-01, TOK-02): eksik ya da güvensiz ayarla süreç başlamaz."""

from __future__ import annotations

from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ec import SECP256R1, generate_private_key
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from travel_ai.config import ConfigError, load_settings

from .conftest import Keys, pem_public


def base_env(keys: Keys, tmp_path: Path) -> dict[str, str]:
    return {
        "APP_PROFILE": "ci",
        "AI_SVC_JWT_PUBLIC_KEY_API": pem_public(keys.api),
        "AI_SVC_JWT_PUBLIC_KEY_WORKER": pem_public(keys.worker),
        "AI_REFERENCE_PUBLIC_KEY": pem_public(keys.reference).replace("\n", "\\n"),
        "AI_REFERENCE_TRANSPORT": "file",
        "AI_REFERENCE_DIR": str(tmp_path),
    }


def test_valid_settings(keys: Keys, tmp_path: Path) -> None:
    s = load_settings(base_env(keys, tmp_path))
    assert set(s.issuer_keys) == {"api", "worker"}
    assert s.reference_dir == tmp_path and s.reference_refresh_seconds == 600


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"APP_PROFILE": "dev"}, "APP_PROFILE"),
        ({"AI_SVC_JWT_PUBLIC_KEY_API": ""}, "AI_SVC_JWT_PUBLIC_KEY_API gerekli"),
        ({"AI_SVC_JWT_PUBLIC_KEY_API": "not-a-key"}, "PEM"),
        ({"AI_REFERENCE_PUBLIC_KEY": ""}, "AI_REFERENCE_PUBLIC_KEY gerekli"),
        ({"AI_REFERENCE_TRANSPORT": "s3"}, "AI_REFERENCE_TRANSPORT"),
        ({"AI_REFERENCE_DIR": "relative/dir"}, "mutlak"),
        ({"APP_PROFILE": "prod"}, "yalnız local ve ci"),
        ({"AI_REFERENCE_REFRESH_SECONDS": "0"}, "AI_REFERENCE_REFRESH_SECONDS"),
        ({"AI_PORT": "abc"}, "AI_PORT"),
        ({"WEB_CONCURRENCY": "4"}, "WEB_CONCURRENCY"),
        ({"WEB_CONCURRENCY": "0"}, "WEB_CONCURRENCY"),
    ],
)
def test_rejects_unsafe_settings(keys: Keys, tmp_path: Path, change: dict[str, str], message: str) -> None:
    with pytest.raises(ConfigError, match=message):
        load_settings({**base_env(keys, tmp_path), **change})


def test_rejects_shared_or_wrong_type_keys(keys: Keys, tmp_path: Path) -> None:
    env = base_env(keys, tmp_path)
    with pytest.raises(ConfigError, match="aynı olamaz"):
        load_settings({**env, "AI_SVC_JWT_PUBLIC_KEY_WORKER": env["AI_SVC_JWT_PUBLIC_KEY_API"]})
    with pytest.raises(ConfigError, match="farklı olmalı"):
        load_settings({**env, "AI_REFERENCE_PUBLIC_KEY": env["AI_SVC_JWT_PUBLIC_KEY_API"]})
    ec = generate_private_key(SECP256R1()).public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo).decode()
    with pytest.raises(ConfigError, match="Ed25519"):
        load_settings({**env, "AI_SVC_JWT_PUBLIC_KEY_API": ec})


def test_production_without_object_store_starts_unready(keys: Keys, tmp_path: Path) -> None:
    env = {**base_env(keys, tmp_path), "APP_PROFILE": "prod", "AI_REFERENCE_TRANSPORT": "none"}
    env.pop("AI_REFERENCE_DIR")
    assert load_settings(env).reference_dir is None


def test_llm_provider_defaults_to_none_and_scripted_is_dev_only(keys: Keys, tmp_path: Path) -> None:
    env = base_env(keys, tmp_path)
    s = load_settings(env)
    assert (s.llm_provider, s.llm_script_file) == ("none", None)
    script = tmp_path / "script.json"
    s = load_settings({**env, "AI_LLM_PROVIDER": "scripted", "AI_LLM_SCRIPT_FILE": str(script)})
    assert (s.llm_provider, s.llm_script_file) == ("scripted", script)
    with pytest.raises(ConfigError, match="mutlak"):
        load_settings({**env, "AI_LLM_PROVIDER": "scripted", "AI_LLM_SCRIPT_FILE": "script.json"})
    with pytest.raises(ConfigError, match="none ya da scripted"):
        load_settings({**env, "AI_LLM_PROVIDER": "anthropic"})
    prod = {**env, "APP_PROFILE": "prod", "AI_REFERENCE_TRANSPORT": "none"}
    with pytest.raises(ConfigError, match="yalnız local ve ci"):
        load_settings({**prod, "AI_LLM_PROVIDER": "scripted", "AI_LLM_SCRIPT_FILE": str(script)})
