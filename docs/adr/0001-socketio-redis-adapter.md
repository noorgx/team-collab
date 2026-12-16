# 1. Socket.IO with the Redis adapter, websocket transport only

Date: 2026-12-16 · Status: accepted

## Context
Messages, typing, presence and board moves must reach every open tab within tens of milliseconds, with more than one API instance behind a load balancer.

## Decision
- NestJS gateway on Socket.IO 4.8; rooms per channel, board, workspace and user.
- `@socket.io/redis-adapter`: a room emit on one instance is published on Redis and delivered by every instance to its own sockets.
- Websocket transport only (no long-polling), so no sticky sessions: nginx locally, an ALB in AWS, plain round robin.
- Valkey in non-cluster mode in AWS: the adapter publishes on plain channels, which cluster mode would shard away from subscribers.

## Options considered
- Raw `ws` plus our own pub/sub: less overhead per message, but rooms, acks, reconnects and the client library would be ours to write and maintain.
- A managed service (Ably, Pusher, AWS API Gateway websockets): no fan-out code, but per-message pricing and a second system holding authorization rules.

## Consequences
- Measured locally: 10,000 sockets over 2 instances, 16,853 deliveries per second, p99 15 ms, 100% delivered.
- Every message crosses Redis once per instance; the Redis CPU alarm is the first scaling signal.
