"""Ayrıştırma testleri için ortak referans paketi ve ara şema kurucusu (ağ ve model yok)."""

from __future__ import annotations

import copy
import json
from typing import Any

from travel_ai.masking import Masker
from travel_ai.reference import Snapshot

from .conftest import snapshot_payload

KADIKOY = "01938a30-0000-7000-8000-000000000011"
ATASEHIR = "01938a30-0000-7000-8000-000000000012"
KARTAL = "01938a30-0000-7000-8000-000000000001"
SAPANCA_DISTRICT = "01938a30-0000-7000-8000-000000000002"
REGION = "01938a30-0000-7000-8000-000000000003"
NEW_YEAR = "01938a30-0000-7000-8000-000000000021"
RAMAZAN = "01938a30-0000-7000-8000-000000000022"
CHILDREN_DAY = "01938a30-0000-7000-8000-000000000023"
KURBAN = "01938a30-0000-7000-8000-000000000024"
HOLIDAYS = [
    {"id": KURBAN, "name": "Kurban Bayramı", "kind": "religious", "startDate": "2027-05-16", "endDate": "2027-05-19"},
    {"id": NEW_YEAR, "name": "Yılbaşı", "kind": "national", "startDate": "2027-01-01", "endDate": "2027-01-01"},
    {"id": RAMAZAN, "name": "Ramazan Bayramı", "kind": "religious", "startDate": "2027-03-09", "endDate": "2027-03-11"},
    {"id": CHILDREN_DAY, "name": "Ulusal Egemenlik ve Çocuk Bayramı", "kind": "national", "startDate": "2027-04-23",
     "endDate": "2027-04-23"},
]
TAGS = [
    {"code": "lakeside", "group": "nature", "labelTr": "Göl kenarı"},
    {"code": "forest", "group": "nature", "labelTr": "Orman"},
    {"code": "quiet", "group": "atmosphere", "labelTr": "Sakin"},
    {"code": "pet_friendly", "group": "accommodation", "labelTr": "Evcil hayvan kabul"},
    {"code": "fireplace", "group": "accommodation", "labelTr": "Şömine"},
]


def parse_payload() -> dict[str, Any]:
    base = snapshot_payload()
    return snapshot_payload(
        schema=2,
        holidays=HOLIDAYS,
        tags=TAGS,
        districts=[
            *base["districts"],
            {"id": KADIKOY, "province": "İstanbul", "district": "Kadıköy"},
            {"id": ATASEHIR, "province": "İstanbul", "district": "Ataşehir"},
        ],
    )


def parse_snapshot() -> Snapshot:
    return Snapshot.model_validate_json(json.dumps(parse_payload()))


def masker(snap: Snapshot) -> Masker:
    places = {d.district for d in snap.districts} | {d.province for d in snap.districts} | {r.name for r in snap.regions}
    return Masker(snap.masking, places)


EMPTY: dict[str, Any] = {
    "timeWindow": {"kind": "unspecified", "preset": None, "holidayId": None, "startDate": None, "endDate": None,
                   "startTime": None, "endTime": None, "evidence": None},
    "origin": {"kind": "unspecified", "districtId": None, "placeText": None, "evidence": None},
    "maxDrive": {"value": None, "unit": None, "evidence": None},
    "party": {"total": {"value": None, "evidence": None}, "adults": {"value": None, "evidence": None},
              "children": {"value": None, "evidence": None},
              "pets": {"present": False, "count": None, "size": None, "evidence": None}},
    "budget": {"perPersonMaxTl": None, "totalMaxTl": None, "mode": None, "evidence": None},
    "stay": {"type": None, "nights": None, "accommodationTypes": [], "evidence": None},
    "vibeTags": [], "regionIds": [], "ambiguities": [], "notUnderstood": [], "outOfScope": False,
}


def result(**over: Any) -> dict[str, Any]:
    """Boş ara şema; üst düzey alanlar `over` ile değişir (iç içe alan tümüyle verilir)."""
    out = copy.deepcopy(EMPTY)
    out.update(copy.deepcopy(over))
    return out


EXAMPLE_TEXT = "Kadıköy'den 2 saat, 6 kişi, kişi başı 3.000 TL, göl kenarı, köpek de geliyor"
EXAMPLE = result(
    origin={"kind": "district", "districtId": KADIKOY, "placeText": "Kadıköy", "evidence": "Kadıköy'den"},
    maxDrive={"value": 2, "unit": "hour", "evidence": "2 saat"},
    party={"total": {"value": 6, "evidence": "6 kişi"}, "adults": {"value": None, "evidence": None},
           "children": {"value": None, "evidence": None},
           "pets": {"present": True, "count": 1, "size": None, "evidence": "köpek de geliyor"}},
    budget={"perPersonMaxTl": 3000, "totalMaxTl": None, "mode": None, "evidence": "kişi başı 3.000 TL"},
    vibeTags=[{"tag": "lakeside", "required": False, "evidence": "göl kenarı"},
              {"tag": "pet_friendly", "required": True, "evidence": "köpek de geliyor"}],
)
