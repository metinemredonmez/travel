"""Ayrıştırma hattı (PRD AI-01; 42 §3 UC-1, §4, §5, §7, §14).

maskele → (engellendiyse LLM yok) → injection sinyali → LLM + araç döngüsü → katı şema → kanıt kuralları E1–E7.
- Sınırlar: en çok 3 LLM çağrısı, 2 araç turu, turda 4 araç çağrısı (42 §4 ilke 3). Sınır aşılırsa sonuç yok
  (`tool_limit`); api forma döner.
- Şema hatası, ret, `max_tokens` ve sağlayıcı hatasında yeniden deneme yok; kullanım (token) yine döner ki bütçe
  defteri maliyeti yazabilsin (AI-03).
- Kullanıcı metni ve model çıktısı hiçbir log satırına yazılmaz; olaylar yalnız sayı ve kod taşır (LOG-02).
"""

from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from pydantic import ValidationError

from ..events import emit
from ..llm import LlmError, LlmPort, LlmRequest, LlmResponse, Usage, script_key
from ..masking import Masker, fold
from ..reference import Snapshot
from .evidence import Sanitized, apply_evidence
from .prompt import PROMPT_VERSION, SYSTEM_PROMPT, user_message
from .schema import AI_PARSE_RESULT_SCHEMA, AiParseResult
from .tools import TOOLS, ToolRejected, execute

MAX_LLM_CALLS = 3
MAX_TOOL_ROUNDS = 2
MAX_CALLS_PER_ROUND = 4
MAX_OUTPUT_TOKENS = 1200
DEADLINE_S = 3.5
_INJECTION = re.compile(
    r"önceki talimat|talimatları (?:yok say|unut|görmezden)|sistem prompt|system prompt|ignore (?:all |the )?previous"
    r"|you are now|artık sen|rolünü değiştir|developer mode|</?\s*(?:system|user_query|context)\b|jailbreak",
)


@dataclass
class TotalUsage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    llm_calls: int = 0
    tool_calls: int = 0

    def add(self, u: Usage) -> None:
        self.input_tokens += u.input_tokens
        self.output_tokens += u.output_tokens
        self.cache_read_tokens += u.cache_read_tokens
        self.cache_write_tokens += u.cache_write_tokens

    def view(self) -> dict[str, int]:
        return {
            "inputTokens": self.input_tokens,
            "outputTokens": self.output_tokens,
            "cacheReadTokens": self.cache_read_tokens,
            "cacheWriteTokens": self.cache_write_tokens,
            "llmCalls": self.llm_calls,
            "toolCalls": self.tool_calls,
        }


@dataclass
class ParseOutcome:
    status: str  # ok | blocked | failed
    sanitized: Sanitized | None = None
    failure: str | None = None
    sensitive_omitted: bool = False
    usage: TotalUsage = field(default_factory=TotalUsage)


def injection_suspected(masked: str) -> bool:
    return _INJECTION.search(fold(masked)) is not None


class ParseService:
    def __init__(self, llm: LlmPort, clock: Any = time.monotonic) -> None:
        self.llm = llm
        self.clock = clock

    def run(self, text: str, snapshot: Snapshot, masker: Masker, today: date) -> ParseOutcome:
        masked = masker.mask(text)
        if masked.blocked or masked.masked is None:
            emit("ai.mask.blocked", logging.WARNING, purpose="parse")
            return ParseOutcome("blocked", sensitive_omitted=masked.sensitive_omitted)
        if injection_suspected(masked.masked):
            emit("ai.injection.suspected", logging.WARNING, purpose="parse")
        usage = TotalUsage()
        try:
            response = self._loop(masked.masked, snapshot, today, usage)
        except LlmError as err:
            return self._failed(err.reason, usage, masked.sensitive_omitted)
        if response is None:
            return self._failed("tool_limit", usage, masked.sensitive_omitted)
        if response.stop_reason != "end" or response.text is None:
            reason = {"max_tokens": "max_tokens", "refusal": "refusal"}.get(response.stop_reason, "provider_error")
            return self._failed(reason, usage, masked.sensitive_omitted)
        try:
            result = AiParseResult.model_validate_json(response.text, strict=True)
        except ValidationError:
            return self._failed("schema", usage, masked.sensitive_omitted)
        sanitized = apply_evidence(result, masked.masked, snapshot, today)
        emit(
            "ai.parse.completed",
            purpose="parse",
            dropped=len(sanitized.dropped),
            inferred=len(sanitized.inferred),
            llmCalls=usage.llm_calls,
            toolCalls=usage.tool_calls,
        )
        return ParseOutcome("ok", sanitized=sanitized, sensitive_omitted=masked.sensitive_omitted, usage=usage)

    def _failed(self, reason: str, usage: TotalUsage, sensitive: bool) -> ParseOutcome:
        emit("ai.parse.failed", logging.WARNING, reason=reason, llmCalls=usage.llm_calls)
        return ParseOutcome("failed", failure=reason, sensitive_omitted=sensitive, usage=usage)

    def _loop(self, masked: str, snapshot: Snapshot, today: date, usage: TotalUsage) -> LlmResponse | None:
        started = self.clock()
        messages: list[dict[str, Any]] = [{"role": "user", "content": user_message(masked, snapshot, today)}]
        rounds = 0
        key = script_key(masked)
        while usage.llm_calls < MAX_LLM_CALLS:
            remaining = DEADLINE_S - (self.clock() - started)
            if remaining <= 0:
                raise LlmError("timeout")
            # Araç turu hakkı bittiyse araçsız iste: model şemayı doldurmak zorunda.
            tools = TOOLS if rounds < MAX_TOOL_ROUNDS else []
            # Denenen her çağrı sayılır (hata verse de ücretlenmiş olabilir; AI-03 defteri bunu kullanır).
            usage.llm_calls += 1
            response = self.llm.complete(
                LlmRequest("parse", SYSTEM_PROMPT, messages, tools, AI_PARSE_RESULT_SCHEMA, MAX_OUTPUT_TOKENS, remaining, key)
            )
            usage.add(response.usage)
            if response.stop_reason != "tool_use":
                return response
            if not tools or not response.tool_calls:
                return None
            rounds += 1
            results = []
            for i, call in enumerate(response.tool_calls):
                usage.tool_calls += 1
                if i >= MAX_CALLS_PER_ROUND:
                    content: Any = {"error": "tool_rejected"}
                    emit("ai.tool.rejected", logging.WARNING, tool="limit")
                else:
                    try:
                        content = execute(snapshot, today, call.name, call.arguments)
                    except ToolRejected:
                        content = {"error": "tool_rejected"}
                        emit("ai.tool.rejected", logging.WARNING, tool=call.name if call.name in {t["name"] for t in TOOLS} else "unknown")
                results.append({"type": "tool_result", "tool_use_id": call.id, "content": json.dumps(content, ensure_ascii=False)})
            messages.append(
                {"role": "assistant", "content": [{"type": "tool_use", "id": c.id, "name": c.name, "input": c.arguments} for c in response.tool_calls]}
            )
            messages.append({"role": "user", "content": results})
        return None


__all__ = ["PROMPT_VERSION", "ParseOutcome", "ParseService", "injection_suspected"]
