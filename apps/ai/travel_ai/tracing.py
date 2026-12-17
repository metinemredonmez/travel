"""W3C Trace Context (https://www.w3.org/TR/trace-context/, erişim 17.12.2026; 40 §16.1, P-08).

api her iç çağrıda `traceparent` gönderir; ai aynı izde yeni span açar ve olay loglarına `traceId` / `spanId` yazar.
Yalnız sürüm 00, küçük harf, sıfır olmayan kimlik kabul edilir; biçim tutmazsa yeni kök iz başlar. Değer kimlik
doğrulamadan önce okunur: bu yüzden kimliği reddedilen istek olayı iz taşımaz (korelasyon sahteciliği; LOG-01).
"""

from __future__ import annotations

import re
import secrets
from contextvars import ContextVar, Token
from dataclasses import dataclass

_TRACEPARENT = re.compile(r"00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})")
_ZERO_TRACE = "0" * 32
_ZERO_SPAN = "0" * 16


@dataclass(frozen=True)
class Trace:
    trace_id: str
    span_id: str


_current: ContextVar[Trace | None] = ContextVar("travel_ai_trace", default=None)


def _hex(nbytes: int, zero: str) -> str:
    while True:
        value = secrets.token_hex(nbytes)
        if value != zero:
            return value


def parse_traceparent(value: str | None) -> str | None:
    """Geçerli üst izin kimliği; değilse None."""
    if value is None or len(value) != 55:
        return None
    m = _TRACEPARENT.fullmatch(value)
    if m is None or m.group(1) == _ZERO_TRACE or m.group(2) == _ZERO_SPAN:
        return None
    return m.group(1)


def start(header: str | None) -> Token[Trace | None]:
    trace_id = parse_traceparent(header) or _hex(16, _ZERO_TRACE)
    return _current.set(Trace(trace_id, _hex(8, _ZERO_SPAN)))


def reset(token: Token[Trace | None]) -> None:
    _current.reset(token)


def current() -> Trace | None:
    return _current.get()
