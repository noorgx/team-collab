// End to end through the load balancer (2 API instances): node scripts/smoke.mjs -> artifacts/smoke.json
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { io } from '../api/node_modules/socket.io-client/build/esm/index.js';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8030';
const results = {};
const check = (name, ok, detail) => {
  results[name] = { ok: !!ok, detail };
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ': ' + JSON.stringify(detail) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function http(method, path, token, body) {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
function connect(token) {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
    s.on('hello', (h) => resolve(Object.assign(s, { instance: h.instance })));
    s.on('connect_error', reject);
  });
}
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const next = (s, ev, pred = () => true, ms = 5000) =>
  new Promise((resolve) => {
    const t = setTimeout(() => (s.off(ev, h), resolve(null)), ms);
    const h = (x) => pred(x) && (clearTimeout(t), s.off(ev, h), resolve(x));
    s.on(ev, h);
  });

const tag = randomUUID().slice(0, 6);
const users = {};
for (const n of ['ana', 'ben', 'cy']) {
  const r = await http('POST', '/auth/register', null, { email: `${n}.${tag}@example.com`, name: n[0].toUpperCase() + n.slice(1), password: 'correct-horse-battery' });
  users[n] = r.body;
}
check('register 3 users', Object.values(users).every((u) => u?.token));
const bad = await http('POST', '/auth/login', null, { email: `ana.${tag}@example.com`, password: 'wrong-password-123' });
check('wrong password is 401', bad.status === 401);

const ws = (await http('POST', '/workspaces', users.ana.token, { name: 'Acme Ops', slug: `acme-${tag}` })).body;
for (const n of ['ben', 'cy']) await http('POST', `/workspaces/${ws.id}/members`, users.ana.token, { email: `${n}.${tag}@example.com` });
const detail = (await http('GET', `/workspaces/${ws.id}`, users.ana.token)).body;
const general = detail.channels.find((c) => c.name === 'general');
const boardId = detail.boards[0].id;
check('workspace with channels, board and 3 members', general && boardId && detail.members.length === 3);
const outsider = (await http('POST', '/auth/register', null, { email: `zed.${tag}@example.com`, name: 'Zed', password: 'correct-horse-battery' })).body;
check('non-member cannot read a channel (403)', (await http('GET', `/channels/${general.id}/messages`, outsider.token)).status === 403);

// Sockets land on both instances (round robin); a message sent on one reaches the other.
const sockets = {};
for (const n of ['ana', 'ben', 'cy']) sockets[n] = await connect(users[n].token);
let extra = 0;
while (sockets.ana.instance === sockets.ben.instance && extra++ < 6) {
  sockets.ben.disconnect();
  sockets.ben = await connect(users.ben.token);
}
check('sockets spread over two instances', sockets.ana.instance !== sockets.ben.instance, [sockets.ana.instance, sockets.ben.instance, sockets.cy.instance]);
for (const n of ['ana', 'ben', 'cy']) await emit(sockets[n], 'join', { channelId: general.id, boardId });

const got = next(sockets.ben, 'message:new', (m) => m.body.includes('kickoff'));
const clientMsgId = randomUUID();
const t0 = performance.now();
const ack = await emit(sockets.ana, 'message:send', { channelId: general.id, body: 'Release kickoff at 10:00, @ben please own the changelog', clientMsgId });
const received = await got;
check('message delivered across instances', ack.ok && received?.id === ack.message.id, { ms: Math.round(performance.now() - t0), seq: ack.message?.seq });

let dupBroadcast = false;
const watch = (m) => m.id === ack.message.id && (dupBroadcast = true);
sockets.ben.on('message:new', watch);
const again = await emit(sockets.ana, 'message:send', { channelId: general.id, body: 'Release kickoff at 10:00, @ben please own the changelog', clientMsgId });
await sleep(500);
sockets.ben.off('message:new', watch);
check('resend with the same client id returns the same message, no second broadcast', again.duplicate && again.message.id === ack.message.id && !dupBroadcast);

const notif = next(sockets.ben, 'notification:new');
const parentAck = ack;
const replyNotif = next(sockets.ana, 'notification:new', (n) => n.kind === 'reply', 3000);
const reply = await emit(sockets.cy, 'message:send', { channelId: general.id, body: 'I can review the changelog draft tomorrow morning', clientMsgId: randomUUID(), parentId: parentAck.message.id });
const ana_reply_notif = await replyNotif;
check('thread reply stored, author notified', reply.ok && ana_reply_notif?.kind === 'reply');
const benNotes = (await http('GET', '/notifications', users.ben.token)).body;
check('@mention creates a notification', benNotes.some((n) => n.kind === 'mention' && n.message_id === ack.message.id));
void notif;

const typing = next(sockets.ana, 'typing');
sockets.ben.emit('typing', { channelId: general.id });
check('typing reaches the others', (await typing)?.name === 'Ben');

// Catch-up: messages sent while cy was offline come back with after_seq.
const lastSeen = Number(reply.message.seq);
sockets.cy.disconnect();
const offline = next(sockets.ana, 'presence', (p) => p.offline.includes(users.cy.user.id), 4000);
check('presence: cy offline seen by ana', (await offline) !== null);
for (let i = 0; i < 3; i++) await emit(sockets.ben, 'message:send', { channelId: general.id, body: `Status update ${i}`, clientMsgId: randomUUID() });
const missed = (await http('GET', `/channels/${general.id}/messages?after_seq=${lastSeen}`, users.cy.token)).body;
check('catch-up after reconnect returns exactly the missed messages in order', missed.length === 3 && missed.map((m) => Number(m.seq)).join() === [lastSeen + 1, lastSeen + 2, lastSeen + 3].join());
const online = next(sockets.ana, 'presence', (p) => p.online.includes(users.cy.user.id), 4000);
sockets.cy = await connect(users.cy.token);
check('presence: cy back online', (await online) !== null);
await emit(sockets.cy, 'join', { channelId: general.id, boardId });

// Board: two people move the same card from the same version; one wins, one gets the current card.
const board = (await http('GET', `/boards/${boardId}`, users.ana.token)).body;
const [todo, doing, done] = board.columns;
const card = (await http('POST', `/boards/${boardId}/cards`, users.ana.token, { columnId: todo.id, title: 'Write changelog' })).body;
const moved = next(sockets.cy, 'card:moved', (e) => e.card.id === card.id);
const [m1, m2] = await Promise.all([
  emit(sockets.ana, 'card:move', { boardId, cardId: card.id, toColumnId: doing.id, afterId: null, beforeId: null, version: card.version }),
  emit(sockets.ben, 'card:move', { boardId, cardId: card.id, toColumnId: done.id, afterId: null, beforeId: null, version: card.version }),
]);
const winners = [m1, m2].filter((m) => m.ok);
const loser = [m1, m2].find((m) => !m.ok);
check('concurrent card moves: exactly one wins, the other gets 409 with the current card', winners.length === 1 && loser?.status === 409 && loser.current?.version === 2, { a: m1.ok, b: m2.ok });
check('card move broadcast to the board', (await moved)?.card.version === 2);
const c2 = (await http('POST', `/boards/${boardId}/cards`, users.ana.token, { columnId: todo.id, title: 'Tag release' })).body;
const c3 = (await http('POST', `/boards/${boardId}/cards`, users.ana.token, { columnId: todo.id, title: 'Announce' })).body;
await emit(sockets.ana, 'card:move', { boardId, cardId: c3.id, toColumnId: todo.id, afterId: null, beforeId: c2.id, version: c3.version });
const order = (await http('GET', `/boards/${boardId}`, users.ana.token)).body.cards.filter((c) => c.column_id === todo.id).map((c) => c.title);
check('reorder within a column by fractional position', order.join(',') === 'Announce,Tag release', order);

// Files: presign, upload straight to S3, complete (size checked), download link.
const bytes = Buffer.from('release notes draft\n'.repeat(50));
const pre = (await http('POST', '/files/presign', users.ana.token, { channelId: general.id, name: 'notes.txt', size: bytes.length, contentType: 'text/plain' })).body;
const put = await fetch(pre.uploadUrl, { method: 'PUT', headers: pre.headers, body: bytes });
const done1 = await http('POST', `/files/${pre.fileId}/complete`, users.ana.token);
const dl = (await http('GET', `/files/${pre.fileId}`, users.ben.token)).body;
const back = await (await fetch(dl.url)).arrayBuffer();
check('file upload, size check, download by another member', put.ok && done1.body?.status === 'ready' && back.byteLength === bytes.length);
check('disallowed file type refused', (await http('POST', '/files/presign', users.ana.token, { channelId: general.id, name: 'x.exe', size: 10, contentType: 'application/x-msdownload' })).status === 400);
check('outsider cannot download', (await http('GET', `/files/${pre.fileId}`, outsider.token)).status === 403);

// Search: keyword immediately; semantic once the worker has embedded the message.
const kw = (await http('GET', `/workspaces/${ws.id}/search?q=changelog&mode=keyword`, users.ben.token)).body;
check('keyword search finds the message', kw.some((h) => h.id === ack.message.id));
let sem = [];
for (let i = 0; i < 30 && !sem.some((h) => h.id === ack.message.id); i++) {
  await sleep(1000);
  sem = (await http('GET', `/workspaces/${ws.id}/search?q=${encodeURIComponent('who is writing the release notes?')}&mode=semantic`, users.ben.token)).body;
}
check('semantic search finds it by meaning (no shared keyword)', sem.slice(0, 3).some((h) => h.id === ack.message.id), sem.slice(0, 3).map((h) => h.body.slice(0, 40)));
check('search is limited to the caller\'s workspaces', (await http('GET', `/workspaces/${ws.id}/search?q=changelog`, outsider.token)).status === 403);

const sum = await http('POST', `/messages/${parentAck.message.id}/summary`, users.ben.token);
check('thread summary from the AI service', sum.status === 201 && /changelog/i.test(sum.body?.summary ?? ''), sum.body?.summary);
const sum2 = await http('POST', `/messages/${parentAck.message.id}/summary`, users.ben.token);
check('summary cached until the thread grows', sum2.body?.cached === true);

for (const s of Object.values(sockets)) s.disconnect();
mkdirSync(new URL('../artifacts/', import.meta.url), { recursive: true });
writeFileSync(new URL('../artifacts/smoke.json', import.meta.url), JSON.stringify(results, null, 1));
const failed = Object.entries(results).filter(([, v]) => !v.ok);
console.log(`${Object.keys(results).length - failed.length} of ${Object.keys(results).length} checks passed`);
process.exit(failed.length ? 1 : 0);
