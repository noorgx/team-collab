"""HTTP side: query embeddings for search and thread summaries. Called by the NestJS API only."""

import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.responses import PlainTextResponse
from prometheus_client import Counter, Histogram, generate_latest
from pydantic import BaseModel, Field

from . import models

log = logging.getLogger("ai")


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Load the embedding model before the first search needs it (a cold load takes seconds).
    try:
        await models.embed(["warm up"], "query")
    except httpx.HTTPError as e:  # Ollama still starting: the first request loads it instead
        log.warning("embedding warm-up failed: %s", e)
    yield


app = FastAPI(title="Teamspace AI", lifespan=lifespan)
CALLS = Counter("teamspace_ai_calls_total", "AI calls", ["kind"])
SECONDS = Histogram("teamspace_ai_seconds", "AI call time", ["kind"])


class EmbedIn(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=64)
    kind: str = Field(default="document", pattern="^(document|query)$")


class Line(BaseModel):
    author: str
    text: str


class SummarizeIn(BaseModel):
    messages: list[Line] = Field(min_length=1, max_length=500)


@app.post("/embed")
async def embed(b: EmbedIn):
    CALLS.labels("embed").inc()
    with SECONDS.labels("embed").time():
        return {"vectors": await models.embed(b.texts, b.kind)}


@app.post("/summarize")
async def summarize(b: SummarizeIn):
    CALLS.labels("summarize").inc()
    with SECONDS.labels("summarize").time():
        text, model = await models.summarize([m.model_dump() for m in b.messages])
    return {"summary": text, "model": model}


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/metrics", response_class=PlainTextResponse)
def metrics():
    return generate_latest()
