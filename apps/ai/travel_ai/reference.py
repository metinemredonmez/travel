"""İmzalı referans paketi (42 §2; 40 §3.2; OPS-04, ARC-04).

worker paketi üretir, Ed25519 ile imzalar ve tek dosyalık bir zarf olarak yazar:
    {"format": "travel-ai-reference/1", "payload": "<base64 JSON>", "signature": "<base64 Ed25519>"}
İmza, base64'ten çözülen ham `payload` baytları üzerindedir (dil bağımsız; kanonik JSON gerekmez).

ai açılışta ve aralıklarla paketi okur:
- İmza geçersizse ya da içerik şemaya uymuyorsa eski sürümle devam eder (`ai.snapshot.invalid_*`).
- Paket mevcut sürümden eskiyse (`generatedAt` geride) yüklenmez: sürüm geri düşürme reddedilir (OPS-04).
- Hiç geçerli sürüm yoksa servis hazır değildir (/readyz 503) ve maskeleme çalışmaz (fail-closed).
"""

from __future__ import annotations

import base64
import binascii
import logging
import threading
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Literal

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from .events import emit

FORMAT = "travel-ai-reference/1"
FILE_NAME = "reference.json"
MAX_FILE_BYTES = 8 * 1024 * 1024

Word = Annotated[str, StringConstraints(min_length=1, max_length=60)]
Uuid = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class Tag(_Strict):
    code: Annotated[str, StringConstraints(pattern=r"^[a-z_]{2,40}$")]
    group: Literal["nature", "atmosphere", "accommodation", "camping", "activity", "access"]
    labelTr: Word


class District(_Strict):
    id: Uuid
    province: Word
    district: Word


class Region(_Strict):
    id: Uuid
    slug: Annotated[str, StringConstraints(pattern=r"^[a-z0-9-]{2,60}$")]
    name: Annotated[str, StringConstraints(min_length=2, max_length=80)]


class Holiday(_Strict):
    """Resmî tatil (RAD-13); tarihler dahil. Yarım gün ve uzun hafta sonu hesabı api'dedir."""

    id: Uuid
    name: Annotated[str, StringConstraints(min_length=3, max_length=80)]
    kind: Literal["national", "religious", "administrative"]
    startDate: date
    endDate: date


class MaskingDictionaries(_Strict):
    version: Annotated[int, Field(ge=1)]
    names: tuple[Word, ...]
    ambiguousNames: tuple[Word, ...]
    health: tuple[Word, ...]
    special: tuple[Word, ...]


class Snapshot(_Strict):
    # 2: tatil takvimi eklendi. 1 de okunur: yeni ai yayınlanınca worker eski paketi yazmış olabilir.
    schema_: Literal[1, 2] = Field(alias="schema")
    version: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{16}$")]
    generatedAt: datetime
    tagVocabularyVersion: Annotated[int, Field(ge=1)]
    tags: tuple[Tag, ...]
    districts: tuple[District, ...]
    regions: tuple[Region, ...]
    holidays: tuple[Holiday, ...] = ()
    masking: MaskingDictionaries


class _Envelope(_Strict):
    format: Literal["travel-ai-reference/1"]
    payload: Annotated[str, StringConstraints(min_length=1)]
    signature: Annotated[str, StringConstraints(min_length=1, max_length=200)]


def parse_envelope(raw: bytes, public_key: Ed25519PublicKey) -> Snapshot:
    """İmzayı doğrular ve içeriği şemaya göre ayrıştırır. Hata `ReferenceError` (kod) olarak döner."""
    try:
        envelope = _Envelope.model_validate_json(raw)
        payload = base64.b64decode(envelope.payload, validate=True)
        signature = base64.b64decode(envelope.signature, validate=True)
    except (ValidationError, binascii.Error, ValueError) as err:
        raise ReferenceError("invalid_envelope") from err
    try:
        public_key.verify(signature, payload)
    except InvalidSignature as err:
        raise ReferenceError("invalid_signature") from err
    try:
        # Katı mod: tür dönüştürme yok; JSON'daki RFC 3339 tarih metni datetime olarak kabul edilir.
        return Snapshot.model_validate_json(payload)
    except ValidationError as err:
        raise ReferenceError("invalid_payload") from err


class ReferenceError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class ReferenceStore:
    def __init__(self, directory: Path | None, public_key: Ed25519PublicKey) -> None:
        self._directory = directory
        self._public_key = public_key
        self._lock = threading.Lock()
        self._current: Snapshot | None = None

    @property
    def current(self) -> Snapshot | None:
        return self._current

    def refresh(self) -> str:
        """Paketi bir kez okur. Sonuç kodu: loaded, unchanged, missing, rollback ya da hata kodu."""
        if self._directory is None:
            return "missing"
        path = self._directory / FILE_NAME
        try:
            if path.stat().st_size > MAX_FILE_BYTES:
                return self._reject("too_large")
            raw = path.read_bytes()
        except FileNotFoundError:
            return "missing"
        except OSError:
            return self._reject("unreadable")
        try:
            snapshot = parse_envelope(raw, self._public_key)
        except ReferenceError as err:
            return self._reject(err.code)
        with self._lock:
            current = self._current
            if current is not None and snapshot.version == current.version:
                return "unchanged"
            if current is not None and snapshot.generatedAt <= current.generatedAt:
                emit("ai.snapshot.rollback_rejected", logging.WARNING, version=snapshot.version, current=current.version)
                return "rollback"
            self._current = snapshot
        emit("ai.snapshot.loaded", version=snapshot.version, tags=len(snapshot.tags), districts=len(snapshot.districts))
        return "loaded"

    def _reject(self, code: str) -> str:
        emit(f"ai.snapshot.{code}", logging.WARNING, current=self._current.version if self._current else None)
        return code
