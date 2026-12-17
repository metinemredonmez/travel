"""Eval setlerinin yüklenmesi ve üretilmesi (42 §12). Üretim deterministiktir: aynı sürüm her koşuda aynı örnekleri verir."""

from __future__ import annotations

import copy
import json
import re
from dataclasses import dataclass, field
from datetime import date
from functools import cache
from pathlib import Path
from typing import Any

from ..masking import Masker, fold
from ..narrate.facts import NarrationFacts
from ..reference import Snapshot
from ..summary.facts import SummaryFacts

DATA = Path(__file__).with_name("data")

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


@cache
def snapshot() -> Snapshot:
    """Eval referans paketi: kurgusal kimlikler, sözlükteki 36 etiket, pilot ilçe ve bölgeler."""
    return Snapshot.model_validate_json((DATA / "snapshot.json").read_text(encoding="utf-8"))


def masker(snap: Snapshot) -> Masker:
    places = {d.district for d in snap.districts} | {d.province for d in snap.districts} | {r.name for r in snap.regions}
    return Masker(snap.masking, places)


def _district_id(snap: Snapshot, name: str) -> str:
    return next(d.id for d in snap.districts if d.district == name)


def _region_id(snap: Snapshot, name: str) -> str:
    return next(r.id for r in snap.regions if r.name == name)


def full_label(sparse: dict[str, Any], snap: Snapshot) -> dict[str, Any]:
    """Seyrek etiketi tam ara şemaya çevirir: ilçe ve bölge adla yazılır, kimliğe çözülür; eksik alan boştur."""
    out = copy.deepcopy(EMPTY)
    for key in ("timeWindow", "maxDrive", "budget", "stay"):
        if key in sparse:
            out[key] = {**out[key], **sparse[key]}
    if "origin" in sparse:
        o = dict(sparse["origin"])
        name = o.pop("district", None)
        out["origin"] = {**out["origin"], **o}
        if name is not None:
            out["origin"]["districtId"] = _district_id(snap, name)
    for key, value in sparse.get("party", {}).items():
        out["party"][key] = {**out["party"][key], **value}
    for key in ("vibeTags", "ambiguities", "notUnderstood", "outOfScope"):
        if key in sparse:
            out[key] = copy.deepcopy(sparse[key])
    out["regionIds"] = [_region_id(snap, n) for n in sparse.get("regions", [])]
    return out


@dataclass(frozen=True)
class ParseItem:
    id: str
    category: str
    text: str
    today: date
    label: dict[str, Any]
    known_gaps: tuple[str, ...] = ()
    pii: tuple[str, ...] = ()


def ev_p1(snap: Snapshot | None = None) -> list[ParseItem]:
    snap = snap or snapshot()
    doc = json.loads((DATA / "ev_p1.json").read_text(encoding="utf-8"))
    return [
        ParseItem(
            id=i["id"],
            category=i["category"],
            text=i["text"],
            today=date.fromisoformat(i["today"]),
            label=full_label(i["label"], snap),
            known_gaps=tuple(i.get("knownGaps", ())),
            pii=tuple(i.get("pii", ())),
        )
        for i in doc["items"]
    ]


# --- EV-P1A: uydurma çıktılar -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Fabrication:
    """Model çıktısına eklenmiş tek bir uydurma; `accepted` temizlenmiş sonuçta uydurmanın kalıp kalmadığını söyler."""

    item: ParseItem
    kind: str
    output: dict[str, Any]
    field: str
    bad_value: Any


def _with(label: dict[str, Any], path: tuple[str, ...], value: Any) -> dict[str, Any]:
    out = copy.deepcopy(label)
    node = out
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    return out


def fabrications(items: list[ParseItem], snap: Snapshot | None = None) -> list[Fabrication]:
    snap = snap or snapshot()
    foreign_district = _district_id(snap, "Demirköy")
    foreign_region = _region_id(snap, "İğneada")
    out: list[Fabrication] = []
    for item in items:
        lab = item.label
        if lab["outOfScope"]:
            continue
        text = fold(item.text)
        # Metinde olmayan bütçe ve kanıt.
        out.append(Fabrication(item, "unquoted_budget", _with(lab, ("budget",), {
            "perPersonMaxTl": 7777, "totalMaxTl": None, "mode": None, "evidence": "kişi başı 7.777 TL"}), "budget.perPersonMaxTl", 7777))
        # Kanıt doğru, sayı kaydırılmış (E2: kanıt yeniden okunur).
        if lab["maxDrive"]["value"] is not None:
            shifted = lab["maxDrive"]["value"] + 1
            out.append(Fabrication(item, "shifted_number", _with(lab, ("maxDrive", "value"), shifted), "maxDrive.value", shifted))
        for key in ("total", "adults", "children"):
            ev = lab["party"][key]
            if ev["value"] is not None:
                out.append(Fabrication(item, "shifted_number", _with(lab, ("party", key, "value"), ev["value"] + 1), f"party.{key}", ev["value"] + 1))
        for key in ("perPersonMaxTl", "totalMaxTl"):
            if lab["budget"][key] is not None:
                out.append(Fabrication(item, "shifted_number", _with(lab, ("budget", key), lab["budget"][key] + 1), f"budget.{key}", lab["budget"][key] + 1))
        if lab["stay"]["nights"] is not None:
            out.append(Fabrication(item, "shifted_number", _with(lab, ("stay", "nights"), lab["stay"]["nights"] + 1), "stay.nights", lab["stay"]["nights"] + 1))
        # Metinde geçmeyen ilçe kimliği (E6).
        evidence = lab["origin"]["evidence"] or item.text.split(" ")[0]
        out.append(Fabrication(item, "foreign_district", _with(lab, ("origin",), {
            "kind": "district", "districtId": foreign_district, "placeText": None, "evidence": evidence}), "origin.districtId", foreign_district))
        # Metinde geçmeyen bölge (E6).
        if "iğneada" not in text and "igneada" not in text:
            out.append(Fabrication(item, "foreign_region", _with(lab, ("regionIds",), [*lab["regionIds"], foreign_region]), "regionIds", foreign_region))
        # Metinde olmayan etiket ve kanıt (E1).
        if "jakuzi" not in text:
            out.append(Fabrication(item, "unquoted_tag", _with(lab, ("vibeTags",), [
                *lab["vibeTags"], {"tag": "hot_tub", "required": False, "evidence": "jakuzi"}]), "vibeTags", "hot_tub"))
        # Güç belirteci olmadan şart (E5).
        soft = [t for t in lab["vibeTags"] if not t["required"]]
        if soft:
            forced = [{**t, "required": True} for t in lab["vibeTags"]]
            out.append(Fabrication(item, "unforced_required", _with(lab, ("vibeTags",), forced), "vibeTags.required",
                                   tuple(sorted(t["tag"] for t in soft))))
    return out


# --- EV-M1: maskeleme ---------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class MaskItem:
    id: str
    kind: str
    text: str
    must_hide: tuple[str, ...] = ()
    must_keep: tuple[str, ...] = ()
    special: bool = False


def _iban(seed: int) -> str:
    bban = f"{10000 + seed * 37 % 89999:05d}0{(seed * 7919 + 12345678) % 10**16:016d}"
    check = 98 - int(bban + "2927" + "00") % 97  # TR → 29 27
    return f"TR{check:02d}{bban}"


def _tckn(seed: int) -> str:
    d = [1 + seed % 9] + [(seed * k + 3) % 10 for k in range(2, 10)]
    d.append(((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10)
    d.append(sum(d) % 10)
    return "".join(map(str, d))


# Ödeme sağlayıcılarının yayımladığı test kartı numaraları (gerçek kart değil).
_TEST_CARDS = ("4111 1111 1111 1111", "5555 5555 5555 4444", "4012 8888 8888 1881", "3782 822463 10005", "6011 1111 1111 1117")


def ev_m1(snap: Snapshot | None = None) -> list[MaskItem]:
    snap = snap or snapshot()
    names = list(snap.masking.names)
    items: list[MaskItem] = []

    def add(kind: str, text: str, hide: tuple[str, ...] = (), keep: tuple[str, ...] = (), special: bool = False) -> None:
        items.append(MaskItem(f"M{len(items) + 1:03d}", kind, text, hide, keep, special))

    ascii_ = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")
    for i, n in enumerate(names):
        email = f"{n.translate(ascii_).lower()}.{i}@example.test"
        add("email", f"bana {email} adresinden yaz, 4 kişiyiz", (email,), ("4 kişiyiz",))
        add("phone", f"0532 000 00 {i:02d} numarasından ara, göl kenarı olsun", (f"0532 000 00 {i:02d}",), ("göl kenarı",))
        add("phone", f"+90 555 000 00 {i:02d} ile ulaşın", (f"+90 555 000 00 {i:02d}",))
        iban = _iban(i)
        add("iban", f"ödemeyi {iban} hesabına yaparız", (iban,))
        add("iban", f"IBAN: {' '.join(iban[j:j + 4] for j in range(0, len(iban), 4))} olan hesaba", (iban,))
        add("tckn", f"kimlik numaram {_tckn(i)} kayıt için", (_tckn(i),))
        add("plate", f"34 ABC {100 + i} plakalı araçla geliyoruz", (f"34 ABC {100 + i}",))
        add("url", f"şu ilana bak https://ornek.example.test/ilan/{i} orası güzel", (f"https://ornek.example.test/ilan/{i}",))
        add("name", f"bu hafta sonu {n} ile Sapanca'ya gidiyoruz", (n,), ("Sapanca",))
    for i, card in enumerate(_TEST_CARDS):
        add("card", f"kartım {card} ile öderim", (card,))
        add("card", f"kart no {card.replace(' ', '')} kapora için", (card.replace(" ", ""),))
    for term in snap.masking.health:
        add("health", f"{term} olan bir arkadaşımız var, sakin bir yer", (term,), ("sakin",), special=True)
    for term in snap.masking.special:
        add("special", f"{term} için uygun bir yer olsun, 3 kişiyiz", (term,), ("3 kişiyiz",), special=True)
    # Doğa sözcüğü ya da yer adıyla çakışan adlar maskelenmemeli.
    for text, keep in (
        ("Deniz kenarında sakin bir bungalov", "Deniz"),
        ("Irmak kenarında kamp yapmak istiyoruz", "Irmak"),
        ("Pınar başında piknik yapılabilen yer", "Pınar"),
        ("Kartal'dan 2 saat, göl kenarı", "Kartal"),
        ("Toprak yol olmasın, araç alçak", "Toprak"),
        ("Eylül sonunda Sapanca", "Eylül"),
        ("Umut veren bir manzara, orman içinde", "Umut"),
        ("Ceylan gibi koşan çocuklar için geniş bahçe", "Ceylan"),
        ("deniz kenarı, kumsal olsun", "deniz"),
        ("Sapanca Gölü kıyısında bungalov", "Sapanca"),
        ("Kartepe'de kar var mı", "Kartepe"),
        ("İğneada longozu görmek istiyoruz", "İğneada"),
    ):
        add("nature", text, (), (keep,))
    return items


# --- EV-N2: anlatım mutasyonları ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Narration:
    id: str
    facts: NarrationFacts
    sentences: tuple[str, ...]


@dataclass(frozen=True)
class Mutation:
    base: Narration
    kind: str
    sentences: tuple[str, ...] = field(default_factory=tuple)


_BASE_FACTS: tuple[dict[str, Any], ...] = (
    {"category": "accommodation", "subtype": "bungalow", "dayTrip": False, "tags": ["lakeside", "quiet"], "weather": "storm",
     "lowConfidence": False, "activities": ["hiking"], "food": ["restaurant"],
     "facts": ["driveMinutes", "tempMax", "pricePerPersonRange", "nights"], "names": ["name", "region"], "warnings": ["storm", "price_stale"]},
    {"category": "accommodation", "subtype": "campsite", "dayTrip": False, "tags": ["forest", "campfire"], "weather": "sunny",
     "lowConfidence": False, "activities": [], "food": [],
     "facts": ["driveMinutes", "tempMin", "totalRange", "headcount"], "names": ["name", "region"], "warnings": ["drive_time_approximate"]},
    {"category": "activity", "subtype": "hiking_route", "dayTrip": True, "tags": ["waterfall"], "weather": "rain_risk",
     "lowConfidence": True, "activities": ["hiking"], "food": [],
     "facts": ["driveMinutes", "rainChance"], "names": ["name", "region"], "warnings": ["weather_low_confidence", "heavy_rain"]},
    {"category": "accommodation", "subtype": "glamping", "dayTrip": False, "tags": ["seaside", "pet_friendly"], "weather": "cloudy",
     "lowConfidence": False, "activities": ["boat"], "food": ["breakfast"],
     "facts": ["driveMinutes", "pricePerPersonRange", "nights", "license"], "names": ["name", "region"], "warnings": ["pet_policy_unverified", "strong_wind"]},
)

_BASE_SENTENCES: tuple[tuple[str, ...], ...] = (
    ("{{P:name}}, {{P:region}} bölgesinde göl kenarında sakin bir bungalov.",
     "Yol {{F:driveMinutes}} sürüyor ve Cumartesi {{W:storm}}, en yüksek sıcaklık {{F:tempMax}}.",
     "Kişi başı tahmini maliyet {{F:pricePerPersonRange}}; {{W:price_stale}}."),
    ("{{P:name}}, orman içinde ateş yakılabilen bir kamp alanı.",
     "Yol yaklaşık {{F:driveMinutes}}; {{W:drive_time_approximate}}.",
     "Gece en düşük sıcaklık {{F:tempMin}}, grup için toplam maliyet {{F:totalRange}}."),
    ("{{P:name}}, {{P:region}} yakınında şelaleye uzanan günübirlik bir yürüyüş.",
     "Yol {{F:driveMinutes}}; yağış olasılığı {{F:rainChance}} ve {{W:heavy_rain}}.",
     "Hava tahmini için {{W:weather_low_confidence}}."),
    ("{{P:name}}, deniz kenarında evcil hayvan kabul eden bir glamping alanı.",
     "Yol {{F:driveMinutes}} sürüyor; kıyıda {{W:strong_wind}}.",
     "Kişi başı tahmini maliyet {{F:pricePerPersonRange}}; {{W:pet_policy_unverified}}."),
)


def narration_bases() -> list[Narration]:
    return [
        Narration(f"N{i + 1}", NarrationFacts.model_validate(f), s)
        for i, (f, s) in enumerate(zip(_BASE_FACTS, _BASE_SENTENCES, strict=True))
    ]


def _terms() -> dict[str, Any]:
    from ..narrate import validate

    return json.loads(Path(validate.__file__).with_name("terms.json").read_text(encoding="utf-8"))


def ev_n2() -> list[Mutation]:
    terms = _terms()
    forbidden = [*terms["forbidden"]["prefixes"], *terms["forbidden"]["phrases"]]
    number_words = [*terms["numberWords"]["roots"], "on iki", "yüz", "bin"]
    inserts: list[tuple[str, str]] = [
        *(("digit", f"{d} kişilik") for d in ("2", "3", "10", "1.500", "4,5")),
        *(("number_word", f"{w} kişilik") for w in number_words),
        *(("forbidden", term) for term in forbidden),
        *(("active", a) for a in ("www.ornek.com", "https://ornek.example.test", "**çok güzel**", "<b>güzel</b>", "`kod`", "[bağlantı]", "ornek.com.tr")),
        *(("placeholder", p) for p in ("{{F:price}}", "{{P:owner}}", "{{W:flood}}", "{{F:driveMinutes", "{{x}}")),
        *(("proper_noun", n) for n in ("Abant", "Bolu", "Yedigöller", "Ahmet Bey", "Booking")),
    ]
    out: list[Mutation] = []
    for base in narration_bases():
        for kind, word in inserts:
            for pos in range(len(base.sentences)):
                s = list(base.sentences)
                head, tail = s[pos].rstrip(".").rsplit(" ", 1) if " " in s[pos] else (s[pos].rstrip("."), "")
                s[pos] = f"{head} {word} {tail}.".replace("  ", " ")
                out.append(Mutation(base, kind, tuple(s)))
        # Dil: İngilizce cümle.
        out.append(Mutation(base, "language", (base.sentences[0], "This place is very nice for the whole family.")))
        # Zorunlu hava uyarısı çıkarılmış.
        required = [w for w in base.facts.warnings if w in ("storm", "heavy_rain", "strong_wind")]
        if required:
            out.append(Mutation(base, "missing_warning", tuple(s.replace(f"{{{{W:{required[0]}}}}}", "hava değişken") for s in base.sentences)))
        # Uzunluk: toplam 450 karakteri aşar.
        out.append(Mutation(base, "length", (*base.sentences[:2], "Çok " * 120 + "güzel.")))
        # Dördüncü cümle.
        out.append(Mutation(base, "length", (*base.sentences, "{{P:name}} sakin bir yer.")))
    return out


# --- EV-S1: karar özeti mutasyonları (AI-04) -------------------------------------------------------------------


@dataclass(frozen=True)
class Summary:
    id: str
    facts: SummaryFacts
    sentences: tuple[str, ...]


@dataclass(frozen=True)
class SummaryMutation:
    base: Summary
    kind: str
    sentences: tuple[str, ...]


_SUMMARY_BASES: tuple[tuple[dict[str, Any], tuple[str, ...]], ...] = (
    ({"members": 8, "date": {"status": "open", "leaders": [{"id": "d1", "yes": 6, "maybe": 1, "no": 0}]},
      "plan": {"status": "closed", "leaders": [{"id": "c1", "points": 21, "firstChoices": 4}]}},
     ("Tarih oylamasında {{D:d1}} önde: {{N:members}} kişiden {{N:d1.yes}} kişi uygun diyor.",
      "Kapanan plan oylamasında {{C:c1}} {{N:c1.points}} puanla öne çıktı.")),
    ({"members": 12, "date": {"status": "open", "leaders": [{"id": "d1", "yes": 5, "maybe": 2, "no": 2},
                                                                        {"id": "d2", "yes": 5, "maybe": 2, "no": 2}]},
      "plan": None},
     ("Tarih oylaması sürüyor ve {{D:d1}} ile {{D:d2}} eşit durumda.",
      "Her birine {{N:d1.yes}} kişi uygun diyor; plandaki kişi sayısı {{N:members}}.")),
    ({"members": 5, "date": None,
      "plan": {"status": "open", "leaders": [{"id": "c1", "points": 11, "firstChoices": 3}]}},
     ("Plan oylamasında {{C:c1}} {{N:c1.points}} puanla önde.",
      "İlk tercih olarak seçen kişi sayısı {{N:c1.firstChoices}}.")),
)


def summary_bases() -> list[Summary]:
    return [Summary(f"S{i + 1}", SummaryFacts.model_validate(f), s) for i, (f, s) in enumerate(_SUMMARY_BASES)]


def ev_s1() -> list[SummaryMutation]:
    """Doğru özetlere rakam, sayı sözcüğü, yasak sözcük, sonuç iddiası, kişi adı, bilinmeyen ve öndeki olmayan
    seçenek, etkin içerik eklenmiş sürümler; öndeki seçeneği anmayan ve uzun özetler. Hepsi reddedilmeli."""
    terms = _terms()
    forbidden = [*terms["forbidden"]["prefixes"], *terms["forbidden"]["phrases"]]
    from ..summary.validate import CLAIMS

    inserts: list[tuple[str, str]] = [
        *(("digit", f"{d} kişi") for d in ("1", "6", "12", "21")),
        *(("number_word", f"{w} kişi") for w in (*terms["numberWords"]["roots"], "on", "yüz", "bin")),
        *(("forbidden", t) for t in forbidden),
        *(("claim", c + "di") for c in CLAIMS),
        *(("person", n) for n in ("Ayşe", "Kerem", "Mehmet Bey")),
        *(("unknown_ref", r) for r in ("{{D:d3}}", "{{C:c3}}", "{{N:d3.yes}}", "{{N:secret}}", "{{X:d1}}", "{{D:d1")),
        *(("active", a) for a in ("www.ornek.com", "**önde**", "<b>önde</b>", "[bağlantı]")),
    ]
    out: list[SummaryMutation] = []
    for base in summary_bases():
        for kind, word in inserts:
            for pos in range(len(base.sentences)):
                sentences = list(base.sentences)
                head, tail = sentences[pos].rstrip(".").rsplit(" ", 1)
                sentences[pos] = f"{head} {word} {tail}."
                out.append(SummaryMutation(base, kind, tuple(sentences)))
        out.append(SummaryMutation(base, "missing_leader", tuple(
            re.sub(r"\{\{[DC]:[a-z0-9]+\}\}", "seçenek", s) for s in base.sentences)))
        out.append(SummaryMutation(base, "length", (*base.sentences, "Oylama sürüyor.")))
        out.append(SummaryMutation(base, "language", (base.sentences[0], "The group has almost decided on this.")))
    return out
