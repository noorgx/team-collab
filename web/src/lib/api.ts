import { io, type Socket } from "socket.io-client";

export type User = { id: string; email: string; name: string };
export type Channel = { id: string; name: string; last_seq: string };
export type Member = { id: string; name: string; email: string; role: string; online: boolean };
export type Workspace = { id: string; name: string; slug: string; channels: Channel[]; boards: { id: string; name: string }[]; members: Member[] };
export type Message = { id: string; channel_id: string; seq: string; user_id: string; user_name: string; parent_id: string | null; body: string; client_msg_id: string; reply_count: number; created_at: string };
export type Card = { id: string; column_id: string; title: string; position: string; version: number };
export type Board = { id: string; name: string; columns: { id: string; name: string }[]; cards: Card[] };
export type Hit = { id: string; channel: string; channel_id: string; body: string; user_name: string; score: number };
export type Notification = { id: string; kind: string; preview: string; author: string; read_at: string | null; channel_id: string; message_id: string };

const token = () => sessionStorage.getItem("ts_token") ?? "";

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(data?.message ?? r.statusText), { status: r.status, data });
  return data as T;
}

export function openSocket(): Socket {
  return io({ path: "/socket.io", transports: ["websocket"], auth: { token: token() } });
}

export const emit = <T,>(s: Socket, ev: string, data: unknown) => new Promise<T>((r) => s.emit(ev, data, r));
