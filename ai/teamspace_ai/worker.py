"""Embedding worker: consumes the BullMQ "embed" queue the API fills on every new message, writes
message_embeddings, and every 60 s re-queues messages that have no embedding (a crash between the
API's commit and its enqueue would otherwise lose them). Retries and the failed set (dead letters)
are BullMQ's: 5 attempts, exponential backoff from 2 s."""

import asyncio
import logging
import signal

from bullmq import Queue, Worker
from pgvector.psycopg import register_vector_async
from psycopg_pool import AsyncConnectionPool

from . import models, settings

log = logging.getLogger("worker")
pool: AsyncConnectionPool


async def _configure(conn):
    await register_vector_async(conn)


async def process(job, _token):
    mid = job.data["messageId"]
    async with pool.connection() as c:
        row = await (await c.execute("SELECT body FROM messages WHERE id = %s", (mid,))).fetchone()
        if not row:
            return "gone"
        [vec] = await models.embed([row[0]])
        await c.execute(
            "INSERT INTO message_embeddings (message_id, embedding, model) VALUES (%s, %s, %s) "
            "ON CONFLICT (message_id) DO UPDATE SET embedding = excluded.embedding, model = excluded.model",
            (mid, vec, settings.EMBED_MODEL),
        )
    return "ok"


async def reconcile(queue: Queue):
    while True:
        await asyncio.sleep(60)
        try:
            async with pool.connection() as c:
                rows = await (
                    await c.execute(
                        "SELECT m.id FROM messages m LEFT JOIN message_embeddings e ON e.message_id = m.id "
                        "WHERE e.message_id IS NULL AND m.created_at < now() - interval '1 minute' LIMIT 500"
                    )
                ).fetchall()
            for (mid,) in rows:
                await queue.add("embed", {"messageId": str(mid)}, {"jobId": f"re-{mid}", "attempts": 5})
            if rows:
                log.info("re-queued %d messages without embeddings", len(rows))
        except Exception:
            log.exception("reconcile failed")


async def main():
    global pool
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    pool = AsyncConnectionPool(settings.DATABASE_URL, min_size=1, max_size=8, configure=_configure, open=False)
    await pool.open()
    conn = {"connection": settings.REDIS_URL}
    worker = Worker("embed", process, {**conn, "concurrency": 8})
    queue = Queue("embed", conn)
    stop = asyncio.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            asyncio.get_running_loop().add_signal_handler(sig, stop.set)
        except NotImplementedError:
            pass
    task = asyncio.create_task(reconcile(queue))
    log.info("embedding worker started")
    await stop.wait()
    task.cancel()
    await worker.close()
    await queue.close()
    await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
