"""`python -m travel_ai`: yapılandırmayı okur, eksik ya da güvensizse başlamadan çıkar (KEY-01)."""

from __future__ import annotations

import sys

import uvicorn

from .app import create_app
from .config import ConfigError, load_settings


def main() -> int:
    try:
        settings = load_settings()
    except ConfigError as err:
        print(f"ai başlatılamadı: {err}", file=sys.stderr)
        return 1
    uvicorn.run(
        create_app(settings),
        host=settings.host,
        port=settings.port,
        access_log=False,
        server_header=False,
        proxy_headers=False,
        log_level="warning",
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
