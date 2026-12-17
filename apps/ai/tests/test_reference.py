"""İmzalı referans paketi (42 §2; OPS-04): geçerli paket yüklenir; imza, şema ve sürüm geri düşürme reddedilir."""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from travel_ai.reference import ReferenceStore

from .conftest import Keys, envelope, snapshot_payload


def test_loads_valid_package_and_skips_unchanged(write_reference: Callable[..., Path], keys: Keys) -> None:
    store = ReferenceStore(write_reference(), keys.reference.public_key())
    assert store.refresh() == "loaded"
    assert store.current is not None and store.current.version == "0123456789abcdef"
    assert store.refresh() == "unchanged"


def test_missing_directory_or_file_is_not_ready(tmp_path: Path, keys: Keys) -> None:
    assert ReferenceStore(None, keys.reference.public_key()).refresh() == "missing"
    store = ReferenceStore(tmp_path, keys.reference.public_key())
    assert store.refresh() == "missing" and store.current is None


def test_rejects_bad_signature_and_keeps_previous(write_reference: Callable[..., Path], keys: Keys) -> None:
    directory = write_reference()
    store = ReferenceStore(directory, keys.reference.public_key())
    assert store.refresh() == "loaded"
    # Başka anahtarla imzalı, yeni sürüm: yüklenmez, eski sürüm kalır.
    write_reference(snapshot_payload(version="fedcba9876543210", generated_at="2026-12-18T02:35:00Z"), key=Ed25519PrivateKey.generate())
    assert store.refresh() == "invalid_signature"
    assert store.current is not None and store.current.version == "0123456789abcdef"
    # Doğru anahtarla imzalı paketin içeriği sonradan değişti (imza aynı kaldı).
    signed = json.loads(envelope(keys.reference, snapshot_payload(version="fedcba9876543210", generated_at="2026-12-18T02:35:00Z")))
    payload = base64.b64decode(signed["payload"]).replace("Göl kenarı".encode(), "Göl kıyısı".encode())
    signed["payload"] = base64.b64encode(payload).decode()
    (directory / "reference.json").write_text(json.dumps(signed))
    assert store.refresh() == "invalid_signature"


def test_rejects_rollback_and_invalid_payload(write_reference: Callable[..., Path], keys: Keys) -> None:
    directory = write_reference(snapshot_payload(version="aaaaaaaaaaaaaaaa", generated_at="2026-12-18T02:35:00Z"))
    store = ReferenceStore(directory, keys.reference.public_key())
    assert store.refresh() == "loaded"
    # Daha eski tarihli (ama geçerli imzalı) paket: sürüm geri düşürme reddedilir.
    write_reference(snapshot_payload(version="bbbbbbbbbbbbbbbb", generated_at="2026-12-17T02:35:00Z"))
    assert store.refresh() == "rollback"
    # Şemaya uymayan içerik (bilinmeyen alan, yanlış tür) imzalı olsa da yüklenmez.
    write_reference(snapshot_payload(version="cccccccccccccccc", generated_at="2026-12-19T00:00:00Z", extra=True))
    assert store.refresh() == "invalid_payload"
    write_reference(snapshot_payload(version="cccccccccccccccc", generated_at="2026-12-19T00:00:00Z", tagVocabularyVersion="1"))
    assert store.refresh() == "invalid_payload"
    (directory / "reference.json").write_text("{bozuk")
    assert store.refresh() == "invalid_envelope"
    assert store.current is not None and store.current.version == "aaaaaaaaaaaaaaaa"
