"""Anlatım: olgu sözleşmesi, doğrulayıcı V1–V7, prompt, hat ve iç uç (PRD AI-02; 42 §6, §7, §14)."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from travel_ai.app import create_app
from travel_ai.config import Settings
from travel_ai.llm import LlmError, LlmRequest, LlmResponse, ScriptedLlm
from travel_ai.narrate.pipeline import NarrateService
from travel_ai.narrate.prompt import PROMPT_VERSION, SYSTEM_PROMPT, user_message
from travel_ai.narrate.validate import NUMBER_WORDS, forbidden, has_number, validate

from .conftest import Keys, make_token
from .narrate_support import FACTS, GOOD, NARRATE_BODY, facts, key
from .parse_support import parse_payload, parse_snapshot

RSV = "01938a70-0000-7000-8000-000000000001"


def test_facts_contract_is_closed() -> None:
    assert facts().subtype == "bungalow"
    for bad in (
        {"extra": 1},
        {"facts": ["price"]},
        {"names": ["owner"]},
        {"warnings": ["storm", "storm"]},
        {"subtype": "Bungalov Evi"},
        {"tags": ["x"] * 13},
        {"weather": "hot"},
        {"dayTrip": "false"},
    ):
        with pytest.raises(ValidationError):
            facts(**bad)


def test_good_narration_passes() -> None:
    assert validate(GOOD, facts()) is None


@pytest.mark.parametrize(
    ("sentence", "layer", "reason"),
    [
        ("a" * 451 + ".", "V1", "LENGTH"),
        (" Baş boşluklu cümle.", "V1", "FORMAT_VIOLATION"),
        ("Nokta yok", "V1", "FORMAT_VIOLATION"),
        ("İki cümle. Burada var.", "V1", "FORMAT_VIOLATION"),
        ("Gizli​karakter var.", "V1", "FORMAT_VIOLATION"),
        ("Yön ‮değiştirici var.", "V1", "FORMAT_VIOLATION"),
        ("Ayrıntı için https://ornek.test adresine bak.", "V2", "ACTIVE_CONTENT"),
        ("Ayrıntı için ornek.com sitesine bak.", "V2", "ACTIVE_CONTENT"),
        ("Yaz bize: kisi@ornek.test.", "V2", "ACTIVE_CONTENT"),
        ("Güzel bir <b>yer</b>.", "V2", "ACTIVE_CONTENT"),
        ("Bak [burada](javascript:x).", "V2", "ACTIVE_CONTENT"),
        ("Yol {{F:distanceKm}} uzunlukta.", "V3", "UNKNOWN_FACT_REF"),
        ("Toplam {{F:totalRange}} tutuyor.", "V3", "UNKNOWN_FACT_REF"),
        ("Sahibi {{P:owner}} karşılıyor.", "V3", "UNKNOWN_FACT_REF"),
        ("Bu {F:tempMax} gibi.", "V3", "UNKNOWN_FACT_REF"),
        ("Yol 95 dakika sürüyor.", "V4", "NUMERIC_IN_TEXT"),
        ("Yol iki saat sürüyor.", "V4", "NUMERIC_IN_TEXT"),
        ("Bu ikinci en iyi seçenek.", "V4", "NUMERIC_IN_TEXT"),
        ("Yağış yüzde elli.", "V4", "NUMERIC_IN_TEXT"),
        ("Yol bir buçuk saat.", "V4", "NUMERIC_IN_TEXT"),
        ("Altı kişilik bir yer.", "V4", "NUMERIC_IN_TEXT"),
        ("Kişi başı ³ yüksek.", "V4", "NUMERIC_IN_TEXT"),
        ("Bu bir paket tatil.", "V5", "FORBIDDEN_TERM"),
        ("Rezervasyon için acele et.", "V5", "FORBIDDEN_TERM"),
        ("Bölgedeki en ucuz seçenek.", "V5", "FORBIDDEN_TERM"),
        ("Her şey dahil bir konaklama.", "V5", "FORBIDDEN_TERM"),
        ("Hafta sonu boş yer bulunuyor.", "V5", "FORBIDDEN_TERM"),
        ("Bu fırsatı kaçırma.", "V5", "FORBIDDEN_TERM"),
        ("Yakında Sapanca gölü var.", "V6", "UNKNOWN_ENTITY"),
        ("Yakında Ahmet'in kampı var.", "V6", "UNKNOWN_ENTITY"),
        ("This is a quiet place near the lake.", "V7", "LANGUAGE"),
        ("مكان هادئ جميل.", "V7", "LANGUAGE"),
    ],
)
def test_each_layer_rejects(sentence: str, layer: str, reason: str) -> None:
    rejection = validate([GOOD[0], sentence], facts(facts=["driveMinutes", "tempMax"], warnings=[]))
    assert rejection is not None
    assert (rejection.layer, rejection.reasons) == (layer, (reason,))
    assert rejection.sentence_index in (1, None)


def test_number_word_list_spares_common_words() -> None:
    for word in ("onlar", "altında", "yüzme", "yüzey", "bina", "binicilik", "onay", "beşik", "birkaç", "birinci", "ilk"):
        assert word not in NUMBER_WORDS, word
        assert not has_number(f"Bu {word} yerinde.")
    for word in ("iki", "ikişer", "üçüncü", "dörtlü", "yarım", "on", "onuncu", "yüzde", "binlerce", "altı"):
        assert has_number(f"Bu {word} yerinde."), word


def test_forbidden_terms_ignore_placeholders_and_match_word_starts() -> None:
    assert not forbidden("{{P:name}} göl kenarında.")
    assert forbidden("Garantili bir hafta sonu.")
    assert not forbidden("Kampta paylaşım alanı var.")
    assert forbidden("Satın almadan önce bak.")


def test_proper_nouns_and_required_warnings() -> None:
    f = facts()
    assert validate(["Cumartesi ve Pazar günleri {{W:storm}}."], f) is None
    rejection = validate(["Cumartesi sakin geçecek."], f)
    assert rejection is not None and (rejection.layer, rejection.reasons) == ("V7", ("MISSING_REQUIRED_WARNING",))
    assert validate(["{{P:name}} Aralık ayında sakin {{W:storm}}."], f) is None


def test_prompt_carries_no_values_and_maps_tag_labels() -> None:
    message = user_message(facts(), parse_snapshot())
    view = json.loads(message.removeprefix("<facts>").removesuffix("</facts>"))
    assert view["tags"] == ["Göl kenarı", "Sakin"]  # pakette olmayan etiket düşer
    assert view["facts"] == FACTS["facts"] and view["names"] == ["name", "region"]
    assert not any(ch.isdigit() for ch in message)
    assert PROMPT_VERSION.startswith("narrate-1.") and "<facts>" in SYSTEM_PROMPT


class _Fixed:
    configured = True
    model_ref = "fixed"

    def __init__(self, response: LlmResponse | Exception) -> None:
        self.response = response
        self.requests: list[LlmRequest] = []

    def complete(self, request: LlmRequest) -> LlmResponse:
        self.requests.append(request)
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


def test_pipeline_outcomes(capsys: pytest.CaptureFixture[str]) -> None:
    snap = parse_snapshot()
    ok = NarrateService(_Fixed(LlmResponse("end", text=json.dumps({"sentences": GOOD}))))
    outcome = ok.run(facts(), snap)
    assert outcome.status == "ok" and outcome.sentences == GOOD and outcome.usage.llm_calls == 1
    request = ok.llm.requests[0]  # type: ignore[attr-defined]
    assert request.purpose == "narrate" and request.tools == [] and request.output_schema is not None

    bad = NarrateService(_Fixed(LlmResponse("end", text=json.dumps({"sentences": ["Yol 95 dakika."]}))))
    outcome = bad.run(facts(warnings=[]), snap)
    assert outcome.status == "rejected" and outcome.rejection is not None and outcome.rejection.layer == "V4"
    for response, reason in (
        (LlmResponse("end", text='{"sentences": [], "x": 1}'), "schema"),
        (LlmResponse("end", text="düz metin"), "schema"),
        (LlmResponse("refusal"), "refusal"),
        (LlmResponse("max_tokens"), "max_tokens"),
        (LlmResponse("tool_use"), "provider_error"),
        (LlmError("timeout"), "timeout"),
    ):
        outcome = NarrateService(_Fixed(response)).run(facts(), snap)
        assert (outcome.status, outcome.failure, outcome.usage.llm_calls) == ("failed", reason, 1)
    out = capsys.readouterr()
    assert "dakika" not in out.out + out.err and "bungalov" not in out.out + out.err


def auth(keys: Keys, **claims: object) -> dict[str, str]:
    return {"authorization": f"Bearer {make_token(keys.api, **claims)}"}


def test_narrate_route(settings: Settings, keys: Keys, write_reference: Callable[..., Path]) -> None:
    write_reference(parse_payload())
    scripts = {
        key(): [{"output": {"sentences": GOOD}}],
        key(facts(warnings=[])): [{"output": {"sentences": ["Yol 95 dakika."]}}],
        key(facts(subtype="campsite")): [{"stopReason": "refusal"}],
    }
    llm = ScriptedLlm(scripts)
    def headers() -> dict[str, str]:
        return auth(keys, scope="ai:narrate", rsv=RSV, maxCostMicros=10_000)

    with TestClient(create_app(settings, llm=llm, started_at=0.0), raise_server_exceptions=False) as c:
        r = c.post("/internal/v1/narrate", json=NARRATE_BODY, headers=headers())
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok" and body["sentences"] == GOOD and body["model"] == "scripted"
        assert body["promptVersion"] == PROMPT_VERSION and body["usage"]["llmCalls"] == 1

        r = c.post("/internal/v1/narrate", json={"facts": {**FACTS, "warnings": []}}, headers=headers())
        assert r.json()["status"] == "rejected"
        assert r.json()["rejection"] == {"layer": "V4", "reasons": ["NUMERIC_IN_TEXT"], "sentenceIndex": 0}

        r = c.post("/internal/v1/narrate", json={"facts": {**FACTS, "subtype": "campsite"}}, headers=headers())
        assert (r.status_code, r.json()["code"], r.json()["reason"]) == (502, "llm_failed", "refusal")

        for body in (
            {"facts": {**FACTS, "extra": "Gizli Değer"}},
            {"facts": {**FACTS, "names": ["Gizli Değer"]}},
            {"facts": {**FACTS, "subtype": "Gizli Değer"}},
            {},
        ):
            r = c.post("/internal/v1/narrate", json=body, headers=headers())
            assert r.status_code == 422
            assert "Gizli" not in r.text  # girdi değeri yansıtılmaz
    assert llm.calls == 3
