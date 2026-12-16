# 4. Search: Postgres full text plus pgvector, fused; AI in a Python service

Date: 2026-12-16 · Status: accepted

## Decision
- Keyword: generated `tsvector` column with a GIN index; any of the words, ranked by `ts_rank_cd`.
- Semantic: qwen3-embedding 0.6B (1024 dimensions) in pgvector with an HNSW index. Queries get the model's retrieval instruction prefix.
- Hybrid (the UI default): reciprocal rank fusion of both lists.
- Embeddings are written asynchronously: the API queues a BullMQ job per message; a Python worker consumes it (5 attempts, exponential backoff, failed jobs kept as dead letters) and a reconciler re-queues messages left without an embedding after a minute.
- Thread summaries: qwen3.5 locally, Claude Haiku 5.5 in cloud mode; cached until the thread grows.

## Measured (evals/search.json: 30 messages, 20 questions, 13 phrased without the message's words)
| Mode | hit@1 | hit@5 |
|---|---|---|
| keyword (all words required, first version) | 0.10 | 0.10 |
| keyword (any word, ranked) | 0.55 | 0.70 |
| semantic | 0.90 | 1.00 |
| hybrid | 0.80 | 1.00 |

## Consequences
- AI service down: keyword search still answers; semantic returns nothing and the failure is logged.
- Hybrid's hit@1 is below pure semantic on this set; it is kept as the default because exact terms (names, ids, error codes) are what keyword search is for, and this set has few of them.
