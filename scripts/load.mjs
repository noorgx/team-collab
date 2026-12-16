// Websocket load: SOCKETS clients over CHANNELS channels through the load balancer (2 API instances),
// SENDERS of them send RATE messages per second in total for SECONDS. Every receiver timestamps
// delivery; latency = receive time - send time (one process, one clock).
// Run in the compose network: see scripts/load.sh. Writes artifacts/load.json.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import jwt from '/api/node_modules/jsonwebtoken/index.js';
import pg from '/api/node_modules/pg/lib/index.js';
import { io } from '/api/node_modules/socket.io-client/build/esm/index.js';

const SOCKETS = Number(process.env.SOCKETS ?? 5000);
const CHANNELS = Number(process.env.CHANNELS ?? 50);
const RATE = Number(process.env.RATE ?? 50);
const SECONDS = Number(process.env.SECONDS ?? 60);
const BASE = process.env.BASE ?? 'http://lb:8030';
const SECRET = process.env.JWT_SECRET ?? 'local-dev-only-jwt-secret-change-me';
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://teamspace:teamspace@db:5432/teamspace', max: 4 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (a, p) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : null);

// Users, one workspace and its channels, straight in SQL (the hash is never used: tokens are signed here).
const tag = randomUUID().slice(0, 6);
const ws = (await db.query("INSERT INTO workspaces (name, slug) VALUES ('Load', $1) RETURNING id", [`load-${tag}`])).rows[0].id;
const users = (
  await db.query(
    `INSERT INTO users (email, name, password_hash) SELECT 'load' || g || '.' || $2 || '@example.com', 'Load ' || g, 'x' FROM generate_series(1, $1) g RETURNING id, name`,
    [SOCKETS, tag],
  )
).rows;
await db.query('INSERT INTO members (workspace_id, user_id) SELECT $1, unnest($2::uuid[])', [ws, users.map((u) => u.id)]);
const channels = (await db.query(`INSERT INTO channels (workspace_id, name) SELECT $1, 'load-' || g FROM generate_series(1, $2) g RETURNING id`, [ws, CHANNELS])).rows.map((r) => r.id);
console.log(`setup: ${SOCKETS} users, ${CHANNELS} channels`);

const instances = {};
const sockets = [];
const connectMs = [];
const t0 = performance.now();
for (let i = 0; i < SOCKETS; i++) {
  const u = users[i];
  const token = jwt.sign({ sub: u.id, email: `x@example.com`, name: u.name }, SECRET, { expiresIn: '1h' });
  const start = performance.now();
  const s = io(BASE, { transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
  sockets.push(
    new Promise((resolve) => {
      s.on('hello', async (h) => {
        connectMs.push(performance.now() - start);
        instances[h.instance] = (instances[h.instance] ?? 0) + 1;
        s.channel = channels[i % CHANNELS];
        await new Promise((r) => s.emit('join', { channelId: s.channel }, r));
        resolve(s);
      });
      s.on('connect_error', (e) => resolve(Object.assign(s, { failed: String(e.message) })));
    }),
  );
  if (i % 200 === 199) await sleep(250); // ramp about 800 connections per second
}
const all = await Promise.all(sockets);
const ok = all.filter((s) => !s.failed);
const connectSeconds = (performance.now() - t0) / 1000;
console.log(`connected ${ok.length}/${SOCKETS} in ${connectSeconds.toFixed(1)} s`, instances);

await sleep(5000); // let the connect burst settle: steady-state delivery is measured on its own

const deliveries = [];
let received = 0;
for (const s of ok) {
  s.on('message:new', (m) => {
    received++;
    const sent = Number(m.body.split('|')[1]);
    if (sent) deliveries.push(Date.now() - sent);
  });
}

// One sender per channel; RATE messages per second spread evenly.
const senders = channels.map((ch) => ok.find((s) => s.channel === ch)).filter(Boolean);
const ackMs = [];
let sent = 0;
let errors = 0;
const expected = { n: 0 };
const interval = 1000 / RATE;
const end = Date.now() + SECONDS * 1000;
let k = 0;
while (Date.now() < end) {
  const s = senders[k++ % senders.length];
  const members = ok.filter((x) => x.channel === s.channel).length;
  const at = Date.now();
  s.emit('message:send', { channelId: s.channel, body: `load|${at}|${'x'.repeat(80)}`, clientMsgId: randomUUID() }, (a) => {
    if (a?.ok) ackMs.push(Date.now() - at);
    else errors++;
  });
  sent++;
  expected.n += members;
  await sleep(interval);
}
await sleep(5000);

const out = {
  sockets: SOCKETS,
  connected: ok.length,
  connect_failed: SOCKETS - ok.length,
  connect_seconds: Number(connectSeconds.toFixed(1)),
  connect_ms_p50: Math.round(pct(connectMs, 50)),
  instances,
  channels: CHANNELS,
  messages_sent: sent,
  send_errors: errors,
  rate_per_s: RATE,
  seconds: SECONDS,
  deliveries_expected: expected.n,
  deliveries_received: received,
  delivered_pct: Number(((100 * received) / expected.n).toFixed(3)),
  deliveries_per_s: Math.round(received / SECONDS),
  ack_ms: { p50: pct(ackMs, 50), p95: pct(ackMs, 95), p99: pct(ackMs, 99) },
  delivery_ms: { p50: pct(deliveries, 50), p95: pct(deliveries, 95), p99: pct(deliveries, 99), max: pct(deliveries, 100) },
};
console.log(JSON.stringify(out, null, 1));
writeFileSync(`/out/load-${SOCKETS}-${RATE}.json`, JSON.stringify(out, null, 1));
for (const s of all) s.disconnect();
await db.end();
process.exit(0);
