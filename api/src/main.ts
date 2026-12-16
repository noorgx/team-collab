import { INestApplicationContext, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { collectDefaultMetrics } from 'prom-client';
import type { ServerOptions } from 'socket.io';
import { AppModule } from './app.module';
import { config } from './config';
import { Db } from './db/db';
import { Files } from './files/files';

/** Socket.IO with the Redis adapter: room emits are published on Redis and delivered by every API
 * instance to its own sockets, so instances scale out behind a plain load balancer. */
class RedisIoAdapter extends IoAdapter {
  private adapter?: ReturnType<typeof createAdapter>;
  constructor(app: INestApplicationContext) {
    super(app);
  }
  connect() {
    const pub = new Redis(config.redisUrl);
    const sub = pub.duplicate();
    this.adapter = createAdapter(pub, sub);
  }
  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, {
      ...options,
      maxHttpBufferSize: 64 * 1024,
    });
    server.adapter(this.adapter!);
    return server;
  }
}

async function bootstrap() {
  collectDefaultMetrics();
  const app = await NestFactory.create(AppModule, { cors: { origin: true } });
  await app.get(Db).migrate();
  await app
    .get(Files)
    .ensureBucket()
    .catch((e) => new Logger('files').warn(`bucket check failed: ${e}`));
  const io = new RedisIoAdapter(app);
  io.connect();
  app.useWebSocketAdapter(io);
  app.enableShutdownHooks();
  await app.listen(config.port, '0.0.0.0');
  new Logger('main').log(`${config.instance} listening on ${config.port}`);
}
void bootstrap();
