import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

/** Emits to Socket.IO rooms from anywhere (REST or gateway). With the Redis adapter, an emit on one
 * API instance reaches sockets on every instance. Rooms: ch:<id>, board:<id>, ws:<id>, user:<id>. */
@Injectable()
export class Bus {
  server?: Server;
  emit(room: string, event: string, payload: unknown) {
    this.server?.to(room).emit(event, payload);
  }
}
