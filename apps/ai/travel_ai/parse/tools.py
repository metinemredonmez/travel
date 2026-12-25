"""Salt okunur araçlar (42 §4; PRD AI-01 AC5; AI-01 kartı).

- Araçlar yalnız anonim ziyaretçinin de görebileceği referans verisini döndürür: kullanıcı, plan ya da grup verisi
  yok; kullanıcının kimliği araca geçmez. Ağ, veritabanı ya da dosya erişimi yok; her şey imzalı referans
  paketinden ve isteğin `now` değerinden.
- Liste ve sıra sabit (önbellek ve `toolsetVersion` için deterministik). Bilinmeyen araç, şemaya uymayan argüman ya da
  sınırı aşan çağrı yürütülmez; modele `{"error":"tool_rejected"}` döner (çağıran `ai.tool.rejected` yazar).
- Tatiller paketten (RAD-13): `get_calendar_context` bitmemiş ve 60 gün içinde başlayan tatilleri verir; tarihi api
  yeniden hesaplar. H3 hücresi pakette yok; ilçe kimliği yeterli (hücreyi api çözer).
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import date, timedelta
from typing import Any

from ..masking import fold
from ..reference import Holiday, Snapshot

MAX_QUERY = 60
MAX_HINT = 40
MAX_TERMS = 8
MAX_TERM = 40
MAX_CANDIDATES = 5
HOLIDAY_LEAD_DAYS = 60

TOOLS: list[dict[str, Any]] = [
    {
        "name": "resolve_district",
        "description": "Türkiye'deki bir ilçe ya da semt adını aday ilçelere çevirir. Yalnız ad alır.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "İlçe ya da semt adı, en çok 60 karakter"},
                "provinceHint": {"anyOf": [{"type": "string"}, {"type": "null"}], "description": "İl adı, en çok 40 karakter"},
            },
            "required": ["query", "provinceHint"],
            "additionalProperties": False,
        },
    },
    {
        "name": "match_vibe_terms",
        "description": "Kullanıcının his kelimelerini sabit etiket sözlüğüne eşler. Sözlükte olmayan etiket döndürmez.",
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "terms": {"type": "array", "items": {"type": "string"}, "description": "1 ile 8 arası terim, her biri en çok 40 karakter"}
            },
            "required": ["terms"],
            "additionalProperties": False,
        },
    },
    {
        "name": "list_regions",
        "description": "Pilot bölgeleri listeler.",
        "strict": True,
        "input_schema": {"type": "object", "properties": {}, "required": [], "additionalProperties": False},
    },
    {
        "name": "get_calendar_context",
        "description": "Bugünün tarihi, hafta sonları ve 60 gün içindeki resmî tatiller.",
        "strict": True,
        "input_schema": {"type": "object", "properties": {}, "required": [], "additionalProperties": False},
    },
]
TOOL_NAMES = tuple(t["name"] for t in TOOLS)
_WORD = re.compile(r"[a-zçğıöşüâîû]+")


def toolset_digest() -> str:
    return hashlib.sha256(json.dumps(TOOLS, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


class ToolRejected(Exception):
    pass


def _ascii_fold(text: str) -> str:
    return fold(text).translate(str.maketrans("çğıöşüâîû", "cgiosuaiu"))


def _strip_suffix(word: str) -> str:
    """"Kadıköy'den" → "kadıköy"."""
    return re.split(r"['’]", word, maxsplit=1)[0]


def resolve_district(snapshot: Snapshot, query: str, province_hint: str | None) -> list[dict[str, str]]:
    q = _strip_suffix(fold(query).strip())
    hint = fold(province_hint or "").strip()
    out: list[tuple[int, dict[str, str]]] = []
    for d in snapshot.districts:
        name = fold(d.district)
        if hint and fold(d.province) != hint:
            continue
        if name == q:
            rank, match = 0, "exact"
        elif _ascii_fold(name) == _ascii_fold(q):
            rank, match = 1, "folded"
        elif len(q) >= 3 and _ascii_fold(name).startswith(_ascii_fold(q)):
            rank, match = 2, "prefix"
        else:
            continue
        out.append((rank, {"districtId": d.id, "name": d.district, "province": d.province, "matchType": match}))
    out.sort(key=lambda x: (x[0], x[1]["name"], x[1]["districtId"]))
    return [c for _, c in out[:MAX_CANDIDATES]]


def candidate_districts(snapshot: Snapshot, masked: str) -> list[dict[str, str]]:
    """Ön çözümleme (42 §4 ilke 6): metindeki sözcüklerden aday ilçeler; çoğu istekte araç turu gerekmez."""
    words = {_strip_suffix(w) for w in re.findall(r"[^\s,.;:!?()]+", fold(masked))}
    names = {fold(d.district): d for d in snapshot.districts}
    found: dict[str, dict[str, str]] = {}
    for w in sorted(words):
        d = names.get(w)
        if d is not None:
            found[d.id] = {"districtId": d.id, "name": d.district, "province": d.province}
    return list(found.values())[:MAX_CANDIDATES]


def match_vibe_terms(snapshot: Snapshot, terms: list[str]) -> dict[str, Any]:
    labels = [(t.code, fold(t.labelTr)) for t in snapshot.tags]
    matches: list[dict[str, Any]] = []
    unmatched: list[str] = []
    for term in terms:
        ft = fold(term).strip()
        tags = [{"tag": code, "matchType": "label"} for code, label in labels if label == ft]
        if not tags:
            tags = [
                {"tag": code, "matchType": "partial"}
                for code, label in labels
                if len(ft) >= 3 and (label in ft or ft in label)
            ][:3]
        if tags:
            matches.append({"term": term, "tags": tags[:3]})
        else:
            unmatched.append(term)
    return {"matches": matches, "unmatched": unmatched}


def upcoming_holidays(snapshot: Snapshot, today: date) -> list[Holiday]:
    """Aranabilir tatiller: bitmemiş ve 60 gün içinde başlayan, başlangıca göre."""
    limit = today + timedelta(days=HOLIDAY_LEAD_DAYS)
    return sorted((h for h in snapshot.holidays if h.endDate >= today and h.startDate <= limit), key=lambda h: (h.startDate, h.id))


def calendar_context(snapshot: Snapshot, today: date) -> dict[str, Any]:
    # Pazar günü "bu hafta sonu" dünkü Cumartesi'den başlar (api'deki preset kuralıyla aynı).
    weekday = today.isoweekday()
    saturday = today + timedelta(days=-1 if weekday == 7 else 6 - weekday)
    return {
        "today": today.isoformat(),
        "weekday": weekday,
        "thisWeekend": {"start": saturday.isoformat(), "end": (saturday + timedelta(days=1)).isoformat()},
        "nextWeekend": {"start": (saturday + timedelta(days=7)).isoformat(), "end": (saturday + timedelta(days=8)).isoformat()},
        "holidays": [
            {"holidayId": h.id, "name": h.name, "start": h.startDate.isoformat(), "end": h.endDate.isoformat()}
            for h in upcoming_holidays(snapshot, today)
        ],
        "timezone": "Europe/Istanbul",
    }


def execute(snapshot: Snapshot, today: date, name: str, arguments: Any) -> Any:
    """Tek araç çağrısı. Argüman şemaya uymazsa ToolRejected."""
    if not isinstance(arguments, dict):
        raise ToolRejected(name)
    if name == "resolve_district":
        query, hint = arguments.get("query"), arguments.get("provinceHint")
        if set(arguments) != {"query", "provinceHint"} or not isinstance(query, str) or not 0 < len(query) <= MAX_QUERY:
            raise ToolRejected(name)
        if hint is not None and (not isinstance(hint, str) or len(hint) > MAX_HINT):
            raise ToolRejected(name)
        return {"candidates": resolve_district(snapshot, query, hint)}
    if name == "match_vibe_terms":
        terms = arguments.get("terms")
        if set(arguments) != {"terms"} or not isinstance(terms, list) or not 1 <= len(terms) <= MAX_TERMS:
            raise ToolRejected(name)
        if not all(isinstance(t, str) and 0 < len(t) <= MAX_TERM for t in terms):
            raise ToolRejected(name)
        return match_vibe_terms(snapshot, terms)
    if name == "list_regions":
        if arguments:
            raise ToolRejected(name)
        return {"regions": [{"regionId": r.id, "name": r.name} for r in snapshot.regions]}
    if name == "get_calendar_context":
        if arguments:
            raise ToolRejected(name)
        return calendar_context(snapshot, today)
    raise ToolRejected(name)
