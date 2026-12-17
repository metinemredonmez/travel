"""Yapılandırılmış olay logu (42 §13; LOG-02). Kullanıcı metni, maskeli metin ya da token hiçbir alana yazılmaz:
çağıranlar yalnız olay adı, kod, sayı ve sürüm geçirir."""

from __future__ import annotations

import json
import logging
import sys

from . import tracing

_logger = logging.getLogger("travel_ai")
if not _logger.handlers:
    _handler = logging.StreamHandler(sys.stdout)
    _handler.setFormatter(logging.Formatter("%(message)s"))
    _logger.addHandler(_handler)
    _logger.setLevel(logging.INFO)
    _logger.propagate = False


def emit(event: str, level: int = logging.INFO, *, trace: bool = True, **fields: str | int | bool | None) -> None:
    """`trace=False`: kimliği doğrulanmamış istekte gelen izi yazma (LOG-01)."""
    record: dict[str, object] = {"event": event, **fields}
    current = tracing.current() if trace else None
    if current is not None:
        record["traceId"] = current.trace_id
        record["spanId"] = current.span_id
    _logger.log(level, json.dumps(record, ensure_ascii=False, sort_keys=True))
