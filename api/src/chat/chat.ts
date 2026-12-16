import { BadRequestException, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Counter } from 'prom-client';
import { config } from '../config';
import { Db } from '../db/db';
import { Bus } from '../realtime/bus';

export type Message = {
  id: string;
  channel_id: string;
  seq: string;
  user_id: string;
  user_name: string;
  parent_id: string | null;
  body: string;
  client_msg_id: string;
  reply_count: number;
  created_at: string;
};

const sent = new Counter({
  name: 'teamspace_messages_total',
  help: 'Messages stored',
  labelNames: ['result'],
});
const COLS = `m.id, m.channel_id, m.seq::text, m.user_id, u.name AS user_name, m.parent_id, m.body, m.client_msg_id, m.reply_count, m.created_at`;

/** "@ana.silva, @Ben!" -> ["ana.silva", "ben"]; trailing punctuation is not part of a handle. */
export function mentionHandles(body: string): string[] {
  return [
    ...new Set(
      [...body.matchAll(/(?:^|[^\w@])@([a-z0-9][a-z0-9._-]{1,39})/gi)].map(
        (m) => m[1].toLowerCase().replace(/[._-]+$/, ''),
      ),
    ),
  ];
}

@Injectable()
export class Chat {
  // Embedding jobs for the AI worker: 5 attempts with exponential backoff; failures stay in the
  // failed set (the dead letter list) and the reconciler in the worker re-queues missed messages.
  readonly embedQueue = new Queue('embed', {
    connection: { url: config.redisUrl },
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 1000,
      removeOnFail: false,
    },
  });

  constructor(
    private db: Db,
    private bus: Bus,
  ) {}

  /**
   * Stores a message and fans it out. Idempotent on (user, clientMsgId): a resend after a lost ack
   * returns the stored message and is not broadcast twice. seq comes from the channel row inside the
   * same transaction, so it is gap-free and ordered per channel.
   */
  async send(
    userId: string,
    userName: string,
    channelId: string,
    body: string,
    clientMsgId: string,
    parentId?: string,
  ): Promise<{ message: Message; duplicate: boolean }> {
    const existing = await this.byClientId(userId, clientMsgId);
    if (existing) {
      sent.inc({ result: 'duplicate' });
      return { message: existing, duplicate: true };
    }
    let message: Message;
    try {
      ({ message } = await this.db.tx(async (c) => {
        const ch = (
          await c.query(
            'UPDATE channels SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq, workspace_id',
            [channelId],
          )
        ).rows[0];
        if (parentId) {
          const p = await c.query(
            'UPDATE messages SET reply_count = reply_count + 1 WHERE id = $1 AND channel_id = $2 AND parent_id IS NULL RETURNING id',
            [parentId, channelId],
          );
          if (!p.rowCount)
            throw new BadRequestException(
              'parent must be a top-level message in this channel',
            );
        }
        const row = (
          await c.query(
            `INSERT INTO messages (channel_id, seq, user_id, parent_id, body, client_msg_id) VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, channel_id, seq::text, user_id, parent_id, body, client_msg_id, reply_count, created_at`,
            [
              channelId,
              ch.last_seq,
              userId,
              parentId ?? null,
              body,
              clientMsgId,
            ],
          )
        ).rows[0];
        await this.notify(c, ch.workspace_id, row.id, userId, body, parentId);
        return { message: { ...row, user_name: userName } as Message };
      }));
    } catch (e: any) {
      // Two copies of the same send racing: the loser rolls back (seq too) and returns the winner.
      if (
        e.code === '23505' &&
        String(e.constraint).includes('client_msg_id')
      ) {
        sent.inc({ result: 'duplicate' });
        return {
          message: (await this.byClientId(userId, clientMsgId))!,
          duplicate: true,
        };
      }
      throw e;
    }
    sent.inc({ result: 'stored' });
    this.bus.emit(`ch:${channelId}`, 'message:new', message);
    await this.embedQueue.add(
      'embed',
      { messageId: message.id },
      { jobId: message.id },
    );
    return { message, duplicate: false };
  }

  /** @handle mentions of workspace members: first name, full name with dots, or the email's local part
   * (every member with that first name is notified) and replies to someone's thread become notifications. */
  private async notify(
    c: any,
    workspaceId: string,
    messageId: string,
    authorId: string,
    body: string,
    parentId?: string,
  ) {
    const names = mentionHandles(body);
    const targets: { id: string; kind: string }[] = [];
    if (names.length) {
      const r = await c.query(
        `SELECT u.id FROM users u JOIN members m ON m.user_id = u.id AND m.workspace_id = $1
         WHERE (lower(split_part(u.email, '@', 1)) = ANY($2) OR lower(replace(u.name, ' ', '.')) = ANY($2)
                OR lower(split_part(u.name, ' ', 1)) = ANY($2)) AND u.id <> $3`,
        [workspaceId, names, authorId],
      );
      targets.push(...r.rows.map((x: any) => ({ id: x.id, kind: 'mention' })));
    }
    if (parentId) {
      const p = (
        await c.query('SELECT user_id FROM messages WHERE id = $1', [parentId])
      ).rows[0];
      if (
        p &&
        p.user_id !== authorId &&
        !targets.some((t) => t.id === p.user_id)
      )
        targets.push({ id: p.user_id, kind: 'reply' });
    }
    for (const t of targets) {
      await c.query(
        'INSERT INTO notifications (user_id, workspace_id, kind, message_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [t.id, workspaceId, t.kind, messageId],
      );
      this.bus.emit(`user:${t.id}`, 'notification:new', {
        kind: t.kind,
        messageId,
        workspaceId,
        preview: body.slice(0, 140),
      });
    }
  }

  private byClientId(userId: string, clientMsgId: string) {
    return this.db.one<Message>(
      `SELECT ${COLS} FROM messages m JOIN users u ON u.id = m.user_id WHERE m.user_id = $1 AND m.client_msg_id = $2`,
      [userId, clientMsgId],
    );
  }

  /** Top-level messages after a seq (catch-up after reconnect) or the latest page. */
  history(channelId: string, afterSeq?: number, limit = 50) {
    if (afterSeq !== undefined) {
      return this.db.query<Message>(
        `SELECT ${COLS} FROM messages m JOIN users u ON u.id = m.user_id WHERE m.channel_id = $1 AND m.seq > $2 ORDER BY m.seq LIMIT $3`,
        [channelId, afterSeq, limit],
      );
    }
    return this.db.query<Message>(
      `SELECT * FROM (SELECT ${COLS} FROM messages m JOIN users u ON u.id = m.user_id WHERE m.channel_id = $1 ORDER BY m.seq DESC LIMIT $2) x ORDER BY seq::bigint`,
      [channelId, limit],
    );
  }

  thread(parentId: string) {
    return this.db.query<Message>(
      `SELECT ${COLS} FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = $1 OR m.parent_id = $1 ORDER BY m.seq`,
      [parentId],
    );
  }
}
