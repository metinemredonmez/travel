"""Maskeleme hattı (42 §8; İL-10; PRD AI-01 AC3–AC4; KVKK md. 4 veri minimizasyonu).

Sıra: Unicode NFC ve görünmez karakter temizliği → desen dedektörleri (e-posta, URL, hesap adı, IBAN, kart, TCKN,
telefon, plaka) → adres kalıpları → özel nitelikli sözlük (sağlık; din ve etnik köken) → ad dedektörü → artık
denetimi. Artık denetiminde 7+ ardışık rakam ya da boşluk/tireyle ayrılmış 10+ rakam kalırsa metin engellenir
(`blocked`): LLM çağrılmaz.

Sınırlar dürüstçe: ad tespiti sözlük ve bağlamla çalışır; Türkçede doğa sözcüğü olan adlar (Deniz, Irmak, Pınar...)
yalnız güçlü bağlamda maskelenir. Yüzde yüz yakalama iddia edilmez (42 §8, §12 hedefleri).
Sözlükler imzalı referans paketinden gelir; bu modül hiçbir girdi metnini loglamaz.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field

from .reference import MaskingDictionaries

MAX_TEXT_LENGTH = 500

# Yön değiştiren (bidi) ve sıfır genişlikli karakterler, yumuşak tire (42 §7, §8).
_INVISIBLE = re.compile("[­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]")
_LETTERS = "A-Za-zÇĞİÖŞÜçğıöşüÂÎÛâîû"
_PLACEHOLDER = re.compile(r"\[[A-ZÇĞİÖŞÜ]+\d*\]")

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_URL = re.compile(
    r"(?i)\b(?:https?://|www\.)[^\s<>\"']+"
    r"|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|biz|app|io|me|co|tr)\b(?:/[^\s<>\"']*)?"
)
_HANDLE = re.compile(r"(?<![\w@])@[A-Za-z0-9_.]{2,30}")
_IBAN = re.compile(
    r"(?i)\bTR\d{2}(?:[ ]?\d){22}\b"
    r"|\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b"
)
_CARD = re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)")
_TCKN = re.compile(r"(?<!\d)[1-9]\d{10}(?!\d)")
_PHONE_INTL = re.compile(r"(?<![\d+])(?:\+|00)[1-9]\d{0,2}(?:[\s.()-]{0,2}\d){6,13}(?!\d)")
_PHONE_TR = re.compile(r"(?<![\d+])(?:\+?90[\s.-]?|0[\s.-]?)?\(?[2-58]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)")
_PLATE = re.compile(r"(?<![\w\[])(?:0[1-9]|[1-7]\d|8[01]) ?[A-Z]{1,3} ?\d{2,5}(?!\w)")
_ADDRESS_KEY = (
    r"(?:Mah(?:allesi|\.)|Mh\.|Sok(?:ak|ağı|\.)|Sk\.|Cad(?:desi|\.)|Cd\.|Bulvarı|Blv\.|Apt\.|Apartmanı|Sitesi)"
)
# Anahtardan önce en çok üç büyük harfli sözcük ya da sayı ("Bağdat Caddesi", "Atatürk Mah."); küçük harfli sözcük
# adres sayılmaz ("hafta sonu" yutulmaz).
_ADDRESS = re.compile(
    rf"(?:[A-ZÇĞİÖŞÜ0-9][{_LETTERS}0-9.]* ){{0,3}}{_ADDRESS_KEY}"
    rf"(?:,? ?(?:[{_LETTERS}0-9.]+ ){{0,3}}?(?:{_ADDRESS_KEY}|No ?[:.]? ?\d+[A-Za-z]?(?:/\d+)?|Daire ?[:.]? ?\d+|D ?: ?\d+|Kat ?[:.]? ?\d+))*"
    r"|\bNo ?: ?\d+[A-Za-z]?(?:/\d+)?"
)
_RESIDUAL = re.compile(r"\d{7,}|(?:\d[ -]?){9,}\d")
_WORD = re.compile(rf"\[[A-ZÇĞİÖŞÜ]+\d*\]|([{_LETTERS}]+)((?:['’][{_LETTERS}]+)?)")

# Akrabalık ve hitap: adın hemen önünde ya da arkasında güçlü bağlam ("arkadaşım Tolga", "Kerem abimle", "Selin Hanım").
_KINSHIP = re.compile(
    r"^(?:(?:abi|abla|anne|baba|dayı|amca|teyze|hala|koca|karı|sevgili|nişanlı|enişte|yenge)m"
    r"|(?:kardeş|kuzen|yeğen|eş)im|arkadaşım|oğlum|kızım)[a-zçğıöşü]*$"
)
_HONORIFIC = frozenset(
    {
        "bey", "beye", "beyle", "beyin", "beyden", "beyler",
        "hanım", "hanıma", "hanımla", "hanımın", "hanımdan", "hanımlar",
        "hoca", "hocam", "hocamla", "hocayla", "hocanın",
        "abi", "abiyle", "abinin", "abla", "ablayla", "ablanın",
    }
)
_WITH = frozenset({"ile", "ilen", "beraber", "birlikte"})
_SENTENCE_END = ".!?\n"


def fold(text: str) -> str:
    """Türkçe küçük harfe çevirme; uzunluk korunur (konumlar özgün metinle hizalı kalır)."""
    out = []
    for ch in text:
        if ch == "I":
            out.append("ı")
        elif ch == "İ":
            out.append("i")
        else:
            low = ch.lower()
            out.append(low if len(low) == 1 else ch)
    return "".join(out)


def normalize(text: str) -> str:
    return _INVISIBLE.sub("", unicodedata.normalize("NFC", text))


@dataclass
class MaskResult:
    masked: str | None
    blocked: bool
    counts: dict[str, int] = field(default_factory=dict)
    sensitive_omitted: bool = False


def _digits(s: str) -> str:
    return "".join(c for c in s if c.isdigit())


def _luhn(number: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(number)):
        d = int(ch)
        if i % 2 == 1:
            d = d * 2 - 9 if d > 4 else d * 2
        total += d
    return total % 10 == 0


def _tckn(number: str) -> bool:
    d = [int(c) for c in number]
    if len(d) != 11 or d[0] == 0:
        return False
    tenth = ((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10
    return tenth == d[9] and sum(d[:10]) % 10 == d[10]


def _iban(candidate: str) -> bool:
    s = candidate.replace(" ", "").upper()
    if not 15 <= len(s) <= 34 or (s.startswith("TR") and len(s) != 26):
        return False
    rearranged = s[4:] + s[:4]
    try:
        return int("".join(str(int(c, 36)) for c in rearranged)) % 97 == 1
    except ValueError:
        return False


class Masker:
    def __init__(self, dictionaries: MaskingDictionaries, place_words: Iterable[str] = ()) -> None:
        self.version = dictionaries.version
        self._names = frozenset(fold(n) for n in dictionaries.names)
        self._ambiguous = frozenset(fold(n) for n in dictionaries.ambiguousNames)
        # İlçe, il ve bölge adları: belirsiz bir ad aynı zamanda yer adıysa ("Kartal'dan çıkıyoruz") yalnız akrabalık
        # ya da hitap bağlamında maskelenir; AI-01 çıkış noktasını kaybetmesin.
        self._places = frozenset(fold(w) for w in place_words)
        self._health = _term_pattern(dictionaries.health)
        self._special = _term_pattern(dictionaries.special)

    def mask(self, text: str) -> MaskResult:
        if len(text) > MAX_TEXT_LENGTH:
            raise ValueError("text_too_long")
        counts: dict[str, int] = {}
        s = normalize(text)

        def sub(pattern: re.Pattern[str], placeholder: str, kind: str, check=None) -> None:
            nonlocal s

            def repl(m: re.Match[str]) -> str:
                if check is not None and not check(m.group(0)):
                    return m.group(0)
                counts[kind] = counts.get(kind, 0) + 1
                return placeholder

            s = pattern.sub(repl, s)

        sub(_EMAIL, "[EPOSTA]", "email")
        sub(_URL, "[URL]", "url")
        sub(_HANDLE, "[HESAP]", "handle")
        sub(_IBAN, "[IBAN]", "iban", _iban)
        sub(_CARD, "[KART]", "card", lambda m: 13 <= len(_digits(m)) <= 19 and _luhn(_digits(m)))
        sub(_TCKN, "[TCKN]", "tckn", _tckn)
        sub(_PHONE_INTL, "[TELEFON]", "phone", lambda m: 8 <= len(_digits(m)) <= 15)
        sub(_PHONE_TR, "[TELEFON]", "phone")
        sub(_PLATE, "[PLAKA]", "plate")
        sub(_ADDRESS, "[ADRES]", "address")

        sensitive = False
        for pattern, placeholder, kind in ((self._health, "[SAĞLIK]", "health"), (self._special, "[ÖZEL]", "special")):
            if pattern is None:
                continue
            s, n = _sub_folded(pattern, s, placeholder)
            if n:
                counts[kind] = counts.get(kind, 0) + n
                sensitive = True

        s = self._mask_names(s, counts)

        if _RESIDUAL.search(_PLACEHOLDER.sub(" ", s)):
            counts["residual_digits"] = 1
            return MaskResult(masked=None, blocked=True, counts=counts, sensitive_omitted=sensitive)
        return MaskResult(masked=s, blocked=False, counts=counts, sensitive_omitted=sensitive)

    def _mask_names(self, s: str, counts: dict[str, int]) -> str:
        tokens = [m for m in _WORD.finditer(s) if m.group(1)]
        numbering: dict[str, int] = {}
        spans: list[tuple[int, int, str]] = []
        for i, m in enumerate(tokens):
            word, suffix = m.group(1), m.group(2)
            folded = fold(word)
            prev_word = fold(tokens[i - 1].group(1)) if i > 0 and _adjacent(s, tokens[i - 1], m) else ""
            next_word = fold(tokens[i + 1].group(1)) if i + 1 < len(tokens) and _adjacent(s, m, tokens[i + 1]) else ""
            # Akrabalık/hitap: önde her zaman; arkada yalnız sözcük ek almamışsa ("Kerem abimle" evet,
            # "Sapanca'ya kuzenimle" hayır).
            prev_kin = bool(_KINSHIP.match(prev_word))
            next_kin = not suffix and (bool(_KINSHIP.match(next_word)) or next_word in _HONORIFIC)
            capitalized = word[0].isupper()
            initial = _sentence_initial(s, m.start(1))
            if folded in self._names and folded not in self._places:
                hit = True
            elif folded in self._places:
                # Yer adı olabilir ("Kartal'dan çıkıyoruz"): yalnız akrabalık ya da hitap bağlamında.
                hit = capitalized and (prev_kin or next_kin)
            elif folded in self._ambiguous:
                # Doğa sözcüğü olabilir ("deniz kenarı"): büyük harf + güçlü bağlam ("Deniz'le", "Deniz ile").
                hit = capitalized and (prev_kin or next_kin or bool(suffix) or next_word in _WITH)
            else:
                # Sözlükte olmayan sözcük: büyük harf + akrabalık/hitap; arkadaki bağlam cümle başında sayılmaz
                # ("Yarın abimle" ad değil, "arkadaşım Tolga" ad).
                hit = capitalized and len(word) >= 2 and (prev_kin or (next_kin and not initial))
            if not hit:
                continue
            n = numbering.setdefault(folded, len(numbering) + 1)
            spans.append((m.start(1), m.end(1), f"[AD{n}]"))
        if numbering:
            counts["name"] = len(numbering)
        for start, end, placeholder in reversed(spans):
            s = s[:start] + placeholder + s[end:]
        return s


def _adjacent(s: str, left: re.Match[str], right: re.Match[str]) -> bool:
    gap = s[left.end() : right.start()]
    return len(gap) <= 2 and not any(c in _SENTENCE_END for c in gap)


def _sentence_initial(s: str, start: int) -> bool:
    before = s[:start].rstrip()
    return not before or before[-1] in _SENTENCE_END


def _term_pattern(terms: Iterable[str]) -> re.Pattern[str] | None:
    folded = sorted({fold(t) for t in terms if t.strip()}, key=len, reverse=True)
    if not folded:
        return None
    body = "|".join(re.escape(t) for t in folded)
    return re.compile(rf"(?<![a-zçğıöşüâîû])(?:{body})[a-zçğıöşüâîû]*")


def _sub_folded(pattern: re.Pattern[str], s: str, placeholder: str) -> tuple[str, int]:
    """Deseni katlanmış metinde arar, eşleşmeyi özgün metindeki aynı konumda değiştirir."""
    spans = [(m.start(), m.end()) for m in pattern.finditer(fold(s))]
    for start, end in reversed(spans):
        s = s[:start] + placeholder + s[end:]
    return s, len(spans)
