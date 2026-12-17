"""Anlatım hattı (PRD AI-02; 42 §3 UC-2, §6, §14).

olgular → tek model çağrısı (araç yok) → katı şema → V1–V7. Geçen cümleler yer tutuculu döner; api doldurur ve
R1–R4 ile ikinci kez denetler. Ret, şema hatası, `max_tokens` ve sağlayıcı hatasında yeniden deneme yok; kullanım
yine döner (AI-03 defteri). Model çıktısı hiçbir log satırına yazılmaz; olaylar yalnız kod taşır (LOG-02).
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..events import emit
from ..llm import LlmError, LlmPort, LlmRequest, script_key
from ..parse.pipeline import TotalUsage
from ..reference import Snapshot
from .facts import NarrationFacts
from .prompt import NARRATION_SCHEMA, PROMPT_VERSION, SYSTEM_PROMPT, canonical_facts, user_message
from .validate import MAX_SENTENCES, Rejection, validate

MAX_OUTPUT_TOKENS = 400
DEADLINE_S = 8.0


class _Output(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    sentences: Annotated[list[Annotated[str, Field(min_length=1, max_length=300)]], Field(min_length=1, max_length=MAX_SENTENCES)]


@dataclass
class NarrateOutcome:
    status: str  # ok | rejected | failed
    sentences: list[str] = field(default_factory=list)
    rejection: Rejection | None = None
    failure: str | None = None
    usage: TotalUsage = field(default_factory=TotalUsage)


class NarrateService:
    def __init__(self, llm: LlmPort, clock: Any = time.monotonic) -> None:
        self.llm = llm
        self.clock = clock

    def run(self, facts: NarrationFacts, snapshot: Snapshot) -> NarrateOutcome:
        usage = TotalUsage()
        usage.llm_calls += 1
        try:
            response = self.llm.complete(
                LlmRequest(
                    "narrate",
                    SYSTEM_PROMPT,
                    [{"role": "user", "content": user_message(facts, snapshot)}],
                    [],
                    NARRATION_SCHEMA,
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
            emit(
                "ai.narrate.rejected",
                logging.WARNING,
                layer=rejection.layer,
                reason=rejection.reasons[0],
                sentenceIndex=rejection.sentence_index,
            )
            return NarrateOutcome("rejected", rejection=rejection, usage=usage)
        emit("ai.narrate.completed", sentences=len(output.sentences))
        return NarrateOutcome("ok", sentences=list(output.sentences), usage=usage)

    def _failed(self, reason: str, usage: TotalUsage) -> NarrateOutcome:
        emit("ai.narrate.failed", logging.WARNING, reason=reason)
        return NarrateOutcome("failed", failure=reason, usage=usage)


__all__ = ["PROMPT_VERSION", "NarrateOutcome", "NarrateService"]
