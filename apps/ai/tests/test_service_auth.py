"""Servis JWT sözleşmesi (TOK-01, TOK-02, ARC-04, AI-03): meşru token geçer; tek değişken değişince reddedilir."""

from __future__ import annotations

import base64
import json

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from travel_ai.service_auth import AuthError, ReplayCache, ServiceTokenVerifier

from .conftest import Keys, make_token

NOW = 1_800_000_000.0
RSV = "01938a30-1111-7aaa-8bbb-000000000001"


def verifier(keys: Keys, now: float = NOW, replay: ReplayCache | None = None, started_at: float = NOW - 600) -> ServiceTokenVerifier:
    return ServiceTokenVerifier(keys.public(), clock=lambda: now, replay=replay, started_at=started_at)


def code_of(v: ServiceTokenVerifier, token: str | None, scope: str = "ai:mask") -> tuple[int, str]:
    with pytest.raises(AuthError) as err:
        v.verify(None if token is None else f"Bearer {token}", scope)
    return err.value.status, err.value.code


def test_legitimate_tokens_pass(keys: Keys) -> None:
    v = verifier(keys)
    caller = v.verify(f"Bearer {make_token(keys.api, now=NOW)}", "ai:mask")
    assert (caller.issuer, caller.scopes, caller.rsv) == ("api", frozenset({"ai:mask"}), None)
    worker = v.verify(f"Bearer {make_token(keys.worker, kid='worker', now=NOW, scope='ai:summarize', rsv=RSV, maxCostMicros=5000)}", "ai:summarize")
    assert (worker.issuer, worker.rsv, worker.max_cost_micros) == ("worker", RSV, 5000)


def test_header_and_signature(keys: Keys) -> None:
    v = verifier(keys)
    assert code_of(v, None) == (401, "token_missing")
    assert code_of(v, make_token(keys.api, now=NOW, headers={"typ": "JWT"})) == (401, "token_invalid")
    # Başka amaçlı ya da bilinmeyen anahtar; api'nin token'ı worker kimliğiyle; iss/kid uyuşmazlığı.
    assert code_of(v, make_token(keys.api, kid="admin", now=NOW)) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, kid="worker", now=NOW)) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, now=NOW, iss="worker")) == (401, "token_invalid")
    assert code_of(v, make_token(Ed25519PrivateKey.generate(), now=NOW)) == (401, "token_invalid")
    # alg=none ve imzasız token.
    header = base64.urlsafe_b64encode(json.dumps({"alg": "none", "typ": "svc+jwt", "kid": "api"}).encode()).rstrip(b"=").decode()
    body = make_token(keys.api, now=NOW).split(".")[1]
    assert code_of(v, f"{header}.{body}.") == (401, "token_invalid")
    assert code_of(v, "x" * 5000) == (401, "token_invalid")


def test_claims_and_time(keys: Keys) -> None:
    v = verifier(keys)
    assert code_of(v, make_token(keys.api, now=NOW, aud="api")) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, now=NOW, jti=None)) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, now=NOW, jti="kisa")) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, now=NOW, scope="ai:mask ai:admin")) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, now=NOW, ttl=61)) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, now=NOW + 30)) == (401, "token_invalid")
    assert code_of(v, make_token(keys.api, now=NOW - 40)) == (401, "token_expired")
    # Tolerans içi saat kayması geçer.
    v.verify(f"Bearer {make_token(keys.api, now=NOW + 4)}", "ai:mask")


def test_replay_and_scope(keys: Keys) -> None:
    v = verifier(keys)
    token = make_token(keys.api, now=NOW)
    v.verify(f"Bearer {token}", "ai:mask")
    assert code_of(v, token) == (401, "token_replayed")
    assert code_of(v, make_token(keys.api, now=NOW), "ai:parse") == (403, "insufficient_scope")


def test_llm_scopes_need_budget_reservation(keys: Keys) -> None:
    v = verifier(keys)
    for scope in ("ai:parse", "ai:narrate", "ai:summarize"):
        assert code_of(v, make_token(keys.api, now=NOW, scope=scope), scope) == (403, "budget_reservation_missing")
        assert code_of(v, make_token(keys.api, now=NOW, scope=scope, rsv=RSV), scope) == (403, "budget_reservation_missing")
        assert code_of(v, make_token(keys.api, now=NOW, scope=scope, rsv=RSV, maxCostMicros=0), scope) == (403, "budget_reservation_missing")
        assert code_of(v, make_token(keys.api, now=NOW, scope=scope, rsv="x", maxCostMicros=10), scope) == (403, "budget_reservation_missing")
        v.verify(f"Bearer {make_token(keys.api, now=NOW, scope=scope, rsv=RSV, maxCostMicros=10)}", scope)


def test_replay_cache_is_bounded_and_fails_closed(keys: Keys) -> None:
    cache = ReplayCache(capacity=2)
    v = verifier(keys, replay=cache)
    v.verify(f"Bearer {make_token(keys.api, now=NOW)}", "ai:mask")
    v.verify(f"Bearer {make_token(keys.api, now=NOW)}", "ai:mask")
    assert code_of(v, make_token(keys.api, now=NOW)) == (503, "replay_cache_full")
    # Süresi dolanlar temizlenince yer açılır.
    later = verifier(keys, now=NOW + 120, replay=cache)
    later.verify(f"Bearer {make_token(keys.api, now=NOW + 120)}", "ai:mask")


def test_restart_rejects_tokens_issued_before_process_start(keys: Keys) -> None:
    """D2-08 (TOK-02, AUT-05): yeniden başlatma önbelleği boşaltır; önceki sürecin görmüş olabileceği token geçmez."""
    old = verifier(keys)
    token = make_token(keys.api, now=NOW - 2)
    assert old.verify(f"Bearer {token}", "ai:mask").issuer == "api"
    # Süreç yeniden başladı: aynı token (ömrü dolmamış) yeni süreçte 503; yeni imzalanan token geçer.
    clock = [NOW]
    fresh = ServiceTokenVerifier(keys.public(), clock=lambda: clock[0])
    assert code_of(fresh, token) == (503, "replay_window")
    # Tolerans içinde (eski süreç iat ≤ şimdi + 5 kabul ederdi) imzalanan token da geçmez.
    assert code_of(fresh, make_token(keys.api, now=NOW + 4)) == (503, "replay_window")
    clock[0] = NOW + 6
    assert fresh.verify(f"Bearer {make_token(keys.api, now=NOW + 6)}", "ai:mask").issuer == "api"
