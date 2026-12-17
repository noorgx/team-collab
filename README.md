# Real-time team collaboration app: chat, boards, presence, files, AI search and summaries

Showcase project. Teamspace and Northwind are fictional; all data is generated.

- **Chat**: channels, threads, typing, @mentions and reply notifications
- **Presence**: Redis heartbeats; a crashed server's users go offline on their own
- **Delivery**: per-channel sequence numbers, so a reconnecting client catches up with no gaps; resends with the same client id are not duplicated
- **Boards**: kanban with fractional card positions and optimistic locking, so two people moving one card get one winner and one clear conflict
- **Files**: presigned uploads straight to S3, with a size check before a file counts as uploaded
- **Search**: Postgres full text plus pgvector, fused (hybrid); thread summaries
- **Stack**: NestJS 11 + Socket.IO 4.8 with the Redis adapter (any instance serves any socket), PostgreSQL 17 + pgvector, BullMQ, FastAPI + a Python worker, React + shadcn/ui
- **AWS Terraform**: ALB with websockets, Fargate, RDS, ElastiCache Valkey, S3, CloudFront

![Thread with AI summary](docs/screenshots/01-thread-summary.png)

## Results

Local, docker compose, 2 API instances behind nginx.

| Check | Result |
|---|---|
| Websocket load: 10,000 sockets, 100 channels, 169 messages/s for 60 s | **10,000 of 10,000** connected in 14.1 s (5,000 per instance); **1,011,200 of 1,011,200** deliveries (100%); 16,853 deliveries/s; delivery p50 **8 ms**, p95 **11 ms**, p99 **15 ms** |
| Websocket load: 5,000 sockets, 50 channels, 49 messages/s | 100% of 292,400 delivered, p99 10 ms; connect p50 85 ms |
| End-to-end smoke (real sockets over both instances) | **24 of 24** checks pass |
| Search, 20 questions (13 phrased without the message's words) | hybrid hit@5 **100%**, semantic 100%, keyword 70% |
| Unit tests (Vitest) | 6: mentions, fractional positions (1,000 inserts at one spot), validation |
| Terraform | `validate` passes |

The smoke checks cover:
- delivery across instances and catch-up after a reconnect
- deduplicated resends
- mention and reply notifications, typing, presence
- concurrent card moves (exactly one 409)
- file upload with a size check, and access control on files and search
- keyword and semantic search, and a cached summary

## What testing found

| Version | 5,000 sockets connect in | Connect p50 | Delivery p99 |
|---|---|---|---|
| Presence event per connect, to the whole workspace | 41.8 s | 2,665 ms | 11 ms |
| Presence batched every 2 s, full id list | 8.3 s | 85 ms | 674 ms (a 185 KB list to 5,000 sockets) |
| Batched, with a "refresh" hint above 100 changes | **7.1 s** | **85 ms** | **10 ms** |

Also found and fixed:
- nginx's default 1,024 connections per worker refused sockets above about 9,600, because each websocket holds two connections.
- Keyword search required every word, so it found only 10% of the questions. It now matches any word and ranks by coverage: 70%.
- The first semantic searches timed out while Ollama loaded the model; the AI service now warms it at start.
- A newer Chrome made `scrollIntoView()` return a Promise, which crashed a React effect.

## How it works

- Per-channel sequence numbers give ordering, idempotent resends and catch-up (ADR 2).
- Socket.IO with the Redis adapter: any instance serves any socket (ADR 1).
- Presence is batched every 2 s (ADR 3); search and AI are in ADR 4.

## Screenshots

<!-- gallery:screenshots:start -->
4 screenshots from local runs (showcase, not client data).

<table>
<tr><td width="50%" valign="top"><a href="docs/screenshots/01-thread-summary.png"><img src="docs/screenshots/01-thread-summary.png" alt="Thread, AI summary, typing, presence"></a><br><sub>Thread, AI summary, typing, presence</sub></td><td width="50%" valign="top"><a href="docs/screenshots/02-board.png"><img src="docs/screenshots/02-board.png" alt="Kanban board, live card moves"></a><br><sub>Kanban board, live card moves</sub></td></tr>
<tr><td width="50%" valign="top"><a href="docs/screenshots/03-search.png"><img src="docs/screenshots/03-search.png" alt="Hybrid search: the answer first, no shared keyword"></a><br><sub>Hybrid search: the answer first, no shared keyword</sub></td><td width="50%" valign="top"><a href="docs/screenshots/04-notifications.png"><img src="docs/screenshots/04-notifications.png" alt="Mention notification"></a><br><sub>Mention notification</sub></td></tr>
</table>
<!-- gallery:screenshots:end -->

## Architecture

<!-- gallery:architecture:start -->
Nine draw.io diagrams; source in `docs/diagrams/architecture.drawio`. Click for full size.

<table>
<tr><td width="33%" valign="top"><a href="docs/diagrams/1-context.png"><img src="docs/diagrams/1-context.png" alt="1. System context"></a><br><sub>1. System context</sub></td><td width="33%" valign="top"><a href="docs/diagrams/2-containers.png"><img src="docs/diagrams/2-containers.png" alt="2. Containers"></a><br><sub>2. Containers</sub></td><td width="33%" valign="top"><a href="docs/diagrams/3-deployment.png"><img src="docs/diagrams/3-deployment.png" alt="3. Deployment (AWS)"></a><br><sub>3. Deployment (AWS)</sub></td></tr>
<tr><td width="33%" valign="top"><a href="docs/diagrams/4-data-flow.png"><img src="docs/diagrams/4-data-flow.png" alt="4. Data flow"></a><br><sub>4. Data flow</sub></td><td width="33%" valign="top"><a href="docs/diagrams/5-sequence.png"><img src="docs/diagrams/5-sequence.png" alt="5. Sequence: send, deliver, reconnect"></a><br><sub>5. Sequence: send, deliver, reconnect</sub></td><td width="33%" valign="top"><a href="docs/diagrams/6-use-cases.png"><img src="docs/diagrams/6-use-cases.png" alt="6. Use cases"></a><br><sub>6. Use cases</sub></td></tr>
<tr><td width="33%" valign="top"><a href="docs/diagrams/7-modules.png"><img src="docs/diagrams/7-modules.png" alt="7. Modules"></a><br><sub>7. Modules</sub></td><td width="33%" valign="top"><a href="docs/diagrams/8-data-model.png"><img src="docs/diagrams/8-data-model.png" alt="8. ERD"></a><br><sub>8. ERD</sub></td><td width="33%" valign="top"><a href="docs/diagrams/9-state-machines.png"><img src="docs/diagrams/9-state-machines.png" alt="9. State machines"></a><br><sub>9. State machines</sub></td></tr>
</table>
<!-- gallery:architecture:end -->

## Run it

Needs Docker (with an NVIDIA GPU for the local models) and Node 22.

```bash
docker compose up -d --build              # Postgres, Redis, MinIO, Ollama, 2 API instances, nginx :8030, AI service, worker
node scripts/smoke.mjs                    # 24 end-to-end checks
SOCKETS=10000 CHANNELS=100 RATE=200 bash scripts/load.sh
node scripts/search_eval.mjs              # hit@1 / hit@5 per search mode
node scripts/seed_demo.mjs                # demo workspace (password in .env.example)
cd web && npm ci && npx vite              # app on :5197
```

## Cloud version

AWS Terraform (validates): ALB with websockets, Fargate, RDS, ElastiCache Valkey, S3, CloudFront. Cost (AWS eu-west-1, as sized in Terraform, list prices, before traffic):

| Item | Per month |
|---|---|
| RDS PostgreSQL db.r7g.large Multi-AZ | about $350 |
| ElastiCache Valkey cache.r7g.large x2 | about $320 |
| Fargate ARM: API 2 x 1 vCPU, AI service and worker 4 vCPU each (Ollama sidecar for embeddings) | about $290 |
| NAT gateways x3 | about $105 |
| ALB, WAF, CloudFront, S3, CloudWatch | about $60 |
| **Total** | **about $1,125** |

Summaries add Claude Haiku tokens per click. A staging copy (single-AZ, small nodes, one NAT) is about $300.

## Decisions

<!-- gallery:decisions:start -->
- [1. Socket.IO with the Redis adapter, websocket transport only](docs/adr/0001-socketio-redis-adapter.md)
- [2. Per-channel sequence numbers, client message ids, catch-up by seq](docs/adr/0002-ordering-idempotency-catchup.md)
- [3. Presence in Redis with heartbeats, changes batched every 2 s](docs/adr/0003-presence-batching.md)
- [4. Search: Postgres full text plus pgvector, fused; AI in a Python service](docs/adr/0004-search-and-ai.md)
<!-- gallery:decisions:end -->

## Limits

- Not deployed: Terraform validates; `apply` needs AWS and certificates.
- Load numbers come from one machine, with the load generator on the same host as both API instances.
- One busy channel serializes its sends on its channel row (fine at the rates tested; a very hot channel would need sharded sequences, see ADR 2).
- CI is committed but has not run (GitHub Actions billing).
