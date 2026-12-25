"""Servis JWT doğrulaması (42 §2 "Servis kimliği"; 40 §8.8; TOK-01, TOK-02, ARC-04, AI-03).

Sözleşme (api ve worker aynı biçimde imzalar):
- Başlık: `alg=EdDSA` (Ed25519), `typ=svc+jwt`, `kid` = çağıran (`api` ya da `worker`). Anahtar yalnız yapılandırmadaki
  kümeden `kid` ile seçilir; token'dan anahtar ya da adres türetilmez. `iss` `kid` ile aynı olmalı.
- Alanlar: `aud=ai`, `iat`, `exp` (ömür ≤ 60 sn), `jti` (tekrar oynatmaya karşı süreç içi önbellekte tutulur),
  `scope` (boşlukla ayrılmış; bilinmeyen kapsam reddedilir). LLM çağıran kapsamlarda `rsv` (bütçe rezervasyonu) ve
  `maxCostMicros` zorunlu; yoksa 403 `budget_reservation_missing` (AI-03: rezervasyonsuz ücretli çağrı yok).
- Saat alanları sunucunun saatine göre ±5 sn toleransla denetlenir. Hata yanıtı ayrıntı vermez (EXC-01).
- Tekrar önbelleği süreç içidir (D2-08; TOK-02, AUT-05): servis tek süreç ve tek kopya çalışır (`__main__`
  `workers=1`; `WEB_CONCURRENCY` > 1 ise başlamaz; çok kopya için ortak depo gerekir, 42 §2). Yeniden başlatmada
  önbellek boşalır; önceki sürecin görmüş olabileceği token kabul edilmesin diye `iat`'ı süreç başlangıcı + tolerans
  anından önce olan token reddedilir (503 `replay_window`; çağıran yeniden dener). Eski süreç `iat ≤ şimdi + 5 sn`
  kuralıyla çalıştığından gördüğü her token'ın `iat`'ı yeni sürecin başlangıcı + 5 sn'den küçüktür. Bu pencere
  bitene kadar `/readyz` 503 döner; yönlendirici ve testler hazır olmayan sürece istek göndermez.
"""

from __future__ import annotations

import math
import re
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass

import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

AUDIENCE = "ai"
TOKEN_TYPE = "svc+jwt"
MAX_TTL_SECONDS = 60
LEEWAY_SECONDS = 5
MAX_TOKEN_LENGTH = 4096
SCOPES = frozenset({"ai:mask", "ai:parse", "ai:narrate", "ai:summarize", "ai:eval", "ai:status"})
LLM_SCOPES = frozenset({"ai:parse", "ai:narrate", "ai:summarize"})
# Tek çağrının maliyet tavanı için akıl sağlığı sınırı (mikro birim). Asıl tavanı api'deki defter belirler (AI-03).
MAX_COST_MICROS = 10_000_000
_JTI = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
_RSV = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


class AuthError(Exception):
    def __init__(self, status: int, code: str) -> None:
        super().__init__(code)
        self.status = status
        self.code = code


@dataclass(frozen=True)
class ServiceCaller:
    issuer: str
    scopes: frozenset[str]
    jti: str
    rsv: str | None
    max_cost_micros: int | None


class ReplayCache:
    """Görülen `jti` değerleri, token süresi dolana kadar. Dolarsa yeni token kabul edilmez (fail-closed)."""

    def __init__(self, capacity: int = 100_000) -> None:
        self._seen: dict[str, float] = {}
        self._lock = threading.Lock()
        self._capacity = capacity

    def add(self, jti: str, expires_at: float, now: float) -> bool:
        with self._lock:
            if len(self._seen) >= self._capacity:
                self._seen = {k: v for k, v in self._seen.items() if v >= now}
                if len(self._seen) >= self._capacity:
                    raise AuthError(503, "replay_cache_full")
            seen_until = self._seen.get(jti)
            if seen_until is not None and seen_until >= now:
                return False
            self._seen[jti] = expires_at
            return True


class ServiceTokenVerifier:
    def __init__(
        self,
        keys: Mapping[str, Ed25519PublicKey],
        clock: Callable[[], float] = time.time,
        replay: ReplayCache | None = None,
        started_at: float | None = None,
    ) -> None:
        self._keys = dict(keys)
        self._clock = clock
        self._replay = replay or ReplayCache()
        # Önbelleğin boş başladığı an; bundan önce (tolerans dahil) imzalanmış token yeni süreçte geçmez (D2-08).
        # `iat` tam saniye: sınır yukarı yuvarlanır, hazır olduktan sonra imzalanan token sınırın altında kalmaz.
        self._accept_from = math.ceil((clock() if started_at is None else started_at) + LEEWAY_SECONDS)

    def accepting(self) -> bool:
        """Açılış penceresi geçti mi (D2-08): `/readyz` bundan önce 503 döner."""
        return self._clock() >= self._accept_from

    def verify(self, authorization: str | None, required_scope: str) -> ServiceCaller:
        if required_scope not in SCOPES:
            raise ValueError(required_scope)
        if not authorization or not authorization.startswith("Bearer "):
            raise AuthError(401, "token_missing")
        token = authorization[len("Bearer ") :]
        if len(token) > MAX_TOKEN_LENGTH:
            raise AuthError(401, "token_invalid")
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError as err:
            raise AuthError(401, "token_invalid") from err
        if header.get("alg") != "EdDSA" or header.get("typ") != TOKEN_TYPE:
            raise AuthError(401, "token_invalid")
        kid = header.get("kid")
        key = self._keys.get(kid) if isinstance(kid, str) else None
        if key is None:
            raise AuthError(401, "token_invalid")
        try:
            claims = jwt.decode(
                token,
                key,
                algorithms=["EdDSA"],
                audience=AUDIENCE,
                issuer=kid,
                options={
                    "require": ["iss", "aud", "iat", "exp", "jti", "scope"],
                    # Saat denetimi aşağıda, enjekte edilen saatle (test edilebilirlik); kütüphaneninki kapalı.
                    "verify_exp": False,
                    "verify_iat": False,
                    "verify_nbf": False,
                },
            )
        except jwt.PyJWTError as err:
            raise AuthError(401, "token_invalid") from err

        now = self._clock()
        iat, exp = claims["iat"], claims["exp"]
        if not _is_int(iat) or not _is_int(exp) or claims["aud"] != AUDIENCE:
            raise AuthError(401, "token_invalid")
        if exp <= iat or exp - iat > MAX_TTL_SECONDS or iat > now + LEEWAY_SECONDS:
            raise AuthError(401, "token_invalid")
        if now > exp + LEEWAY_SECONDS:
            raise AuthError(401, "token_expired")
        nbf = claims.get("nbf")
        if nbf is not None and (not _is_int(nbf) or nbf > now + LEEWAY_SECONDS):
            raise AuthError(401, "token_invalid")

        jti, scope = claims["jti"], claims["scope"]
        if not isinstance(jti, str) or not _JTI.match(jti) or not isinstance(scope, str):
            raise AuthError(401, "token_invalid")
        scopes = frozenset(scope.split(" "))
        if not scopes or not scopes <= SCOPES:
            raise AuthError(401, "token_invalid")

        rsv, max_cost = claims.get("rsv"), claims.get("maxCostMicros")
        if iat < self._accept_from:
            raise AuthError(503, "replay_window")
        if not self._replay.add(jti, exp + LEEWAY_SECONDS, now):
            raise AuthError(401, "token_replayed")
        if required_scope not in scopes:
            raise AuthError(403, "insufficient_scope")
        if required_scope in LLM_SCOPES:
            if not isinstance(rsv, str) or not _RSV.match(rsv):
                raise AuthError(403, "budget_reservation_missing")
            if not _is_int(max_cost) or not 0 < max_cost <= MAX_COST_MICROS:
                raise AuthError(403, "budget_reservation_missing")
        return ServiceCaller(
            issuer=kid,
            scopes=scopes,
            jti=jti,
            rsv=rsv if isinstance(rsv, str) else None,
            max_cost_micros=max_cost if _is_int(max_cost) else None,
        )


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)
