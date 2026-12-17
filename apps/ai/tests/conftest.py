"""Test yardımcıları: anahtarlar her test oturumunda yeniden üretilir; dışarıya istek yok."""

from __future__ import annotations

import base64
import json
import secrets
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat, PublicFormat

from travel_ai.config import Settings

DICTIONARIES: dict[str, Any] = {
    "version": 1,
    "names": ["Ayşe", "Kerem", "Mehmet", "Zeynep", "Selin"],
    "ambiguousNames": ["Deniz", "Irmak", "Pınar", "Eylül", "Kartal", "Umut"],
    "health": ["astım", "diyabet", "şeker hastalığı", "tekerlekli sandalye", "hamile"],
    "special": ["namaz", "alevi", "kilise ayini"],
}


def pem_public(key: Ed25519PrivateKey) -> str:
    return key.public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo).decode()


def pem_private(key: Ed25519PrivateKey) -> str:
    return key.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()).decode()


class Keys:
    def __init__(self) -> None:
        self.api = Ed25519PrivateKey.generate()
        self.worker = Ed25519PrivateKey.generate()
        self.reference = Ed25519PrivateKey.generate()

    def public(self) -> dict[str, Ed25519PublicKey]:
        return {"api": self.api.public_key(), "worker": self.worker.public_key()}


@pytest.fixture
def keys() -> Keys:
    return Keys()


def make_token(
    key: Ed25519PrivateKey,
    *,
    kid: str = "api",
    now: float | None = None,
    ttl: int = 30,
    headers: dict[str, Any] | None = None,
    **claims: Any,
) -> str:
    iat = int(now if now is not None else time.time())
    payload = {"iss": kid, "aud": "ai", "iat": iat, "exp": iat + ttl, "jti": secrets.token_urlsafe(18), "scope": "ai:mask"}
    payload.update(claims)
    payload = {k: v for k, v in payload.items() if v is not None}
    return jwt.encode(payload, key, algorithm="EdDSA", headers={"typ": "svc+jwt", "kid": kid, **(headers or {})})


def snapshot_payload(version: str = "0123456789abcdef", generated_at: str = "2026-12-17T02:35:00.000Z", **over: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "schema": 1,
        "version": version,
        "generatedAt": generated_at,
        "tagVocabularyVersion": 1,
        "tags": [{"code": "lakeside", "group": "nature", "labelTr": "Göl kenarı"}],
        "districts": [
            {"id": "01938a30-0000-7000-8000-000000000001", "province": "İstanbul", "district": "Kartal"},
            {"id": "01938a30-0000-7000-8000-000000000002", "province": "Sakarya", "district": "Sapanca"},
        ],
        "regions": [{"id": "01938a30-0000-7000-8000-000000000003", "slug": "sapanca-kartepe", "name": "Sapanca–Kartepe"}],
        "masking": DICTIONARIES,
    }
    payload.update(over)
    return payload


def envelope(key: Ed25519PrivateKey, payload: dict[str, Any] | bytes) -> bytes:
    raw = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode()
    return json.dumps(
        {
            "format": "travel-ai-reference/1",
            "payload": base64.b64encode(raw).decode(),
            "signature": base64.b64encode(key.sign(raw)).decode(),
        }
    ).encode()


@pytest.fixture
def write_reference(tmp_path: Path, keys: Keys) -> Callable[..., Path]:
    def write(payload: dict[str, Any] | None = None, key: Ed25519PrivateKey | None = None) -> Path:
        (tmp_path / "reference.json").write_bytes(envelope(key or keys.reference, payload or snapshot_payload()))
        return tmp_path

    return write


@pytest.fixture
def settings(tmp_path: Path, keys: Keys) -> Settings:
    return Settings(
        profile="ci",
        host="127.0.0.1",
        port=0,
        issuer_keys=keys.public(),
        reference_public_key=keys.reference.public_key(),
        reference_dir=tmp_path,
        reference_refresh_seconds=3600,
    )
