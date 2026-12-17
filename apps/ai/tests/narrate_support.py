"""Anlatım testlerinin ortak olguları (kurgusal)."""

from __future__ import annotations

from typing import Any

from travel_ai.llm import script_key
from travel_ai.narrate.facts import NarrationFacts
from travel_ai.narrate.prompt import canonical_facts

FACTS: dict[str, Any] = {
    "category": "accommodation",
    "subtype": "bungalow",
    "dayTrip": False,
    "tags": ["lakeside", "quiet", "unknown_tag"],
    "weather": "storm",
    "lowConfidence": False,
    "activities": ["hiking"],
    "food": ["restaurant"],
    "facts": ["driveMinutes", "tempMax", "pricePerPersonRange", "nights"],
    "names": ["name", "region"],
    "warnings": ["storm", "price_stale"],
}
NARRATE_BODY = {"facts": FACTS}
GOOD = [
    "{{P:name}}, {{P:region}} bölgesinde göl kenarında sakin bir bungalov.",
    "Yol {{F:driveMinutes}} sürüyor ve Cumartesi {{W:storm}}, en yüksek sıcaklık {{F:tempMax}}.",
    "Kişi başı tahmini maliyet {{F:pricePerPersonRange}}; {{W:price_stale}}.",
]


def facts(**over: Any) -> NarrationFacts:
    return NarrationFacts.model_validate({**FACTS, **over})


def key(f: NarrationFacts | None = None) -> str:
    return script_key(canonical_facts(f or facts()))
