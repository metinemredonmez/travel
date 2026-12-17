"""Yapılandırılmış olay logu (42 §13; LOG-02). Kullanıcı metni, maskeli metin ya da token hiçbir alana yazılmaz:
çağıranlar yalnız olay adı, kod, sayı ve sürüm geçirir."""

from __future__ import annotations

import json
import logging
import sys

_logger = logging.getLogger("travel_ai")
if not _logger.handlers:
    _handler = logging.StreamHandler(sys.stdout)
    _handler.setFormatter(logging.Formatter("%(message)s"))
    _logger.addHandler(_handler)
    _logger.setLevel(logging.INFO)
    _logger.propagate = False


def emit(event: str, level: int = logging.INFO, **fields: str | int | bool | None) -> None:
    _logger.log(level, json.dumps({"event": event, **fields}, ensure_ascii=False, sort_keys=True))
