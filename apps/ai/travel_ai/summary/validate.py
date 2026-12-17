"""Karar özeti doğrulayıcısı S1–S7 (42 §6 katmanlarının özet karşılığı; PRD AI-04).

Yer tutucular: `{{N:anahtar}}` sayı, `{{D:d1}}` tarih seçeneği, `{{C:c1}}` aday. Katmanlar anlatımla aynı denetimleri
kullanır (biçim, etkin içerik, rakam ve sayı sözcüğü, yasak sözcük, özel ad, dil); ek olarak:
- her oylamanın öndeki seçeneği en az bir kez anılır (`MISSING_LEADER`);
- karar ya da sonuç iddiası yok: "kesinleşti", "karar verildi", "kazandı", "geride", "kaybetti" (karar GRP-08'de
  organizatörün işidir; özet yalnız oy durumunu anlatır).
Tek cümle bozuksa özetin tamamı reddedilir; api şablona döner.
"""

from __future__ import annotations

import re

from ..masking import fold
from ..narrate.validate import Rejection, _active, _format, _not_turkish, _unknown_entity, forbidden, has_number
from .facts import SummaryFacts

MAX_SENTENCES = 2
MAX_TOTAL_CHARS = 300

PLACEHOLDER = re.compile(r"\{\{([NDC]):([A-Za-z0-9_.]{1,30})\}\}")
# Anlatım denetimlerinin yer tutucu biçimi; özet yer tutucuları ona çevrilip aynı katmanlardan geçer.
_NEUTRAL = "{{F:x}}"
CLAIMS = ("kesinleş", "karar veril", "karara bağlan", "kazan", "geride", "kaybet", "elen", "son sırada")
_CLAIMS = [re.compile(r"(?<![^\W_])" + re.escape(c)) for c in CLAIMS]


def _neutral(sentence: str) -> str:
    return PLACEHOLDER.sub(_NEUTRAL, sentence)


def _refs_ok(sentence: str, facts: SummaryFacts) -> bool:
    if "{" in PLACEHOLDER.sub("", sentence) or "}" in PLACEHOLDER.sub("", sentence):
        return False
    allowed = {"N": set(facts.numbers()), "D": set(facts.dates()), "C": set(facts.candidates())}
    return all(key in allowed[kind] for kind, key in PLACEHOLDER.findall(sentence))


def claims(sentence: str) -> bool:
    folded = fold(PLACEHOLDER.sub(" ", sentence))
    return any(p.search(folded) for p in _CLAIMS)


def validate(sentences: list[str], facts: SummaryFacts) -> Rejection | None:
    """S1–S7; ret ilk bozulan katmanı ve cümle sırasını taşır, metin taşımaz."""
    if not sentences or len(sentences) > MAX_SENTENCES or sum(len(s) for s in sentences) > MAX_TOTAL_CHARS:
        return Rejection("S1", ("LENGTH",), None)
    checks = (
        ("S1", lambda s: _format(_neutral(s)) is not None, "FORMAT_VIOLATION"),
        ("S2", lambda s: _active(_neutral(s)), "ACTIVE_CONTENT"),
        ("S3", lambda s: not _refs_ok(s, facts), "UNKNOWN_FACT_REF"),
        ("S4", lambda s: has_number(_neutral(s)), "NUMERIC_IN_TEXT"),
        ("S5", lambda s: forbidden(_neutral(s)) or claims(s), "FORBIDDEN_TERM"),
        ("S6", lambda s: _unknown_entity(_neutral(s)), "UNKNOWN_ENTITY"),
        ("S7", lambda s: _not_turkish(_neutral(s)), "LANGUAGE"),
    )
    for layer, failed, reason in checks:
        for i, sentence in enumerate(sentences):
            if failed(sentence):
                return Rejection(layer, (reason,), i)
    used = {(kind, key) for s in sentences for kind, key in PLACEHOLDER.findall(s)}
    if facts.date is not None and not any(("D", d) in used for d in facts.dates()):
        return Rejection("S7", ("MISSING_LEADER",), None)
    if facts.plan is not None and not any(("C", c) in used for c in facts.candidates()):
        return Rejection("S7", ("MISSING_LEADER",), None)
    return None


__all__ = ["CLAIMS", "MAX_SENTENCES", "MAX_TOTAL_CHARS", "PLACEHOLDER", "claims", "validate"]
