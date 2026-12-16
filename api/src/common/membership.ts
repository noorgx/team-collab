import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Db } from '../db/db';

/** Every read and write checks the caller belongs to the workspace that owns the thing. */
@Injectable()
export class Membership {
  constructor(private db: Db) {}

  async workspace(userId: string, workspaceId: string): Promise<void> {
    const m = await this.db.one(
      'SELECT 1 FROM members WHERE workspace_id = $1 AND user_id = $2',
      [workspaceId, userId],
    );
    if (!m) throw new ForbiddenException('not a member of this workspace');
  }

  async channel(
    userId: string,
    channelId: string,
  ): Promise<{ workspace_id: string }> {
    const ch = await this.db.one<{ workspace_id: string }>(
      'SELECT workspace_id FROM channels WHERE id = $1',
      [channelId],
    );
    if (!ch) throw new NotFoundException('channel not found');
    await this.workspace(userId, ch.workspace_id);
    return ch;
  }

  async board(
    userId: string,
    boardId: string,
  ): Promise<{ workspace_id: string }> {
    const b = await this.db.one<{ workspace_id: string }>(
      'SELECT workspace_id FROM boards WHERE id = $1',
      [boardId],
    );
    if (!b) throw new NotFoundException('board not found');
    await this.workspace(userId, b.workspace_id);
    return b;
  }
}
