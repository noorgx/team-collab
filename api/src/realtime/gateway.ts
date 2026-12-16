import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Gauge, Histogram } from 'prom-client';
import type { DefaultEventsMap, Server, Socket as IoSocket } from 'socket.io';
import { z } from 'zod';
import { Auth, User } from '../auth/auth';
import { Boards } from '../boards/boards';
import { Chat } from '../chat/chat';
import { Membership } from '../common/membership';
import { config } from '../config';
import { Db } from '../db/db';
import { Bus } from './bus';
import { Presence } from './presence';

const sockets = new Gauge({
  name: 'teamspace_ws_connections',
  help: 'Open websocket connections on this instance',
});
const handle = new Histogram({
  name: 'teamspace_ws_handler_seconds',
  help: 'Websocket handler time',
  labelNames: ['event'],
  buckets: [0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 1],
});

const SendMsg = z.object({
  channelId: z.uuid(),
  body: z.string().trim().min(1).max(8000),
  clientMsgId: z.string().min(8).max(64),
  parentId: z.uuid().optional(),
});
const Typing = z.object({ channelId: z.uuid() });
const Join = z.object({
  channelId: z.uuid().optional(),
  boardId: z.uuid().optional(),
});
const Move = z.object({
  boardId: z.uuid(),
  cardId: z.uuid(),
  toColumnId: z.uuid(),
  afterId: z.uuid().nullable(),
  beforeId: z.uuid().nullable(),
  version: z.number().int().positive(),
});

type SocketData = { user: User; workspaces: string[]; beat?: NodeJS.Timeout };
type Socket = IoSocket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;

type Ack =
  | { ok: true; [k: string]: unknown }
  | { ok: false; error: string; status?: number; current?: unknown };

/**
 * One namespace, websocket transport only (no long-polling, so no sticky sessions behind the load
 * balancer). The token comes in the handshake; a socket joins user:<id> and ws:<id> for each of its
 * workspaces, and channel or board rooms on request after a membership check.
 */
@WebSocketGateway({
  cors: { origin: true },
  transports: ['websocket'],
  pingInterval: 20_000,
  pingTimeout: 20_000,
})
export class Gateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer() server!: Server<
    DefaultEventsMap,
    DefaultEventsMap,
    DefaultEventsMap,
    SocketData
  >;
  private log = new Logger('gateway');
  // Presence changes are batched per workspace and sent every 2 s as one event. Sending one event per
  // connect to the whole workspace is O(N^2) while many people connect at once (measured: 5,000
  // sockets took 42 s to connect with per-connect broadcasts).
  private changes = new Map<string, Map<string, boolean>>();
  private flusher = setInterval(() => this.flushPresence(), 2000);

  private presenceChanged(
    workspaceId: string,
    userId: string,
    online: boolean,
  ) {
    if (!this.changes.has(workspaceId))
      this.changes.set(workspaceId, new Map());
    this.changes.get(workspaceId)!.set(userId, online);
  }

  private flushPresence() {
    for (const [ws, users] of this.changes) {
      if (users.size > 100) {
        // A mass connect (deploy, morning login): a 5,000-id list to 5,000 sockets is ~900 MB.
        // Send a tiny hint instead; clients refetch presence for the people they show.
        this.bus.emit(`ws:${ws}`, 'presence:refresh', { changed: users.size });
        continue;
      }
      const online = [...users].filter(([, on]) => on).map(([u]) => u);
      const offline = [...users].filter(([, on]) => !on).map(([u]) => u);
      this.bus.emit(`ws:${ws}`, 'presence', { online, offline });
    }
    this.changes.clear();
  }

  constructor(
    private auth: Auth,
    private db: Db,
    private bus: Bus,
    private chat: Chat,
    private boards: Boards,
    private members: Membership,
    private presence: Presence,
  ) {}

  afterInit(
    server: Server<
      DefaultEventsMap,
      DefaultEventsMap,
      DefaultEventsMap,
      SocketData
    >,
  ) {
    this.bus.server = server;
    server.use((socket, next) => {
      try {
        socket.data.user = this.auth.verify(
          String(socket.handshake.auth?.token ?? ''),
        );
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });
  }

  async handleConnection(socket: Socket) {
    const user: User = socket.data.user;
    if (!user) return socket.disconnect(true);
    sockets.inc();
    const ws = await this.db.query<{ workspace_id: string }>(
      'SELECT workspace_id FROM members WHERE user_id = $1',
      [user.id],
    );
    socket.data.workspaces = ws.map((w) => w.workspace_id);
    await socket.join([
      `user:${user.id}`,
      ...socket.data.workspaces.map((w) => `ws:${w}`),
    ]);
    for (const w of socket.data.workspaces) {
      await this.presence.beat(w, user.id, socket.id);
      this.presenceChanged(w, user.id, true);
    }
    // Heartbeat keeps presence fresh; a crashed instance stops beating and its sockets age out.
    socket.data.beat = setInterval(
      () =>
        socket.data.workspaces.forEach(
          (w: string) => void this.presence.beat(w, user.id, socket.id),
        ),
      15_000,
    );
    socket.emit('hello', { instance: config.instance });
  }

  async handleDisconnect(socket: Socket) {
    const user = socket.data.user as User | undefined;
    if (!user) return;
    sockets.dec();
    clearInterval(socket.data.beat);
    for (const w of socket.data.workspaces ?? []) {
      const still = await this.presence.leave(w, user.id, socket.id);
      if (!still) this.presenceChanged(w, user.id, false);
    }
  }

  private async run(event: string, fn: () => Promise<Ack>): Promise<Ack> {
    const end = handle.startTimer({ event });
    try {
      return await fn();
    } catch (e: any) {
      if (e instanceof z.ZodError)
        return {
          ok: false,
          status: 400,
          error: e.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; '),
        };
      const status = e.status ?? e.getStatus?.() ?? 500;
      if (status >= 500) this.log.error(`${event} failed`, e.stack);
      const resp = e.response ?? {};
      return {
        ok: false,
        status,
        error:
          typeof resp === 'object' ? (resp.message ?? e.message) : String(resp),
        current: resp.current,
      };
    } finally {
      end();
    }
  }

  @SubscribeMessage('join')
  join(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    return this.run('join', async () => {
      const b = Join.parse(raw);
      if (b.channelId) {
        await this.members.channel(s.data.user.id, b.channelId);
        await s.join(`ch:${b.channelId}`);
      }
      if (b.boardId) {
        await this.members.board(s.data.user.id, b.boardId);
        await s.join(`board:${b.boardId}`);
      }
      return { ok: true };
    });
  }

  @SubscribeMessage('leave')
  async leave(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    const r = Join.safeParse(raw);
    if (!r.success) return { ok: false, status: 400, error: 'invalid' };
    const b = r.data;
    if (b.channelId) await s.leave(`ch:${b.channelId}`);
    if (b.boardId) await s.leave(`board:${b.boardId}`);
    return { ok: true };
  }

  @SubscribeMessage('message:send')
  send(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    return this.run('message:send', async () => {
      const b = SendMsg.parse(raw);
      await this.members.channel(s.data.user.id, b.channelId);
      const r = await this.chat.send(
        s.data.user.id,
        s.data.user.name,
        b.channelId,
        b.body,
        b.clientMsgId,
        b.parentId,
      );
      return { ok: true, message: r.message, duplicate: r.duplicate };
    });
  }

  @SubscribeMessage('typing')
  typing(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    const b = Typing.safeParse(raw);
    // Only to sockets already in the channel room (joined after a membership check).
    if (b.success && s.rooms.has(`ch:${b.data.channelId}`)) {
      s.to(`ch:${b.data.channelId}`).emit('typing', {
        channelId: b.data.channelId,
        userId: s.data.user.id,
        name: s.data.user.name,
      });
    }
  }

  @SubscribeMessage('card:move')
  move(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    return this.run('card:move', async () => {
      const b = Move.parse(raw);
      await this.members.board(s.data.user.id, b.boardId);
      const card = await this.boards.move(
        s.data.user.id,
        b.boardId,
        b.cardId,
        b.toColumnId,
        b.afterId,
        b.beforeId,
        b.version,
      );
      return { ok: true, card };
    });
  }
}
