# 3. Presence in Redis with heartbeats, changes batched every 2 s

Date: 2026-12-16 · Status: accepted

## Decision
- Presence per workspace is a Redis sorted set of `user:socket` scored by the last heartbeat (every 15 s). A user is online while any socket beat in the last 45 s, so a crashed instance's users go offline by themselves.
- Changes are collected per workspace and sent every 2 s as one event. Above 100 changes in a window, a small `presence:refresh` hint is sent instead and clients refetch.

## Why
Measured in the load test:
- One event per connect to the whole workspace: 5,000 sockets took 42 s to connect (p50 2.7 s per connection), because a mass connect is O(N^2) emits.
- Batched, but with the full id list: connect 8.3 s, but delivery p99 rose to 674 ms while a 185 KB list went to 5,000 sockets (about 900 MB).
- Batched with the refresh hint: connect 7.1 s (p50 85 ms per connection), delivery p99 11 ms.
