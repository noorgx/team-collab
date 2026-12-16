"""Model calls. Embeddings: qwen3-embedding (1024 dims) through Ollama; queries get the model's
instruction prefix, documents do not. Summaries: qwen3.5 locally, Claude in cloud mode."""

import httpx

from . import settings

QUERY_PREFIX = "Instruct: Given a question, retrieve chat messages that answer it\nQuery: "


async def embed(texts: list[str], kind: str = "document") -> list[list[float]]:
    inputs = [QUERY_PREFIX + t if kind == "query" else t for t in texts]
    async with httpx.AsyncClient(timeout=60) as c:
        r = await c.post(f"{settings.OLLAMA_URL}/api/embed", json={"model": settings.EMBED_MODEL, "input": inputs})
        r.raise_for_status()
        return r.json()["embeddings"]


SUMMARY_PROMPT = """Summarize this team chat thread for someone who missed it. 2 to 4 short sentences:
what was decided, who owns what, and any open question. Use names. No preamble, no bullet points.

Thread:
{thread}"""


async def summarize(messages: list[dict]) -> tuple[str, str]:
    thread = "\n".join(f"{m['author']}: {m['text']}" for m in messages)
    prompt = SUMMARY_PROMPT.format(thread=thread[:24000])
    if settings.PROVIDERS == "cloud":
        import anthropic

        client = anthropic.AsyncAnthropic()
        resp = await client.messages.create(
            model=settings.ANTHROPIC_MODEL, max_tokens=400, messages=[{"role": "user", "content": prompt}]
        )
        return "".join(b.text for b in resp.content if b.type == "text").strip(), settings.ANTHROPIC_MODEL
    async with httpx.AsyncClient(timeout=120) as c:
        r = await c.post(
            f"{settings.OLLAMA_URL}/api/chat",
            json={
                "model": settings.CHAT_MODEL,
                "messages": [{"role": "user", "content": prompt}],
                "think": False,
                "stream": False,
                "options": {"temperature": 0.2, "num_predict": 300},
            },
        )
        r.raise_for_status()
        return r.json()["message"]["content"].strip(), settings.CHAT_MODEL
