"""Karar özeti: olgu sözleşmesi, doğrulayıcı S1–S7, prompt, hat ve iç uç (PRD AI-04; 42 §3 UC-3)."""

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
from travel_ai.summary.facts import SummaryFacts
from travel_ai.summary.pipeline import SummaryService
from travel_ai.summary.prompt import PROMPT_VERSION, SYSTEM_PROMPT, user_message
from travel_ai.summary.validate import validate

from .conftest import Keys, make_token
from .parse_support import parse_payload
from .summary_support import FACTS, GOOD, SUMMARY_BODY, facts, key

RSV = "01938a70-0000-7000-8000-000000000002"


class _Fixed:
    configured = True
    model_ref = "scripted"

    def __init__(self, response: LlmResponse | LlmError) -> None:
        self.response = response
        self.requests: list[LlmRequest] = []

    def complete(self, request: LlmRequest) -> LlmResponse:
        self.requests.append(request)
        if isinstance(self.response, LlmError):
            raise self.response
        return self.response


def test_facts_contract_is_closed_and_numeric() -> None:
    assert facts().numbers() == {"members": 8, "d1.yes": 6, "d1.maybe": 1, "d1.no": 0, "c1.points": 21, "c1.firstChoices": 4}
    for bad in (
        {"members": 8, "date": None, "plan": None},  # oylama yok
        {**FACTS, "extra": "Ayşe"},  # bilinmeyen alan
        {**FACTS, "date": {**FACTS["date"], "leaders": [{"id": "Mayıs", "yes": 1, "maybe": 0, "no": 0}]}},  # metin kimlik
        {**FACTS, "date": {**FACTS["date"], "leaders": [{"id": "d1", "yes": 9, "maybe": 0, "no": 0}]}},  # oy > üye
        {**FACTS, "plan": {**FACTS["plan"], "leaders": [FACTS["plan"]["leaders"][0]] * 2}},  # tekrar
        {**FACTS, "members": "8"},  # katı tip
    ):
        with pytest.raises(ValidationError):
            SummaryFacts.model_validate(bad)


def test_good_summary_passes_and_each_layer_rejects() -> None:
    assert validate(GOOD, facts()) is None
    cases = [
        (GOOD * 2, "S1", "LENGTH"),
        (["{{D:d1}} önde"], "S1", "FORMAT_VIOLATION"),
        (["{{D:d1}} önde, ayrıntı www.ornek.com adresinde.", GOOD[1]], "S2", "ACTIVE_CONTENT"),
        (["{{D:d2}} önde.", GOOD[1]], "S3", "UNKNOWN_FACT_REF"),
        (["{{D:d1}} önde: {{N:c9.points}} puan.", GOOD[1]], "S3", "UNKNOWN_FACT_REF"),
        (["{{D:d1}} önde: 6 kişi uygun.", GOOD[1]], "S4", "NUMERIC_IN_TEXT"),
        (["{{D:d1}} önde: altı kişi uygun.", GOOD[1]], "S4", "NUMERIC_IN_TEXT"),
        (["Tarih {{D:d1}} olarak kesinleşti.", GOOD[1]], "S5", "FORBIDDEN_TERM"),
        (["{{D:d1}} önde.", "{{C:c1}} oylamayı kazandı."], "S5", "FORBIDDEN_TERM"),
        (["{{D:d1}} önde; rezervasyon için acele edin.", GOOD[1]], "S5", "FORBIDDEN_TERM"),
        (["{{D:d1}} önde ve Ayşe de katılıyor.", GOOD[1]], "S6", "UNKNOWN_ENTITY"),
        (["{{D:d1}} is the best date for the group.", GOOD[1]], "S7", "LANGUAGE"),
        ([GOOD[0]], "S7", "MISSING_LEADER"),
        ([GOOD[1]], "S7", "MISSING_LEADER"),
    ]
    for sentences, layer, reason in cases:
        r = validate(sentences, facts())
        assert r is not None and (r.layer, r.reasons[0]) == (layer, reason), sentences
    # Yalnız tarih oylaması olan özet aday anmak zorunda değil.
    assert validate([GOOD[0]], facts(plan=None)) is None


def test_prompt_carries_only_numbers_and_ids() -> None:
    msg = user_message(facts())
    assert msg.startswith("<facts>") and msg.endswith("</facts>")
    body = json.loads(msg.removeprefix("<facts>").removesuffix("</facts>"))
    assert msg.isascii()  # yalnız sayı ve kısa kimlik; Türkçe metin yok
    assert set(body) == {"members", "date", "plan"} and "Mayıs" not in msg
    assert PROMPT_VERSION.startswith("summary-1.") and "{{D:d1}}" in SYSTEM_PROMPT


def test_pipeline_outcomes(capsys: pytest.CaptureFixture[str]) -> None:
    ok = SummaryService(_Fixed(LlmResponse("end", text=json.dumps({"sentences": GOOD}))))
    outcome = ok.run(facts())
    assert outcome.status == "ok" and outcome.sentences == GOOD and outcome.usage.llm_calls == 1
    request = ok.llm.requests[0]  # type: ignore[attr-defined]
    assert request.purpose == "summary" and request.tools == [] and request.max_output_tokens == 300
    bad = SummaryService(_Fixed(LlmResponse("end", text=json.dumps({"sentences": ["{{D:d1}} önde, 6 kişi uygun."]}))))
    outcome = bad.run(facts(plan=None))
    assert outcome.status == "rejected" and outcome.rejection is not None and outcome.rejection.layer == "S4"
    for response, reason in (
        (LlmResponse("end", text='{"sentences": [], "x": 1}'), "schema"),
        (LlmResponse("refusal"), "refusal"),
        (LlmResponse("max_tokens"), "max_tokens"),
        (LlmError("timeout"), "timeout"),
    ):
        outcome = SummaryService(_Fixed(response)).run(facts())
        assert (outcome.status, outcome.failure, outcome.usage.llm_calls) == ("failed", reason, 1)
    out = capsys.readouterr()
    assert "önde" not in out.out + out.err


def auth(keys: Keys, **claims: object) -> dict[str, str]:
    return {"authorization": f"Bearer {make_token(keys.api, **claims)}"}


def test_summarize_route(settings: Settings, keys: Keys, write_reference: Callable[..., Path]) -> None:
    write_reference(parse_payload())
    scripts = {
        key(): [{"output": {"sentences": GOOD}}],
        key(facts(plan=None)): [{"output": {"sentences": ["{{D:d1}} kesinleşti."]}}],
        key(facts(date=None)): [{"stopReason": "refusal"}],
    }
    llm = ScriptedLlm(scripts)

    def headers() -> dict[str, str]:
        return auth(keys, scope="ai:summarize", rsv=RSV, maxCostMicros=5_000)

    with TestClient(create_app(settings, llm=llm, started_at=0.0), raise_server_exceptions=False) as c:
        r = c.post("/internal/v1/summarize", json=SUMMARY_BODY, headers=headers())
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok" and body["sentences"] == GOOD and body["model"] == "scripted"
        assert body["promptVersion"] == PROMPT_VERSION and body["usage"]["llmCalls"] == 1
        r = c.post("/internal/v1/summarize", json={"facts": {**FACTS, "plan": None}}, headers=headers())
        assert r.json()["status"] == "rejected" and r.json()["rejection"]["reasons"] == ["FORBIDDEN_TERM"]
        r = c.post("/internal/v1/summarize", json={"facts": {**FACTS, "date": None}}, headers=headers())
        assert (r.status_code, r.json()["code"], r.json()["reason"]) == (502, "llm_failed", "refusal")
        for bad in ({"facts": {**FACTS, "note": "Gizli Değer"}}, {"facts": {**FACTS, "members": "Gizli Değer"}}, {}):
            r = c.post("/internal/v1/summarize", json=bad, headers=headers())
            assert r.status_code == 422 and "Gizli" not in r.text
        # Kapsam: anlatım kapsamıyla özet çağrılamaz.
        r = c.post("/internal/v1/summarize", json=SUMMARY_BODY, headers=auth(keys, scope="ai:narrate", rsv=RSV, maxCostMicros=5_000))
        assert r.status_code == 403
    assert llm.calls == 3
