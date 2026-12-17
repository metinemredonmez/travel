"""Türkçe sayı, süre ve tarih ifadeleri (42 §5 E2–E3).

Model bir sayı yazdığında kanıt metnindeki ifade bu ayrıştırıcıyla yeniden okunur; ikisi aynı değilse alan atılır.
Böylece model "3 bin" kanıtına 30000 yazamaz. Desteklenenler:
- Rakam: "3000", "3.000", "1,5", "3k"; çarpan "bin"; aralık "2-3 bin" (üst sınır alınır).
- Yazı: "üç bin beş yüz", "on iki", "bir buçuk".
- Süre: "2 saat", "2 sa", "bir buçuk saat" (90), "1 saat 40 dk" (100), "90 dakika", "yarım saat" (30). "Gün"
  birimli süre ("yarım gün") desteklenmez.
- Tarih: "14 Haziran", "14-15 Haziran", "14.06", "14/06/2027" ve gün adları ("cumartesi").
Ayrıştırılamayan ya da birden çok farklı değer içeren kanıt `None` döner: belirsiz kanıt alanı taşıyamaz.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date

from ..masking import fold

_UNITS = {"sıfır": 0, "bir": 1, "iki": 2, "üç": 3, "dört": 4, "beş": 5, "altı": 6, "yedi": 7, "sekiz": 8, "dokuz": 9}
_TENS = {"on": 10, "yirmi": 20, "otuz": 30, "kırk": 40, "elli": 50, "altmış": 60, "yetmiş": 70, "seksen": 80, "doksan": 90}
_WORDS = {**_UNITS, **_TENS, "yüz": 100, "bin": 1000, "buçuk": 0}
_TOKEN = re.compile(r"\d+(?:[.,]\d+)*k?|[a-zçğıöşüâîû]+|[-–]")
_DIGITS = re.compile(r"^(\d+(?:[.,]\d+)*)(k?)$")
_MONTHS = {
    "ocak": 1, "şubat": 2, "mart": 3, "nisan": 4, "mayıs": 5, "haziran": 6,
    "temmuz": 7, "ağustos": 8, "eylül": 9, "ekim": 10, "kasım": 11, "aralık": 12,
}
_WEEKDAYS = {"pazartesi": 1, "salı": 2, "çarşamba": 3, "perşembe": 4, "cuma": 5, "cumartesi": 6, "pazar": 7}
_NUMERIC_DATE = re.compile(r"(?<!\d)(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4}))?(?!\d)")
_DAY_MONTH = re.compile(r"(?<!\d)(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s+([a-zçğıöşü]+)")


@dataclass(frozen=True)
class Expr:
    value: float
    start: int
    end: int
    is_range: bool = False


def _digits_value(token: str) -> float | None:
    m = _DIGITS.match(token)
    if m is None:
        return None
    body, k = m.groups()
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", body):
        value = float(body.replace(".", ""))
    elif re.fullmatch(r"\d+[.,]\d{1,2}", body):
        value = float(body.replace(",", "."))
    elif body.isdigit():
        value = float(body)
    else:
        return None
    return value * 1000 if k else value


def _words_value(tokens: list[str], i: int) -> tuple[float, int] | None:
    """Ardışık sayı sözcüklerini okur; (değer, sonraki konum) döner."""
    total = 0.0
    current = 0.0
    seen = False
    j = i
    while j < len(tokens) and tokens[j] in _WORDS:
        t = tokens[j]
        if t == "buçuk":
            if not seen:
                break
            current += 0.5
        elif t == "yüz":
            current = (current or 1) * 100
        elif t == "bin":
            total += (current or 1) * 1000
            current = 0
        else:
            current += _WORDS[t]
        seen = True
        j += 1
    if not seen:
        return None
    return total + current, j


def expressions(text: str) -> tuple[list[str], list[Expr]]:
    """Metindeki sayı ifadeleri. Belirteç dizisi de döner (birim aramak için)."""
    tokens = _TOKEN.findall(fold(text))
    out: list[Expr] = []
    i = 0
    while i < len(tokens):
        value: float | None
        value = _digits_value(tokens[i])
        nxt = i + 1
        if value is None:
            words = _words_value(tokens, i)
            if words is None:
                i += 1
                continue
            value, nxt = words
        start = i
        is_range = False
        # Aralık: "2-3 bin" → üst sınır.
        if nxt + 1 < len(tokens) and tokens[nxt] in "-–":
            upper = _digits_value(tokens[nxt + 1])
            upper_end = nxt + 2
            if upper is None:
                words = _words_value(tokens, nxt + 1)
                if words is not None:
                    upper, upper_end = words
            if upper is not None:
                value, nxt, is_range = upper, upper_end, True
        if nxt < len(tokens) and tokens[nxt] == "bin":
            value *= 1000
            nxt += 1
        if nxt < len(tokens) and tokens[nxt] == "buçuk":
            value += 0.5
            nxt += 1
        out.append(Expr(value, start, nxt, is_range))
        i = nxt
    return tokens, out


def _single(values: list[float]) -> float | None:
    distinct = set(values)
    return values[0] if len(distinct) == 1 else None


def parse_amount(evidence: str) -> int | None:
    """TL tutarı: "kişi başı 3.000 TL" → 3000, "18 bin" → 18000, "2-3 bin" → 3000."""
    _, exprs = expressions(evidence)
    value = _single([e.value for e in exprs])
    if value is None or value != int(value) or value <= 0:
        return None
    return int(value)


def parse_count(evidence: str) -> int | None:
    """Kişi, çocuk, gece, evcil hayvan sayısı: "6 kişi" → 6, "altı kişiyiz" → 6."""
    _, exprs = expressions(evidence)
    value = _single([e.value for e in exprs if not e.is_range])
    if value is None or value != int(value) or not 0 <= value < 1000:
        return None
    return int(value)


def parse_minutes(evidence: str) -> int | None:
    """Sürüş süresi, dakika. Birimsiz sayı ya da "gün" birimi desteklenmez."""
    tokens, exprs = expressions(evidence)
    total = 0.0
    found = False
    for e in exprs:
        unit = tokens[e.end] if e.end < len(tokens) else ""
        if unit.startswith("saat") or unit == "sa":
            total += e.value * 60
        elif unit.startswith("dak") or unit == "dk":
            total += e.value
        elif unit.startswith("gün"):
            return None
        else:
            continue
        found = True
    for i, t in enumerate(tokens[:-1]):
        if t == "yarım" and tokens[i + 1].startswith("saat"):
            total += 30
            found = True
        elif t == "yarım" and tokens[i + 1].startswith("gün"):
            return None
    if not found or total != int(total):
        return None
    return int(total)


def date_mentions(evidence: str, year_hint: int) -> tuple[set[tuple[int, int]], set[int]]:
    """Kanıttaki (gün, ay) çiftleri ve gün adları (ISO hafta günü)."""
    text = fold(evidence)
    pairs: set[tuple[int, int]] = set()
    for m in _NUMERIC_DATE.finditer(text):
        day, month = int(m.group(1)), int(m.group(2))
        if 1 <= day <= 31 and 1 <= month <= 12:
            pairs.add((day, month))
    for m in _DAY_MONTH.finditer(text):
        word = m.group(3)
        month = next((n for name, n in _MONTHS.items() if word.startswith(name)), None)
        if month is None:
            continue
        for g in (m.group(1), m.group(2)):
            if g is not None and 1 <= int(g) <= 31:
                pairs.add((int(g), month))
    weekdays = {n for name, n in _WEEKDAYS.items() if re.search(rf"(?<![a-zçğıöşü]){name}", text)}
    # "pazartesi" "pazar" ile de eşleşir; daha uzun ad varsa kısa olanı yalnız ayrıca geçiyorsa say.
    if 1 in weekdays and not re.search(r"(?<![a-zçğıöşü])pazar(?!tesi)", text):
        weekdays.discard(7)
    del year_hint
    return pairs, weekdays


def date_supported(evidence: str, value: date) -> bool:
    pairs, weekdays = date_mentions(evidence, value.year)
    return (value.day, value.month) in pairs or value.isoweekday() in weekdays


def hour_supported(evidence: str, hour: int) -> bool:
    """Saat ("10'da", "saat 10", "10:30") kanıtta geçmeli."""
    return re.search(rf"(?<!\d)0?{hour}(?!\d)", evidence) is not None
