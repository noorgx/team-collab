# 2. Per-channel sequence numbers, client message ids, catch-up by seq

Date: 2026-12-16 · Status: accepted

## Context
Networks drop. A sender who loses an ack resends; a reader who loses the connection misses messages. Neither may produce duplicates, gaps or reordering.

## Decision
- Each channel row holds `last_seq`. Sending increments it and inserts the message in one transaction, so seq is gap-free and ordered per channel.
- Every send carries a client-generated `clientMsgId`; `(user_id, client_msg_id)` is unique. A resend returns the stored message with `duplicate: true` and is not broadcast again. Two racing copies: the loser's transaction (seq increment included) rolls back.
- After a reconnect the client asks `GET /channels/:id/messages?after_seq=<last seen>`.

## Options considered
- Timestamps for ordering: clocks differ between instances, and two messages in one millisecond tie.
- A global sequence (one counter for everything): one hot row for the whole system.

## Consequences
- The channel row is locked per send: one busy channel serializes its own messages (measured fine at 200 messages/s spread over 100 channels). A channel with thousands of messages per second would need a sequence per channel shard.
