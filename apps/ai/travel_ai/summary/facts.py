"""Grup kararı özetinin olgu sözleşmesi (PRD AI-04 AC1; 42 §3 UC-3).

LLM'e yalnız sayı ve kısa kimlik gider: plandaki kişi sayısı ve öndeki seçeneklerin oy toplamları. Tarih, aday
adı, üye adı, yorum ve not yoktur; tarih ve aday adını api yer tutucudan doldurur. Yalnız öndeki seçenekler gönderilir:
model geride kalan bir seçeneği anamaz, öndeki seçeneği "geride" diye de yazamaz (yasak sözcük).
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Count = Annotated[int, Field(ge=0, le=500)]
MAX_LEADERS = 3


class DateOption(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    id: Literal["d1", "d2", "d3"]
    yes: Count
    maybe: Count
    no: Count


class PlanOption(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    id: Literal["c1", "c2", "c3"]
    points: Annotated[int, Field(ge=0, le=1500)]
    firstChoices: Count


class DatePoll(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    status: Literal["open", "closed"]
    leaders: Annotated[list[DateOption], Field(min_length=1, max_length=MAX_LEADERS)]


class PlanPoll(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    status: Literal["open", "closed"]
    leaders: Annotated[list[PlanOption], Field(min_length=1, max_length=MAX_LEADERS)]


class SummaryFacts(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    members: Annotated[int, Field(ge=1, le=500)]
    date: DatePoll | None
    plan: PlanPoll | None

    @model_validator(mode="after")
    def _consistent(self) -> SummaryFacts:
        if self.date is None and self.plan is None:
            raise ValueError("oylama yok")
        for poll in (self.date, self.plan):
            if poll is None:
                continue
            ids = [o.id for o in poll.leaders]
            if ids != sorted(set(ids)):
                raise ValueError("tutarsız olgu")
        for d in self.date.leaders if self.date is not None else []:
            if d.yes + d.maybe + d.no > self.members:
                raise ValueError("tutarsız olgu")
        return self

    def numbers(self) -> dict[str, int]:
        """`{{N:…}}` anahtarları ve değerleri."""
        out = {"members": self.members}
        if self.date is not None:
            for d in self.date.leaders:
                out |= {f"{d.id}.yes": d.yes, f"{d.id}.maybe": d.maybe, f"{d.id}.no": d.no}
        if self.plan is not None:
            for c in self.plan.leaders:
                out |= {f"{c.id}.points": c.points, f"{c.id}.firstChoices": c.firstChoices}
        return out

    def dates(self) -> list[str]:
        return [d.id for d in self.date.leaders] if self.date is not None else []

    def candidates(self) -> list[str]:
        return [c.id for c in self.plan.leaders] if self.plan is not None else []
