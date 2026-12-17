"""`AiParseResult` v1: LLM'in doldurduğu kanıtlı ara şema (42 §5; PRD AI-01 AC1; INP-01).

İki biçimi var, ikisi aynı sözleşme:
- `AI_PARSE_RESULT_SCHEMA`: sağlayıcıya giden JSON Schema. Sağlayıcı kısıtlarına uygun: `oneOf` yok, her alan
  `required`, boş değer `null`, her nesnede `additionalProperties: false`. Uzunluk ve aralık sınırları sağlayıcıda
  zorlanmadığı için burada da yazılmaz; `ai` ayrıca denetler (K3).
- Pydantic modelleri: modelin döndürdüğü JSON katı (strict) doğrulanır; bilinmeyen alan, yanlış tür ya da eksik
  alan bütün yanıtı geçersiz kılar (`schema`), yeniden deneme yoktur (42 §14).
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

TAGS: tuple[str, ...] = (
    "lakeside", "seaside", "forest", "mountain", "river", "waterfall", "longoz",
    "quiet", "lively", "romantic", "family", "kids", "stargazing",
    "pet_friendly", "fireplace", "hot_tub", "pool", "bbq", "breakfast", "kitchen", "parking",
    "tent_pitch", "caravan", "electricity", "shower_wc", "campfire",
    "hiking", "cycling", "watersports", "atv", "paragliding", "horse_riding", "boat", "snow",
    "accessible", "vegetarian",
)
ACCOMMODATION = ("bungalow", "campsite", "glamping", "hotel", "guesthouse", "tiny_house")
AMBIGUITIES = ("budget_basis", "origin_multiple", "date_conflict", "party_split", "drive_vs_distance")
NOT_UNDERSTOOD = ("out_of_scope", "unsupported_filter", "special_category_masked", "unclear", "non_pilot_destination")

Tag = Literal[
    "lakeside", "seaside", "forest", "mountain", "river", "waterfall", "longoz",
    "quiet", "lively", "romantic", "family", "kids", "stargazing",
    "pet_friendly", "fireplace", "hot_tub", "pool", "bbq", "breakfast", "kitchen", "parking",
    "tent_pitch", "caravan", "electricity", "shower_wc", "campfire",
    "hiking", "cycling", "watersports", "atv", "paragliding", "horse_riding", "boat", "snow",
    "accessible", "vegetarian",
]
Accommodation = Literal["bungalow", "campsite", "glamping", "hotel", "guesthouse", "tiny_house"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class TimeWindow(_Strict):
    kind: Literal["preset", "holiday", "dates", "unspecified"]
    preset: Literal["this_weekend", "next_weekend"] | None
    holidayId: str | None
    startDate: str | None
    endDate: str | None
    startTime: str | None
    endTime: str | None
    evidence: str | None


class Origin(_Strict):
    kind: Literal["district", "saved_home", "saved_work", "current_location", "unresolved", "unspecified"]
    districtId: str | None
    placeText: str | None
    evidence: str | None


class MaxDrive(_Strict):
    value: float | int | None
    unit: Literal["minute", "hour"] | None
    evidence: str | None


class EvInt(_Strict):
    value: int | None
    evidence: str | None


class Pets(_Strict):
    present: bool
    count: int | None
    size: Literal["small", "medium", "large"] | None
    evidence: str | None


class Party(_Strict):
    total: EvInt
    adults: EvInt
    children: EvInt
    pets: Pets


class Budget(_Strict):
    perPersonMaxTl: int | None
    totalMaxTl: int | None
    mode: Literal["strict", "flexible"] | None
    evidence: str | None


class Stay(_Strict):
    type: Literal["day_trip", "overnight"] | None
    nights: int | None
    accommodationTypes: list[Accommodation] = Field(max_length=6)
    evidence: str | None


class VibeTag(_Strict):
    tag: Tag
    required: bool
    evidence: str


class NotUnderstood(_Strict):
    text: str
    reason: Literal["out_of_scope", "unsupported_filter", "special_category_masked", "unclear", "non_pilot_destination"]


class AiParseResult(_Strict):
    timeWindow: TimeWindow
    origin: Origin
    maxDrive: MaxDrive
    party: Party
    budget: Budget
    stay: Stay
    vibeTags: list[VibeTag] = Field(max_length=16)
    regionIds: list[str] = Field(max_length=5)
    ambiguities: list[Literal["budget_basis", "origin_multiple", "date_conflict", "party_split", "drive_vs_distance"]] = Field(max_length=5)
    notUnderstood: list[NotUnderstood] = Field(max_length=10)
    outOfScope: bool


def _nullable(schema: dict[str, Any]) -> dict[str, Any]:
    return {"anyOf": [schema, {"type": "null"}]}


def _obj(properties: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "additionalProperties": False, "required": list(properties), "properties": properties}


_EVIDENCE = _nullable({"type": "string"})
_EV_INT = _obj({"value": _nullable({"type": "integer"}), "evidence": _EVIDENCE})

AI_PARSE_RESULT_SCHEMA: dict[str, Any] = _obj(
    {
        "timeWindow": _obj(
            {
                "kind": {"enum": ["preset", "holiday", "dates", "unspecified"]},
                "preset": _nullable({"enum": ["this_weekend", "next_weekend"]}),
                "holidayId": _nullable({"type": "string"}),
                "startDate": _nullable({"type": "string", "format": "date"}),
                "endDate": _nullable({"type": "string", "format": "date"}),
                "startTime": _nullable({"type": "string", "format": "time"}),
                "endTime": _nullable({"type": "string", "format": "time"}),
                "evidence": _EVIDENCE,
            }
        ),
        "origin": _obj(
            {
                "kind": {"enum": ["district", "saved_home", "saved_work", "current_location", "unresolved", "unspecified"]},
                "districtId": _nullable({"type": "string"}),
                "placeText": _nullable({"type": "string"}),
                "evidence": _EVIDENCE,
            }
        ),
        "maxDrive": _obj(
            {"value": _nullable({"type": "number"}), "unit": _nullable({"enum": ["minute", "hour"]}), "evidence": _EVIDENCE}
        ),
        "party": _obj(
            {
                "total": _EV_INT,
                "adults": _EV_INT,
                "children": _EV_INT,
                "pets": _obj(
                    {
                        "present": {"type": "boolean"},
                        "count": _nullable({"type": "integer"}),
                        "size": _nullable({"enum": ["small", "medium", "large"]}),
                        "evidence": _EVIDENCE,
                    }
                ),
            }
        ),
        "budget": _obj(
            {
                "perPersonMaxTl": _nullable({"type": "integer"}),
                "totalMaxTl": _nullable({"type": "integer"}),
                "mode": _nullable({"enum": ["strict", "flexible"]}),
                "evidence": _EVIDENCE,
            }
        ),
        "stay": _obj(
            {
                "type": _nullable({"enum": ["day_trip", "overnight"]}),
                "nights": _nullable({"type": "integer"}),
                "accommodationTypes": {"type": "array", "items": {"enum": list(ACCOMMODATION)}},
                "evidence": _EVIDENCE,
            }
        ),
        "vibeTags": {
            "type": "array",
            "items": _obj({"tag": {"enum": list(TAGS)}, "required": {"type": "boolean"}, "evidence": {"type": "string"}}),
        },
        "regionIds": {"type": "array", "items": {"type": "string"}},
        "ambiguities": {"type": "array", "items": {"enum": list(AMBIGUITIES)}},
        "notUnderstood": {
            "type": "array",
            "items": _obj({"text": {"type": "string"}, "reason": {"enum": list(NOT_UNDERSTOOD)}}),
        },
        "outOfScope": {"type": "boolean"},
    }
)


def schema_digest() -> str:
    return hashlib.sha256(json.dumps(AI_PARSE_RESULT_SCHEMA, sort_keys=True).encode()).hexdigest()
