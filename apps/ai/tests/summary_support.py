"""Karar özeti testlerinin ortak olguları (kurgusal)."""

from __future__ import annotations

from typing import Any

from travel_ai.llm import script_key
from travel_ai.summary.facts import SummaryFacts
from travel_ai.summary.prompt import canonical_facts

FACTS: dict[str, Any] = {
    "members": 8,
    "date": {"status": "open", "leaders": [{"id": "d1", "yes": 6, "maybe": 1, "no": 0}]},
    "plan": {"status": "closed", "leaders": [{"id": "c1", "points": 21, "firstChoices": 4}]},
}
SUMMARY_BODY = {"facts": FACTS}
GOOD = [
    "Tarih oylamasında {{D:d1}} önde: {{N:members}} kişiden {{N:d1.yes}} kişi uygun diyor.",
    "Kapanan plan oylamasında {{C:c1}} {{N:c1.points}} puanla öne çıktı.",
]


def facts(**over: Any) -> SummaryFacts:
    return SummaryFacts.model_validate({**FACTS, **over})


def key(f: SummaryFacts | None = None) -> str:
    return script_key(canonical_facts(f or facts()))
