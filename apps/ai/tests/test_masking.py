"""Maskeleme (42 §8 tablo; İL-10, AI-01 AC3–AC4). Her desen için yakalama ve yanlış alarm örneği."""

from __future__ import annotations

import json

import pytest

from travel_ai.masking import Masker, fold, normalize
from travel_ai.reference import MaskingDictionaries

from .conftest import DICTIONARIES

PLACES = ["Kartal", "Sapanca", "İstanbul", "Sakarya"]


@pytest.fixture
def masker() -> Masker:
    return Masker(MaskingDictionaries.model_validate_json(json.dumps(DICTIONARIES)), PLACES)


@pytest.mark.parametrize(
    ("text", "expected", "kind"),
    [
        ("bana a.b+tatil@ornek.com.tr yaz", "bana [EPOSTA] yaz", "email"),
        ("https://ornek.com/x?y=1 ve www.ornek.net bak", "[URL] ve [URL] bak", "url"),
        ("ig: @gezgin.ece", "ig: [HESAP]", "handle"),
        ("IBAN TR33 0006 1005 1978 6457 8413 26 olsun", "IBAN [IBAN] olsun", "iban"),
        ("iban tr330006100519786457841326", "iban [IBAN]", "iban"),
        ("kart 4111-1111-1111-1111", "kart [KART]", "card"),
        ("tc 10000000146", "tc [TCKN]", "tckn"),
        ("tel 0532 123 45 67 ara", "tel [TELEFON] ara", "phone"),
        ("tel +90 (532) 123-45-67", "tel [TELEFON]", "phone"),
        ("tel 05321234567", "tel [TELEFON]", "phone"),
        ("+44 20 7946 0958 numaram", "[TELEFON] numaram", "phone"),
        ("34 ABC 123 plakalı", "[PLAKA] plakalı", "plate"),
        ("Atatürk Mah. Gül Sok. No: 5 Daire 3, hafta sonu", "[ADRES], hafta sonu", "address"),
        ("Bağdat Caddesi'nde yürüyüş", "[ADRES]'nde yürüyüş", "address"),
    ],
)
def test_patterns(masker: Masker, text: str, expected: str, kind: str) -> None:
    r = masker.mask(text)
    assert (r.masked, r.blocked) == (expected, False)
    assert r.counts.get(kind, 0) >= 1


def test_invalid_checksums_are_blocked_not_leaked(masker: Masker) -> None:
    # Sağlaması tutmayan IBAN/TCKN/kart maskelenmez ama artık denetimi metni engeller: LLM'e gitmez.
    for text in ("iban TR33 0006 1005 1978 6457 8413 27", "tc 12345678901", "kart 4111 1111 1111 1112", "no 1234567"):
        r = masker.mask(text)
        assert (r.masked, r.blocked) == (None, True), text


def test_numbers_that_are_not_identifiers_pass(masker: Masker) -> None:
    for text in (
        "14.06.2027 - 15.06.2027 arası, 6 kişi, kişi başı 2.500 TL",
        "120 dk menzil, 2 gece, 3 çadır",
        "bütçe 15000 TL",
    ):
        r = masker.mask(text)
        assert (r.masked, r.blocked) == (text, False), text


def test_names_known_and_numbered(masker: Masker) -> None:
    r = masker.mask("Ayşe, selin ve Ayşe'nin kuzeni Mehmet geliyor")
    assert r.masked == "[AD1], [AD2] ve [AD1]'nin kuzeni [AD3] geliyor"
    assert r.counts["name"] == 3


def test_ambiguous_names_need_strong_context(masker: Masker) -> None:
    cases = {
        "Deniz'le gideceğiz, deniz kenarı olsun": "[AD1]'le gideceğiz, deniz kenarı olsun",
        "Deniz kenarı bir yer": "Deniz kenarı bir yer",
        "Irmak ile Pınar gelecek": "[AD1] ile Pınar gelecek",
        "ırmak kıyısında pınar başında kamp": "ırmak kıyısında pınar başında kamp",
        "Eylül'de gidelim": "[AD1]'de gidelim",
        "arkadaşım Umut da gelecek, umut ediyorum": "arkadaşım [AD1] da gelecek, umut ediyorum",
    }
    for text, expected in cases.items():
        assert masker.mask(text).masked == expected, text


def test_place_names_are_kept_unless_kinship(masker: Masker) -> None:
    assert masker.mask("Kartal'dan çıkıyoruz, Sapanca'ya kuzenimle gideceğiz").masked == (
        "Kartal'dan çıkıyoruz, Sapanca'ya kuzenimle gideceğiz"
    )
    assert masker.mask("abim Kartal ile gideceğiz").masked == "abim [AD1] ile gideceğiz"


def test_unknown_names_only_with_kinship_or_honorific(masker: Masker) -> None:
    assert masker.mask("Arkadaşım Tolga ve Seda Hanım gelecek").masked == "Arkadaşım [AD1] ve [AD2] Hanım gelecek"
    assert masker.mask("Yarın abimle gideceğiz").masked == "Yarın abimle gideceğiz"
    assert masker.mask("Sakin bir Göl kenarı").masked == "Sakin bir Göl kenarı"


def test_special_categories_are_omitted(masker: Masker) -> None:
    r = masker.mask("Annem astımlı, babam şeker hastalığı yaşıyor; tekerlekli sandalye erişimi lazım")
    assert r.masked == "Annem [SAĞLIK], babam [SAĞLIK] yaşıyor; [SAĞLIK] erişimi lazım"
    assert r.sensitive_omitted and r.counts["health"] == 3
    r = masker.mask("Cuma NAMAZI için cami yakını, Alevi dostlarımız da var")
    assert r.masked == "Cuma [ÖZEL] için cami yakını, [ÖZEL] dostlarımız da var"
    assert r.sensitive_omitted


def test_normalization_strips_invisible_characters(masker: Masker) -> None:
    hidden = "0532​123‮45⁦67"
    r = masker.mask(f"tel {hidden}")
    assert (r.masked, r.blocked) == ("tel [TELEFON]", False)
    assert normalize("é") == "é"
    assert fold("İSTANBUL Iğdır") == "istanbul ığdır"


def test_length_limit(masker: Masker) -> None:
    with pytest.raises(ValueError):
        masker.mask("a" * 501)
