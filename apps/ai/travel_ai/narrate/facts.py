"""Anlatım olguları (`NarrationFacts`; 42 §6 "Veri sözleşmesi", PRD AI-02 AC1).

api, `PlanSuggestion`'dan beyaz listeyle bu nesneyi kurar. Model yalnız bunu görür: sınıf, etiket kodu ve yer tutucu
kimliği. Sayı, tesis adı, bölge adı, açıklama, koordinat, iletişim, kullanıcı ya da plan verisi hiç gelmez; değerler
api'de kalır ve yer tutucular orada doldurulur. Bilinmeyen alan, yanlış tür ya da kapalı listenin dışındaki değer
isteği reddeder (422).
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

FACT_KEYS = (
    "driveMinutes",
    "tempMax",
    "tempMin",
    "rainChance",
    "pricePerPersonRange",
    "totalRange",
    "nights",
    "headcount",
    "license",
)
NAME_KEYS = ("name", "region")
WARNING_KEYS = (
    "storm",
    "heavy_rain",
    "strong_wind",
    "weather_low_confidence",
    "price_stale",
    "drive_time_approximate",
    "pet_policy_unverified",
)
# Anlatımda mutlaka anılması gereken uyarılar (V7, `MISSING_REQUIRED_WARNING`).
REQUIRED_WARNINGS = frozenset({"storm", "heavy_rain", "strong_wind"})
WEATHER_CLASSES = ("sunny", "cloudy", "rain_risk", "storm", "unknown")

Code = Annotated[str, StringConstraints(pattern=r"^[a-z_]{2,40}$")]
FactKey = Literal[
    "driveMinutes",
    "tempMax",
    "tempMin",
    "rainChance",
    "pricePerPersonRange",
    "totalRange",
    "nights",
    "headcount",
    "license",
]
NameKey = Literal["name", "region"]
WarningKey = Literal[
    "storm",
    "heavy_rain",
    "strong_wind",
    "weather_low_confidence",
    "price_stale",
    "drive_time_approximate",
    "pet_policy_unverified",
]


class NarrationFacts(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    category: Literal["accommodation", "activity"]
    subtype: Code | None
    dayTrip: bool
    tags: Annotated[list[Code], Field(max_length=12)]
    weather: Literal["sunny", "cloudy", "rain_risk", "storm", "unknown"]
    lowConfidence: bool
    activities: Annotated[list[Code], Field(max_length=3)]
    food: Annotated[list[Code], Field(max_length=3)]
    facts: Annotated[list[FactKey], Field(max_length=len(FACT_KEYS))]
    names: Annotated[list[NameKey], Field(max_length=len(NAME_KEYS))]
    warnings: Annotated[list[WarningKey], Field(max_length=len(WARNING_KEYS))]

    @field_validator("tags", "activities", "food", "facts", "names", "warnings")
    @classmethod
    def _unique(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("duplicate")
        return value
