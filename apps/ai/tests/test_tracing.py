"""İz bağlamı (P-08; W3C Trace Context): api'nin izi ai olay loglarında sürer, kimliksiz istekte iz yazılmaz."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from travel_ai.app import create_app
from travel_ai.config import Settings
from travel_ai.llm import ScriptedLlm
from travel_ai.tracing import parse_traceparent

from .conftest import Keys, make_token
from .parse_support import parse_payload
from .summary_support import GOOD, SUMMARY_BODY, key

RSV = "01938a70-0000-7000-8000-000000000003"
PARENT = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"


def test_parse_traceparent_vectors() -> None:
    assert parse_traceparent(PARENT) == "4bf92f3577b34da6a3ce929d0e0e4736"
    assert parse_traceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00") == "4bf92f3577b34da6a3ce929d0e0e4736"
    for bad in (
        None,
        "",
        PARENT.upper(),
        "ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
        "01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
        "00-00000000000000000000000000000000-00f067aa0ba902b7-01",
        "00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01",
        PARENT + "-x",
        PARENT[:-1],
        "00-4bf92f3577b34da6a3ce929d0e0e473g-00f067aa0ba902b7-01",
    ):
        assert parse_traceparent(bad) is None, bad


def _events(caplog: pytest.LogCaptureFixture, name: str) -> list[dict[str, object]]:
    found = [json.loads(r.getMessage()) for r in caplog.records if r.name == "travel_ai"]
    caplog.clear()
    return [e for e in found if e["event"] == name]


def test_trace_continues_from_api_and_is_not_trusted_before_auth(
    settings: Settings, keys: Keys, write_reference: Callable[..., Path], caplog: pytest.LogCaptureFixture
) -> None:
    write_reference(parse_payload())
    llm = ScriptedLlm({key(): [{"output": {"sentences": GOOD}}, {"output": {"sentences": GOOD}}]})

    def headers(**extra: str) -> dict[str, str]:
        token = make_token(keys.api, scope="ai:summarize", rsv=RSV, maxCostMicros=5_000)
        return {"authorization": f"Bearer {token}", **extra}

    with TestClient(create_app(settings, llm=llm, started_at=0.0), raise_server_exceptions=False) as c:
        caplog.clear()
        r = c.post("/internal/v1/summarize", json=SUMMARY_BODY, headers=headers(traceparent=PARENT))
        assert r.status_code == 200 and "traceparent" not in r.headers
        done = _events(caplog, "ai.summary.completed")
        assert len(done) == 1
        assert done[0]["traceId"] == "4bf92f3577b34da6a3ce929d0e0e4736"
        assert re.fullmatch(r"[0-9a-f]{16}", str(done[0]["spanId"])) and done[0]["spanId"] != "00f067aa0ba902b7"

        # Biçimi bozuk iz: yeni kök iz (gelen değer yazılmaz).
        r = c.post("/internal/v1/summarize", json=SUMMARY_BODY, headers=headers(traceparent=PARENT.upper()))
        assert r.status_code == 200
        done = _events(caplog, "ai.summary.completed")
        assert re.fullmatch(r"[0-9a-f]{32}", str(done[0]["traceId"])) and done[0]["traceId"] != "4bf92f3577b34da6a3ce929d0e0e4736"

        # Kimliği reddedilen istek: olay iz taşımaz (korelasyon sahteciliği; LOG-01).
        r = c.post("/internal/v1/summarize", json=SUMMARY_BODY, headers={"traceparent": PARENT})
        assert r.status_code == 401
        rejected = _events(caplog, "ai.auth.rejected")
        assert len(rejected) == 1 and "traceId" not in rejected[0] and "spanId" not in rejected[0]
