"""ai servisinin HTTP yüzü (42 §2; İL-12, EXC-01, LOG-02, INP-01, AI-03): önce meşru istek, sonra tek değişken."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from travel_ai.app import create_app
from travel_ai.config import Settings

from .conftest import Keys, make_token

RSV = "01938a30-1111-7aaa-8bbb-000000000001"
SECRET_TEXT = "Ayşe ile 0532 123 45 67"


def client(settings: Settings) -> TestClient:
    return TestClient(create_app(settings), raise_server_exceptions=False)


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


def test_llm_routes_require_reservation_and_are_not_wired_yet(settings: Settings, keys: Keys) -> None:
    with client(settings) as c:
        for path, scope in (("parse", "ai:parse"), ("narrate", "ai:narrate"), ("summarize", "ai:summarize")):
            r = c.post(f"/internal/v1/{path}", json={}, headers=auth(keys, scope=scope))
            assert (r.status_code, r.json()["code"]) == (403, "budget_reservation_missing"), path
            r = c.post(f"/internal/v1/{path}", json={}, headers=auth(keys, scope=scope, rsv=RSV, maxCostMicros=1000))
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
