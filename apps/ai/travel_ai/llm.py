"""Sağlayıcıdan bağımsız model arayüzü: `LlmPort` (42 §9).

Bu dilimde iki uygulama var:
- `UnconfiguredLlm`: varsayılan. Model bağlantısı yok; LLM uçları 503 `llm_not_configured` döner.
- `ScriptedLlm`: yalnız local ve ci. Yanıtları dosyadaki senaryodan okur; ağ yok, ücret yok. Testler ve yerel
  deneme gerçek bir modelle aynı arayüzden geçer (araç turu, şema hatası, ret, `max_tokens`).
Gerçek sağlayıcı adaptörü, model seçim kapısı (AI-E, EV-P1) ve KVKK aktarım kararı (PRD S-03) sonrası eklenir;
fiyat tablosunda olmayan modelle çağrı yapılmaz (AI-03).
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, Protocol

StopReason = Literal["end", "max_tokens", "refusal", "tool_use", "error"]


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: Any


@dataclass(frozen=True)
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0


@dataclass(frozen=True)
class LlmRequest:
    purpose: Literal["parse", "narrate", "summary", "eval"]
    system: str
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]]
    output_schema: dict[str, Any] | None
    max_output_tokens: int
    deadline_s: float
    # Yalnız ScriptedLlm'in senaryo seçmesi için; gerçek adaptörler kullanmaz.
    script_key: str = ""


@dataclass(frozen=True)
class LlmResponse:
    stop_reason: StopReason
    text: str | None = None
    tool_calls: list[ToolCall] = field(default_factory=list)
    usage: Usage = field(default_factory=Usage)
    provider_request_id: str | None = None


class LlmError(Exception):
    """Sağlayıcıya ulaşılamadı ya da süre doldu. `reason`: provider_error | timeout."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class LlmPort(Protocol):
    @property
    def configured(self) -> bool: ...

    @property
    def model_ref(self) -> str: ...

    def complete(self, request: LlmRequest) -> LlmResponse: ...


class UnconfiguredLlm:
    configured = False
    model_ref = "none"

    def complete(self, request: LlmRequest) -> LlmResponse:  # pragma: no cover - çağrılmaz
        raise LlmError("provider_error")


def script_key(masked: str) -> str:
    """Senaryo anahtarı: maskelenmiş metnin özeti. Senaryo dosyası ham metin taşımaz."""
    return hashlib.sha256(masked.encode()).hexdigest()[:16]


class ScriptedLlm:
    """Senaryo dosyası: `{"<script_key>": [adım, ...]}`. Adım: `{"toolCalls": [{"name", "arguments"}]}`,
    `{"output": {...}}`, `{"raw": "metin"}` ya da `{"stopReason": "refusal" | "max_tokens" | "error"}`.
    Adım sırası, istekteki asistan turu sayısından seçilir (araç turundan sonra bir sonraki adım)."""

    configured = True
    model_ref = "scripted"

    def __init__(self, scripts: dict[str, list[dict[str, Any]]], path: Path | None = None) -> None:
        self.scripts = scripts
        self.calls = 0
        self._path = path
        self._mtime = path.stat().st_mtime_ns if path is not None else 0

    @staticmethod
    def _read(path: Path) -> dict[str, list[dict[str, Any]]]:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("senaryo dosyası nesne olmalı")
        return data

    @classmethod
    def from_file(cls, path: Path) -> ScriptedLlm:
        return cls(cls._read(path), path)

    def _reload(self) -> None:
        # Dosya değiştiyse yeniden okunur: uçtan uca testler senaryoyu süreç çalışırken ekleyebilir.
        if self._path is None:
            return
        mtime = self._path.stat().st_mtime_ns
        if mtime != self._mtime:
            self.scripts, self._mtime = self._read(self._path), mtime

    def complete(self, request: LlmRequest) -> LlmResponse:
        self.calls += 1
        self._reload()
        steps = self.scripts.get(request.script_key)
        turn = sum(1 for m in request.messages if m["role"] == "assistant")
        if steps is None or turn >= len(steps):
            return LlmResponse("refusal", usage=Usage(10, 1))
        step = steps[turn]
        usage = Usage(input_tokens=400 + 50 * turn, output_tokens=120)
        if "toolCalls" in step:
            calls = [ToolCall(f"call_{turn}_{i}", c["name"], c.get("arguments", {})) for i, c in enumerate(step["toolCalls"])]
            return LlmResponse("tool_use", tool_calls=calls, usage=usage)
        if "output" in step:
            return LlmResponse("end", text=json.dumps(step["output"], ensure_ascii=False), usage=usage)
        if "raw" in step:
            return LlmResponse("end", text=step["raw"], usage=usage)
        if step.get("stopReason") == "error":
            raise LlmError("provider_error")
        return LlmResponse(step.get("stopReason", "refusal"), usage=usage)
