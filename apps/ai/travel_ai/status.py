"""Servisin durum bildirimi (ADM-11; panel A-15 ve A-14; 42 §13).

api yarım dakikada bir sorar ve veritabanına yazar; panel oradan okur. Yalnız sürüm, sayı ve kod taşır: istem metni, sözlük
içeriği, ayar değeri ya da anahtar dönmez. Eval sonucu depodaki son kayıtlı koşudur (`evals/result.json`): kayıt kipidir,
gerçek modelin başarısını ölçmez.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .llm import LlmPort
from .narrate.pipeline import PROMPT_VERSION as NARRATE_PROMPT_VERSION
from .narrate.validate import TERMS_VERSION
from .parse.pipeline import PROMPT_VERSION as PARSE_PROMPT_VERSION
from .reference import Snapshot
from .summary.pipeline import PROMPT_VERSION as SUMMARY_PROMPT_VERSION

EVAL_RESULT = Path(__file__).parent / "evals" / "result.json"


def _eval_result() -> dict[str, Any] | None:
    try:
        result = json.loads(EVAL_RESULT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return result if isinstance(result, dict) else None


_EVAL = _eval_result()


def service_status(llm: LlmPort, snapshot: Snapshot | None, masking_version: int | None) -> dict[str, Any]:
    return {
        "ready": snapshot is not None,
        "llm": {"configured": llm.configured, "model": llm.model_ref},
        "reference": None
        if snapshot is None
        else {
            "version": snapshot.version,
            "generatedAt": snapshot.generatedAt.isoformat(),
            "tagVocabularyVersion": snapshot.tagVocabularyVersion,
            "maskingVersion": masking_version,
        },
        "promptVersions": {"parse": PARSE_PROMPT_VERSION, "narrate": NARRATE_PROMPT_VERSION, "summary": SUMMARY_PROMPT_VERSION},
        "termsVersion": TERMS_VERSION,
        "eval": _EVAL,
    }
