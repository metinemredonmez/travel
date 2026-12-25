"""Kanıt kuralları E1–E7 (42 §5). Kural bozulursa yalnız o alan atılır; alan boşalır ve api varsayılanı uygular.

- E1: her dolu alanın `evidence` değeri, maskelenmiş kullanıcı metninin birebir alt dizesi (Türkçe küçük harf ve
  boşluk normalleştirmesinden sonra), en çok 80 karakter.
- E2: sınıf A alanlar (bütçe, sürüş süresi, gece, açık tarih, kişi sayısı) kanıttaki sayı ifadesiyle aynı olmalı.
- E4: çıkarım ("eşimle" → 2 kişi) yalnız sabit kalıplardan; çipte "çıkarım" diye işaretlenir.
- E5: `required: true` yalnız güç belirteci ("mutlaka", "şart" …) ya da evcil hayvan beyanıyla.
- E6: ilçe, bölge ve etiket referans paketinde olmalı; ilçe ve bölge adı metinde geçmeli (model başka bir kimlik
  yazamaz). Tatil de pakette ve 60 gün içinde olmalı; adı, tarihi ya da (dinî bayramda) "bayram" kanıtta geçmeli.
- E7: `outOfScope` ise hiçbir alan kullanılmaz.
Model çıktısı güvenilmeyen veridir (AI-01): burada geçen her değer api'de bir kez daha şema ve iş kurallarından geçer.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from ..masking import fold
from ..reference import Snapshot
from .numbers import date_mentions, date_supported, hour_supported, parse_amount, parse_count, parse_minutes
from .schema import AiParseResult
from .tools import upcoming_holidays

MAX_EVIDENCE = 80
MAX_TEXT = 200
MAX_TAGS = 8
MAX_REGIONS = 3
LEAD_DAYS = 60
_STRONG = ("mutlaka", "şart", "olmazsa olmaz", "kesin", "illa", "muhakkak")
_STRICT_BUDGET = ("en fazla", "en çok", "maksimum", "max", "geçmesin", "aşmasın", "kesin", "üstüne çıkmasın")
_FLEXIBLE_BUDGET = ("civarı", "civarında", "esnek", "yaklaşık", "aşağı yukarı", "gibi")
_INFERENCE = {
    "eşimle": 2, "sevgilimle": 2, "karımla": 2, "kocamla": 2, "nişanlımla": 2, "ikimiz": 2,
    "üçümüz": 3, "dördümüz": 4, "beşimiz": 5, "tek başıma": 1, "yalnız başıma": 1,
}
_PET_SIZE = {"small": ("küçük", "minik", "ufak"), "medium": ("orta",), "large": ("büyük", "iri")}
_ACCOMMODATION = {
    "bungalow": ("bungalov", "bungalow"),
    "campsite": ("kamp alanı", "kamp yeri", "çadır"),
    "glamping": ("glamping",),
    "hotel": ("otel",),
    "guesthouse": ("pansiyon", "misafirhane"),
    "tiny_house": ("tiny", "küçük ev"),
}
# Birçok tatil adında geçen, tek başına tatili belirtmeyen sözcükler.
_HOLIDAY_GENERIC = ("bayram", "günü", "milli", "millî", "birlik", "çocuk", "spor")
_SPACE = re.compile(r"\s+")


def _norm(text: str) -> str:
    return _SPACE.sub(" ", fold(text).replace("’", "'")).strip()


def _has_word_prefix(haystack: str, word: str) -> bool:
    return re.search(rf"(?<![a-zçğıöşüâîû0-9]){re.escape(word)}", haystack) is not None


_ASCII = str.maketrans("çğıöşüâîû", "cgiosuaiu")


def _mentions(haystack: str, name: str) -> bool:
    """Ad (küçük harfe çevrilmiş) metinde bir sözcüğün başında geçiyor mu; Türkçe harfsiz yazım da sayılır
    ("kadikoyden" → Kadıköy; AI-E, EV-P1 typo_ascii). Ad yine metinde geçmek zorundadır (E6)."""
    return _has_word_prefix(haystack, name) or _has_word_prefix(haystack.translate(_ASCII), name.translate(_ASCII))


@dataclass
class Sanitized:
    result: AiParseResult
    dropped: list[str] = field(default_factory=list)
    inferred: list[str] = field(default_factory=list)


class _Checker:
    def __init__(self, masked: str, snapshot: Snapshot, today: date) -> None:
        self.text = _norm(masked)
        self.snapshot = snapshot
        self.today = today
        self.dropped: list[str] = []
        self.inferred: list[str] = []

    def quoted(self, evidence: str | None) -> bool:
        """E1."""
        if evidence is None:
            return False
        ev = _norm(evidence)
        return 0 < len(evidence) <= MAX_EVIDENCE and len(ev) > 0 and ev in self.text

    def contained(self, text: str) -> bool:
        """Serbest metin alanı (`notUnderstood.text`, ≤ 200): tamamı maskelenmiş metnin alt dizesi olmalı."""
        t = _norm(text)
        return 0 < len(text) <= MAX_TEXT and len(t) > 0 and t in self.text

    def drop(self, name: str) -> None:
        self.dropped.append(name)

    def time_window(self, tw: dict[str, Any]) -> dict[str, Any]:
        empty = {k: None for k in tw} | {"kind": "unspecified"}
        kind = tw["kind"]
        if kind == "unspecified":
            return empty
        ev = tw["evidence"]
        if not self.quoted(ev):
            self.drop("timeWindow")
            return empty
        if kind == "preset":
            if tw["preset"] is None or "hafta" not in _norm(ev):
                self.drop("timeWindow")
                return empty
            return empty | {"kind": "preset", "preset": tw["preset"], "evidence": ev}
        if kind == "holiday":
            if not self.holiday_supported(tw["holidayId"], _norm(ev)):
                self.drop("timeWindow")
                return empty
            return empty | {"kind": "holiday", "holidayId": tw["holidayId"], "evidence": ev}
        try:
            start = date.fromisoformat(tw["startDate"] or "")
            end = date.fromisoformat(tw["endDate"] or tw["startDate"] or "")
        except ValueError:
            self.drop("timeWindow")
            return empty
        in_range = self.today <= start <= end <= self.today + timedelta(days=LEAD_DAYS)
        if not in_range or not date_supported(ev, start) or (end != start and not date_supported(ev, end)):
            self.drop("timeWindow")
            return empty
        times: dict[str, str | None] = {"startTime": None, "endTime": None}
        for key in ("startTime", "endTime"):
            value = tw[key]
            if value is None:
                continue
            m = re.fullmatch(r"([01]\d|2[0-3]):([0-5]\d)", value)
            if m is None or not hour_supported(ev, int(m.group(1))):
                self.drop(f"timeWindow.{key}")
                continue
            times[key] = value
        return empty | {"kind": "dates", "startDate": start.isoformat(), "endDate": end.isoformat(), **times, "evidence": ev}

    def holiday_supported(self, holiday_id: str | None, nev: str) -> bool:
        """E6: tatil pakette ve aranabilir; kanıt adını, tarihini ya da tek anlamlı "bayram" sözcüğünü taşıyor."""
        upcoming = upcoming_holidays(self.snapshot, self.today)
        holiday = next((h for h in upcoming if h.id == holiday_id), None)
        if holiday is None:
            return False
        words = [w for w in re.split(r"[\s',–-]+", _norm(holiday.name)) if len(w) >= 4 and not w.startswith(_HOLIDAY_GENERIC)]
        pairs, _ = date_mentions(nev, holiday.startDate.year)
        if any(_mentions(nev, w) for w in words) or (holiday.startDate.day, holiday.startDate.month) in pairs:
            return True
        feasts = [h for h in upcoming if "bayram" in _norm(h.name)]
        return _mentions(nev, "bayram") and (holiday.kind == "religious" or feasts == [holiday])

    def origin(self, o: dict[str, Any]) -> dict[str, Any]:
        empty = {"kind": "unspecified", "districtId": None, "placeText": None, "evidence": None}
        kind = o["kind"]
        if kind == "unspecified":
            return empty
        ev = o["evidence"]
        if not self.quoted(ev):
            self.drop("origin")
            return empty
        place = (o["placeText"] or "")[:MAX_TEXT] or None
        nev = _norm(ev)
        if kind == "district":
            district = next((d for d in self.snapshot.districts if d.id == o["districtId"]), None)
            if district is None or not _mentions(nev, _norm(district.district).split(" ")[0]):
                self.drop("origin.districtId")
                return {"kind": "unresolved", "districtId": None, "placeText": place, "evidence": ev}
            return {"kind": "district", "districtId": district.id, "placeText": None, "evidence": ev}
        if kind == "saved_home" and not re.search(r"(?<![a-zçğıöşü])ev", nev):
            self.drop("origin")
            return empty
        if kind == "saved_work" and not re.search(r"(?<![a-zçğıöşü])(iş|ofis)", nev):
            self.drop("origin")
            return empty
        return {"kind": kind, "districtId": None, "placeText": place if kind == "unresolved" else None, "evidence": ev}

    def max_drive(self, md: dict[str, Any]) -> dict[str, Any]:
        empty = {"value": None, "unit": None, "evidence": None}
        if md["value"] is None:
            return empty
        minutes = md["value"] * 60 if md["unit"] == "hour" else md["value"]
        if md["unit"] is None or not self.quoted(md["evidence"]) or parse_minutes(md["evidence"]) != minutes:
            self.drop("maxDrive")
            return empty
        return md

    def count(self, name: str, ev_int: dict[str, Any], allow_inference: bool = False) -> dict[str, Any]:
        empty = {"value": None, "evidence": None}
        value = ev_int["value"]
        if value is None:
            return empty
        ev = ev_int["evidence"]
        if not self.quoted(ev):
            self.drop(name)
            return empty
        if parse_count(ev) == value:
            return {"value": value, "evidence": ev}
        if allow_inference:
            nev = _norm(ev)
            inferred = {n for phrase, n in _INFERENCE.items() if phrase in nev}
            if inferred == {value}:
                self.inferred.append(name)
                return {"value": value, "evidence": ev}
        self.drop(name)
        return empty

    def pets(self, p: dict[str, Any]) -> dict[str, Any]:
        empty = {"present": False, "count": None, "size": None, "evidence": None}
        if not p["present"]:
            return empty
        ev = p["evidence"]
        if not self.quoted(ev):
            self.drop("party.pets")
            return empty
        nev = _norm(ev)
        count = p["count"]
        stated = parse_count(ev)
        if count is not None and count != (stated if stated is not None else 1):
            self.drop("party.pets.count")
            count = None
        size = p["size"]
        if size is not None and not any(w in nev for w in _PET_SIZE[size]):
            self.drop("party.pets.size")
            size = None
        return {"present": True, "count": count, "size": size, "evidence": ev}

    def budget(self, b: dict[str, Any]) -> dict[str, Any]:
        empty = {"perPersonMaxTl": None, "totalMaxTl": None, "mode": None, "evidence": None}
        per, total = b["perPersonMaxTl"], b["totalMaxTl"]
        if per is None and total is None:
            return empty
        ev = b["evidence"]
        if not self.quoted(ev) or (per is not None and total is not None) or parse_amount(ev) != (per if per is not None else total):
            self.drop("budget")
            return empty
        mode = b["mode"]
        nev = _norm(ev)
        if mode == "strict" and not any(w in nev for w in _STRICT_BUDGET):
            mode = None
        if mode == "flexible" and not any(w in nev for w in _FLEXIBLE_BUDGET):
            mode = None
        return {"perPersonMaxTl": per, "totalMaxTl": total, "mode": mode, "evidence": ev}

    def stay(self, s: dict[str, Any]) -> dict[str, Any]:
        empty = {"type": None, "nights": None, "accommodationTypes": [], "evidence": None}
        types = [t for t in dict.fromkeys(s["accommodationTypes"]) if any(w in self.text for w in _ACCOMMODATION[t])]
        if len(types) != len(set(s["accommodationTypes"])):
            self.drop("stay.accommodationTypes")
        if s["type"] is None:
            return empty | {"accommodationTypes": types}
        ev = s["evidence"]
        if not self.quoted(ev):
            self.drop("stay")
            return empty | {"accommodationTypes": types}
        if s["type"] == "day_trip":
            return {"type": "day_trip", "nights": None, "accommodationTypes": [], "evidence": ev}
        nights = s["nights"]
        if nights is not None and parse_count(ev) != nights:
            self.drop("stay.nights")
            nights = None
        return {"type": "overnight", "nights": nights, "accommodationTypes": types, "evidence": ev}

    def vibe(self, tags: list[dict[str, Any]], pets_present: bool) -> list[dict[str, Any]]:
        known = {t.code for t in self.snapshot.tags}
        out: dict[str, dict[str, Any]] = {}
        for i, t in enumerate(tags):
            if t["tag"] not in known or not self.quoted(t["evidence"]):
                self.drop(f"vibeTags[{i}]")
                continue
            nev = _norm(t["evidence"])
            strong = any(w in nev for w in _STRONG) or (t["tag"] == "pet_friendly" and pets_present)
            entry = {"tag": t["tag"], "required": bool(t["required"] and strong), "evidence": t["evidence"]}
            if t["tag"] in out:
                out[t["tag"]]["required"] = out[t["tag"]]["required"] or entry["required"]
            elif len(out) < MAX_TAGS:
                out[t["tag"]] = entry
        return list(out.values())

    def regions(self, ids: list[str]) -> list[str]:
        by_id = {r.id: r for r in self.snapshot.regions}
        out: list[str] = []
        for rid in dict.fromkeys(ids):
            region = by_id.get(rid)
            words = [w for w in re.split(r"[\s–-]+", _norm(region.name)) if len(w) >= 3] if region else []
            if region is None or not any(_mentions(self.text, w) for w in words):
                self.drop("regionIds")
                continue
            if len(out) < MAX_REGIONS:
                out.append(rid)
        return out

    def not_understood(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out = []
        for item in items:
            # Model kendi cümlesini yazamaz: metin kullanıcının (maskelenmiş) metninden birebir değilse boş döner.
            text = item["text"]
            if item["reason"] == "special_category_masked" or not self.contained(text):
                text = ""
            out.append({"text": text, "reason": item["reason"]})
        return out


def apply_evidence(result: AiParseResult, masked: str, snapshot: Snapshot, today: date) -> Sanitized:
    raw = result.model_dump()
    c = _Checker(masked, snapshot, today)
    if raw["outOfScope"]:
        clean = _empty() | {"outOfScope": True, "notUnderstood": c.not_understood(raw["notUnderstood"][:1])}
        return Sanitized(AiParseResult.model_validate(clean, strict=False), ["*"], [])
    pets = c.pets(raw["party"]["pets"])
    clean = {
        "timeWindow": c.time_window(raw["timeWindow"]),
        "origin": c.origin(raw["origin"]),
        "maxDrive": c.max_drive(raw["maxDrive"]),
        "party": {
            "total": c.count("party.total", raw["party"]["total"], allow_inference=True),
            "adults": c.count("party.adults", raw["party"]["adults"]),
            "children": c.count("party.children", raw["party"]["children"]),
            "pets": pets,
        },
        "budget": c.budget(raw["budget"]),
        "stay": c.stay(raw["stay"]),
        "vibeTags": c.vibe(raw["vibeTags"], pets["present"]),
        "regionIds": c.regions(raw["regionIds"]),
        "ambiguities": list(dict.fromkeys(raw["ambiguities"])),
        "notUnderstood": c.not_understood(raw["notUnderstood"]),
        "outOfScope": False,
    }
    return Sanitized(AiParseResult.model_validate(clean, strict=False), c.dropped, c.inferred)


def _empty() -> dict[str, Any]:
    return {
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
