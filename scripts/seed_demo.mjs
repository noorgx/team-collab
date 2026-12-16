// Demo workspace for screenshots: 3 people, conversations in 3 channels, a thread, board cards, a file.
// Prints the sign-in emails; the password is in .env.example (DEMO_PASSWORD).
import { randomUUID } from 'node:crypto';
const BASE = process.env.BASE ?? 'http://127.0.0.1:8030';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'teamspace-demo-only';
const call = async (m, p, t, b) => {
  const r = await fetch(BASE + p, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: b && JSON.stringify(b) });
  return r.json();
};
const tag = randomUUID().slice(0, 4);
const people = {};
for (const [k, name] of [['ana', 'Ana Silva'], ['ben', 'Ben Okoro'], ['cy', 'Cy Lam']]) {
  people[k] = await call('POST', '/auth/register', null, { email: `${k}.${tag}@northwind.example`, name, password: PASSWORD });
}
const t = (k) => people[k].token;
const ws = await call('POST', '/workspaces', t('ana'), { name: 'Northwind Ops', slug: `northwind-${tag}` });
for (const k of ['ben', 'cy']) await call('POST', `/workspaces/${ws.id}/members`, t('ana'), { email: people[k].user.email });
const d = await call('GET', `/workspaces/${ws.id}`, t('ana'));
const ch = Object.fromEntries(d.channels.map((c) => [c.name, c.id]));
ch.releases = (await call('POST', `/workspaces/${ws.id}/channels`, t('ana'), { name: 'releases' })).id;
const say = async (k, channel, body, parentId) => (await call('POST', `/channels/${ch[channel]}/messages`, t(k), { body, clientMsgId: randomUUID(), parentId })).message;

await say('ana', 'general', 'Morning all. Standup moved to 9:30 today, the room is booked until then.');
await say('ben', 'general', 'Works for me. I will share the warehouse sync numbers there.');
await say('cy', 'general', 'Reminder: expense reports for November are due Friday.');
const root = await say('ana', 'releases', 'Release 2.8 plan: code freeze Thursday noon, ship Monday 10:00. @ben can you own the changelog?');
await say('ben', 'releases', 'Yes, I will have a draft by Wednesday evening.', root.id);
await say('cy', 'releases', 'The Android camera crash fix needs to be in. QA found it again on Pixel 8.', root.id);
await say('ana', 'releases', 'Agreed, it blocks the release. Cy, can you pair with Sam on it tomorrow?', root.id);
await say('cy', 'releases', 'Yes, we start at 10. If it is not fixed by Thursday we ship without the new camera screen.', root.id);
await say('ben', 'releases', 'Open question: do we announce the new pricing in the same email?', root.id);
await say('ben', 'releases', 'Staging is green after the TLS certificate rotation.');
await say('cy', 'random', 'Who took the last oat milk? Asking for a friend.');

const board = await call('GET', `/boards/${d.boards[0].id}`, t('ana'));
const [todo, doing, done] = board.columns;
for (const [col, title] of [[todo, 'Write 2.8 changelog'], [todo, 'Announce pricing change'], [doing, 'Fix Android camera crash'], [doing, 'Rotate TLS certificates'], [done, 'Code freeze checklist'], [done, 'Staging smoke test']]) {
  await call('POST', `/boards/${board.id}/cards`, t('ana'), { columnId: col.id, title });
}
const bytes = Buffer.from('Release 2.8 notes (draft)\n- Android camera fix\n- Faster sync\n');
const pre = await call('POST', '/files/presign', t('ben'), { channelId: ch.releases, name: 'release-2.8-notes.txt', size: bytes.length, contentType: 'text/plain' });
await fetch(pre.uploadUrl, { method: 'PUT', headers: pre.headers, body: bytes });
await call('POST', `/files/${pre.fileId}/complete`, t('ben'));
console.log(JSON.stringify({ workspace: ws.id, sign_in: Object.values(people).map((p) => p.user.email) }));
