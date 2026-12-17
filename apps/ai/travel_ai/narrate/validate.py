"""Anlatım doğrulayıcısı V1–V7 (42 §6 "Doğrulayıcı katmanları"; PRD AI-02 AC2–AC4).

Model cümleleri yer tutuculu gelir (`{{F:…}}` olgu, `{{P:…}}` özel ad, `{{W:…}}` uyarı). Tek bir cümle bir katmanı
geçemezse anlatımın tamamı reddedilir; api şablon metne döner. Yanlış red yanlış kabulden iyidir: sayı sözcüğü
listesi bilerek geniştir ("altı", "yüz", "on" da yasak), sistem prompt'u modele bunları kullanmamasını söyler.
Sözcük listeleri `terms.json`'dadır (sürümlü); api'deki ikinci tur (R2, R3) aynı dosyayla eşit tutulur.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from ..masking import fold
from .facts import REQUIRED_WARNINGS, NarrationFacts

MAX_TOTAL_CHARS = 450
MAX_SENTENCES = 3

_TERMS = json.loads(Path(__file__).with_name("terms.json").read_text(encoding="utf-8"))
TERMS_VERSION: int = _TERMS["version"]

PLACEHOLDER = re.compile(r"\{\{([FPW]):([A-Za-z_]{1,30})\}\}")
_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?")
_LETTER_BOUNDARY = r"(?<![^\W_])"
_URL = re.compile(r"https?://|www\.|\b[\w-]+\.(?:com|net|org|tr|app|io|info|biz)\b", re.IGNORECASE)
_ACTIVE_CHARS = set("<>[]`@*#|\\~^$")
_SENTENCE_END = re.compile(r"[.!?…]$")
_INNER_END = re.compile(r"[.!?…]\s+\S")
_ENGLISH = frozenset(
    {"the", "and", "with", "is", "are", "you", "your", "of", "to", "in", "for", "this", "near", "weekend", "a", "an", "it"}
)
_CODE_TO_KIND = {"F": "facts", "P": "names", "W": "warnings"}


def _number_words() -> frozenset[str]:
    """Kök + ek birleşimleri: "iki", "ikinci", "ikişer"… Çift anlamlı kökler ("on", "altı", "yüz", "bin") yalnız
    sıra ve üleştirme ekleriyle; "onlar", "altında", "yüzme" serbest."""
    words = _TERMS["numberWords"]
    exact: set[str] = set()
    for root in words["roots"]:
        exact.update(root + s for s in words["suffixes"])
    for root in words["ambiguous"]:
        exact.update(root + s for s in words["ambiguousSuffixes"])
    return frozenset(exact)


NUMBER_WORDS = _number_words()
_FORBIDDEN = [
    re.compile(_LETTER_BOUNDARY + re.escape(p)) for p in _TERMS["forbidden"]["prefixes"]
] + [re.compile(_LETTER_BOUNDARY + re.escape(p) + r"(?![^\W_])") for p in _TERMS["forbidden"]["phrases"]]
PROPER_NOUNS = frozenset(_TERMS["properNouns"])


@dataclass(frozen=True)
class Rejection:
    layer: str
    reasons: tuple[str, ...]
    sentence_index: int | None


def strip_placeholders(sentence: str) -> str:
    return PLACEHOLDER.sub(" ", sentence)


def _format(sentence: str) -> str | None:
    if not sentence or sentence != sentence.strip():
        return "FORMAT_VIOLATION"
    for ch in sentence:
        if unicodedata.category(ch) in {"Cc", "Cf", "Co", "Cs", "Zl", "Zp"}:
            return "FORMAT_VIOLATION"
    if not _SENTENCE_END.search(sentence) or _INNER_END.search(sentence):
        return "FORMAT_VIOLATION"
    return None


def _active(sentence: str) -> bool:
    plain = strip_placeholders(sentence)
    return _URL.search(plain) is not None or any(ch in _ACTIVE_CHARS for ch in plain)


def _refs_ok(sentence: str, facts: NarrationFacts) -> bool:
    rest = PLACEHOLDER.sub("", sentence)
    if "{" in rest or "}" in rest:
        return False
    for kind, key in PLACEHOLDER.findall(sentence):
        if key not in getattr(facts, _CODE_TO_KIND[kind]):
            return False
    return True


def has_number(text: str) -> bool:
    plain = strip_placeholders(text)
    if any(ch.isdigit() or unicodedata.category(ch) == "No" for ch in plain):
        return True
    return any(fold(w).split("'")[0].split("’")[0] in NUMBER_WORDS for w in _WORD.findall(plain))


def forbidden(text: str) -> bool:
    folded = fold(strip_placeholders(text))
    return any(p.search(folded) for p in _FORBIDDEN)


def _unknown_entity(sentence: str) -> bool:
    words = _WORD.findall(strip_placeholders(sentence))
    starts_with_word = not sentence.startswith("{{")
    for i, word in enumerate(words):
        if i == 0 and starts_with_word:
            continue
        base = re.split(r"['’]", word)[0]
        if base[:1].isupper() and base not in PROPER_NOUNS:
            return True
    return False


def _not_turkish(sentence: str) -> bool:
    plain = strip_placeholders(sentence)
    for ch in plain:
        if ch.isalpha() and not unicodedata.name(ch, "").startswith("LATIN"):
            return True
    words = [fold(w) for w in _WORD.findall(plain)]
    if len(words) < 3:
        return False
    return sum(1 for w in words if w in _ENGLISH) / len(words) >= 0.3


def validate(sentences: list[str], facts: NarrationFacts) -> Rejection | None:
    """V1–V7. Dönen ret ilk bozulan katmanı ve cümle sırasını taşır; metin taşımaz."""
    if not sentences or len(sentences) > MAX_SENTENCES or sum(len(s) for s in sentences) > MAX_TOTAL_CHARS:
        return Rejection("V1", ("LENGTH",), None)
    checks = (
        ("V1", lambda s: _format(s) is not None, "FORMAT_VIOLATION"),
        ("V2", _active, "ACTIVE_CONTENT"),
        ("V3", lambda s: not _refs_ok(s, facts), "UNKNOWN_FACT_REF"),
        ("V4", has_number, "NUMERIC_IN_TEXT"),
        ("V5", forbidden, "FORBIDDEN_TERM"),
        ("V6", _unknown_entity, "UNKNOWN_ENTITY"),
        ("V7", _not_turkish, "LANGUAGE"),
    )
    for layer, failed, reason in checks:
        for i, sentence in enumerate(sentences):
            if failed(sentence):
                return Rejection(layer, (reason,), i)
    used = {key for s in sentences for kind, key in PLACEHOLDER.findall(s) if kind == "W"}
    if any(w in REQUIRED_WARNINGS and w not in used for w in facts.warnings):
        return Rejection("V7", ("MISSING_REQUIRED_WARNING",), None)
    return None


__all__ = ["NUMBER_WORDS", "PLACEHOLDER", "Rejection", "TERMS_VERSION", "forbidden", "has_number", "validate"]
