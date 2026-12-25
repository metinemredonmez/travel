"""Kanıt kuralları E1–E7 (42 §5): kural bozulursa yalnız o alan atılır; model başka bir değer, kimlik ya da
alıntı uyduramaz."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from travel_ai.parse.evidence import apply_evidence
from travel_ai.parse.schema import AiParseResult

from .parse_support import ATASEHIR, CHILDREN_DAY, EXAMPLE, EXAMPLE_TEXT, KADIKOY, KURBAN, NEW_YEAR, RAMAZAN, REGION, masker, parse_snapshot, result

TODAY = date(2026, 12, 17)  # Perşembe
SNAP = parse_snapshot()


def check(text: str, raw: dict[str, Any]) -> tuple[dict[str, Any], list[str], list[str]]:
    masked = masker(SNAP).mask(text).masked
    assert masked is not None
    s = apply_evidence(AiParseResult.model_validate(raw, strict=True), masked, SNAP, TODAY)
    return s.result.model_dump(), s.dropped, s.inferred


def test_example_passes_whole() -> None:
    out, dropped, _ = check(EXAMPLE_TEXT, EXAMPLE)
    assert dropped == []
    assert out["origin"]["districtId"] == KADIKOY and out["origin"]["placeText"] is None
    assert out["maxDrive"] == EXAMPLE["maxDrive"] and out["budget"] == EXAMPLE["budget"]
    assert out["vibeTags"] == EXAMPLE["vibeTags"]


def test_e1_evidence_must_be_quoted_from_masked_text() -> None:
    raw = result(maxDrive={"value": 2, "unit": "hour", "evidence": "iki saat"})
    out, dropped, _ = check("2 saat uzaklık", raw)
    assert out["maxDrive"]["value"] is None and dropped == ["maxDrive"]
    # Büyük/küçük harf ve boşluk farkı sayılmaz.
    out, dropped, _ = check("Kadıköy'den  2   SAAT", result(maxDrive={"value": 2, "unit": "hour", "evidence": "2 saat"}))
    assert out["maxDrive"]["value"] == 2 and dropped == []
    # Maskelenmiş kısım ham metinle alıntılanamaz.
    raw = result(notUnderstood=[{"text": "Ayşe ile", "reason": "unclear"}])
    out, _, _ = check("Ayşe ile gidiyoruz", raw)
    assert out["notUnderstood"] == [{"text": "", "reason": "unclear"}]


def test_e2_numbers_must_match_parser() -> None:
    raw = result(budget={"perPersonMaxTl": 30000, "totalMaxTl": None, "mode": None, "evidence": "kişi başı 3 bin"})
    out, dropped, _ = check("kişi başı 3 bin", raw)
    assert out["budget"]["perPersonMaxTl"] is None and dropped == ["budget"]
    raw = result(maxDrive={"value": 90, "unit": "minute", "evidence": "bir buçuk saat"})
    assert check("bir buçuk saat", raw)[0]["maxDrive"]["value"] == 90
    raw = result(party={**EXAMPLE["party"], "total": {"value": 7, "evidence": "6 kişi"}})
    out, dropped, _ = check(EXAMPLE_TEXT, raw)
    assert out["party"]["total"]["value"] is None and "party.total" in dropped


def test_e4_inference_only_from_fixed_patterns() -> None:
    raw = result(party={**EXAMPLE["party"], "total": {"value": 2, "evidence": "eşimle"}})
    out, _, inferred = check("eşimle sakin bir yer", raw)
    assert out["party"]["total"]["value"] == 2 and inferred == ["party.total"]
    raw = result(party={**EXAMPLE["party"], "total": {"value": 4, "evidence": "ailemle"}})
    assert check("ailemle sakin bir yer", raw)[0]["party"]["total"]["value"] is None


def test_e5_required_needs_strength_marker() -> None:
    raw = result(vibeTags=[{"tag": "fireplace", "required": True, "evidence": "şömine olsa iyi"},
                           {"tag": "forest", "required": True, "evidence": "mutlaka orman"}])
    out, _, _ = check("şömine olsa iyi, mutlaka orman", raw)
    assert [(t["tag"], t["required"]) for t in out["vibeTags"]] == [("fireplace", False), ("forest", True)]


def test_e6_reference_ids_must_exist_and_match_text() -> None:
    # Pakette olmayan ilçe kimliği ve metinde geçmeyen ilçe: çözülmemiş sayılır.
    raw = result(origin={"kind": "district", "districtId": "01938a30-0000-7000-8000-0000000000ff", "placeText": "Moda", "evidence": "Moda'dan"})
    out, dropped, _ = check("Moda'dan çıkıyoruz", raw)
    assert out["origin"] == {"kind": "unresolved", "districtId": None, "placeText": "Moda", "evidence": "Moda'dan"}
    assert dropped == ["origin.districtId"]
    raw = result(origin={"kind": "district", "districtId": ATASEHIR, "placeText": None, "evidence": "Kadıköy'den"})
    assert check("Kadıköy'den", raw)[0]["origin"]["kind"] == "unresolved"
    # Türkçe harfsiz yazım da ad sayılır (AI-E); başka ilçenin adı yine sayılmaz.
    raw = result(origin={"kind": "district", "districtId": KADIKOY, "placeText": None, "evidence": "kadikoyden"})
    assert check("kadikoyden 2 saat", raw)[0]["origin"]["districtId"] == KADIKOY
    raw = result(origin={"kind": "district", "districtId": ATASEHIR, "placeText": None, "evidence": "kadikoyden"})
    assert check("kadikoyden 2 saat", raw)[0]["origin"]["kind"] == "unresolved"
    # Bölge adı metinde geçmeli.
    assert check("Sapanca'da göl kenarı", result(regionIds=[REGION]))[0]["regionIds"] == [REGION]
    assert check("göl kenarı", result(regionIds=[REGION]))[0]["regionIds"] == []
    # Pakette olmayan etiket (sözlükten kalkmış) atılır.
    assert check("kar", result(vibeTags=[{"tag": "snow", "required": False, "evidence": "kar"}]))[0]["vibeTags"] == []


@pytest.mark.parametrize(
    ("today", "holiday_id", "evidence", "ok"),
    [
        ("2026-12-17", NEW_YEAR, "yılbaşında", True),
        ("2026-12-17", NEW_YEAR, "yilbasinda", True),
        ("2026-12-17", NEW_YEAR, "1 Ocak'ta", True),
        ("2027-02-10", RAMAZAN, "bayramda", True),
        ("2027-04-01", CHILDREN_DAY, "23 Nisan'da", True),
        ("2027-04-01", KURBAN, "bayramda", True),
        # İki bayram varken yalnız "bayram" ulusal günü seçtirmez; dinî bayram adı başka bayramın kanıtı değildir.
        ("2027-04-01", CHILDREN_DAY, "bayramda", False),
        ("2027-04-01", KURBAN, "23 Nisan'da", False),
        # Tatil adıyla ilgisiz sözcük, gün adı, pakette olmayan kimlik, 60 günden uzak ve bitmiş tatil.
        ("2027-04-01", CHILDREN_DAY, "2 çocukla", False),
        ("2027-05-01", KURBAN, "pazar günü", False),
        ("2026-12-17", "01938a30-0000-7000-8000-0000000000ff", "yılbaşında", False),
        ("2026-12-17", RAMAZAN, "bayramda", False),
        ("2027-03-12", RAMAZAN, "ramazan bayramında", False),
        ("2026-12-17", None, "yılbaşında", False),
    ],
)
def test_e6_holiday_needs_the_package_and_a_naming_evidence(today: str, holiday_id: str | None, evidence: str, ok: bool) -> None:
    raw = result(timeWindow={**EXAMPLE["timeWindow"], "kind": "holiday", "holidayId": holiday_id, "evidence": evidence})
    clean = apply_evidence(AiParseResult.model_validate(raw, strict=True), f"{evidence} gidelim", SNAP, date.fromisoformat(today))
    window = clean.result.model_dump()["timeWindow"]
    if ok:
        assert (window["kind"], window["holidayId"], window["evidence"], clean.dropped) == ("holiday", holiday_id, evidence, [])
        # Tarihi model yazamaz: yalnız kimlik geçer, tarihi api hesaplar.
        assert window["startDate"] is None and window["endDate"] is None
    else:
        assert window["kind"] == "unspecified" and clean.dropped == ["timeWindow"]


def test_e7_out_of_scope_uses_no_field() -> None:
    raw = {**EXAMPLE, "outOfScope": True, "notUnderstood": [{"text": "Paris'e uçuş", "reason": "out_of_scope"}]}
    out, dropped, _ = check("Kadıköy'den Paris'e uçuş 2 saat", raw)
    assert out["outOfScope"] is True and out["maxDrive"]["value"] is None and out["origin"]["kind"] == "unspecified"
    assert dropped == ["*"]
    assert out["notUnderstood"] == [{"text": "Paris'e uçuş", "reason": "out_of_scope"}]
    # Model kendi cümlesini "anlaşılmayan" diye yazamaz.
    raw = {**raw, "notUnderstood": [{"text": "kullanıcı uçuş istiyor", "reason": "out_of_scope"}]}
    assert check("Paris'e uçuş", raw)[0]["notUnderstood"] == [{"text": "", "reason": "out_of_scope"}]
    long_text = "a" * 90 + " uzun bir istek"
    kept = check(long_text, result(notUnderstood=[{"text": long_text, "reason": "unclear"}]))[0]["notUnderstood"]
    assert kept == [{"text": long_text, "reason": "unclear"}]
    added = check(long_text, result(notUnderstood=[{"text": long_text + " ve eklenen", "reason": "unclear"}]))[0]["notUnderstood"]
    assert added == [{"text": "", "reason": "unclear"}]


def test_dates_window_and_times() -> None:
    tw = {"kind": "dates", "preset": None, "holidayId": None, "startDate": "2026-12-26", "endDate": "2026-12-27",
          "startTime": "10:00", "endTime": "18:00", "evidence": "26-27 Aralık saat 10"}
    out, dropped, _ = check("26-27 Aralık saat 10", result(timeWindow=tw))
    assert out["timeWindow"]["startDate"] == "2026-12-26" and out["timeWindow"]["startTime"] == "10:00"
    assert out["timeWindow"]["endTime"] is None and dropped == ["timeWindow.endTime"]
    past = {**tw, "startDate": "2026-12-10", "endDate": "2026-12-10", "evidence": "10 Aralık"}
    assert check("10 Aralık", result(timeWindow=past))[0]["timeWindow"]["kind"] == "unspecified"
    far = {**tw, "startDate": "2027-06-14", "endDate": "2027-06-14", "evidence": "14 Haziran"}
    assert check("14 Haziran", result(timeWindow=far))[0]["timeWindow"]["kind"] == "unspecified"


def test_special_category_text_is_never_kept() -> None:
    raw = result(notUnderstood=[{"text": "[SAĞLIK]", "reason": "special_category_masked"}])
    out, _, _ = check("annem astımlı", raw)
    assert out["notUnderstood"] == [{"text": "", "reason": "special_category_masked"}]
