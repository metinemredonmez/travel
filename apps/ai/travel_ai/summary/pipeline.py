"""Karar özeti hattı (PRD AI-04; 42 §3 UC-3).

olgular → tek model çağrısı (araç yok) → katı şema → S1–S7. Geçen cümleler yer tutuculu döner; api doldurur ve
ikinci kez denetler. Ret, şema hatası, `max_tokens` ve sağlayıcı hatasında yeniden deneme yok; kullanım yine döner
(AI-03 defteri). Model çıktısı log satırına yazılmaz.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..events import emit
from ..llm import LlmError, LlmPort, LlmRequest, script_key
from ..narrate.validate import Rejection
from ..parse.pipeline import TotalUsage
from .facts import SummaryFacts
from .prompt import PROMPT_VERSION, SUMMARY_SCHEMA, SYSTEM_PROMPT, canonical_facts, user_message
from .validate import MAX_SENTENCES, MAX_TOTAL_CHARS, validate

MAX_OUTPUT_TOKENS = 300
DEADLINE_S = 6.0


class _Output(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    sentences: Annotated[
        list[Annotated[str, Field(min_length=1, max_length=MAX_TOTAL_CHARS)]], Field(min_length=1, max_length=MAX_SENTENCES)
    ]


@dataclass
class SummaryOutcome:
    status: str  # ok | rejected | failed
    sentences: list[str] = field(default_factory=list)
    rejection: Rejection | None = None
    failure: str | None = None
    usage: TotalUsage = field(default_factory=TotalUsage)


class SummaryService:
    def __init__(self, llm: LlmPort) -> None:
        self.llm = llm

    def run(self, facts: SummaryFacts) -> SummaryOutcome:
        usage = TotalUsage()
        usage.llm_calls += 1
        try:
            response = self.llm.complete(
                LlmRequest(
                    "summary",
                    SYSTEM_PROMPT,
                    [{"role": "user", "content": user_message(facts)}],
                    [],
                    SUMMARY_SCHEMA,
                    MAX_OUTPUT_TOKENS,
                    DEADLINE_S,
                    script_key(canonical_facts(facts)),
                )
            )
        except LlmError as err:
            return self._failed(err.reason, usage)
        usage.add(response.usage)
        if response.stop_reason != "end" or response.text is None:
            reason = {"max_tokens": "max_tokens", "refusal": "refusal"}.get(response.stop_reason, "provider_error")
            return self._failed(reason, usage)
        try:
            output = _Output.model_validate_json(response.text, strict=True)
        except ValidationError:
            return self._failed("schema", usage)
        rejection = validate(output.sentences, facts)
        if rejection is not None:
            emit("ai.summary.rejected", logging.WARNING, layer=rejection.layer, reason=rejection.reasons[0],
                 sentenceIndex=rejection.sentence_index)
            return SummaryOutcome("rejected", rejection=rejection, usage=usage)
        emit("ai.summary.completed", sentences=len(output.sentences))
        return SummaryOutcome("ok", sentences=list(output.sentences), usage=usage)

    def _failed(self, reason: str, usage: TotalUsage) -> SummaryOutcome:
        emit("ai.summary.failed", logging.WARNING, reason=reason)
        return SummaryOutcome("failed", failure=reason, usage=usage)


__all__ = ["PROMPT_VERSION", "SummaryOutcome", "SummaryService"]
