import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { generateKeyBetween } from 'fractional-indexing';
import { Db } from '../db/db';
import { Bus } from '../realtime/bus';

/** Fractional key strictly between two neighbours (null = column edge). If a concurrent move left the
 * neighbours out of order, the card goes after the first one rather than failing the move. */
export function positionBetween(
  after: string | null,
  before: string | null,
): string {
  if (after && before && before <= after)
    return generateKeyBetween(after, null);
  return generateKeyBetween(after, before);
}

export type Card = {
  id: string;
  board_id: string;
  column_id: string;
  title: string;
  position: string;
  version: number;
  updated_at: string;
};

@Injectable()
export class Boards {
  constructor(
    private db: Db,
    private bus: Bus,
  ) {}

  async get(boardId: string) {
    const board = await this.db.one(
      'SELECT id, workspace_id, name FROM boards WHERE id = $1',
      [boardId],
    );
    const columns = await this.db.query(
      'SELECT id, name, position FROM board_columns WHERE board_id = $1 ORDER BY position COLLATE "C"',
      [boardId],
    );
    const cards = await this.db.query<Card>(
      'SELECT id, board_id, column_id, title, position, version, updated_at FROM cards WHERE board_id = $1 ORDER BY position',
      [boardId],
    );
    return { ...board, columns, cards };
  }

  async create(
    userId: string,
    boardId: string,
    columnId: string,
    title: string,
  ): Promise<Card> {
    const last = await this.db.one<{ position: string }>(
      'SELECT position FROM cards WHERE column_id = $1 ORDER BY position DESC LIMIT 1',
      [columnId],
    );
    const card = await this.db.one<Card>(
      `INSERT INTO cards (board_id, column_id, title, position, updated_by)
       SELECT $1, $2, $3, $4, $5 WHERE EXISTS (SELECT 1 FROM board_columns WHERE id = $2 AND board_id = $1)
       RETURNING id, board_id, column_id, title, position, version, updated_at`,
      [
        boardId,
        columnId,
        title,
        generateKeyBetween(last?.position ?? null, null),
        userId,
      ],
    );
    if (!card) throw new NotFoundException('column not on this board');
    this.bus.emit(`board:${boardId}`, 'card:created', card);
    return card;
  }

  /**
   * Moves a card between two neighbours (either may be absent: top or bottom of the column). Only
   * the moved card is written: its new position is a fractional key between the neighbours. The
   * update applies only if the card is still at the version the client saw; otherwise the client
   * gets 409 with the current card and re-applies on top of it.
   */
  async move(
    userId: string,
    boardId: string,
    cardId: string,
    toColumnId: string,
    afterId: string | null,
    beforeId: string | null,
    version: number,
  ): Promise<Card> {
    const pos = async (id: string | null) =>
      id
        ? ((
            await this.db.one<{ position: string }>(
              'SELECT position FROM cards WHERE id = $1 AND column_id = $2',
              [id, toColumnId],
            )
          )?.position ?? null)
        : null;
    const [a, b] = await Promise.all([pos(afterId), pos(beforeId)]);
    const key = positionBetween(a, b);
    const card = await this.db.one<Card>(
      `UPDATE cards SET column_id = $1, position = $2, version = version + 1, updated_by = $3, updated_at = now()
       WHERE id = $4 AND board_id = $5 AND version = $6 AND EXISTS (SELECT 1 FROM board_columns WHERE id = $1 AND board_id = $5)
       RETURNING id, board_id, column_id, title, position, version, updated_at`,
      [toColumnId, key, userId, cardId, boardId, version],
    );
    if (!card) {
      const current = await this.db.one<Card>(
        'SELECT id, board_id, column_id, title, position, version, updated_at FROM cards WHERE id = $1 AND board_id = $2',
        [cardId, boardId],
      );
      if (!current) throw new NotFoundException('card not found');
      throw new ConflictException({
        message: 'card changed since you loaded it',
        current,
      });
    }
    this.bus.emit(`board:${boardId}`, 'card:moved', { card, by: userId });
    return card;
  }
}
