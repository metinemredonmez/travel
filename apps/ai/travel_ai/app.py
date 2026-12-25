"""ai servisinin HTTP yüzü (42 §2 "İç uçlar"; İL-12, EXC-01, LOG-02, INP-01, AI-03).

- Belge rotaları (`/docs`, `/redoc`, `/openapi.json`) hiçbir profilde kayıtlı değil (İL-12).
- Her iç uç servis JWT'si ister; kapsam uca göre. LLM uçları (`parse`, `narrate`, `summarize`) rezervasyonsuz
  isteği reddeder. `parse` (AI-01), `narrate` (AI-02) ve `summarize` (AI-04) model sağlayıcısı yapılandırılmışsa
  çalışır, değilse 503 `llm_not_configured`.
- Gövde en çok 16 KB ve yalnız `application/json`. Doğrulama hatası girdiyi yansıtmaz; yalnız alan ve kod döner.
- Hata yanıtı `application/problem+json`, iç ayrıntı yok. Hiçbir log satırı istek metnini taşımaz.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import datetime
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StringConstraints
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import Settings
from . import tracing
from .events import emit
from .llm import LlmPort, ScriptedLlm, UnconfiguredLlm
from .masking import MAX_TEXT_LENGTH, Masker
from .narrate.facts import NarrationFacts
from .narrate.pipeline import PROMPT_VERSION as NARRATE_PROMPT_VERSION
from .narrate.pipeline import NarrateService
from .summary.facts import SummaryFacts
from .summary.pipeline import PROMPT_VERSION as SUMMARY_PROMPT_VERSION
from .summary.pipeline import SummaryService
from .parse.pipeline import PROMPT_VERSION, ParseService
from .reference import ReferenceStore, Snapshot
from .service_auth import AuthError, ServiceCaller, ServiceTokenVerifier
from .status import service_status

_SECURITY_HEADERS = [(b"cache-control", b"no-store"), (b"x-content-type-options", b"nosniff")]


class Problem(Exception):
    def __init__(self, status: int, code: str, title: str) -> None:
        super().__init__(code)
        self.status, self.code, self.title = status, code, title


def problem(status: int, code: str, title: str, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(
        {"status": status, "code": code, "title": title},
        status_code=status,
        media_type="application/problem+json",
        headers=headers,
    )


class _BodyTooLarge(Exception):
    pass


class BodyLimit:
    """Gövdeyi okurken sayar; sınır aşılınca 413 (Content-Length yalan söylese de)."""

    def __init__(self, app: ASGIApp, limit: int) -> None:
        self.app, self.limit = app, limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        declared = dict(scope.get("headers") or []).get(b"content-length")
        if declared is not None and (not declared.isdigit() or int(declared) > self.limit):
            await problem(413, "payload_too_large", "İstek gövdesi çok büyük")(scope, receive, send)
            return
        received = 0
        started = False

        async def limited() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.limit:
                    raise _BodyTooLarge()
            return message

        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                message = {**message, "headers": [*message.get("headers", []), *_SECURITY_HEADERS]}
            await send(message)

        try:
            await self.app(scope, limited, tracking_send)
        except _BodyTooLarge:
            if not started:
                await problem(413, "payload_too_large", "İstek gövdesi çok büyük")(scope, receive, tracking_send)


class MaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    text: Annotated[str, StringConstraints(min_length=1, max_length=MAX_TEXT_LENGTH)]


class ParseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    text: Annotated[str, StringConstraints(min_length=1, max_length=MAX_TEXT_LENGTH)]
    # api'nin saati (RFC 3339, saat dilimli). "Bu hafta sonu" ve tarih aralığı buna göre; test edilebilirlik için.
    now: Annotated[str, StringConstraints(min_length=20, max_length=40)]


class NarrateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    facts: NarrationFacts


class SummarizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    facts: SummaryFacts


TZ = ZoneInfo("Europe/Istanbul")


def build_llm(settings: Settings) -> LlmPort:
    if settings.llm_provider == "scripted" and settings.llm_script_file is not None:
        return ScriptedLlm.from_file(settings.llm_script_file)
    return UnconfiguredLlm()


class StatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class MaskResponse(BaseModel):
    masked: str | None
    blocked: bool
    counts: dict[str, int]
    sensitiveOmitted: bool
    snapshotVersion: str
    maskingVersion: int


def create_app(
    settings: Settings,
    *,
    clock: Callable[[], float] = time.time,
    store: ReferenceStore | None = None,
    llm: LlmPort | None = None,
    started_at: float | None = None,
) -> FastAPI:
    store = store or ReferenceStore(settings.reference_dir, settings.reference_public_key)
    llm = llm or build_llm(settings)
    parser = ParseService(llm)
    narrator = NarrateService(llm)
    summarizer = SummaryService(llm)
    verifier = ServiceTokenVerifier(settings.issuer_keys, clock=clock, started_at=started_at)
    maskers: dict[str, Masker] = {}

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        store.refresh()

        async def refresher() -> None:
            while True:
                await asyncio.sleep(settings.reference_refresh_seconds)
                await asyncio.to_thread(store.refresh)

        task = asyncio.create_task(refresher())
        emit("ai.started", profile=settings.profile, snapshot=store.current.version if store.current else None)
        try:
            yield
        finally:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(BodyLimit, limit=settings.max_body_bytes)

    @app.exception_handler(Problem)
    async def _problem(_: Request, exc: Problem) -> JSONResponse:
        return problem(exc.status, exc.code, exc.title)

    @app.exception_handler(AuthError)
    async def _auth(_: Request, exc: AuthError) -> JSONResponse:
        emit("ai.auth.rejected", logging.WARNING, trace=False, code=exc.code)
        if exc.status == 401:
            return problem(401, exc.code, "Servis kimliği doğrulanamadı", {"WWW-Authenticate": 'Bearer error="invalid_token"'})
        if exc.status == 403:
            return problem(403, exc.code, "Bu işlem için yetki yok")
        return problem(exc.status, exc.code, "Servis şu an kullanılamıyor")

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        # Girdi yansıtılmaz (FastAPI'nin varsayılanı "input" alanında metni geri döndürür).
        errors = [{"pointer": "/" + "/".join(str(p) for p in e.get("loc", ())[1:]), "code": e.get("type", "invalid")} for e in exc.errors()]
        return JSONResponse(
            {"status": 422, "code": "validation_failed", "title": "İstek doğrulanamadı", "errors": errors[:20]},
            status_code=422,
            media_type="application/problem+json",
        )

    @app.exception_handler(Exception)
    async def _unexpected(_: Request, exc: Exception) -> JSONResponse:
        emit("ai.error", logging.ERROR, errClass=type(exc).__name__)
        return problem(500, "internal_error", "Beklenmeyen hata")

    @app.middleware("http")
    async def _trace(request: Request, call_next: Callable[[Request], Awaitable[Any]]) -> Any:
        # api'nin izi sürer (P-08); geçersiz ya da eksik başlıkta yeni kök iz. Yanıtta iz başlığı dönmez.
        token = tracing.start(request.headers.get("traceparent"))
        try:
            return await call_next(request)
        finally:
            tracing.reset(token)

    @app.middleware("http")
    async def _json_only(request: Request, call_next: Callable[[Request], Awaitable[Any]]) -> Any:
        if request.method == "POST":
            ctype = request.headers.get("content-type", "").split(";")[0].strip().lower()
            if ctype != "application/json":
                return problem(415, "unsupported_media_type", "Yalnız application/json kabul edilir")
        return await call_next(request)

    def caller(scope: str) -> Callable[..., ServiceCaller]:
        def dependency(authorization: Annotated[str | None, Header()] = None) -> ServiceCaller:
            return verifier.verify(authorization, scope)

        return dependency

    def snapshot() -> Snapshot:
        current = store.current
        if current is None:
            raise Problem(503, "snapshot_unavailable", "Referans paketi yok")
        return current

    def masker_for(snap: Snapshot) -> Masker:
        masker = maskers.get(snap.version)
        if masker is None:
            places = {d.district for d in snap.districts} | {d.province for d in snap.districts} | {r.name for r in snap.regions}
            masker = Masker(snap.masking, places)
            maskers.clear()
            maskers[snap.version] = masker
        return masker

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/readyz")
    def readyz() -> JSONResponse:
        current = store.current
        if current is None:
            return problem(503, "not_ready", "Geçerli referans paketi yok")
        if not verifier.accepting():
            # D2-08: açılış penceresi; bu sürede imzalanmış token'lar reddedilir.
            return problem(503, "not_ready", "Servis açılıyor")
        return JSONResponse({"status": "ready", "snapshotVersion": current.version})

    # Kimlik önce: gövde doğrulaması kimliği doğrulanmamış isteğe hiç uygulanmaz.
    @app.post("/internal/v1/mask", dependencies=[Depends(caller("ai:mask"))])
    def mask(body: MaskRequest) -> MaskResponse:
        snap = snapshot()
        masker = masker_for(snap)
        result = masker.mask(body.text)
        if result.blocked:
            emit("ai.mask.blocked", logging.WARNING, **{f"n_{k}": v for k, v in sorted(result.counts.items())})
        return MaskResponse(
            masked=result.masked,
            blocked=result.blocked,
            counts=result.counts,
            sensitiveOmitted=result.sensitive_omitted,
            snapshotVersion=snap.version,
            maskingVersion=masker.version,
        )

    # ADM-11 (panel A-15): sürüm ve durum; model çağrılmaz, metin ya da ayar değeri dönmez.
    @app.post("/internal/v1/status", dependencies=[Depends(caller("ai:status"))])
    def status(_: StatusRequest) -> JSONResponse:
        snap = store.current
        return JSONResponse(service_status(llm, snap, masker_for(snap).version if snap else None))

    def llm_not_configured() -> None:
        raise Problem(503, "llm_not_configured", "Model bağlantısı yok")

    @app.post("/internal/v1/parse", dependencies=[Depends(caller("ai:parse"))])
    def parse(body: ParseRequest) -> JSONResponse:
        if not llm.configured:
            llm_not_configured()
        try:
            now = datetime.fromisoformat(body.now)
        except ValueError:
            now = None
        if now is None or now.tzinfo is None:
            return JSONResponse(
                {"status": 422, "code": "validation_failed", "title": "İstek doğrulanamadı", "errors": [{"pointer": "/now", "code": "format"}]},
                status_code=422,
                media_type="application/problem+json",
            )
        snap = snapshot()
        outcome = parser.run(body.text, snap, masker_for(snap), now.astimezone(TZ).date())
        meta = {
            "promptVersion": PROMPT_VERSION,
            "snapshotVersion": snap.version,
            "tagVocabularyVersion": snap.tagVocabularyVersion,
            "model": llm.model_ref,
            "usage": outcome.usage.view(),
        }
        if outcome.status == "failed":
            return JSONResponse(
                {"status": 502, "code": "llm_failed", "title": "Model yanıtı kullanılamadı", "reason": outcome.failure, **meta},
                status_code=502,
                media_type="application/problem+json",
            )
        sanitized = outcome.sanitized
        return JSONResponse(
            {
                "status": outcome.status,
                "result": sanitized.result.model_dump() if sanitized else None,
                "dropped": sanitized.dropped if sanitized else [],
                "inferred": sanitized.inferred if sanitized else [],
                "sensitiveOmitted": outcome.sensitive_omitted,
                **meta,
            }
        )

    @app.post("/internal/v1/narrate", dependencies=[Depends(caller("ai:narrate"))])
    def narrate(body: NarrateRequest) -> JSONResponse:
        if not llm.configured:
            llm_not_configured()
        snap = snapshot()
        outcome = narrator.run(body.facts, snap)
        meta = {
            "promptVersion": NARRATE_PROMPT_VERSION,
            "snapshotVersion": snap.version,
            "model": llm.model_ref,
            "usage": outcome.usage.view(),
        }
        if outcome.status == "failed":
            return JSONResponse(
                {"status": 502, "code": "llm_failed", "title": "Model yanıtı kullanılamadı", "reason": outcome.failure, **meta},
                status_code=502,
                media_type="application/problem+json",
            )
        if outcome.status == "rejected" and outcome.rejection is not None:
            r = outcome.rejection
            return JSONResponse(
                {
                    "status": "rejected",
                    "rejection": {"layer": r.layer, "reasons": list(r.reasons), "sentenceIndex": r.sentence_index},
                    **meta,
                }
            )
        return JSONResponse({"status": "ok", "sentences": outcome.sentences, **meta})

    @app.post("/internal/v1/summarize", dependencies=[Depends(caller("ai:summarize"))])
    def summarize(body: SummarizeRequest) -> JSONResponse:
        if not llm.configured:
            llm_not_configured()
        outcome = summarizer.run(body.facts)
        meta = {"promptVersion": SUMMARY_PROMPT_VERSION, "model": llm.model_ref, "usage": outcome.usage.view()}
        if outcome.status == "failed":
            return JSONResponse(
                {"status": 502, "code": "llm_failed", "title": "Model yanıtı kullanılamadı", "reason": outcome.failure, **meta},
                status_code=502,
                media_type="application/problem+json",
            )
        if outcome.status == "rejected" and outcome.rejection is not None:
            r = outcome.rejection
            return JSONResponse(
                {
                    "status": "rejected",
                    "rejection": {"layer": r.layer, "reasons": list(r.reasons), "sentenceIndex": r.sentence_index},
                    **meta,
                }
            )
        return JSONResponse({"status": "ok", "sentences": outcome.sentences, **meta})

    return app
