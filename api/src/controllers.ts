import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { register } from 'prom-client';
import { z } from 'zod';
import { Auth, AuthGuard, CurrentUser, type User } from './auth/auth';
import { Boards } from './boards/boards';
import { Chat } from './chat/chat';
import { Membership } from './common/membership';
import { Zod } from './common/zod';
import { config } from './config';
import { Db } from './db/db';
import { Files } from './files/files';
import { Presence } from './realtime/presence';
import { Search } from './search/search';
import { Bus } from './realtime/bus';

const Register = z.object({
  email: z.email(),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(10).max(200),
});
const Login = z.object({
  email: z.email(),
  password: z.string().min(1).max(200),
});
const NewWorkspace = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
});
const NewChannel = z.object({ name: z.string().regex(/^[a-z0-9-]{1,40}$/) });
const Invite = z.object({ email: z.email() });
const History = z.object({
  after_seq: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const SendBody = z.object({
  body: z.string().trim().min(1).max(8000),
  clientMsgId: z.string().min(8).max(64),
  parentId: z.uuid().optional(),
});
const NewCard = z.object({
  columnId: z.uuid(),
  title: z.string().trim().min(1).max(200),
});
const MoveBody = z.object({
  toColumnId: z.uuid(),
  afterId: z.uuid().nullable(),
  beforeId: z.uuid().nullable(),
  version: z.number().int().positive(),
});
const Presign = z.object({
  channelId: z.uuid(),
  name: z.string().min(1).max(200),
  size: z.number().int().positive(),
  contentType: z.string().max(120),
});
const SearchQ = z.object({
  q: z.string().trim().min(2).max(200),
  mode: z.enum(['keyword', 'semantic', 'hybrid']).default('hybrid'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

@Controller('auth')
export class AuthController {
  constructor(private auth: Auth) {}
  @Post('register')
  register(@Body(new Zod(Register)) b: z.infer<typeof Register>) {
    return this.auth.register(b.email, b.name, b.password);
  }
  @Post('login')
  @HttpCode(200)
  login(@Body(new Zod(Login)) b: z.infer<typeof Login>) {
    return this.auth.login(b.email, b.password);
  }
}

@Controller()
@UseGuards(AuthGuard)
export class WorkspaceController {
  constructor(
    private db: Db,
    private members: Membership,
    private presence: Presence,
    private bus: Bus,
  ) {}

  /** A new workspace comes with #general, #random and a board with three columns. */
  @Post('workspaces')
  async create(
    @CurrentUser() u: User,
    @Body(new Zod(NewWorkspace)) b: z.infer<typeof NewWorkspace>,
  ) {
    return this.db.tx(async (c) => {
      const w = (
        await c.query(
          'INSERT INTO workspaces (name, slug) VALUES ($1, $2) RETURNING id, name, slug',
          [b.name, b.slug],
        )
      ).rows[0];
      await c.query(
        "INSERT INTO members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')",
        [w.id, u.id],
      );
      await c.query(
        "INSERT INTO channels (workspace_id, name) VALUES ($1, 'general'), ($1, 'random')",
        [w.id],
      );
      const board = (
        await c.query(
          "INSERT INTO boards (workspace_id, name) VALUES ($1, 'Team board') RETURNING id",
          [w.id],
        )
      ).rows[0];
      await c.query(
        "INSERT INTO board_columns (board_id, name, position) VALUES ($1, 'To do', 'a0'), ($1, 'Doing', 'a1'), ($1, 'Done', 'a2')",
        [board.id],
      );
      return w;
    });
  }

  @Get('workspaces')
  mine(@CurrentUser() u: User) {
    return this.db.query(
      'SELECT w.id, w.name, w.slug, m.role FROM workspaces w JOIN members m ON m.workspace_id = w.id WHERE m.user_id = $1 ORDER BY w.name',
      [u.id],
    );
  }

  @Get('workspaces/:id')
  async one(@CurrentUser() u: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.members.workspace(u.id, id);
    const [w, channels, boards, people, online] = await Promise.all([
      this.db.one('SELECT id, name, slug FROM workspaces WHERE id = $1', [id]),
      this.db.query(
        'SELECT id, name, last_seq::text FROM channels WHERE workspace_id = $1 ORDER BY name',
        [id],
      ),
      this.db.query(
        'SELECT id, name FROM boards WHERE workspace_id = $1 ORDER BY name',
        [id],
      ),
      this.db.query(
        'SELECT u.id, u.name, u.email, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1 ORDER BY u.name',
        [id],
      ),
      this.presence.online(id),
    ]);
    return {
      ...w,
      channels,
      boards,
      members: people.map((p) => ({ ...p, online: online.includes(p.id) })),
    };
  }

  @Get('workspaces/:id/presence')
  async presenceOf(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.members.workspace(u.id, id);
    return { online: await this.presence.online(id) };
  }

  @Post('workspaces/:id/channels')
  async channel(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(NewChannel)) b: z.infer<typeof NewChannel>,
  ) {
    await this.members.workspace(u.id, id);
    const ch = await this.db.one(
      'INSERT INTO channels (workspace_id, name) VALUES ($1, $2) ON CONFLICT (workspace_id, name) DO UPDATE SET name = excluded.name RETURNING id, name, last_seq::text',
      [id, b.name],
    );
    this.bus.emit(`ws:${id}`, 'channel:new', ch);
    return ch;
  }

  @Post('workspaces/:id/members')
  async invite(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(Invite)) b: z.infer<typeof Invite>,
  ) {
    const me = await this.db.one(
      'SELECT role FROM members WHERE workspace_id = $1 AND user_id = $2',
      [id, u.id],
    );
    if (me?.role !== 'owner')
      throw new ForbiddenException('only owners add members');
    const target = await this.db.one('SELECT id FROM users WHERE email = $1', [
      b.email.toLowerCase(),
    ]);
    if (!target) throw new NotFoundException('no user with that email');
    await this.db.query(
      'INSERT INTO members (workspace_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [id, target.id],
    );
    return { ok: true };
  }

  @Get('notifications')
  notifications(@CurrentUser() u: User) {
    return this.db.query(
      `SELECT n.id, n.kind, n.read_at, n.created_at, m.id AS message_id, m.channel_id, left(m.body, 200) AS preview, a.name AS author
       FROM notifications n JOIN messages m ON m.id = n.message_id JOIN users a ON a.id = m.user_id
       WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 50`,
      [u.id],
    );
  }

  @Post('notifications/read')
  @HttpCode(200)
  async read(@CurrentUser() u: User) {
    await this.db.query(
      'UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL',
      [u.id],
    );
    return { ok: true };
  }
}

@Controller()
@UseGuards(AuthGuard)
export class ChatController {
  constructor(
    private chat: Chat,
    private members: Membership,
    private db: Db,
  ) {}

  @Get('channels/:id/messages')
  async history(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new Zod(History)) q: z.infer<typeof History>,
  ) {
    await this.members.channel(u.id, id);
    return this.chat.history(id, q.after_seq, q.limit);
  }

  /** Same as the websocket event, for clients that cannot hold a socket (and for tests). */
  @Post('channels/:id/messages')
  async send(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(SendBody)) b: z.infer<typeof SendBody>,
  ) {
    await this.members.channel(u.id, id);
    return this.chat.send(u.id, u.name, id, b.body, b.clientMsgId, b.parentId);
  }

  @Get('messages/:id/thread')
  async thread(@CurrentUser() u: User, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.db.one(
      'SELECT channel_id FROM messages WHERE id = $1',
      [id],
    );
    if (!m) throw new NotFoundException('message not found');
    await this.members.channel(u.id, m.channel_id);
    const [messages, summary] = await Promise.all([
      this.chat.thread(id),
      this.db.one(
        'SELECT summary, message_count, model, created_at FROM thread_summaries WHERE parent_id = $1',
        [id],
      ),
    ]);
    return { messages, summary };
  }

  /** Asks the AI service for a summary; cached until the thread grows. */
  @Post('messages/:id/summary')
  async summary(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const m = await this.db.one(
      'SELECT channel_id FROM messages WHERE id = $1 AND parent_id IS NULL',
      [id],
    );
    if (!m) throw new NotFoundException('thread not found');
    await this.members.channel(u.id, m.channel_id);
    const thread = await this.chat.thread(id);
    const cached = await this.db.one(
      'SELECT summary, message_count, model, created_at FROM thread_summaries WHERE parent_id = $1',
      [id],
    );
    if (cached && cached.message_count === thread.length)
      return { ...cached, cached: true };
    const r = await fetch(`${config.aiUrl}/summarize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: thread.map((t) => ({ author: t.user_name, text: t.body })),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!r.ok) throw new Error(`ai service ${r.status}`);
    const s = await r.json();
    return {
      ...(await this.db.one(
        `INSERT INTO thread_summaries (parent_id, summary, message_count, model) VALUES ($1, $2, $3, $4)
         ON CONFLICT (parent_id) DO UPDATE SET summary = excluded.summary, message_count = excluded.message_count, model = excluded.model, created_at = now()
         RETURNING summary, message_count, model, created_at`,
        [id, s.summary, thread.length, s.model],
      )),
      cached: false,
    };
  }
}

@Controller('boards')
@UseGuards(AuthGuard)
export class BoardController {
  constructor(
    private boards: Boards,
    private members: Membership,
  ) {}
  @Get(':id')
  async get(@CurrentUser() u: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.members.board(u.id, id);
    return this.boards.get(id);
  }
  @Post(':id/cards')
  async create(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(NewCard)) b: z.infer<typeof NewCard>,
  ) {
    await this.members.board(u.id, id);
    return this.boards.create(u.id, id, b.columnId, b.title);
  }
  @Post(':id/cards/:cardId/move')
  @HttpCode(200)
  async move(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body(new Zod(MoveBody)) b: z.infer<typeof MoveBody>,
  ) {
    await this.members.board(u.id, id);
    return this.boards.move(
      u.id,
      id,
      cardId,
      b.toColumnId,
      b.afterId,
      b.beforeId,
      b.version,
    );
  }
}

@Controller('files')
@UseGuards(AuthGuard)
export class FileController {
  constructor(
    private files: Files,
    private members: Membership,
  ) {}
  @Post('presign')
  async presign(
    @CurrentUser() u: User,
    @Body(new Zod(Presign)) b: z.infer<typeof Presign>,
  ) {
    const ch = await this.members.channel(u.id, b.channelId);
    return this.files.presign(
      u.id,
      ch.workspace_id,
      b.channelId,
      b.name,
      b.size,
      b.contentType,
    );
  }
  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentUser() u: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.files.complete(u.id, id);
  }
  @Get(':id')
  async download(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const w = await this.files.workspaceOf(id);
    if (!w) throw new NotFoundException('file not found');
    await this.members.workspace(u.id, w.workspace_id);
    return { url: (await this.files.download(id)).url };
  }
}

@Controller()
export class OpsController {
  constructor(
    private search: Search,
    private members: Membership,
    private db: Db,
  ) {}

  @Get('workspaces/:id/search')
  @UseGuards(AuthGuard)
  async find(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new Zod(SearchQ)) q: z.infer<typeof SearchQ>,
  ) {
    await this.members.workspace(u.id, id);
    return this.search.run(u.id, id, q.q, q.mode, q.limit);
  }

  @Get('health')
  async health() {
    await this.db.query('SELECT 1');
    return { ok: true, instance: config.instance };
  }

  @Get('metrics')
  async metrics(@Res() res: Response) {
    res.type(register.contentType).send(await register.metrics());
  }
}
