"""ai servisinin HTTP yüzü (42 §2; İL-12, EXC-01, LOG-02, INP-01, AI-03): önce meşru istek, sonra tek değişken."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from travel_ai.app import create_app
from travel_ai.config import Settings
from travel_ai.llm import ScriptedLlm, script_key

from .conftest import Keys, make_token
from .narrate_support import NARRATE_BODY
from .summary_support import SUMMARY_BODY
from .parse_support import EXAMPLE, EXAMPLE_TEXT, KADIKOY, masker, parse_payload, parse_snapshot

RSV = "01938a30-1111-7aaa-8bbb-000000000001"
SECRET_TEXT = "Ayşe ile 0532 123 45 67"


def client(settings: Settings) -> TestClient:
    return TestClient(create_app(settings, started_at=0.0), raise_server_exceptions=False)


def auth(keys: Keys, **claims: object) -> dict[str, str]:
    return {"authorization": f"Bearer {make_token(keys.api, **claims)}"}


def test_health_readiness_and_mask(settings: Settings, keys: Keys, write_reference: Callable[..., Path]) -> None:
    write_reference()
    with client(settings) as c:
        assert c.get("/healthz").json() == {"status": "ok"}
        assert c.get("/readyz").json() == {"status": "ready", "snapshotVersion": "0123456789abcdef"}
        r = c.post("/internal/v1/mask", json={"text": "Kartal'dan Ayşe ile, tel 0532 123 45 67, astımlıyım"}, headers=auth(keys))
        assert r.status_code == 200
        assert r.headers["cache-control"] == "no-store"
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.json() == {
            "masked": "Kartal'dan [AD1] ile, tel [TELEFON], [SAĞLIK]",
            "blocked": False,
            "counts": {"health": 1, "name": 1, "phone": 1},
            "sensitiveOmitted": True,
            "snapshotVersion": "0123456789abcdef",
            "maskingVersion": 1,
        }
        blocked = c.post("/internal/v1/mask", json={"text": "hesap 12345678"}, headers=auth(keys))
        assert blocked.json()["masked"] is None and blocked.json()["blocked"] is True


def test_not_ready_without_package_and_mask_fails_closed(settings: Settings, keys: Keys) -> None:
    with client(settings) as c:
        assert c.get("/healthz").status_code == 200
        r = c.get("/readyz")
        assert (r.status_code, r.json()["code"]) == (503, "not_ready")
        r = c.post("/internal/v1/mask", json={"text": "merhaba"}, headers=auth(keys))
        assert (r.status_code, r.json()["code"]) == (503, "snapshot_unavailable")


def test_documentation_routes_are_absent(settings: Settings) -> None:
    with client(settings) as c:
        for path in ("/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect"):
            assert c.get(path).status_code == 404, path


def test_identity_and_scope(settings: Settings, keys: Keys, write_reference: Callable[..., Path]) -> None:
    write_reference()
    with client(settings) as c:
        body = {"text": "merhaba"}
        r = c.post("/internal/v1/mask", json=body)
        assert (r.status_code, r.json()["code"]) == (401, "token_missing")
        assert r.headers["www-authenticate"] == 'Bearer error="invalid_token"'
        r = c.post("/internal/v1/mask", json=body, headers={"authorization": f"Bearer {make_token(keys.worker, kid='api')}"})
        assert (r.status_code, r.json()["code"]) == (401, "token_invalid")
        r = c.post("/internal/v1/mask", json=body, headers=auth(keys, scope="ai:eval"))
        assert (r.status_code, r.json()["code"]) == (403, "insufficient_scope")
        headers = auth(keys)
        assert c.post("/internal/v1/mask", json=body, headers=headers).status_code == 200
        r = c.post("/internal/v1/mask", json=body, headers=headers)
        assert (r.status_code, r.json()["code"]) == (401, "token_replayed")
        # Kimlik, gövde doğrulamasından önce: kimliksiz bozuk gövde 401, 422 değil.
        assert c.post("/internal/v1/mask", json={"x": 1}).status_code == 401


def test_restarted_process_rejects_tokens_signed_before_start(settings: Settings, keys: Keys, write_reference: Callable[..., Path]) -> None:
    """D2-08: varsayılan başlangıç anı süreç saatinden; önceki sürecin görmüş olabileceği token 503, yenisi 200."""
    write_reference()
    import time

    start = time.time()
    clock = [start]
    with TestClient(create_app(settings, clock=lambda: clock[0]), raise_server_exceptions=False) as c:
        before = {"authorization": f"Bearer {make_token(keys.api, now=start - 1)}"}
        r = c.post("/internal/v1/mask", json={"text": "merhaba"}, headers=before)
        assert (r.status_code, r.json()["code"]) == (503, "replay_window")
        # Pencere bitene kadar hazır değil: yönlendirici ve testler istek göndermez.
        assert c.get("/readyz").status_code == 503
        clock[0] = start + 6
        assert c.get("/readyz").status_code == 200
        after = {"authorization": f"Bearer {make_token(keys.api, now=start + 6)}"}
        assert c.post("/internal/v1/mask", json={"text": "merhaba"}, headers=after).status_code == 200


def test_status_reports_versions_and_never_calls_the_model(
    settings: Settings, keys: Keys, write_reference: Callable[..., Path], tmp_path: Path
) -> None:
    """ADM-11: panelin okuduğu durum. Yalnız `ai:status` kapsamı; model çağrılmaz, istem metni dönmez."""
    write_reference()
    llm = ScriptedLlm({})
    with TestClient(create_app(settings, started_at=0.0, llm=llm), raise_server_exceptions=False) as c:
        assert c.post("/internal/v1/status", json={}, headers=auth(keys)).status_code == 403
        assert c.post("/internal/v1/status", json={}).status_code == 401
        assert c.post("/internal/v1/status", json={"text": "x"}, headers=auth(keys, scope="ai:status")).status_code == 422
        body = c.post("/internal/v1/status", json={}, headers=auth(keys, scope="ai:status")).json()
    assert body["ready"] is True and body["llm"] == {"configured": True, "model": "scripted"} and llm.calls == 0
    assert body["reference"] == {
        "version": "0123456789abcdef",
        "generatedAt": "2026-12-17T02:35:00+00:00",
        "tagVocabularyVersion": 1,
        "maskingVersion": 1,
    }
    assert body["eval"]["promptVersions"] == body["promptVersions"] and body["eval"]["mode"] == "cassette"

    # Referans paketi yokken de yanıt verir: panel "çalışmıyor" yerine nedenini gösterir.
    (tmp_path / "reference.json").unlink()
    with client(settings) as c:
        body = c.post("/internal/v1/status", json={}, headers=auth(keys, scope="ai:status")).json()
    assert body["ready"] is False and body["reference"] is None and body["llm"] == {"configured": False, "model": "none"}


PARSE_BODY = {"text": EXAMPLE_TEXT, "now": "2026-12-17T12:00:00+03:00"}


def test_llm_routes_require_reservation_and_model(settings: Settings, keys: Keys) -> None:
    with client(settings) as c:
        for path, scope in (("parse", "ai:parse"), ("narrate", "ai:narrate"), ("summarize", "ai:summarize")):
            body = {"parse": PARSE_BODY, "narrate": NARRATE_BODY, "summarize": SUMMARY_BODY}[path]
            r = c.post(f"/internal/v1/{path}", json=body, headers=auth(keys, scope=scope))
            assert (r.status_code, r.json()["code"]) == (403, "budget_reservation_missing"), path
            r = c.post(f"/internal/v1/{path}", json=body, headers=auth(keys, scope=scope, rsv=RSV, maxCostMicros=1000))
            assert (r.status_code, r.json()["code"]) == (503, "llm_not_configured"), path
            r = c.post(f"/internal/v1/{path}", json={}, headers=auth(keys, scope="ai:mask"))
            assert r.status_code == 403, path


def test_body_rules_and_no_input_echo(
    settings: Settings, keys: Keys, write_reference: Callable[..., Path], capsys: pytest.CaptureFixture[str]
) -> None:
    write_reference()
    with client(replace(settings, max_body_bytes=2048)) as c:
        r = c.post("/internal/v1/mask", content=b'{"text":"' + b"a" * 3000 + b'"}', headers={**auth(keys), "content-type": "application/json"})
        assert (r.status_code, r.json()["code"]) == (413, "payload_too_large")
        r = c.post("/internal/v1/mask", content=b"text=x", headers={**auth(keys), "content-type": "application/x-www-form-urlencoded"})
        assert (r.status_code, r.json()["code"]) == (415, "unsupported_media_type")
        r = c.post("/internal/v1/mask", json={"text": SECRET_TEXT, "model": "x"}, headers=auth(keys))
        assert r.status_code == 422
        assert r.headers["content-type"].startswith("application/problem+json")
        assert SECRET_TEXT not in r.text and "0532" not in r.text
        assert [e["pointer"] for e in r.json()["errors"]] == ["/model"]
        r = c.post("/internal/v1/mask", json={"text": "a" * 501}, headers=auth(keys))
        assert (r.status_code, r.json()["errors"][0]["pointer"]) == (422, "/text")
        assert "aaaa" not in r.text
        r = c.post("/internal/v1/mask", json={"text": 5}, headers=auth(keys))
        assert r.status_code == 422
        # Metin hiçbir log satırına yazılmaz (LOG-02).
        c.post("/internal/v1/mask", json={"text": SECRET_TEXT}, headers=auth(keys))
        c.post("/internal/v1/mask", json={"text": "hesap 12345678"}, headers=auth(keys))
    out = capsys.readouterr()
    for needle in ("Ayşe", "0532", "12345678", "[AD1]"):
        assert needle not in out.out + out.err, needle


def parse_client(settings: Settings, steps: dict[str, list[dict[str, object]]]) -> tuple[TestClient, ScriptedLlm]:
    llm = ScriptedLlm(steps)
    return TestClient(create_app(settings, llm=llm, started_at=0.0), raise_server_exceptions=False), llm


def scripted(text: str, steps: list[dict[str, object]]) -> dict[str, list[dict[str, object]]]:
    masked = masker(parse_snapshot()).mask(text).masked
    assert masked is not None
    return {script_key(masked): steps}


def test_parse_returns_sanitized_result_and_usage(
    settings: Settings, keys: Keys, write_reference: Callable[..., Path], capsys: pytest.CaptureFixture[str]
) -> None:
    write_reference(parse_payload())
    tool = {"toolCalls": [{"name": "resolve_district", "arguments": {"query": "Kadıköy", "provinceHint": None}}]}
    c, llm = parse_client(settings, scripted(EXAMPLE_TEXT, [tool, {"output": EXAMPLE}]))
    headers = auth(keys, scope="ai:parse", rsv=RSV, maxCostMicros=20_000)
    with c:
        r = c.post("/internal/v1/parse", json=PARSE_BODY, headers=headers)
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    body = r.json()
    assert body["status"] == "ok" and body["result"]["origin"]["districtId"] == KADIKOY
    assert body["dropped"] == [] and body["inferred"] == [] and body["sensitiveOmitted"] is False
    assert body["promptVersion"].startswith("parse-1.") and body["snapshotVersion"] == "0123456789abcdef"
    assert body["tagVocabularyVersion"] == 1 and body["model"] == "scripted"
    assert body["usage"]["llmCalls"] == 2 and body["usage"]["toolCalls"] == 1
    assert llm.calls == 2
    out = capsys.readouterr()
    assert "Kadıköy" not in out.out + out.err and "köpek" not in out.out + out.err


def test_parse_failures_and_input_rules(settings: Settings, keys: Keys, write_reference: Callable[..., Path]) -> None:
    write_reference(parse_payload())
    c, llm = parse_client(settings, scripted(EXAMPLE_TEXT, [{"raw": "not json"}]))
    headers = auth(keys, scope="ai:parse", rsv=RSV, maxCostMicros=20_000)
    with c:
        r = c.post("/internal/v1/parse", json=PARSE_BODY, headers=headers)
        assert r.status_code == 502 and r.headers["content-type"].startswith("application/problem+json")
        assert (r.json()["code"], r.json()["reason"], r.json()["usage"]["llmCalls"]) == ("llm_failed", "schema", 1)
        assert "not json" not in r.text
        # Maskeleme engelledi: model çağrılmaz, 200 `blocked`.
        r = c.post("/internal/v1/parse", json={**PARSE_BODY, "text": "hesabım 1234567890123"}, headers=auth(keys, scope="ai:parse", rsv=RSV, maxCostMicros=20_000))
        assert (r.status_code, r.json()["status"], r.json()["result"]) == (200, "blocked", None)
        assert llm.calls == 1
        # Saat dilimsiz `now`, fazla alan ve uzun metin reddedilir; girdi yansıtılmaz.
        for bad, pointer in (
            ({**PARSE_BODY, "now": "2026-12-17T12:00:00"}, "/now"),
            ({**PARSE_BODY, "model": "x"}, "/model"),
            ({**PARSE_BODY, "text": "a" * 501}, "/text"),
        ):
            r = c.post("/internal/v1/parse", json=bad, headers=auth(keys, scope="ai:parse", rsv=RSV, maxCostMicros=20_000))
            assert (r.status_code, r.json()["errors"][0]["pointer"]) == (422, pointer)
            assert "Kadıköy" not in r.text
        assert llm.calls == 1


def test_parse_needs_reference_package(settings: Settings, keys: Keys) -> None:
    c, llm = parse_client(settings, {})
    with c:
        r = c.post("/internal/v1/parse", json=PARSE_BODY, headers=auth(keys, scope="ai:parse", rsv=RSV, maxCostMicros=20_000))
    assert (r.status_code, r.json()["code"]) == (503, "snapshot_unavailable") and llm.calls == 0
