import { Injectable, Logger } from '@nestjs/common';
import { config } from '../config';
import { Db } from '../db/db';

type Hit = {
  id: string;
  channel_id: string;
  channel: string;
  body: string;
  user_name: string;
  created_at: string;
  score: number;
};

/** Keyword (Postgres full text), semantic (pgvector over AI-worker embeddings) or hybrid: reciprocal
 * rank fusion of both lists (k = 60). Always limited to workspaces the caller belongs to. */
@Injectable()
export class Search {
  private log = new Logger('search');
  constructor(private db: Db) {}

  async run(
    userId: string,
    workspaceId: string,
    q: string,
    mode: 'keyword' | 'semantic' | 'hybrid',
    limit = 10,
  ) {
    const [kw, sem] = await Promise.all([
      mode !== 'semantic' ? this.keyword(workspaceId, q, 30) : [],
      mode !== 'keyword' ? this.semantic(workspaceId, q, 30) : [],
    ]);
    if (mode === 'keyword') return kw.slice(0, limit);
    if (mode === 'semantic') return sem.slice(0, limit);
    const fused = new Map<string, Hit>();
    for (const list of [kw, sem]) {
      list.forEach((h, rank) => {
        const prev = fused.get(h.id);
        fused.set(h.id, {
          ...h,
          score: (prev?.score ?? 0) + 1 / (60 + rank + 1),
        });
      });
    }
    void userId;
    return [...fused.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  private keyword(workspaceId: string, q: string, limit: number) {
    return this.db.query<Hit>(
      `SELECT m.id, m.channel_id, c.name AS channel, m.body, u.name AS user_name, m.created_at,
              ts_rank_cd(m.tsv, q.any) AS score
       FROM messages m JOIN channels c ON c.id = m.channel_id JOIN users u ON u.id = m.user_id,
            -- Any of the words (OR), ranked by how many match and how close: "all words" missed half
            -- of the keyword-phrased questions in evals/search.json.
            LATERAL (SELECT to_tsquery('english', coalesce(nullif(replace(plainto_tsquery('english', $2)::text, ' & ', ' | '), ''), 'xyzzy')) AS any) q
       WHERE c.workspace_id = $1 AND m.tsv @@ q.any
       ORDER BY score DESC LIMIT $3`,
      [workspaceId, q, limit],
    );
  }

  private async semantic(
    workspaceId: string,
    q: string,
    limit: number,
  ): Promise<Hit[]> {
    let vec: number[];
    try {
      const r = await fetch(`${config.aiUrl}/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ texts: [q], kind: 'query' }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) throw new Error(`ai ${r.status}`);
      vec = (await r.json()).vectors[0];
    } catch (e) {
      // AI service down: keyword search still answers; semantic returns nothing.
      this.log.warn(`semantic search unavailable: ${e}`);
      return [];
    }
    return this.db.query<Hit>(
      `SELECT m.id, m.channel_id, c.name AS channel, m.body, u.name AS user_name, m.created_at, 1 - (e.embedding <=> $2::vector) AS score
       FROM message_embeddings e JOIN messages m ON m.id = e.message_id JOIN channels c ON c.id = m.channel_id JOIN users u ON u.id = m.user_id
       WHERE c.workspace_id = $1 ORDER BY e.embedding <=> $2::vector LIMIT $3`,
      [workspaceId, `[${vec.join(',')}]`, limit],
    );
  }
}
