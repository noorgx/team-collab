import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { config } from '../config';

const TTL_MS = 45_000;

/** Presence per workspace in Redis: a sorted set of "user:socket" scored by last heartbeat. A user is
 * online while any of their sockets beat in the last 45 s, so a crashed instance's sockets expire
 * instead of leaving users online forever. */
@Injectable()
export class Presence implements OnModuleDestroy {
  readonly redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });

  async beat(workspaceId: string, userId: string, socketId: string) {
    await this.redis.zadd(
      `presence:${workspaceId}`,
      Date.now(),
      `${userId}:${socketId}`,
    );
  }

  async leave(
    workspaceId: string,
    userId: string,
    socketId: string,
  ): Promise<boolean> {
    await this.redis.zrem(`presence:${workspaceId}`, `${userId}:${socketId}`);
    return (await this.online(workspaceId)).includes(userId);
  }

  async online(workspaceId: string): Promise<string[]> {
    const key = `presence:${workspaceId}`;
    await this.redis.zremrangebyscore(key, 0, Date.now() - TTL_MS);
    const members = await this.redis.zrange(key, 0, -1);
    return [...new Set(members.map((m) => m.split(':')[0]))];
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
