import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { Bell, Hash, KanbanSquare, MessageSquare, Search, Sparkles, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card as Panel, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, emit, openSocket, type Board, type Card, type Hit, type Message, type Notification, type User, type Workspace } from "@/lib/api";

const time = (s: string) => new Date(s).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const initials = (n: string) => n.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();

function Login({ onDone }: { onDone: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [f, setF] = useState({ email: "", name: "", password: "" });
  const [err, setErr] = useState("");
  const submit = async () => {
    try {
      const r = await api<{ user: User; token: string }>("POST", `/auth/${mode}`, mode === "login" ? { email: f.email, password: f.password } : f);
      sessionStorage.setItem("ts_token", r.token);
      sessionStorage.setItem("ts_user", JSON.stringify(r.user));
      onDone(r.user);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="grid min-h-screen place-items-center bg-muted/30">
      <Panel className="w-96">
        <CardHeader><CardTitle>Teamspace</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {mode === "register" && <Input placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
          <Input placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <Input placeholder="Password (10+ characters)" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} onKeyDown={(e) => e.key === "Enter" && submit()} />
          {err && <p className="text-sm text-red-700">{err}</p>}
          <Button className="w-full" onClick={submit}>{mode === "login" ? "Sign in" : "Create account"}</Button>
          <button className="text-sm text-muted-foreground underline" onClick={() => setMode(mode === "login" ? "register" : "login")}>
            {mode === "login" ? "New here? Create an account" : "Have an account? Sign in"}
          </button>
        </CardContent>
      </Panel>
    </div>
  );
}

function Messages({ socket, channelId, me, onThread }: { socket: Socket; channelId: string; me: User; onThread: (m: Message) => void }) {
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState<Record<string, number>>({});
  const end = useRef<HTMLDivElement>(null);
  const lastSeq = useRef(0);

  useEffect(() => {
    let alive = true;
    api<Message[]>("GET", `/channels/${channelId}/messages?limit=100`).then((m) => {
      if (!alive) return;
      setMsgs(m);
      lastSeq.current = Math.max(0, ...m.map((x) => Number(x.seq)));
    });
    emit(socket, "join", { channelId });
    const onMsg = (m: Message) => {
      if (m.channel_id !== channelId) return;
      lastSeq.current = Math.max(lastSeq.current, Number(m.seq));
      setMsgs((prev) => (prev.some((p) => p.id === m.id) ? prev : [...prev, m]).map((p) => (p.id === m.parent_id ? { ...p, reply_count: p.reply_count + 1 } : p)));
    };
    const onTyping = (t: { channelId: string; name: string }) => t.channelId === channelId && setTyping((x) => ({ ...x, [t.name]: Date.now() }));
    // After a reconnect: rejoin and fetch whatever arrived meanwhile, by sequence number.
    const onConnect = async () => {
      await emit(socket, "join", { channelId });
      const missed = await api<Message[]>("GET", `/channels/${channelId}/messages?after_seq=${lastSeq.current}&limit=200`);
      missed.forEach(onMsg);
    };
    socket.on("message:new", onMsg);
    socket.on("typing", onTyping);
    socket.io.on("reconnect", onConnect);
    return () => {
      alive = false;
      socket.off("message:new", onMsg);
      socket.off("typing", onTyping);
      socket.io.off("reconnect", onConnect);
      emit(socket, "leave", { channelId });
    };
  }, [socket, channelId]);

  useEffect(() => {
    // Chrome returns a Promise from scrollIntoView; an effect must return nothing or a cleanup.
    void end.current?.scrollIntoView({ block: "end" });
  }, [msgs.length]);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const typers = Object.entries(typing).filter(([n, t]) => n !== me.name && Date.now() - t < 3000).map(([n]) => n);

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    await emit(socket, "message:send", { channelId, body, clientMsgId: crypto.randomUUID() });
  };

  const top = msgs.filter((m) => !m.parent_id);
  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {top.map((m) => (
          <div key={m.id} className="group flex gap-3">
            <div className="grid size-8 shrink-0 place-items-center rounded-md bg-slate-200 text-xs font-medium">{initials(m.user_name)}</div>
            <div className="min-w-0">
              <div className="text-sm"><span className="font-medium">{m.user_name}</span> <span className="text-xs text-muted-foreground">{time(m.created_at)}</span></div>
              <div className="text-sm whitespace-pre-wrap">{m.body.split(/(@[\w.-]+)/g).map((p, i) => (p.startsWith("@") ? <span key={i} className="rounded bg-blue-50 px-0.5 text-blue-700">{p}</span> : p))}</div>
              <button className="mt-0.5 text-xs text-blue-700 opacity-80 hover:underline" onClick={() => onThread(m)}>
                {m.reply_count ? `${m.reply_count} ${m.reply_count === 1 ? "reply" : "replies"}` : "Reply in thread"}
              </button>
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="border-t p-3">
        <div className="h-4 text-xs text-muted-foreground">{typers.length ? `${typers.join(", ")} typing...` : ""}</div>
        <Input placeholder="Message (@name to mention)" value={text} onChange={(e) => { setText(e.target.value); socket.emit("typing", { channelId }); }} onKeyDown={(e) => e.key === "Enter" && send()} />
      </div>
    </div>
  );
}

function Thread({ socket, parent, onClose }: { socket: Socket; parent: Message; onClose: () => void }) {
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [summary, setSummary] = useState<{ summary: string; model: string; cached?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  useEffect(() => {
    api<{ messages: Message[]; summary: typeof summary }>("GET", `/messages/${parent.id}/thread`).then((t) => { setMsgs(t.messages); setSummary(t.summary); });
    const on = (m: Message) => m.parent_id === parent.id && setMsgs((p) => (p.some((x) => x.id === m.id) ? p : [...p, m]));
    socket.on("message:new", on);
    return () => void socket.off("message:new", on);
  }, [socket, parent.id]);
  const summarize = async () => {
    setBusy(true);
    try { setSummary(await api("POST", `/messages/${parent.id}/summary`)); } finally { setBusy(false); }
  };
  const send = async () => {
    if (!text.trim()) return;
    await emit(socket, "message:send", { channelId: parent.channel_id, body: text.trim(), clientMsgId: crypto.randomUUID(), parentId: parent.id });
    setText("");
  };
  return (
    <div className="flex h-full w-96 flex-col border-l bg-background">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <span className="text-sm font-medium">Thread</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={summarize} disabled={busy}><Sparkles className="size-4" /> {busy ? "Summarizing" : "Summarize"}</Button>
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
      {summary && (
        <div className="m-3 rounded-md border border-blue-100 bg-blue-50/60 p-3 text-sm">
          <div className="mb-1 text-xs font-medium text-blue-800">Summary · {summary.model}</div>
          {summary.summary}
        </div>
      )}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {msgs.map((m) => (
          <div key={m.id} className="text-sm"><span className="font-medium">{m.user_name}</span> <span className="text-xs text-muted-foreground">{time(m.created_at)}</span><div>{m.body}</div></div>
        ))}
      </div>
      <div className="border-t p-3"><Input placeholder="Reply" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} /></div>
    </div>
  );
}

function BoardView({ socket, boardId }: { socket: Socket; boardId: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [drag, setDrag] = useState<Card | null>(null);
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const load = useCallback(() => api<Board>("GET", `/boards/${boardId}`).then(setBoard), [boardId]);
  useEffect(() => {
    load();
    emit(socket, "join", { boardId });
    const upsert = (c: Card) => setBoard((b) => (b ? { ...b, cards: [...b.cards.filter((x) => x.id !== c.id), c] } : b));
    const onMoved = (e: { card: Card }) => upsert(e.card);
    socket.on("card:moved", onMoved);
    socket.on("card:created", upsert);
    return () => { socket.off("card:moved", onMoved); socket.off("card:created", upsert); };
  }, [socket, boardId, load]);
  if (!board) return null;
  const inCol = (id: string) => board.cards.filter((c) => c.column_id === id).sort((a, b) => (a.position < b.position ? -1 : 1));
  const drop = async (columnId: string, beforeId: string | null) => {
    if (!drag) return;
    const list = inCol(columnId).filter((c) => c.id !== drag.id);
    const idx = beforeId ? list.findIndex((c) => c.id === beforeId) : list.length;
    const r = await emit<{ ok: boolean; status?: number; card?: Card; current?: Card }>(socket, "card:move", {
      boardId, cardId: drag.id, toColumnId: columnId, afterId: list[idx - 1]?.id ?? null, beforeId: list[idx]?.id ?? null, version: drag.version,
    });
    if (!r.ok && r.status === 409) setNote("Someone moved that card first; the board now shows their change.");
    if (r.card) setBoard((b) => (b ? { ...b, cards: [...b.cards.filter((x) => x.id !== r.card!.id), r.card!] } : b));
    if (r.current) setBoard((b) => (b ? { ...b, cards: [...b.cards.filter((x) => x.id !== r.current!.id), r.current!] } : b));
    setDrag(null);
  };
  return (
    <div className="h-full overflow-auto p-4">
      {note && <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</div>}
      <div className="grid grid-cols-3 gap-4">
        {board.columns.map((col, i) => (
          <div key={col.id} className="rounded-lg border bg-muted/40 p-3" onDragOver={(e) => e.preventDefault()} onDrop={() => drop(col.id, null)}>
            <div className="mb-2 flex items-center justify-between text-sm font-medium">{col.name}<Badge variant="outline">{inCol(col.id).length}</Badge></div>
            <div className="space-y-2">
              {inCol(col.id).map((c) => (
                <div key={c.id} draggable onDragStart={() => setDrag(c)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.stopPropagation(); drop(col.id, c.id); }}
                  className="cursor-grab rounded-md border bg-background px-3 py-2 text-sm shadow-xs">{c.title}</div>
              ))}
            </div>
            {i === 0 && (
              <Input className="mt-2" placeholder="Add a card" value={title} onChange={(e) => setTitle(e.target.value)}
                onKeyDown={async (e) => { if (e.key === "Enter" && title.trim()) { await api("POST", `/boards/${boardId}/cards`, { columnId: col.id, title: title.trim() }); setTitle(""); } }} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState<User | null>(() => JSON.parse(sessionStorage.getItem("ts_user") ?? "null"));
  const [ws, setWs] = useState<Workspace | null>(null);
  const [view, setView] = useState<{ kind: "channel" | "board" | "search"; id: string } | null>(null);
  const [thread, setThread] = useState<Message | null>(null);
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<Notification[]>([]);
  const [showNotes, setShowNotes] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const socket = useMemo(() => (me ? openSocket() : null), [me]);

  useEffect(() => {
    if (!me) return;
    (async () => {
      let list = await api<{ id: string }[]>("GET", "/workspaces");
      if (!list.length) list = [await api<{ id: string }>("POST", "/workspaces", { name: "My team", slug: `team-${me.id.slice(0, 8)}` })];
      const w = await api<Workspace>("GET", `/workspaces/${list[0].id}`);
      setWs(w);
      setOnline(new Set(w.members.filter((m) => m.online).map((m) => m.id)));
      setView({ kind: "channel", id: w.channels.find((c) => c.name === "general")?.id ?? w.channels[0].id });
      setNotes(await api("GET", "/notifications"));
    })();
  }, [me]);

  useEffect(() => {
    if (!socket) return;
    const onPresence = (p: { online: string[]; offline: string[] }) =>
      setOnline((s) => { const n = new Set(s); p.online.forEach((u) => n.add(u)); p.offline.forEach((u) => n.delete(u)); return n; });
    const onNote = () => api<Notification[]>("GET", "/notifications").then(setNotes);
    const onRefresh = () => ws && api<{ online: string[] }>("GET", `/workspaces/${ws.id}/presence`).then((p) => setOnline(new Set(p.online)));
    socket.on("presence", onPresence);
    socket.on("presence:refresh", onRefresh);
    socket.on("notification:new", onNote);
    return () => { socket.off("presence", onPresence); socket.off("presence:refresh", onRefresh); socket.off("notification:new", onNote); };
  }, [socket, ws]);

  useEffect(() => () => void socket?.disconnect(), [socket]);

  if (!me) return <Login onDone={setMe} />;
  if (!ws || !socket || !view) return null;
  const unread = notes.filter((n) => !n.read_at).length;
  const search = async () => { if (q.trim().length < 2) return; setHits(await api("GET", `/workspaces/${ws.id}/search?q=${encodeURIComponent(q)}&mode=hybrid&limit=5`)); setView({ kind: "search", id: q }); };
  const title = view.kind === "channel" ? `# ${ws.channels.find((c) => c.id === view.id)?.name}` : view.kind === "board" ? ws.boards.find((b) => b.id === view.id)?.name : `Results for "${view.id}"`;

  return (
    <div className="flex h-screen">
      <aside className="flex w-60 shrink-0 flex-col bg-slate-900 text-slate-200">
        <div className="border-b border-slate-700 px-4 py-3 font-semibold text-white">{ws.name}</div>
        <nav className="flex-1 space-y-4 overflow-y-auto p-2 text-sm">
          <div>
            <div className="px-2 pb-1 text-xs uppercase tracking-wide text-slate-400">Channels</div>
            {ws.channels.map((c) => (
              <button key={c.id} onClick={() => { setView({ kind: "channel", id: c.id }); setThread(null); }}
                className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left ${view.id === c.id ? "bg-slate-700 text-white" : "hover:bg-slate-800"}`}><Hash className="size-3.5" />{c.name}</button>
            ))}
          </div>
          <div>
            <div className="px-2 pb-1 text-xs uppercase tracking-wide text-slate-400">Boards</div>
            {ws.boards.map((b) => (
              <button key={b.id} onClick={() => setView({ kind: "board", id: b.id })}
                className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left ${view.id === b.id ? "bg-slate-700 text-white" : "hover:bg-slate-800"}`}><KanbanSquare className="size-3.5" />{b.name}</button>
            ))}
          </div>
          <div>
            <div className="flex items-center gap-1 px-2 pb-1 text-xs uppercase tracking-wide text-slate-400"><Users className="size-3" /> People</div>
            {ws.members.map((m) => (
              <div key={m.id} className="flex items-center gap-2 px-2 py-1">
                <span className={`size-2 rounded-full ${online.has(m.id) ? "bg-green-500" : "border border-slate-500"}`} aria-label={online.has(m.id) ? "online" : "offline"} />
                {m.name}{m.id === me.id && <span className="text-xs text-slate-400">(you)</span>}
              </div>
            ))}
          </div>
        </nav>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b px-4 py-2">
          <div className="flex items-center gap-2 font-medium">{view.kind === "channel" ? <MessageSquare className="size-4" /> : null}{title}</div>
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <Search className="absolute top-2 left-2 size-4 text-muted-foreground" />
              <Input className="h-8 w-72 pl-8" placeholder="Search messages (keyword + meaning)" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
            </div>
            <div className="relative">
              <Button size="sm" variant="outline" onClick={() => { setShowNotes(!showNotes); if (unread) api("POST", "/notifications/read").then(() => api<Notification[]>("GET", "/notifications").then(setNotes)); }}>
                <Bell className="size-4" />{unread > 0 && <span className="rounded-full bg-red-600 px-1.5 text-xs text-white">{unread}</span>}
              </Button>
              {showNotes && (
                <div className="absolute right-0 z-10 mt-1 w-80 rounded-md border bg-background p-2 shadow-md">
                  {notes.length ? notes.slice(0, 8).map((n) => (
                    <div key={n.id} className="rounded px-2 py-1.5 text-sm hover:bg-muted"><span className="font-medium">{n.author}</span> {n.kind === "mention" ? "mentioned you" : "replied to your thread"}<div className="truncate text-xs text-muted-foreground">{n.preview}</div></div>
                  )) : <div className="p-2 text-sm text-muted-foreground">No notifications</div>}
                </div>
              )}
            </div>
            <span className="text-sm text-muted-foreground">{me.name}</span>
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1">
            {view.kind === "channel" && <Messages socket={socket} channelId={view.id} me={me} onThread={setThread} />}
            {view.kind === "board" && <BoardView socket={socket} boardId={view.id} />}
            {view.kind === "search" && (
              <div className="space-y-2 p-4">
                {hits.map((h) => (
                  <button key={h.id} className="block w-full rounded-md border p-3 text-left hover:bg-muted/50" onClick={() => setView({ kind: "channel", id: h.channel_id })}>
                    <div className="text-xs text-muted-foreground">#{h.channel} · {h.user_name}</div><div className="text-sm">{h.body}</div>
                  </button>
                ))}
                {!hits.length && <div className="text-sm text-muted-foreground">No matches</div>}
              </div>
            )}
          </div>
          {thread && view.kind === "channel" && <Thread socket={socket} parent={thread} onClose={() => setThread(null)} />}
        </div>
      </main>
    </div>
  );
}
